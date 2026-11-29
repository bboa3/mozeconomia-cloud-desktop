// Gestão routing, menu, downloads, updates, local-page check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import {
	decideLanding,
	isLandingPath,
	parseLaunchContext,
	switchItem,
	userFromCookie,
} from "../src/main/routing.js";
import { gestaoMenuTemplate } from "../src/main/menu-template.js";
import { uniqueDownloadPath } from "../src/main/download-rules.js";
import { CHECK_EVERY_MS, createUpdater, FIRST_CHECK_MS } from "../src/main/updater.js";
import { isLocalPageUrl } from "../src/main/paths.js";

// ---- routing -------------------------------------------------------------------------

test("POS-only users land on /pos; everyone else stays on the desk", () => {
	assert.equal(decideLanding({ can_pos: true, can_manage: false }), "pos");
	assert.equal(decideLanding({ can_pos: true, can_manage: true }), "desk");
	assert.equal(decideLanding({ can_pos: false, can_manage: true }), "desk");
	assert.equal(decideLanding({ can_pos: false, can_manage: false }), "desk");
	assert.equal(decideLanding(null), "desk");
});

test("landing pages are the desk, the apps screen and website-user pages", () => {
	for (const p of ["/", "/me", "/apps", "/app", "/app/sales-invoice"]) assert.ok(isLandingPath(p), p);
	for (const p of ["/pos", "/login", "/application", "/api/method/x", "/printview"]) assert.ok(!isLandingPath(p), p);
});

test("server answers: context, no pos_next, or ask again", () => {
	assert.deepEqual(parseLaunchContext(200, { message: { can_pos: 1, can_manage: 0 } }), {
		can_pos: true,
		can_manage: false,
	});
	assert.deepEqual(parseLaunchContext(417, null), { can_pos: false, can_manage: false });
	assert.deepEqual(parseLaunchContext(404, null), { can_pos: false, can_manage: false });
	assert.equal(parseLaunchContext(403, {}), null);
	assert.equal(parseLaunchContext(502, null), null);
	assert.equal(parseLaunchContext(200, { message: "x" }), null);
});

test("the menu switch: Abrir Caixa on the desk, Voltar à Gestão on the POS, managers only", () => {
	const both = { can_pos: true, can_manage: true };
	assert.equal(switchItem(both, "/app/home"), "open-pos");
	assert.equal(switchItem(both, "/pos"), "back-to-desk");
	assert.equal(switchItem({ can_pos: false, can_manage: true }, "/app"), null);
	assert.equal(switchItem({ can_pos: false, can_manage: true }, "/pos"), "back-to-desk");
	assert.equal(switchItem({ can_pos: true, can_manage: false }, "/pos"), null);
	assert.equal(switchItem(null, "/app"), null);
});

test("user from Frappe's user_id cookie", () => {
	assert.equal(userFromCookie("ana%40empresa.co.mz"), "ana@empresa.co.mz");
	assert.equal(userFromCookie("Guest"), null);
	assert.equal(userFromCookie(""), null);
	assert.equal(userFromCookie(undefined), null);
});

// ---- menu ----------------------------------------------------------------------------

const act = new Proxy({}, { get: (_t, k) => () => k });
const one = [{ origin: "https://a.erp.mozeconomia.co.mz", host: "a.erp.mozeconomia.co.mz", label: "a" }];
const two = [...one, { origin: "https://b.erp.mozeconomia.co.mz", host: "b.erp.mozeconomia.co.mz", label: "b" }];
const labels = (items) => items.filter((i) => i.label).map((i) => i.label);

test("menu: one company has no list and no remove", () => {
	const t = gestaoMenuTemplate({ tenants: one, activeOrigin: one[0].origin, switchItem: null, update: null, act });
	assert.deepEqual(labels(t), ["Empresa", "Editar", "Ver", "Ajuda"]);
	const empresa = labels(t[0].submenu);
	assert.ok(empresa.includes("Adicionar empresa…"));
	assert.ok(!empresa.includes("Remover esta empresa…"));
	assert.ok(!empresa.includes(one[0].host));
});

test("menu: several companies are a radio list with the active one checked", () => {
	const t = gestaoMenuTemplate({ tenants: two, activeOrigin: two[1].origin, switchItem: null, update: null, act });
	const radios = t[0].submenu.filter((i) => i.type === "radio");
	assert.deepEqual(radios.map((r) => [r.label, r.checked]), [
		[two[0].host, false],
		[two[1].host, true],
	]);
	assert.ok(labels(t[0].submenu).includes("Remover esta empresa…"));
});

test("menu: switch item and a ready update", () => {
	const t = gestaoMenuTemplate({
		tenants: one,
		activeOrigin: one[0].origin,
		switchItem: "open-pos",
		update: { status: "ready", version: "0.1.1" },
		act,
	});
	assert.deepEqual(labels(t), ["Empresa", "Editar", "Ver", "Abrir Caixa", "Ajuda •"]);
	assert.equal(t[3].click(), "openPos");
	assert.equal(t.at(-1).submenu[0].label, "Reiniciar para actualizar (0.1.1)");
	const back = gestaoMenuTemplate({ tenants: one, activeOrigin: one[0].origin, switchItem: "back-to-desk", update: null, act });
	assert.equal(back[3].label, "Voltar à Gestão");
});

// ---- downloads -----------------------------------------------------------------------

test("downloads never overwrite: name (1).ext, name (2).ext", () => {
	const dir = join("/home", "u", "Downloads");
	const taken = new Set([join(dir, "fatura.pdf"), join(dir, "fatura (1).pdf")]);
	assert.equal(uniqueDownloadPath(dir, "fatura.pdf", (p) => taken.has(p)), join(dir, "fatura (2).pdf"));
	assert.equal(uniqueDownloadPath(dir, "novo.xlsx", (p) => taken.has(p)), join(dir, "novo.xlsx"));
	assert.equal(uniqueDownloadPath(dir, "", () => false), join(dir, "transferencia"));
	assert.equal(uniqueDownloadPath(dir, "../../x:y.csv", () => false), join(dir, "x_y.csv"));
});

// ---- updates -------------------------------------------------------------------------

function fakeUpdater() {
	const u = new EventEmitter();
	u.checks = 0;
	u.installs = [];
	u.checkForUpdates = async () => {
		u.checks++;
		return null;
	};
	u.quitAndInstall = (...args) => u.installs.push(args);
	return u;
}

function fakeTimers() {
	const t = { timeouts: [], intervals: [] };
	t.setTimeout = (fn, ms) => t.timeouts.push({ fn, ms });
	t.setInterval = (fn, ms) => t.intervals.push({ fn, ms });
	t.clearTimeout = () => {};
	t.clearInterval = () => {};
	return t;
}

test("updater: downloads by itself and installs on quit", () => {
	const au = fakeUpdater();
	createUpdater({ autoUpdater: au });
	assert.equal(au.autoDownload, true);
	assert.equal(au.autoInstallOnAppQuit, true);
	assert.equal(au.allowDowngrade, false);
});

test("updater: first check after the POS starts, then every 4 hours", () => {
	const au = fakeUpdater();
	const timers = fakeTimers();
	createUpdater({ autoUpdater: au, timers }).start();
	assert.equal(timers.timeouts[0].ms, FIRST_CHECK_MS);
	assert.equal(timers.intervals[0].ms, CHECK_EVERY_MS);
	assert.equal(CHECK_EVERY_MS, 4 * 60 * 60 * 1000);
});

test("updater: ready state survives a later failed check, and installNow restarts silently", async () => {
	const au = fakeUpdater();
	const seen = [];
	const up = createUpdater({ autoUpdater: au, onChange: (s) => seen.push(s.status) });

	assert.equal(up.installNow(), false); // nothing ready yet
	au.emit("checking-for-update");
	au.emit("update-available", { version: "0.1.1" });
	au.emit("update-downloaded", { version: "0.1.1" });
	au.emit("error", new Error("offline"));
	au.emit("update-not-available");
	assert.deepEqual(up.state(), { status: "ready", version: "0.1.1", percent: 100 });
	assert.deepEqual(seen, ["checking", "downloading", "ready"]);

	await up.check();
	assert.equal(au.checks, 0, "no new check once an update is waiting");
	assert.equal(up.installNow(), true);
	assert.deepEqual(au.installs, [[true, true]]);
});

test("updater: a failed check never throws", async () => {
	const au = fakeUpdater();
	au.checkForUpdates = async () => {
		au.emit("error", new Error("ENOTFOUND"));
		throw new Error("ENOTFOUND");
	};
	const up = createUpdater({ autoUpdater: au });
	assert.equal((await up.check()).status, "error");
});

// ---- local pages ---------------------------------------------------------------------

test("local page check: decoded, case-blind on Windows, no escapes", () => {
	const prefix = "file:///C:/Users/Ana/AppData/Local/Programs/MozEconomia%20Cloud/resources/app.asar/src/renderer/";
	const page = `${prefix}admin.html`;
	assert.ok(isLocalPageUrl(page, prefix, "win32"));
	assert.ok(isLocalPageUrl(page.replace("file:///C:", "file:///c:"), prefix, "win32"));
	assert.ok(isLocalPageUrl(page.replace("%20", " "), prefix, "win32"));
	assert.ok(isLocalPageUrl(`${prefix}setup.html?mode=add`, prefix, "win32"));
	assert.ok(!isLocalPageUrl(page.replace("file:///C:", "file:///c:"), prefix, "linux"));
	assert.ok(!isLocalPageUrl(`${prefix}../../evil.html`, prefix, "win32"));
	assert.ok(!isLocalPageUrl("https://empresa.erp.mozeconomia.co.mz/app", prefix, "win32"));
	assert.ok(!isLocalPageUrl(undefined, prefix, "win32"));
});
