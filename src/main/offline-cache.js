// Caixa offline cold start: the PC can open the POS with no internet.
//
// The Caixa session's http(s) requests pass through one handler:
//   - the /pos page and the /assets files are fetched from the network as usual, and a copy is kept
//     in userData/offline/<host>/;
//   - when the network fails (or the proxy answers 502/503/504), the kept copy is served instead.
//     The POS then runs from its own IndexedDB data and syncs its outbox when the network is back;
//   - everything else (API, login, uploads) goes straight to the network, untouched.
//
// Login across restarts: Frappe sends user_id / full_name as session cookies (only `sid` has an
// expiry) and sets them again on every online request. After an offline restart they would be gone
// and the POS would show its login screen, so they are kept for as long as `sid` lasts.
//
// Deploy safety: a new copy of the page is kept aside until every file its HTML loads is cached,
// so an offline start right after a server update still finds the previous, complete version.
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assetsInHtml, cacheKey, classifyRequest, isServerDown, replayHeaders } from "./offline-rules.js";

const NETWORK_TIMEOUT_MS = 8000;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const KEEP_DAYS = 45;
const owners = new WeakMap(); // session → the cache that currently handles it
const LOGIN_COOKIES = new Set(["user_id", "full_name", "user_image", "system_user"]);
const FALLBACK_COOKIE_DAYS = 7;

/**
 * @param {Electron.Session} ses   the Caixa tenant partition
 * @param {{origin: string, dir: string, log?: (msg: string) => void}} opts
 * @returns {{detach(): void, servedFromCache(url: string): boolean, hasPage(): Promise<boolean>}}
 */
export function attachOfflineCache(ses, { origin, dir, log = () => {} }) {
	const scheme = new URL(origin).protocol.replace(":", "");
	const store = createStore(dir, origin, log);
	const offlineUrls = new Set(); // page URLs answered from the cache (or that failed with no copy)

	const network = (req) => ses.fetch(req, { bypassCustomProtocolHandlers: true });

	async function networkWithTimeout(req) {
		let timer;
		const timeout = new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS);
		});
		try {
			return await Promise.race([network(req), timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	async function handlePage(req) {
		let res;
		try {
			res = await networkWithTimeout(req);
		} catch (err) {
			return pageFromCache(req.url, err);
		}
		if (isServerDown(res.status)) {
			const cached = await store.readPage();
			if (cached) {
				offlineUrls.add(req.url);
				log(`page ${res.status} → cached copy`);
				return cached;
			}
			return res;
		}
		offlineUrls.delete(req.url);
		const type = res.headers.get("content-type") || "";
		if (res.status !== 200 || !type.includes("text/html")) return res;
		const body = Buffer.from(await res.arrayBuffer());
		store.savePage(body, type).catch((e) => log(`save page failed: ${e.message}`));
		return rebuild(res, body);
	}

	async function pageFromCache(url, err) {
		offlineUrls.add(url);
		const cached = await store.readPage();
		if (cached) {
			log(`page offline (${err.message}) → cached copy`);
			return cached;
		}
		log(`page offline (${err.message}) and no cached copy`);
		return Response.error();
	}

	async function handleFile(req, kind) {
		let res;
		try {
			res = await networkWithTimeout(req);
		} catch (err) {
			return (await store.readFile(req.url)) || Response.error();
		}
		if (isServerDown(res.status)) return (await store.readFile(req.url)) || res;
		const type = res.headers.get("content-type") || "";
		const keep = res.status === 200 && (kind === "asset" || type.startsWith("image/"));
		if (!keep) return res;
		const body = Buffer.from(await res.arrayBuffer());
		if (body.length <= MAX_FILE_BYTES) {
			store.saveFile(req.url, body, type).catch((e) => log(`save file failed: ${e.message}`));
		}
		return rebuild(res, body);
	}

	const owner = Symbol(origin);
	owners.set(ses, owner);
	if (ses.protocol.isProtocolHandled(scheme)) ses.protocol.unhandle(scheme);
	ses.protocol.handle(scheme, (req) => {
		const kind = classifyRequest({ method: req.method, url: req.url, origin, accept: req.headers.get("accept") || "" });
		if (kind === "page") return handlePage(req);
		if (kind === "asset" || kind === "image") return handleFile(req, kind);
		// A network error, not a thrown one: Electron would log a stack trace per offline API call.
		return network(req).catch(() => Response.error());
	});

	store.prune().catch((e) => log(`prune failed: ${e.message}`));
	const releaseCookies = keepLoginCookies(ses, origin, log);

	return {
		detach() {
			releaseCookies();
			// A window being replaced closes after its successor attached: leave the successor alone.
			if (owners.get(ses) !== owner) return;
			owners.delete(ses);
			if (ses.protocol.isProtocolHandled(scheme)) ses.protocol.unhandle(scheme);
		},
		/** True when the last load of this page URL could not reach the network. */
		servedFromCache: (url) => offlineUrls.has(url),
		hasPage: () => store.hasPage(),
	};
}

/** Give Frappe's login cookies the expiry of `sid`, so an offline restart still knows the user. */
function keepLoginCookies(ses, origin, log) {
	const host = new URL(origin).hostname;
	const onChanged = async (_event, cookie, _cause, removed) => {
		if (removed || !cookie.session || !LOGIN_COOKIES.has(cookie.name)) return;
		if (cookie.domain.replace(/^\./, "") !== host) return;
		try {
			const [sid] = await ses.cookies.get({ url: origin, name: "sid" });
			const expirationDate =
				sid && !sid.session ? sid.expirationDate : Date.now() / 1000 + FALLBACK_COOKIE_DAYS * 86400;
			await ses.cookies.set({
				url: origin,
				name: cookie.name,
				value: cookie.value,
				path: cookie.path || "/",
				secure: cookie.secure,
				httpOnly: cookie.httpOnly,
				sameSite: cookie.sameSite,
				expirationDate,
			});
		} catch (e) {
			log(`keep cookie ${cookie.name} failed: ${e.message}`);
		}
	};
	ses.cookies.on("changed", onChanged);
	return () => ses.cookies.off("changed", onChanged);
}

/** Same status and headers, with the body we already read (net.fetch hands it over decoded). */
function rebuild(res, body) {
	const headers = new Headers(res.headers);
	headers.delete("content-encoding");
	headers.delete("content-length");
	headers.delete("transfer-encoding");
	return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

// ---- disk store -------------------------------------------------------------------------------

export function createStore(dir, origin, log = () => {}) {
	const filesDir = join(dir, "files");
	const pageFile = join(dir, "page.html");
	const pageMeta = join(dir, "page.json");
	const nextFile = join(dir, "page.next.html");
	const nextMeta = join(dir, "page.next.json");
	let pending = null; // {required: string[]} for page.next.html
	const ready = mkdir(filesDir, { recursive: true });

	async function atomicWrite(file, data) {
		await ready;
		const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
		await writeFile(tmp, data);
		await rename(tmp, file);
	}

	const exists = (file) =>
		stat(file).then(
			() => true,
			() => false,
		);

	async function promoteIfComplete() {
		const candidate = pending;
		if (!candidate) return;
		for (const url of candidate.required) {
			if (!(await exists(join(filesDir, cacheKey(url))))) return;
		}
		if (pending !== candidate) return; // another check promoted it, or a newer page arrived
		pending = null;
		await rename(nextFile, pageFile);
		await rename(nextMeta, pageMeta);
		log("page copy updated");
	}

	return {
		async hasPage() {
			return exists(pageFile);
		},

		async readPage() {
			try {
				const [body, meta] = await Promise.all([readFile(pageFile), readFile(pageMeta, "utf8")]);
				return new Response(body, { status: 200, headers: replayHeaders(JSON.parse(meta).type) });
			} catch {
				return null;
			}
		},

		async savePage(body, type) {
			const html = body.toString("utf8");
			const required = assetsInHtml(html, origin);
			pending = null; // an older copy waiting for its files is replaced by this one
			await atomicWrite(nextFile, body);
			await atomicWrite(nextMeta, JSON.stringify({ type, required, savedAt: new Date().toISOString() }));
			pending = { required };
			await promoteIfComplete();
		},

		async readFile(url) {
			const file = join(filesDir, cacheKey(url));
			try {
				const [body, meta] = await Promise.all([readFile(file), readFile(`${file}.json`, "utf8")]);
				const now = new Date();
				utimes(file, now, now).catch(() => {});
				return new Response(body, { status: 200, headers: replayHeaders(JSON.parse(meta).type) });
			} catch {
				return null;
			}
		},

		async saveFile(url, body, type) {
			const file = join(filesDir, cacheKey(url));
			const same = await stat(file).then(
				(s) => s.size === body.length,
				() => false,
			);
			if (same) {
				const now = new Date();
				await utimes(file, now, now);
			} else {
				await atomicWrite(`${file}.json`, JSON.stringify({ url, type }));
				await atomicWrite(file, body);
			}
			await promoteIfComplete();
		},

		/** Drop files not used for KEEP_DAYS, except those the kept page needs. */
		async prune() {
			await ready;
			let keep = new Set();
			try {
				const meta = JSON.parse(await readFile(pageMeta, "utf8"));
				keep = new Set((meta.required || []).map(cacheKey));
			} catch {
				/* no page yet */
			}
			const cutoff = Date.now() - KEEP_DAYS * 86400_000;
			for (const name of await readdir(filesDir)) {
				if (name.endsWith(".json") || name.endsWith(".tmp")) continue;
				if (keep.has(name)) continue;
				const file = join(filesDir, name);
				const s = await stat(file).catch(() => null);
				if (s && s.mtimeMs < cutoff) {
					await unlink(file).catch(() => {});
					await unlink(`${file}.json`).catch(() => {});
				}
			}
		},
	};
}
