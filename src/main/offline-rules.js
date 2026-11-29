// Pure rules for the Caixa offline cache (no Electron imports, so `node --test` covers them).
//
// pos_next's service worker is scoped to /assets/pos_next/pos/, so it never controls the /pos page:
// with no internet a fresh start of /pos fails, even in Chrome. The app keeps its own copy of
// the /pos page and of the files it loads, and serves them only when the network fails.

import { createHash } from "node:crypto";

/**
 * What the offline cache does with a request from the Caixa window.
 *   "page"  → GET of the /pos page itself (any /pos/… route serves the same HTML)
 *   "asset" → GET of a static file under /assets/ (JS, CSS, fonts, icons, workers)
 *   "image" → GET under /files/ (product images; kept only when the answer is an image)
 *   "pass"  → everything else (API calls, login, uploads, other sites): untouched
 */
export function classifyRequest({ method, url, origin, accept = "" }) {
	if (method !== "GET") return "pass";
	let u;
	try {
		u = new URL(url);
	} catch {
		return "pass";
	}
	if (u.origin !== origin) return "pass";
	const p = u.pathname;
	if ((p === "/pos" || p.startsWith("/pos/")) && accept.includes("text/html")) return "page";
	if (p.startsWith("/assets/")) return "asset";
	if (p.startsWith("/files/")) return "image";
	return "pass";
}

/** File name for a cached URL: path + query, so `?v=` cache busters stay distinct. */
export function cacheKey(url) {
	const u = new URL(url);
	return createHash("sha1").update(u.pathname + u.search).digest("hex");
}

/**
 * The /assets files the page loads straight from its HTML (entry script, modulepreload, CSS).
 * A new copy of the page is only trusted offline once all of these are cached too.
 */
export function assetsInHtml(html, origin) {
	const urls = new Set();
	const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];
	for (const [tag, kind] of String(html).matchAll(/<(script|link)\b[^>]*>/gi)) {
		// Only what the page needs to run: icons and the manifest are never fetched by the window.
		let ref;
		if (kind.toLowerCase() === "script") ref = attr(tag, "src");
		else if (/^(stylesheet|modulepreload)$/i.test(attr(tag, "rel") || "")) ref = attr(tag, "href");
		if (!ref) continue;
		let u;
		try {
			u = new URL(ref, `${origin}/`);
		} catch {
			continue;
		}
		if (u.origin === origin && u.pathname.startsWith("/assets/")) urls.add(u.origin + u.pathname + u.search);
	}
	return [...urls];
}

/** Server answers that mean "the site is not really there" (proxy up, bench down). */
export function isServerDown(status) {
	return status === 502 || status === 503 || status === 504;
}

/** Response headers worth replaying from the cache (the body is stored already decoded). */
export function replayHeaders(contentType) {
	return {
		"content-type": contentType || "application/octet-stream",
		"cache-control": "no-store",
		"x-mz-offline": "1",
	};
}
