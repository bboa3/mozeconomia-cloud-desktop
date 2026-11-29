import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSettingsStore, upsertTenant } from "../src/main/settings.js";
import { validateTenant } from "../src/main/tenants.js";

test("settings store persists atomically with private permissions", () => {
	const dir = mkdtempSync(join(tmpdir(), "mz-settings-"));
	try {
		const a = createSettingsStore(dir);
		assert.equal(a.isConfigured(), false);
		a.update({ pcRole: "caixa", activeOrigin: "https://x.co.mz", pinHash: "scrypt$a$b", tenants: [{ origin: "https://x.co.mz", host: "x.co.mz", label: "x" }] });
		const b = createSettingsStore(dir);
		assert.equal(b.isConfigured(), true);
		assert.equal(b.activeTenant().host, "x.co.mz");
		assert.equal(JSON.parse(readFileSync(b.file, "utf8")).pcRole, "caixa");
		assert.equal("pinHash" in b.get(), false, "the old admin PIN is dropped on load");
		if (process.platform !== "win32") assert.equal(statSync(b.file).mode & 0o777, 0o600);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Caixa keeps one tenant; Gestão keeps a most-recent-first list", () => {
	const a = { origin: "https://a.co.mz", host: "a.co.mz" };
	const b = { origin: "https://b.co.mz", host: "b.co.mz" };
	let list = upsertTenant([], a, { now: 1 });
	list = upsertTenant(list, b, { now: 2 });
	assert.deepEqual(list.map((t) => t.host), ["b.co.mz", "a.co.mz"]);
	list = upsertTenant(list, a, { now: 3 });
	assert.deepEqual(list.map((t) => t.host), ["a.co.mz", "b.co.mz"]);
	assert.equal(list[0].addedAt, 1, "keeps first-added date");
	assert.deepEqual(upsertTenant(list, b, { single: true }).map((t) => t.host), ["b.co.mz"]);
});

const respond = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("tenant validation: Frappe ping, not-Frappe, unreachable, timeout", async () => {
	assert.deepEqual(await validateTenant("empresa", { fetchImpl: respond(200, { message: "pong" }) }), {
		ok: true,
		origin: "https://empresa.erp.mozeconomia.co.mz",
		host: "empresa.erp.mozeconomia.co.mz",
	});
	assert.equal((await validateTenant("empresa", { fetchImpl: respond(200, { hello: 1 }) })).ok, false);
	assert.equal((await validateTenant("empresa", { fetchImpl: respond(404, {}) })).ok, false);
	const offline = await validateTenant("empresa", { fetchImpl: async () => { throw new TypeError("fetch failed"); } });
	assert.match(offline.error, /sem ligação/);
	const slow = await validateTenant("empresa", {
		timeoutMs: 20,
		// AbortSignal.timeout's timer is unref'd; keep the loop alive until it fires.
		fetchImpl: (_u, init) =>
			new Promise((_r, reject) => {
				const keepAlive = setTimeout(() => {}, 1000);
				init.signal.addEventListener("abort", () => {
					clearTimeout(keepAlive);
					reject(init.signal.reason);
				});
			}),
	});
	assert.match(slow.error, /não respondeu/);
	assert.equal((await validateTenant("em presa", { fetchImpl: respond(200, { message: "pong" }) })).ok, false);
});
