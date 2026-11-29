// Pure rules for downloads (tested).
import { extname, join } from "node:path";

/**
 * A path in dir that does not exist yet: "fatura.pdf", then "fatura (1).pdf", "fatura (2).pdf", …
 * @param {string} dir
 * @param {string} name  as Chromium suggests it
 * @param {(path: string) => boolean} exists
 */
export function uniqueDownloadPath(dir, name, exists) {
	const last = String(name || "").split(/[\\/]/).pop();
	const safe = last.replace(/[:*?"<>|\u0000-\u001f]/g, "_").replace(/^[.\s]+/, "").trim() || "transferencia";
	const ext = extname(safe);
	const stem = ext ? safe.slice(0, -ext.length) : safe;
	let candidate = join(dir, safe);
	for (let i = 1; exists(candidate) && i < 1000; i++) candidate = join(dir, `${stem} (${i})${ext}`);
	return candidate;
}
