// Pure rules for silent printing (no Electron imports, so `node --test` covers them).

export const MIN_WIDTH_MM = 40;
export const MAX_WIDTH_MM = 120;
export const DEFAULT_WIDTH_MM = 80;
export const MAX_HTML_BYTES = 5 * 1024 * 1024;
const CSS_PX_PER_INCH = 96;
const MICRONS_PER_INCH = 25400;
// Chromium refuses pages under 352 µm (1 pt); a receipt is never that short, but stay valid.
const MIN_PAGE_MICRONS = 353;

/** CSS pixels across a paper width (the hidden window is laid out at this width). */
export function mmToCssPx(mm) {
	return Math.round((mm * CSS_PX_PER_INCH) / 25.4);
}

/** Page height for webContents.print, from the rendered content height in CSS pixels. */
export function cssPxToMicrons(px) {
	return Math.max(MIN_PAGE_MICRONS, Math.ceil((px * MICRONS_PER_INCH) / CSS_PX_PER_INCH));
}

/**
 * Check what the page sent before it reaches a printer.
 * @returns {{ok: true, job: {html: string, printer: string, widthMm: number, landscape: boolean}} | {ok: false, error: string}}
 */
export function validatePrintJob(html, printerName, options = {}) {
	if (typeof html !== "string" || !html.trim()) return { ok: false, error: "Nada para imprimir." };
	if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) return { ok: false, error: "Documento grande demais para imprimir." };
	if (typeof printerName !== "string" || !printerName.trim() || printerName.length > 256) {
		return { ok: false, error: "Escolha a impressora nas Configurações do POS." };
	}
	const width = Number(options?.widthMm);
	const widthMm = Number.isFinite(width) ? Math.min(MAX_WIDTH_MM, Math.max(MIN_WIDTH_MM, Math.round(width))) : DEFAULT_WIDTH_MM;
	return {
		ok: true,
		job: { html, printer: printerName.trim(), widthMm, landscape: options?.orientation === "landscape" },
	};
}

/**
 * Put a <base> in the document so relative images (logos under /files/…) resolve on the tenant site,
 * even though the page is loaded from a local temp file.
 */
export function withBase(html, origin) {
	if (/<base\s/i.test(html)) return html;
	const tag = `<base href="${origin}/">`;
	const head = html.search(/<head[^>]*>/i);
	if (head >= 0) {
		const end = html.indexOf(">", head) + 1;
		return html.slice(0, end) + tag + html.slice(end);
	}
	return tag + html;
}
