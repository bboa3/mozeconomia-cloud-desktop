// Notification-area icon: a findable way to reach the app and its admin panel,
// even when the till is fullscreen behind other windows.
import { Menu, nativeImage, Tray } from "electron";
import { icon } from "./paths.js";

let tray = null;

export function createTray({ onOpen, onAdmin, onQuit }) {
	if (tray) return tray;
	let image = nativeImage.createFromPath(icon);
	// The .ico already holds the small sizes Windows picks per DPI; the PNG needs scaling down.
	if (process.platform !== "win32") image = image.resize({ width: 32, height: 32, quality: "best" });
	tray = new Tray(image);
	tray.setToolTip("MozEconomia Cloud");
	tray.setContextMenu(
		Menu.buildFromTemplate([
			{ label: "Abrir", click: onOpen },
			{ label: "Administração…", click: onAdmin },
			{ type: "separator" },
			{ label: "Fechar a aplicação", click: onQuit },
		]),
	);
	tray.on("click", onOpen); // Windows: left click brings the window forward
	return tray;
}

export function destroyTray() {
	tray?.destroy();
	tray = null;
}
