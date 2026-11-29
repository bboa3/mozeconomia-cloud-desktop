// Windows: the tenant window (live site) and the local setup/admin windows.
import { join } from "node:path";
import { app, BrowserWindow, dialog, Menu, session } from "electron";
import { decideNavigation, isOfflineError, PC_ROLES, startUrl } from "./policy.js";
import { hardenSession, openExternalSafe, secureWebPreferences } from "./security.js";
import { icon, page, preload } from "./paths.js";
import { attachHistoryNav, attachZoom } from "./ux.js";
import { attachOfflineCache } from "./offline-cache.js";
import { attachDownloads } from "./downloads.js";
import { gestaoMenuTemplate } from "./menu-template.js";
import {
	decideLanding,
	isLandingPath,
	LAUNCH_CONTEXT_PATH,
	parseLaunchContext,
	switchItem,
	userFromCookie,
} from "./routing.js";

const BRAND_BG = "#ffffff";

let quitting = false;
app.on("before-quit", () => {
	quitting = true;
});

export function tenantPartition(tenant) {
	return `persist:tenant:${tenant.host}`;
}

/**
 * End the Frappe session: server logout, then the cookies. IndexedDB (the POS offline outbox with
 * sales not yet sent) is kept.
 */
export async function logoutTenant(tenant) {
	const ses = session.fromPartition(tenantPartition(tenant));
	try {
		await ses.fetch(`${tenant.origin}/api/method/logout`, {
			credentials: "include",
			signal: AbortSignal.timeout(5000),
			bypassCustomProtocolHandlers: true,
		});
	} catch {
		/* offline: the cookies go anyway */
	}
	await ses.clearStorageData({ storages: ["cookies"] });
}

/** Who is logged in on this tenant partition (Frappe's user_id cookie), or null. */
async function currentUser(ses, origin) {
	try {
		const [cookie] = await ses.cookies.get({ url: origin, name: "user_id" });
		return userFromCookie(cookie?.value);
	} catch {
		return null;
	}
}

/** Ask the server where this user belongs ({can_pos, can_manage}); null = ask again later. */
async function fetchLaunchContext(ses, origin) {
	try {
		const res = await ses.fetch(`${origin}${LAUNCH_CONTEXT_PATH}`, {
			headers: { Accept: "application/json" },
			credentials: "include",
			signal: AbortSignal.timeout(8000),
			bypassCustomProtocolHandlers: true,
		});
		let body = null;
		try {
			body = await res.json();
		} catch {
			/* not JSON */
		}
		return parseLaunchContext(res.status, body);
	} catch {
		return null;
	}
}

/**
 * Apply the navigation policy to a webContents (the tenant window and its popups).
 * Programmatic loadURL/loadFile calls from the main process do not pass through here.
 */
function enforcePolicy(contents, { pcRole, tenantOrigin, partition, parent }) {
	const onNavigate = (event, url) => {
		const d = decideNavigation({ pcRole, tenantOrigin, url });
		if (d.action === "allow") return;
		event.preventDefault();
		if (d.action === "redirect") contents.loadURL(d.url);
		else if (d.action === "external") openExternalSafe(d.url);
	};
	contents.on("will-navigate", onNavigate);
	contents.on("will-redirect", onNavigate);

	contents.setWindowOpenHandler(({ url }) => {
		const d = decideNavigation({ pcRole, tenantOrigin, url });
		if (d.action === "allow") {
			// Print popups (about:blank + document.write, /printview) stay inside the app.
			return {
				action: "allow",
				overrideBrowserWindowOptions: {
					parent,
					autoHideMenuBar: true,
					icon,
					webPreferences: secureWebPreferences({ partition, devTools: !app.isPackaged, plugins: true }),
				},
			};
		}
		if (d.action === "external") openExternalSafe(d.url);
		return { action: "deny" };
	});

	contents.on("did-create-window", (child) => {
		enforcePolicy(child.webContents, { pcRole, tenantOrigin, partition, parent });
	});
}

/**
 * Open the live tenant site for this PC role.
 * @param {{tenant: {origin: string, host: string, label: string}, pcRole: string, onAdmin: () => void,
 *          zoom?: number, onZoom?: (factor: number) => void,
 *          menu?: {state: () => {tenants: object[], activeOrigin: string, update: object|null},
 *                  act: Record<string, Function>}}} opts  menu: Gestão menu bar data and actions from main
 */
export function createTenantWindow({ tenant, pcRole, onAdmin, zoom = 1, onZoom, menu }) {
	const caixa = pcRole === PC_ROLES.CAIXA;
	const partition = tenantPartition(tenant);
	const ses = session.fromPartition(partition);
	hardenSession(ses);

	// Caixa: keep a copy of the POS so the PC can start it with no internet (Gestão stays online-only).
	const offline = caixa
		? attachOfflineCache(ses, {
				origin: tenant.origin,
				dir: join(app.getPath("userData"), "offline", tenant.host.replace(/[^a-z0-9.-]/gi, "_")),
				log: (msg) => console.log(`[offline] ${msg}`),
			})
		: null;

	const win = new BrowserWindow({
		show: false,
		width: 1366,
		height: 768,
		minWidth: 1024,
		minHeight: 600,
		backgroundColor: BRAND_BG,
		title: caixa ? `Caixa · ${tenant.label}` : `MozEconomia Cloud · ${tenant.label}`,
		icon,
		kiosk: caixa,
		autoHideMenuBar: caixa,
		webPreferences: secureWebPreferences({
			partition,
			preload: preload("tenant.cjs"),
			devTools: !app.isPackaged,
			// Keep timers running when the window is not in front, so the POS keeps syncing its offline sales.
			backgroundThrottling: false,
			plugins: true, // Chromium's PDF viewer for reports and print previews
			additionalArguments: [`--mz-role=${pcRole}`, `--mz-version=${app.getVersion()}`],
		}),
	});

	const contents = win.webContents;
	const zoomCtl = attachZoom(contents, { initial: zoom, onChange: onZoom });

	attachDownloads(ses, { mainWindow: () => win, log: (msg) => console.log(`[download] ${msg}`) });

	if (caixa) {
		win.setMenu(null);
		// Touch tills: a stray pinch must not blow the POS up (re-applied per page; it is per document).
		contents.on("did-finish-load", () => contents.setVisualZoomLevelLimits(1, 1).catch(() => {}));
		win.refreshMenu = () => {};
	} else {
		attachGestaoRouting({ win, tenant, ses, onAdmin, zoomCtl, history: attachHistoryNav(win), menu });
	}

	enforcePolicy(contents, { pcRole, tenantOrigin: tenant.origin, partition, parent: win });

	// Admin panel: Ctrl+Shift+F12 on any PC role (Caixa has no menu).
	contents.on("before-input-event", (event, input) => {
		if (input.type === "keyDown" && input.control && input.shift && input.key === "F12") {
			event.preventDefault();
			onAdmin();
		}
	});

	// No connection → local page that retries by itself.
	contents.on("did-fail-load", (_e, errorCode, _desc, validatedURL, isMainFrame) => {
		if (!isMainFrame || errorCode === -3) return; // -3: navigation replaced by another one
		// With no copy yet the offline cache answers with a plain network error (Chromium reports -2).
		if (!isOfflineError(errorCode) && !offline?.servedFromCache(validatedURL)) return;
		win.loadFile(page("offline.html"), { query: { retry: validatedURL || startUrl(pcRole, tenant.origin) } });
	});

	// A crashed renderer must not leave the till on a white screen.
	contents.on("render-process-gone", (_e, details) => {
		if (details.reason === "clean-exit") return;
		setTimeout(() => !win.isDestroyed() && win.loadURL(startUrl(pcRole, tenant.origin)), 1000);
	});

	// Caixa: the cashier cannot close the till; Windows shutdown and admin "Fechar" still can.
	let allowClose = !caixa;
	let force = false; // the app itself replaces the window, or Windows is shutting down: no questions
	/** Close now, whatever the page says (company switch, reconfigure). */
	win.forceClose = () => {
		allowClose = true;
		force = true;
		win.close();
	};
	win.on("query-session-end", () => {
		allowClose = true;
		force = true;
	});

	// A page with unsaved changes (beforeunload) would otherwise block the close without a word.
	contents.on("will-prevent-unload", (event) => {
		if (force) return event.preventDefault();
		const choice = dialog.showMessageBoxSync(win, {
			type: "question",
			buttons: ["Sair", "Ficar"],
			defaultId: 1,
			cancelId: 1,
			message: "Sair sem guardar?",
			detail: "As alterações que não guardou perdem-se.",
		});
		if (choice === 0) event.preventDefault();
	});
	win.on("close", (e) => {
		if (!allowClose && !quitting) e.preventDefault();
	});

	win.on("closed", () => offline?.detach());

	win.once("ready-to-show", () => {
		if (!caixa) win.maximize();
		win.show();
	});

	win.loadURL(startUrl(pcRole, tenant.origin));
	return win;
}

/**
 * Gestão: after login, send POS-only users to /pos; managers who also sell get "Abrir Caixa" in the
 * menu bar ("Voltar à Gestão" on the POS). The answer is kept per user for the life of the window.
 */
function attachGestaoRouting({ win, tenant, ses, onAdmin, zoomCtl, history, menu }) {
	const contents = win.webContents;
	const contexts = new Map(); // user → {can_pos, can_manage}
	let ctx = null;
	let pathname = "";

	const act = {
		...(menu?.act || {}),
		reload: () => contents.reload(),
		admin: onAdmin,
		back: history.back,
		forward: history.forward,
		zoom: (d) => zoomCtl.zoom(d),
		openPos: () => contents.loadURL(`${tenant.origin}/pos`),
		backToDesk: () => contents.loadURL(`${tenant.origin}/app`),
	};

	win.refreshMenu = () => {
		if (win.isDestroyed()) return;
		const s = menu?.state() || { tenants: [tenant], activeOrigin: tenant.origin, update: null };
		win.setMenu(Menu.buildFromTemplate(gestaoMenuTemplate({ ...s, switchItem: switchItem(ctx, pathname), act })));
	};
	win.refreshMenu();

	contents.on("did-navigate", async (_e, url) => {
		let target;
		try {
			target = new URL(url);
		} catch {
			return;
		}
		if (target.origin !== tenant.origin) return;
		pathname = target.pathname;

		const user = await currentUser(ses, tenant.origin);
		let next = null;
		if (user) {
			next = contexts.get(user) ?? null;
			if (!next) {
				next = await fetchLaunchContext(ses, tenant.origin);
				if (next) contexts.set(user, next);
			}
		}
		if (win.isDestroyed()) return;
		ctx = next;

		// Only if the user is still on that landing page (they may have moved on meanwhile).
		if (ctx && isLandingPath(pathname) && decideLanding(ctx) === "pos") {
			let now = null;
			try {
				now = new URL(contents.getURL());
			} catch {
				/* blank */
			}
			if (now?.origin === tenant.origin && isLandingPath(now.pathname)) {
				contents.loadURL(`${tenant.origin}/pos`);
				return;
			}
		}
		win.refreshMenu();
	});
}

/** First-run / reconfigure window (local page). */
export function createSetupWindow({ onTop = false, mode = "" } = {}) {
	const win = new BrowserWindow({
		alwaysOnTop: onTop,
		width: 880,
		height: 580,
		useContentSize: true,
		resizable: false,
		maximizable: false,
		show: false,
		backgroundColor: "#ffffff",
		title: mode === "add" ? "MozEconomia Cloud · Adicionar empresa" : "MozEconomia Cloud · Configuração",
		icon,
		autoHideMenuBar: true,
		webPreferences: secureWebPreferences({ preload: preload("local.cjs"), devTools: !app.isPackaged }),
	});
	win.setMenu(null);
	lockLocal(win);
	win.once("ready-to-show", () => win.show());
	win.loadFile(page("setup.html"), mode ? { query: { mode } } : undefined);
	return win;
}

/** Admin panel (Ctrl+Shift+F12), modal over the tenant window. */
export function createAdminWindow(parent) {
	const win = new BrowserWindow({
		parent,
		modal: Boolean(parent),
		width: 420,
		height: 560,
		resizable: false,
		minimizable: false,
		maximizable: false,
		alwaysOnTop: Boolean(parent?.isKiosk?.()),
		show: false,
		backgroundColor: "#ffffff",
		title: "Administração",
		icon,
		autoHideMenuBar: true,
		webPreferences: secureWebPreferences({ preload: preload("local.cjs"), devTools: !app.isPackaged }),
	});
	win.setMenu(null);
	lockLocal(win);
	win.once("ready-to-show", () => win.show());
	win.loadFile(page("admin.html"));
	return win;
}

/** Local pages never navigate or open windows. */
function lockLocal(win) {
	win.webContents.on("will-navigate", (e) => e.preventDefault());
	win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
}
