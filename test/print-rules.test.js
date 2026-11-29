import { test } from "node:test";
import assert from "node:assert/strict";
import { cssPxToMicrons, mmToCssPx, validatePrintJob, withBase } from "../src/main/print-rules.js";

test("paper maths: 96 CSS px per inch", () => {
	assert.equal(mmToCssPx(80), 302, "80 mm paper = 302 px, as QZ Tray laid it out");
	assert.equal(mmToCssPx(72), 272);
	assert.equal(cssPxToMicrons(96), 25400, "one inch of content = 25.4 mm of paper");
	assert.equal(cssPxToMicrons(0), 353, "never below Chromium's minimum page");
});

test("print jobs are checked before they reach a printer", () => {
	assert.equal(validatePrintJob("", "EPSON").ok, false);
	assert.match(validatePrintJob("<p>x</p>", "").error, /impressora/i);
	assert.equal(validatePrintJob("<p>x</p>", "x".repeat(300)).ok, false);
	assert.equal(validatePrintJob("x".repeat(6 * 1024 * 1024), "EPSON").ok, false, "5 MB cap");

	const ok = validatePrintJob("<p>x</p>", " EPSON TM-T20 ", { widthMm: "72", orientation: "landscape" });
	assert.deepEqual(ok.job, { html: "<p>x</p>", printer: "EPSON TM-T20", widthMm: 72, landscape: true });
	assert.equal(validatePrintJob("<p>x</p>", "P", { widthMm: 500 }).job.widthMm, 120, "clamped");
	assert.equal(validatePrintJob("<p>x</p>", "P", { widthMm: "abc" }).job.widthMm, 80, "default 80 mm");
	assert.equal(validatePrintJob("<p>x</p>", "P").job.landscape, false);
});

test("relative images resolve on the tenant site", () => {
	const O = "https://loja.erp.mozeconomia.co.mz";
	assert.equal(withBase("<html><head><meta charset=utf-8></head></html>", O),
		`<html><head><base href="${O}/"><meta charset=utf-8></head></html>`);
	assert.equal(withBase("<div>x</div>", O), `<base href="${O}/"><div>x</div>`);
	assert.equal(withBase('<head><base href="/x/"></head>', O), '<head><base href="/x/"></head>', "an existing base wins");
});
