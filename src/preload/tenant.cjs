// Preload for the live tenant site. Exposes only window.mzDesktop — no ipcRenderer,
// no Node. pos_next uses it for silent printing instead of QZ Tray.
const { contextBridge, ipcRenderer } = require("electron");

function arg(name) {
	const prefix = `--${name}=`;
	const found = process.argv.find((a) => a.startsWith(prefix));
	return found ? found.slice(prefix.length) : "";
}

/** The main process answers {ok, value} or {ok: false, error}: turn that into a promise. */
async function invoke(channel, ...args) {
	const res = await ipcRenderer.invoke(channel, ...args);
	if (!res?.ok) throw new Error(res?.error || "Falha na impressão.");
	return res.value;
}

contextBridge.exposeInMainWorld(
	"mzDesktop",
	Object.freeze({
		isDesktop: true,
		pcRole: arg("mz-role"),
		version: arg("mz-version"),
		/** Printers installed on this PC: [{name, displayName}]. */
		findPrinters: () => invoke("mz:find-printers"),
		/**
		 * Print an HTML document silently on a printer, sized to the paper width.
		 * @param {string} html  full document
		 * @param {string} printerName  as returned by findPrinters
		 * @param {{widthMm?: number, orientation?: "portrait"|"landscape"}} [options]
		 * @returns {Promise<true>}  rejects with the reason in Portuguese
		 */
		printHTML: (html, printerName, options = {}) =>
			invoke("mz:print-html", String(html ?? ""), String(printerName ?? ""), {
				widthMm: Number(options?.widthMm) || undefined,
				orientation: options?.orientation === "landscape" ? "landscape" : "portrait",
			}),
	}),
);
