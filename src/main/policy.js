// Pure rules: tenant addresses and the navigation policy per PC role.
// No Electron imports, so `node --test` covers all of it.

export const CLOUD_DOMAIN = "erp.mozeconomia.co.mz";

export const PC_ROLES = Object.freeze({ CAIXA: "caixa", GESTAO: "gestao" });

// Paths a Caixa PC may show. Everything else on the tenant origin goes back to /pos.
// Prefix semantics: "/pos" matches "/pos" and "/pos/…", never "/possible".
export const CAIXA_ALLOWED_PATHS = Object.freeze([
	"/pos",
	"/login",
	"/update-password",
	"/printview",
	"/api",
	"/assets",
	"/files",
	"/private/files",
]);

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

/** Hosts that may use plain http, and only in development builds. */
export function isDevHost(hostname) {
	return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".local");
}

/**
 * Turn what the technician typed into a tenant origin.
 *   "empresa"                      → https://empresa.erp.mozeconomia.co.mz
 *   "empresa.erp.mozeconomia.co.mz" → same
 *   "https://erp.parceiro.co.mz/app" → https://erp.parceiro.co.mz
 *   "http://erp.local:8000"         → allowed only when allowDev is true
 * @returns {{ok: true, origin: string, host: string} | {ok: false, error: string}}
 */
export function normalizeTenantInput(input, { allowDev = false } = {}) {
	let raw = String(input ?? "").trim().toLowerCase();
	if (!raw) return { ok: false, error: "Escreva o endereço da empresa." };

	if (!raw.includes(".") && !raw.includes(":") && !raw.includes("/")) {
		if (!SLUG_RE.test(raw)) {
			return { ok: false, error: "Use só letras, números e hífen no endereço." };
		}
		raw = `${raw}.${CLOUD_DOMAIN}`;
	}

	if (!/^[a-z]+:\/\//.test(raw)) {
		// Development benches (erp.local:8000, localhost) serve plain http.
		const bareHost = raw.split(/[/:]/)[0];
		raw = `${allowDev && isDevHost(bareHost) ? "http" : "https"}://${raw}`;
	}

	let url;
	try {
		url = new URL(raw);
	} catch {
		return { ok: false, error: "Endereço inválido." };
	}

	const dev = isDevHost(url.hostname);
	if (url.protocol === "http:") {
		if (!(allowDev && dev)) return { ok: false, error: "O endereço tem de usar https." };
	} else if (url.protocol !== "https:") {
		return { ok: false, error: "Endereço inválido." };
	}
	if (url.username || url.password) return { ok: false, error: "Endereço inválido." };
	if (!dev && !HOST_RE.test(url.hostname)) return { ok: false, error: "Endereço inválido." };
	if (dev && !allowDev) return { ok: false, error: "Endereço inválido." };

	return { ok: true, origin: url.origin, host: url.host };
}

function pathAllowed(pathname, allowed) {
	return allowed.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Decide what to do with a navigation (or popup) inside a tenant window.
 * @param {{pcRole: string, tenantOrigin: string, url: string}} args
 * @returns {{action: "allow"} | {action: "redirect", url: string} | {action: "external", url: string} | {action: "block"}}
 */
export function decideNavigation({ pcRole, tenantOrigin, url }) {
	if (url === "about:blank") return { action: "allow" };

	let target;
	try {
		target = new URL(url);
	} catch {
		return { action: "block" };
	}

	if (target.protocol === "file:") return { action: "block" };

	if (target.origin !== tenantOrigin) {
		if (target.protocol === "https:" || target.protocol === "mailto:" || target.protocol === "tel:") {
			return { action: "external", url: target.href };
		}
		return { action: "block" };
	}

	if (pcRole === PC_ROLES.CAIXA && !pathAllowed(target.pathname, CAIXA_ALLOWED_PATHS)) {
		return { action: "redirect", url: `${tenantOrigin}/pos` };
	}
	return { action: "allow" };
}

/** Start URL of a tenant window for a PC role. */
export function startUrl(pcRole, tenantOrigin) {
	return pcRole === PC_ROLES.CAIXA ? `${tenantOrigin}/pos` : `${tenantOrigin}/app`;
}

// Chromium net error codes that mean "no connection" (not a server error).
const OFFLINE_ERRORS = new Set([-21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -137, -324]);

export function isOfflineError(errorCode) {
	return OFFLINE_ERRORS.has(errorCode);
}
