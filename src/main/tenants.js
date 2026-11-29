// Check that an address really is a MozEconomia Cloud (Frappe) site before saving it.
import { normalizeTenantInput } from "./policy.js";

export const PING_TIMEOUT_MS = 8000;

/**
 * @param {string} input what the technician typed
 * @param {{fetchImpl: typeof fetch, allowDev?: boolean, timeoutMs?: number}} opts
 * @returns {Promise<{ok: true, origin: string, host: string} | {ok: false, error: string}>}
 */
export async function validateTenant(input, { fetchImpl, allowDev = false, timeoutMs = PING_TIMEOUT_MS }) {
	const parsed = normalizeTenantInput(input, { allowDev });
	if (!parsed.ok) return parsed;

	let res;
	try {
		res = await fetchImpl(`${parsed.origin}/api/method/ping`, {
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(timeoutMs),
			redirect: "error",
		});
	} catch (err) {
		if (err?.name === "TimeoutError") {
			return { ok: false, error: "O servidor não respondeu. Verifique a ligação à internet." };
		}
		return { ok: false, error: "Endereço não encontrado ou sem ligação à internet." };
	}

	if (!res.ok) return { ok: false, error: "Este endereço não é uma empresa MozEconomia Cloud." };

	try {
		const body = await res.json();
		if (body?.message !== "pong") throw new Error("not frappe");
	} catch {
		return { ok: false, error: "Este endereço não é uma empresa MozEconomia Cloud." };
	}
	return parsed;
}
