import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachOfflineCache } from "../src/main/offline-cache.js";
import { assetsInHtml, classifyRequest } from "../src/main/offline-rules.js";

const ORIGIN = "https://loja.erp.mozeconomia.co.mz";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const page = (js) =>
	`<!doctype html><html><head><script type="module" crossorigin src="/assets/pos_next/pos/assets/${js}"></script>` +
	`<link rel="manifest" href="/assets/pos_next/pos/manifest.webmanifest"></head><body><div id="app"></div></body></html>`;

/** A fake Electron session: `site` answers like the server; `online = false` makes every fetch throw. */
function fakeSession(site) {
	const ses = {
		online: true,
		handler: null,
		cookies: { on() {}, off() {}, get: async () => [], set: async () => {} },
		protocol: {
			handle: (_scheme, fn) => (ses.handler = fn),
			unhandle: () => (ses.handler = null),
			isProtocolHandled: () => Boolean(ses.handler),
		},
		async fetch(req) {
			if (!ses.online) throw new Error("net::ERR_INTERNET_DISCONNECTED");
			const answer = site[new URL(req.url).pathname];
			if (!answer) return new Response("nope", { status: 404 });
			return new Response(answer.body, { status: answer.status || 200, headers: { "content-type": answer.type } });
		},
	};
	return ses;
}

const get = (ses, path, accept = "*/*") => ses.handler(new Request(`${ORIGIN}${path}`, { headers: { accept } }));
const openPos = (ses) => get(ses, "/pos", "text/html,application/xhtml+xml");

function withDir(fn) {
	return async () => {
		const dir = mkdtempSync(join(tmpdir(), "mz-offline-"));
		try {
			await fn(dir);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

test("requests are sorted into page, assets, images and untouched traffic", () => {
	const c = (url, extra = {}) => classifyRequest({ method: "GET", url, origin: ORIGIN, accept: "text/html", ...extra });
	assert.equal(c(`${ORIGIN}/pos`), "page");
	assert.equal(c(`${ORIGIN}/pos/sale`), "page");
	assert.equal(c(`${ORIGIN}/possible`), "pass");
	assert.equal(c(`${ORIGIN}/pos`, { accept: "application/json" }), "pass", "only a page load, not a fetch");
	assert.equal(c(`${ORIGIN}/assets/pos_next/pos/assets/index-a1.js`), "asset");
	assert.equal(c(`${ORIGIN}/files/coca.png`), "image");
	assert.equal(c(`${ORIGIN}/api/method/ping`), "pass");
	assert.equal(c(`${ORIGIN}/pos`, { method: "POST" }), "pass");
	assert.equal(c("https://fonts.googleapis.com/css"), "pass", "other sites untouched");
});

test("the page's own files are found in its HTML; icons and manifest are not needed", () => {
	const html =
		'<link rel="icon" href="/assets/pos_next/pos/favicon.ico"><script type="module" src="/assets/p/index-a1.js"></script>' +
		'<link rel="stylesheet" crossorigin href="/assets/p/index-b2.css"><link rel="modulepreload" href="/assets/p/vendor.js">' +
		'<link rel="manifest" href="/assets/p/manifest.webmanifest"><script src="https://cdn.example.com/x.js"></script>';
	assert.deepEqual(assetsInHtml(html, ORIGIN), [
		`${ORIGIN}/assets/p/index-a1.js`,
		`${ORIGIN}/assets/p/index-b2.css`,
		`${ORIGIN}/assets/p/vendor.js`,
	]);
});

test(
	"offline start serves the kept POS page and its files; API calls still fail",
	withDir(async (dir) => {
		const site = {
			"/pos": { body: page("index-a1.js"), type: "text/html; charset=utf-8" },
			"/assets/pos_next/pos/assets/index-a1.js": { body: "console.log('v1')", type: "text/javascript" },
		};
		const ses = fakeSession(site);
		const cache = attachOfflineCache(ses, { origin: ORIGIN, dir });

		assert.equal(await (await openPos(ses)).text(), page("index-a1.js"));
		await get(ses, "/assets/pos_next/pos/assets/index-a1.js");
		await sleep(50);
		assert.equal(await cache.hasPage(), true);

		ses.online = false;
		const offlinePage = await openPos(ses);
		assert.equal(offlinePage.status, 200);
		assert.equal(offlinePage.headers.get("x-mz-offline"), "1");
		assert.equal(await offlinePage.text(), page("index-a1.js"));
		assert.equal(cache.servedFromCache(`${ORIGIN}/pos`), true);
		assert.equal(await (await get(ses, "/assets/pos_next/pos/assets/index-a1.js")).text(), "console.log('v1')");
		assert.equal((await get(ses, "/api/method/ping")).type, "error", "the POS sees the API as offline and queues the sale");

		ses.online = true;
		await openPos(ses);
		assert.equal(cache.servedFromCache(`${ORIGIN}/pos`), false);
	}),
);

test(
	"server down behind the proxy (502) also falls back to the kept page",
	withDir(async (dir) => {
		const site = {
			"/pos": { body: page("index-a1.js"), type: "text/html" },
			"/assets/pos_next/pos/assets/index-a1.js": { body: "v1", type: "text/javascript" },
		};
		const ses = fakeSession(site);
		attachOfflineCache(ses, { origin: ORIGIN, dir });
		await openPos(ses);
		await get(ses, "/assets/pos_next/pos/assets/index-a1.js");
		await sleep(50);
		site["/pos"] = { body: "Bad Gateway", status: 502, type: "text/html" };
		assert.equal(await (await openPos(ses)).text(), page("index-a1.js"));
	}),
);

test(
	"after a server update, the new page is kept only once its files are cached",
	withDir(async (dir) => {
		const site = {
			"/pos": { body: page("index-a1.js"), type: "text/html" },
			"/assets/pos_next/pos/assets/index-a1.js": { body: "v1", type: "text/javascript" },
		};
		const ses = fakeSession(site);
		attachOfflineCache(ses, { origin: ORIGIN, dir });
		await openPos(ses);
		await get(ses, "/assets/pos_next/pos/assets/index-a1.js");
		await sleep(50);

		// Deploy: the server now serves v2, the network drops before the new script loads.
		site["/pos"] = { body: page("index-b2.js"), type: "text/html" };
		site["/assets/pos_next/pos/assets/index-b2.js"] = { body: "v2", type: "text/javascript" };
		await openPos(ses);
		await sleep(50);
		ses.online = false;
		assert.equal(await (await openPos(ses)).text(), page("index-a1.js"), "previous complete version");

		// Next online start loads v2 fully: from then on the offline copy is v2.
		ses.online = true;
		await openPos(ses);
		await get(ses, "/assets/pos_next/pos/assets/index-b2.js");
		await sleep(50);
		ses.online = false;
		assert.equal(await (await openPos(ses)).text(), page("index-b2.js"));
	}),
);

test(
	"no kept copy yet: a network error goes back, so the window shows the offline page",
	withDir(async (dir) => {
		const ses = fakeSession({});
		ses.online = false;
		const cache = attachOfflineCache(ses, { origin: ORIGIN, dir });
		assert.equal((await openPos(ses)).type, "error");
		assert.equal(cache.servedFromCache(`${ORIGIN}/pos`), true, "windows.js treats this load as offline");
	}),
);

test(
	"a replaced window detaching late leaves its successor's handler in place",
	withDir(async (dir) => {
		const ses = fakeSession({});
		const first = attachOfflineCache(ses, { origin: ORIGIN, dir });
		attachOfflineCache(ses, { origin: ORIGIN, dir });
		first.detach();
		assert.ok(ses.handler, "second cache still handles the session");
	}),
);

test(
	"Frappe's login cookies get the expiry of sid, so an offline restart still knows the user",
	withDir(async (dir) => {
		const ses = fakeSession({});
		const set = [];
		let listener;
		const sidExpiry = Date.now() / 1000 + 3 * 86400;
		ses.cookies = {
			on: (_e, fn) => (listener = fn),
			off: () => (listener = null),
			get: async ({ name }) => (name === "sid" ? [{ name: "sid", session: false, expirationDate: sidExpiry }] : []),
			set: async (c) => set.push(c),
		};
		const cache = attachOfflineCache(ses, { origin: ORIGIN, dir });
		const host = new URL(ORIGIN).hostname;
		const cookie = (name, extra = {}) => ({ name, value: "Administrator", domain: host, path: "/", session: true, ...extra });

		await listener({}, cookie("user_id"), "explicit", false);
		await listener({}, cookie("user_id"), "expired", true); // logout removes it: never brought back
		await listener({}, cookie("user_id", { session: false }), "explicit", false); // already persistent
		await listener({}, cookie("sid"), "explicit", false); // not ours to touch
		await listener({}, cookie("user_id", { domain: "other.example.com" }), "explicit", false);

		assert.equal(set.length, 1);
		assert.equal(set[0].name, "user_id");
		assert.equal(set[0].expirationDate, sidExpiry);
		cache.detach();
		assert.equal(listener, null, "listener removed with the window");
	}),
);
