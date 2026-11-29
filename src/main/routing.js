// Gestão PCs: where a user lands after login, from the server's launch context (pos_next
// api/desktop.py). Pure rules here (tested); the window wiring is in windows.js.

export const LAUNCH_CONTEXT_PATH = "/api/method/pos_next.api.desktop.get_launch_context";

const NO_POS = Object.freeze({ can_pos: false, can_manage: false });

/** Pages Frappe lands on after login (desk, apps screen, website users). */
export function isLandingPath(pathname) {
	return pathname === "/" || pathname === "/me" || pathname === "/apps" || pathname === "/app" || pathname.startsWith("/app/");
}

export function isPosPath(pathname) {
	return pathname === "/pos" || pathname.startsWith("/pos/");
}

/**
 * Read the server's answer.
 * @returns {{can_pos: boolean, can_manage: boolean} | null}  null = ask again on the next page
 */
export function parseLaunchContext(status, body) {
	if (status === 200) {
		const m = body?.message;
		if (m && typeof m === "object") return { can_pos: Boolean(m.can_pos), can_manage: Boolean(m.can_manage) };
		return null;
	}
	// 417/404: no such method, so the tenant has no pos_next with this endpoint → back office.
	if (status === 404 || status === 417) return NO_POS;
	return null; // 401/403 not logged in yet, 5xx server trouble
}

/**
 * @returns {"pos" | "desk"} where a user who just landed on a desk page should be
 */
export function decideLanding(ctx) {
	return ctx?.can_pos && !ctx?.can_manage ? "pos" : "desk";
}

/**
 * The switch item in the Gestão menu bar.
 * @returns {"open-pos" | "back-to-desk" | null}
 */
export function switchItem(ctx, pathname) {
	if (!ctx?.can_manage) return null;
	if (isPosPath(pathname)) return "back-to-desk";
	return ctx.can_pos ? "open-pos" : null;
}

/** Frappe's user_id cookie (URL-encoded email; "Guest" when logged out). */
export function userFromCookie(value) {
	if (!value) return null;
	let user;
	try {
		user = decodeURIComponent(value);
	} catch {
		user = value;
	}
	return user && user !== "Guest" ? user : null;
}
