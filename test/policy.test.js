import { test } from "node:test";
import assert from "node:assert/strict";
import { decideNavigation, isOfflineError, normalizeTenantInput, startUrl } from "../src/main/policy.js";

const T = "https://empresa.erp.mozeconomia.co.mz";

test("slug expands to the cloud domain", () => {
	assert.deepEqual(normalizeTenantInput("Empresa "), {
		ok: true,
		origin: T,
		host: "empresa.erp.mozeconomia.co.mz",
	});
});

test("full host, URL with path, and partner domains are accepted", () => {
	assert.equal(normalizeTenantInput("empresa.erp.mozeconomia.co.mz").origin, T);
	assert.equal(normalizeTenantInput("https://empresa.erp.mozeconomia.co.mz/app/home").origin, T);
	assert.equal(normalizeTenantInput("erp.parceiro.co.mz").origin, "https://erp.parceiro.co.mz");
});

test("bad input is rejected with a Portuguese message", () => {
	for (const bad of ["", "   ", "em presa", "-x", "http://empresa.erp.mozeconomia.co.mz", "ftp://x.co.mz", "https://u:p@x.co.mz", "a..b"]) {
		const r = normalizeTenantInput(bad);
		assert.equal(r.ok, false, bad);
		assert.ok(r.error.length > 0);
	}
});

test("dev hosts need allowDev", () => {
	assert.equal(normalizeTenantInput("http://erp.local:8000").ok, false);
	assert.equal(normalizeTenantInput("localhost:8000").ok, false);
	assert.equal(normalizeTenantInput("erp.local:8000").ok, false);
	// Without a scheme, dev hosts default to http (dev builds only).
	assert.equal(normalizeTenantInput("erp.local:8000", { allowDev: true }).origin, "http://erp.local:8000");
	assert.equal(normalizeTenantInput("localhost:8000", { allowDev: true }).origin, "http://localhost:8000");
	assert.equal(normalizeTenantInput("empresa", { allowDev: true }).origin, T);
	assert.deepEqual(normalizeTenantInput("http://erp.local:8000", { allowDev: true }), {
		ok: true,
		origin: "http://erp.local:8000",
		host: "erp.local:8000",
	});
});

test("Caixa: POS paths allowed, Desk redirected to /pos", () => {
	const nav = (path) => decideNavigation({ pcRole: "caixa", tenantOrigin: T, url: T + path });
	for (const ok of ["/pos", "/pos/account/login", "/pos?x=1", "/login", "/printview?doctype=Sales%20Invoice", "/api/method/logout", "/assets/x.js", "/files/a.png", "/private/files/b.pdf", "/update-password?key=1"]) {
		assert.deepEqual(nav(ok), { action: "allow" }, ok);
	}
	for (const redirected of ["/app", "/app/sales-invoice", "/desk", "/me", "/", "/possible", "/apps"]) {
		assert.deepEqual(nav(redirected), { action: "redirect", url: `${T}/pos` }, redirected);
	}
});

test("Gestão: every tenant path allowed", () => {
	for (const p of ["/app", "/app/sales-invoice/new", "/pos", "/me", "/"]) {
		assert.deepEqual(decideNavigation({ pcRole: "gestao", tenantOrigin: T, url: T + p }), { action: "allow" });
	}
});

test("foreign origins open outside; odd schemes are blocked", () => {
	for (const role of ["caixa", "gestao"]) {
		const d = (url) => decideNavigation({ pcRole: role, tenantOrigin: T, url });
		assert.deepEqual(d("https://mozeconomia.co.mz/ajuda"), { action: "external", url: "https://mozeconomia.co.mz/ajuda" });
		assert.equal(d("mailto:apoio@mozeconomia.co.mz").action, "external");
		assert.equal(d("http://evil.example").action, "block");
		assert.equal(d("file:///C:/Windows/win.ini").action, "block");
		assert.equal(d("javascript:alert(1)").action, "block");
		assert.equal(d("https://empresa.erp.mozeconomia.co.mz.evil.com/pos").action, "external");
		assert.equal(d("not a url").action, "block");
		assert.deepEqual(d("about:blank"), { action: "allow" });
	}
});

test("start URL per role", () => {
	assert.equal(startUrl("caixa", T), `${T}/pos`);
	assert.equal(startUrl("gestao", T), `${T}/app`);
});

test("offline error codes", () => {
	assert.equal(isOfflineError(-106), true); // INTERNET_DISCONNECTED
	assert.equal(isOfflineError(-105), true); // NAME_NOT_RESOLVED
	assert.equal(isOfflineError(-3), false); // ABORTED
	assert.equal(isOfflineError(-200), false); // cert error is not "offline"
});
