// Downloads from the tenant site (reports, Excel exports, attachments): saved straight to the PC's
// Transferências folder like a browser does, with taskbar progress and a notification to open the file.
import { existsSync } from "node:fs";
import { app, BrowserWindow, Notification, shell } from "electron";
import { uniqueDownloadPath } from "./download-rules.js";
import { icon } from "./paths.js";

const attached = new WeakSet();

/**
 * @param {Electron.Session} ses  tenant partition
 * @param {{mainWindow: () => Electron.BrowserWindow | null, log?: (msg: string) => void}} opts
 */
export function attachDownloads(ses, { mainWindow, log = () => {} }) {
	if (attached.has(ses)) return;
	attached.add(ses);

	ses.on("will-download", (_event, item, contents) => {
		const path = uniqueDownloadPath(app.getPath("downloads"), item.getFilename(), existsSync);
		item.setSavePath(path);
		const name = path.split(/[\\/]/).pop();

		// A popup opened only to fetch a file (window.open on a download URL) stays blank: close it.
		const popup = contents && !contents.isDestroyed() ? BrowserWindow.fromWebContents(contents) : null;
		if (popup && popup !== mainWindow() && (!contents.getURL() || contents.getURL() === item.getURL())) {
			setTimeout(() => !popup.isDestroyed() && popup.close(), 0);
		}

		const progress = (value) => {
			const win = mainWindow();
			if (win && !win.isDestroyed()) win.setProgressBar(value);
		};

		item.on("updated", () => {
			const total = item.getTotalBytes();
			progress(total > 0 ? item.getReceivedBytes() / total : 2); // 2 = indeterminate
		});

		item.once("done", (_e, state) => {
			progress(-1);
			log(`${state}: ${name}`);
			if (state === "cancelled") return;
			if (!Notification.isSupported()) return;
			const ok = state === "completed";
			const note = new Notification({
				title: ok ? name : "A transferência falhou",
				body: ok ? "Guardado em Transferências. Clique para abrir." : name,
				icon,
			});
			if (ok) note.on("click", () => shell.openPath(path));
			note.show();
		});
	});
}
