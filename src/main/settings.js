// Settings persisted as one JSON file in the app's userData folder.
// Written atomically (temp file + rename) so a power cut never leaves half a file.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DEFAULTS = Object.freeze({
	version: 1,
	pcRole: null, // "caixa" | "gestao"
	tenants: [], // [{origin, host, label, addedAt, lastOpened}]
	activeOrigin: null,
	autostart: false,
	zoom: 1, // tenant window zoom factor on this PC
});

export function createSettingsStore(dir) {
	const file = join(dir, "settings.json");
	let data = load();

	function load() {
		try {
			const { pinHash, pinState, ...parsed } = JSON.parse(readFileSync(file, "utf8")); // drop the old admin PIN
			return { ...structuredClone(DEFAULTS), ...parsed };
		} catch {
			return structuredClone(DEFAULTS);
		}
	}

	function save() {
		mkdirSync(dirname(file), { recursive: true });
		const tmp = `${file}.tmp`;
		writeFileSync(tmp, JSON.stringify(data, null, "\t"), { mode: 0o600 });
		renameSync(tmp, file);
	}

	return {
		get: () => structuredClone(data),
		update(patch) {
			data = { ...data, ...patch };
			save();
			return structuredClone(data);
		},
		reset() {
			data = structuredClone(DEFAULTS);
			save();
		},
		isConfigured: () => Boolean(data.pcRole && data.activeOrigin),
		activeTenant: () => data.tenants.find((t) => t.origin === data.activeOrigin) || null,
		file,
	};
}

/** Add or refresh a tenant in the list; Caixa keeps exactly one. */
export function upsertTenant(tenants, tenant, { single = false, now = Date.now() } = {}) {
	const existing = tenants.find((t) => t.origin === tenant.origin);
	const entry = {
		origin: tenant.origin,
		host: tenant.host,
		label: tenant.label || existing?.label || tenant.host.split(".")[0],
		addedAt: existing?.addedAt || now,
		lastOpened: now,
	};
	if (single) return [entry];
	return [entry, ...tenants.filter((t) => t.origin !== tenant.origin)];
}
