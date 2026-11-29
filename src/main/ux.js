// Desktop comforts a browser gives for free and a bare Electron window does not:
// right-click menu, zoom (remembered per PC), Back/Forward, DevTools in development.
import { app, clipboard, Menu } from "electron";
import { clampZoom, nextZoom } from "./zoom.js";

/** Right-click menu in Portuguese: edit actions in fields, copy for selected text, links on Gestão. */
export function attachContextMenu(contents) {
	contents.on("context-menu", (_event, params) => {
		const items = [];
		const f = params.editFlags;
		if (params.isEditable) {
			items.push(
				{ label: "Desfazer", role: "undo", enabled: f.canUndo },
				{ label: "Refazer", role: "redo", enabled: f.canRedo },
				{ type: "separator" },
				{ label: "Cortar", role: "cut", enabled: f.canCut },
				{ label: "Copiar", role: "copy", enabled: f.canCopy },
				{ label: "Colar", role: "paste", enabled: f.canPaste },
				{ type: "separator" },
				{ label: "Seleccionar tudo", role: "selectAll" },
			);
		} else if (params.selectionText.trim()) {
			items.push({ label: "Copiar", role: "copy" });
		}
		if (/^https?:/i.test(params.linkURL)) {
			if (items.length) items.push({ type: "separator" });
			items.push({
				label: "Copiar endereço da ligação",
				click: () => clipboard.writeText(params.linkURL),
			});
		}
		if (!app.isPackaged) {
			if (items.length) items.push({ type: "separator" });
			items.push({ label: "Inspeccionar", click: () => contents.inspectElement(params.x, params.y) });
		}
		if (items.length) Menu.buildFromTemplate(items).popup();
	});
}

/** F12 opens DevTools in development builds only. */
export function attachDevTools(contents) {
	if (app.isPackaged) return;
	contents.on("before-input-event", (event, input) => {
		if (input.type === "keyDown" && input.key === "F12" && !input.control && !input.shift && !input.alt) {
			event.preventDefault();
			contents.toggleDevTools();
		}
	});
}

/**
 * Zoom with Ctrl + / Ctrl - / Ctrl 0 and Ctrl + mouse wheel, on every PC role (Caixa has no menu).
 * The factor is saved so a small till screen keeps its size after a restart.
 * Returns {zoom(direction)} for menu items.
 */
export function attachZoom(contents, { initial = 1, onChange }) {
	let factor = clampZoom(initial);

	const apply = () => {
		if (!contents.isDestroyed()) contents.setZoomFactor(factor);
	};
	const zoom = (direction) => {
		factor = nextZoom(factor, direction);
		apply();
		onChange?.(factor);
	};

	contents.on("did-finish-load", apply);
	contents.on("did-navigate-in-page", apply);
	contents.on("zoom-changed", (_e, dir) => zoom(dir === "in" ? 1 : -1));
	contents.on("before-input-event", (event, input) => {
		if (input.type !== "keyDown" || !input.control || input.alt) return;
		const k = input.key;
		const dir = k === "+" || k === "=" ? 1 : k === "-" || k === "_" ? -1 : k === "0" ? 0 : null;
		if (dir === null) return;
		event.preventDefault();
		zoom(dir);
	});
	return { zoom };
}

/** Back/Forward on Gestão: Alt+← / Alt+→ and the mouse side buttons (Windows app-command). */
export function attachHistoryNav(win) {
	const contents = win.webContents;
	const nav = contents.navigationHistory;
	const back = () => nav.canGoBack() && nav.goBack();
	const forward = () => nav.canGoForward() && nav.goForward();

	contents.on("before-input-event", (event, input) => {
		if (input.type !== "keyDown") return;
		if ((input.alt && input.key === "ArrowLeft") || input.key === "BrowserBack") {
			event.preventDefault();
			back();
		} else if ((input.alt && input.key === "ArrowRight") || input.key === "BrowserForward") {
			event.preventDefault();
			forward();
		}
	});
	win.on("app-command", (_e, cmd) => {
		if (cmd === "browser-backward") back();
		else if (cmd === "browser-forward") forward();
	});
	return { back, forward };
}
