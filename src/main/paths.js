import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const ROOT = join(here, "..", "..");
export const RENDERER_DIR = join(here, "..", "renderer");
export const PRELOAD_DIR = join(here, "..", "preload");
export const RENDERER_URL_PREFIX = pathToFileURL(RENDERER_DIR + "/").href;

/**
 * Is this frame URL one of the app's own pages? Compared decoded and, on Windows, case-blind:
 * the install folder has a space ("MozEconomia Cloud") and drive letters vary in case.
 */
export function isLocalPageUrl(url, prefix = RENDERER_URL_PREFIX, platform = process.platform) {
	if (typeof url !== "string" || !url.startsWith("file:")) return false;
	let a;
	let b;
	try {
		a = decodeURI(url.split(/[?#]/)[0]);
		b = decodeURI(prefix);
	} catch {
		return false;
	}
	if (a.includes("/../") || a.includes("\\..\\")) return false;
	return platform === "win32" ? a.toLowerCase().startsWith(b.toLowerCase()) : a.startsWith(b);
}

export const page = (name) => join(RENDERER_DIR, name);
export const preload = (name) => join(PRELOAD_DIR, name);
// Windows wants the .ico (it carries 16–256 px for every DPI); the PNG elsewhere.
export const icon = join(ROOT, "src", "assets", process.platform === "win32" ? "icon.ico" : "icon.png");
