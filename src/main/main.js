// MozEconomia Cloud desktop: entry point.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { app, BrowserWindow, dialog, ipcMain, net, session } from "electron";
import { createSettingsStore, upsertTenant } from "./settings.js";
import { CLOUD_DOMAIN, PC_ROLES, startUrl } from "./policy.js";
import { validateTenant } from "./tenants.js";
import { isLocalPageUrl } from "./paths.js";
import { hardenApp } from "./security.js";
import { createPrinter } from "./printing.js";
import { createTray, destroyTray } from "./tray.js";
import { attachContextMenu, attachDevTools } from "./ux.js";
import { createUpdater } from "./updater.js";
import {
	createAdminWindow,
	createSetupWindow,
	createTenantWindow,
	logoutTenant,
	tenantPartition,
} from "./windows.js";

// Registry value of "Abrir quando o Windows inicia"; the uninstaller removes it (build/installer.nsh).
const LOGIN_ITEM_NAME = "MozEconomia Cloud";

app.setAppUserModelId("mz.co.mozeconomia.cloud");

// Development only: run against a throwaway profile (settings, cookies, IndexedDB).
if (!app.isPackaged && process.env.MZ_USER_DATA) app.setPath("userData", process.env.MZ_USER_DATA);

// Chromium's own texts (date pickers, form validation, print dialog) and Accept-Language in Portuguese.
app.commandLine.appendSwitch("lang", "pt-PT");

if (!app.requestSingleInstanceLock()) {
	app.quit();
} else {
	start();
}

function start() {
	const isDev = !app.isPackaged;
	const store = createSettingsStore(app.getPath("userData"));
	const state = { tenantWin: null, setupWin: null, adminWin: null };
	/** @type {ReturnType<typeof createUpdater> | null} only in the installed Windows app */
	let updater = null;

	const focused = () => state.adminWin || state.tenantWin || state.setupWin;

	app.on("second-instance", () => {
		const win = focused();
		if (!win || win.isDestroyed()) return;
		if (win.isMinimized()) win.restore();
		win.focus();
	});

	app.on("window-all-closed", () => app.quit());

	// ---- windows ------------------------------------------------------------

	function openTenant() {
		const s = store.get();
		const tenant = store.activeTenant();
		if (!tenant || !s.pcRole) return openSetup();
		const win = createTenantWindow({
			tenant,
			pcRole: s.pcRole,
			onAdmin: openAdmin,
			zoom: s.zoom,
			onZoom: (zoom) => store.update({ zoom }),
			menu: {
				state: () => ({ tenants: store.get().tenants, activeOrigin: store.get().activeOrigin, update: updater?.state() || null }),
				act: {
					switchTenant,
					addTenant: () => openSetup({ mode: "add" }),
					removeTenant,
					logout: () => runAdminAction("logout"),
					checkUpdates,
					installUpdate: () => updater?.installNow(),
					about: showAbout,
				},
			},
		});
		state.tenantWin = win;
		// A replaced window closes after its successor opened: only clear the slot if it is still ours.
		win.on("closed", () => {
			if (state.tenantWin === win) state.tenantWin = null;
		});
	}

	function closeTenant() {
		const win = state.tenantWin;
		if (!win || win.isDestroyed()) return;
		win.forceClose();
		state.tenantWin = null;
	}

	function openSetup({ mode = "" } = {}) {
		if (state.setupWin && !state.setupWin.isDestroyed()) return state.setupWin.focus();
		const win = createSetupWindow({ onTop: Boolean(state.tenantWin?.isKiosk?.()), mode });
		state.setupWin = win;
		win.on("closed", () => {
			if (state.setupWin === win) state.setupWin = null;
		});
	}

	function openAdmin() {
		if (state.adminWin && !state.adminWin.isDestroyed()) return state.adminWin.focus();
		const win = createAdminWindow(state.tenantWin);
		state.adminWin = win;
		win.on("closed", () => {
			if (state.adminWin === win) state.adminWin = null;
		});
	}

	function applyAutostart(enabled) {
		if (process.platform === "linux") return; // Windows (and macOS) only
		app.setLoginItemSettings({ openAtLogin: Boolean(enabled), name: LOGIN_ITEM_NAME });
	}

	// ---- companies (Gestão keeps a list; Caixa exactly one) -----------------------

	function switchTenant(origin) {
		if (!store.get().tenants.some((t) => t.origin === origin)) return;
		store.update({
			activeOrigin: origin,
			tenants: store.get().tenants.map((t) => (t.origin === origin ? { ...t, lastOpened: Date.now() } : t)),
		});
		closeTenant();
		openTenant();
	}

	async function removeTenant() {
		const s = store.get();
		const tenant = store.activeTenant();
		if (!tenant || s.tenants.length < 2) return;
		const { response } = await dialog.showMessageBox(state.tenantWin, {
			type: "question",
			buttons: ["Remover", "Cancelar"],
			defaultId: 1,
			cancelId: 1,
			message: `Remover ${tenant.host} desta lista?`,
			detail: "A sessão desta empresa neste computador termina.",
		});
		if (response !== 0) return;
		const rest = s.tenants.filter((t) => t.origin !== tenant.origin);
		store.update({ tenants: rest, activeOrigin: rest[0].origin });
		closeTenant();
		openTenant(); // before any await: with no window left the app would quit
		// Gestão keeps no offline sales, so all of this company's data on the PC can go.
		await session.fromPartition(tenantPartition(tenant)).clearStorageData().catch(() => {});
	}

	// ---- updates -------------------------------------------------------------------

	let readyNoticeShown = false;

	function onUpdateChange(u) {
		state.tenantWin?.refreshMenu?.();
		if (state.adminWin && !state.adminWin.isDestroyed()) state.adminWin.webContents.send("mz:update", u);
		// Gestão: offer the restart once. Caixa never asks: it installs when the app is closed.
		if (u.status !== "ready" || readyNoticeShown || store.get().pcRole !== PC_ROLES.GESTAO) return;
		const win = state.tenantWin;
		if (!win || win.isDestroyed()) return;
		readyNoticeShown = true;
		dialog
			.showMessageBox(win, {
				type: "info",
				buttons: ["Reiniciar agora", "Mais tarde"],
				defaultId: 0,
				cancelId: 1,
				message: `Nova versão pronta (${u.version})`,
				detail: "Mais tarde: instala quando fechar a aplicação.",
			})
			.then(({ response }) => response === 0 && updater?.installNow());
	}

	async function checkUpdates() {
		const win = state.tenantWin;
		const say = (message) => dialog.showMessageBox(win, { type: "info", buttons: ["OK"], message });
		if (!updater) return say("As actualizações só funcionam na aplicação instalada.");
		const u = await updater.check();
		if (u.status === "latest") return say(`Já tem a versão mais recente (${app.getVersion()}).`);
		if (u.status === "downloading") return say(`A transferir a versão ${u.version}. Avisamos quando estiver pronta.`);
		if (u.status === "error") return say("Sem ligação ao servidor de actualizações.");
	}

	function showAbout() {
		dialog.showMessageBox(state.tenantWin, {
			type: "info",
			buttons: ["OK"],
			message: "MozEconomia Cloud",
			detail: `Versão ${app.getVersion()}\n© MozEconomia, SA`,
		});
	}

	// ---- IPC (local pages only) ----------------------------------------------

	const handle = (channel, fn) =>
		ipcMain.handle(channel, (event, ...args) => {
			if (!isLocalPageUrl(event.senderFrame?.url)) throw new Error("forbidden");
			return fn(event, ...args);
		});

	handle("mz:info", () => {
		const s = store.get();
		const tenant = store.activeTenant();
		return {
			version: app.getVersion(),
			isDev,
			cloudDomain: CLOUD_DOMAIN,
			configured: store.isConfigured(),
			pcRole: s.pcRole,
			tenant: tenant ? { host: tenant.host, label: tenant.label } : null,
			autostart: s.autostart,
			kiosk: Boolean(state.tenantWin?.isKiosk?.()),
			update: updater?.state() || null,
		};
	});

	handle("mz:validate-tenant", (_e, input) =>
		validateTenant(input, { fetchImpl: (url, init) => net.fetch(url, init), allowDev: isDev }),
	);

	handle("mz:save-setup", async (_e, payload = {}) => {
		// No local PIN: what each person may see and do is decided by their login and roles on the server.
		const { address, pcRole, autostart } = payload;
		if (![PC_ROLES.CAIXA, PC_ROLES.GESTAO].includes(pcRole)) {
			return { ok: false, error: "Escolha a função deste computador." };
		}

		const tenant = await validateTenant(address, {
			fetchImpl: (url, init) => net.fetch(url, init),
			allowDev: isDev,
		});
		if (!tenant.ok) return tenant;

		const s = store.get();
		const caixa = pcRole === PC_ROLES.CAIXA;
		store.update({
			pcRole,
			tenants: upsertTenant(s.tenants, tenant, { single: caixa }),
			activeOrigin: tenant.origin,
			autostart: caixa ? Boolean(autostart) : false,
		});
		applyAutostart(caixa && autostart);

		closeTenant();
		if (state.adminWin && !state.adminWin.isDestroyed()) state.adminWin.close();
		openTenant();
		if (state.setupWin && !state.setupWin.isDestroyed()) state.setupWin.close();
		return { ok: true };
	});

	handle("mz:admin-action", (_e, action) => runAdminAction(action));

	async function runAdminAction(action) {
		const win = state.tenantWin;
		const s = store.get();
		const tenant = store.activeTenant();

		switch (action) {
			case "reload":
				if (win && tenant) win.loadURL(startUrl(s.pcRole, tenant.origin));
				break;
			case "exit-kiosk":
				win?.setKiosk(false);
				win?.setMenuBarVisibility(false);
				break;
			case "enter-kiosk":
				win?.setKiosk(true);
				break;
			case "toggle-autostart": {
				const next = !s.autostart;
				store.update({ autostart: next });
				applyAutostart(next);
				return { ok: true, autostart: next };
			}
			case "logout":
				// Session only: IndexedDB holds the offline outbox with unsynced sales.
				if (tenant) {
					await logoutTenant(tenant);
					win?.loadURL(startUrl(s.pcRole, tenant.origin));
				}
				break;
			case "install-update":
				if (!updater?.installNow()) return { ok: false, error: "Não há actualização pronta." };
				return { ok: true };
			case "reconfigure":
				openSetup();
				break;
			case "quit":
				app.quit();
				break;
			default:
				return { ok: false, error: "Acção desconhecida." };
		}
		if (state.adminWin && !state.adminWin.isDestroyed()) state.adminWin.close();
		return { ok: true };
	}

	handle("mz:close-window", (event) => {
		BrowserWindow.fromWebContents(event.sender)?.close();
	});

	// ---- IPC (tenant site: printing only) ---------------------------------------

	const printer = createPrinter({
		dir: join(app.getPath("userData"), "print"),
		log: (msg) => console.log(`[print] ${msg}`),
	});
	// Development only: write each job as a PDF here instead of printing (checks layout without paper).
	const pdfDir = isDev ? process.env.MZ_PRINT_PDF_DIR : null;

	/** Only the tenant window's own top frame, on the tenant origin. Answers {ok, …} / {ok: false, error}. */
	const tenantHandle = (channel, fn) =>
		ipcMain.handle(channel, async (event, ...args) => {
			const win = state.tenantWin;
			const tenant = store.activeTenant();
			const frame = event.senderFrame;
			let origin = "";
			try {
				origin = new URL(frame?.url || "").origin;
			} catch {
				/* not a URL */
			}
			if (!win || win.isDestroyed() || event.sender !== win.webContents || !tenant || frame?.parent || origin !== tenant.origin) {
				return { ok: false, error: "forbidden" };
			}
			try {
				return { ok: true, value: await fn(event, tenant, ...args) };
			} catch (err) {
				return { ok: false, error: err?.message || String(err) };
			}
		});

	tenantHandle("mz:find-printers", (event) => printer.findPrinters(event.sender));

	tenantHandle("mz:print-html", async (event, tenant, html, printerName, options) => {
		const job = {
			html,
			printerName,
			options,
			origin: tenant.origin,
			partition: tenantPartition(tenant),
			contents: event.sender,
		};
		if (pdfDir) {
			const pdf = await printer.printHTML({ ...job, pdf: true });
			await writeFile(join(pdfDir, `print-${Date.now()}.pdf`), pdf);
			return true;
		}
		return printer.printHTML(job);
	});

	// ---- go ----------------------------------------------------------------------

	function bringToFront() {
		const win = focused();
		if (!win || win.isDestroyed()) return openTenant();
		if (win.isMinimized()) win.restore();
		win.show();
		win.focus();
	}

	// Right-click menu and (development) DevTools on every app window, popups included.
	app.on("web-contents-created", (_e, contents) => {
		if (contents.getType() !== "window") return;
		attachContextMenu(contents);
		attachDevTools(contents);
	});
	app.on("will-quit", destroyTray);

	app.whenReady().then(() => {
		hardenApp();
		createTray({
			onOpen: bringToFront,
			onAdmin: () => (store.isConfigured() && state.tenantWin ? openAdmin() : bringToFront()),
			onQuit: () => app.quit(),
		});
		if (store.isConfigured()) openTenant();
		else openSetup();
		startUpdater();
	});

	/** The installed Windows app only: development runs and other systems have no update feed. */
	function startUpdater() {
		if (!app.isPackaged || process.platform !== "win32") return;
		// electron-updater is CommonJS
		const { autoUpdater } = createRequire(import.meta.url)("electron-updater");
		updater = createUpdater({
			autoUpdater,
			onChange: onUpdateChange,
			log: (msg) => console.log(`[update] ${msg}`),
		});
		updater.start();
	}
}
