// Silent printing without QZ Tray: the POS hands over the receipt HTML, the app prints it on the
// chosen Windows printer with no dialog.
//
// Each job, one at a time:
//   1. the HTML goes to a temp file and loads in a hidden, sandboxed window laid out at the paper
//      width (96 CSS px per inch), with JavaScript off;
//   2. the content height is read from the layout (DevTools protocol, no page JavaScript needed);
//   3. webContents.print({silent, deviceName, pageSize: paper width × content height, no margins}).
//
// Relative images (logos under /files/…) resolve on the tenant site through the tenant session, so
// they also come from the offline copy when the Caixa has no internet.
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow } from "electron";
import { secureWebPreferences } from "./security.js";
import { cssPxToMicrons, mmToCssPx, validatePrintJob, withBase } from "./print-rules.js";

const LOAD_TIMEOUT_MS = 20000;
const PRINT_TIMEOUT_MS = 60000;
const VIEWPORT_HEIGHT_PX = 40;
const SETTLE_MS = 150; // webfonts and images that finish right after the load event

/**
 * @param {{dir: string, log?: (msg: string) => void}} opts  dir = userData/print (temp files)
 */
export function createPrinter({ dir, log = () => {} }) {
	let queue = Promise.resolve();

	/** Printers Windows knows about: [{name, displayName}]. */
	async function findPrinters(contents) {
		const list = await contents.getPrintersAsync();
		return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name }));
	}

	/**
	 * Queue one job. Resolves true once the printer accepted it; rejects with a Portuguese reason
	 * (the POS then falls back to the browser print dialog).
	 * @param {{html: string, printerName: string, options?: object, origin: string, partition: string,
	 *          contents: Electron.WebContents, pdf?: boolean}} args
	 */
	function printHTML(args) {
		const run = queue.then(() => runJob(args));
		queue = run.catch(() => {}); // a failed job must not block the next one
		return run;
	}

	async function runJob({ html, printerName, options, origin, partition, contents, pdf = false }) {
		const checked = validatePrintJob(html, printerName, options);
		if (!checked.ok) throw new Error(checked.error);
		const { job } = checked;

		if (!pdf) {
			const names = (await contents.getPrintersAsync()).map((p) => p.name);
			if (!names.includes(job.printer)) throw new Error(`Impressora não encontrada: ${job.printer}`);
		}

		await mkdir(dir, { recursive: true });
		const file = join(dir, `${randomUUID()}.html`);
		await writeFile(file, withBase(job.html, origin), "utf8");

		const win = new BrowserWindow({
			show: false,
			width: mmToCssPx(job.widthMm),
			// The layout size is never less than the viewport: keep it tiny so the page is as long
			// as the receipt, not as the window (frameless, so Windows does not enforce a minimum).
			height: VIEWPORT_HEIGHT_PX,
			frame: false,
			useContentSize: true,
			paintWhenInitiallyHidden: true,
			webPreferences: secureWebPreferences({ partition, javascript: false, devTools: false, images: true }),
		});
		win.webContents.on("will-navigate", (e) => e.preventDefault());
		win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

		try {
			await withTimeout(win.loadFile(file), LOAD_TIMEOUT_MS, "A página de impressão não carregou.");
			await new Promise((r) => setTimeout(r, SETTLE_MS));
			const heightPx = await contentHeight(win.webContents);
			const settings = {
				silent: true,
				printBackground: true,
				color: false, // thermal heads print dots, not greys
				margins: { marginType: "none" },
				landscape: job.landscape,
				pageSize: { width: job.widthMm * 1000, height: cssPxToMicrons(heightPx) },
			};
			if (pdf) {
				// Development check of the exact page the printer would get
				return await win.webContents.printToPDF({
					printBackground: true,
					landscape: job.landscape,
					margins: { top: 0, bottom: 0, left: 0, right: 0 }, // printToPDF takes inches, not marginType
					pageSize: { width: job.widthMm / 25.4, height: cssPxToMicrons(heightPx) / 25400 },
				});
			}
			await withTimeout(
				new Promise((resolve, reject) => {
					win.webContents.print({ ...settings, deviceName: job.printer }, (ok, reason) =>
						ok ? resolve(true) : reject(new Error(`A impressora recusou o trabalho (${reason || "falhou"}).`)),
					);
				}),
				PRINT_TIMEOUT_MS,
				"A impressora não respondeu.",
			);
			log(`printed ${job.widthMm} mm × ${heightPx}px on "${job.printer}"`);
			return true;
		} finally {
			if (!win.isDestroyed()) win.destroy();
			rm(file, { force: true }).catch(() => {});
		}
	}

	return { findPrinters, printHTML };
}

/** Rendered document height in CSS px, read from the layout (works with page JavaScript off). */
async function contentHeight(contents) {
	const dbg = contents.debugger;
	dbg.attach("1.3");
	try {
		const m = await dbg.sendCommand("Page.getLayoutMetrics");
		return Math.ceil((m.cssContentSize || m.contentSize).height);
	} finally {
		dbg.detach();
	}
}

function withTimeout(promise, ms, message) {
	let timer;
	return Promise.race([
		promise,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error(message)), ms);
		}),
	]).finally(() => clearTimeout(timer));
}
