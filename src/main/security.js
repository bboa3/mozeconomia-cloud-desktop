// App-wide hardening. Tenant pages are remote content: they get no Node, no extra
// permissions, and no way to open arbitrary windows or protocols.
import { app, shell } from "electron";

const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen"]);
const hardened = new WeakSet();

export function hardenApp() {
	app.on("web-contents-created", (_event, contents) => {
		contents.on("will-attach-webview", (e) => e.preventDefault());
	});
}

export function hardenSession(ses) {
	if (hardened.has(ses)) return;
	hardened.add(ses);
	ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
	ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
}

export function openExternalSafe(url) {
	if (/^(https:|mailto:|tel:)/i.test(url)) shell.openExternal(url);
}

/** webPreferences every window shares; callers add preload/partition. */
export function secureWebPreferences(extra = {}) {
	return {
		contextIsolation: true,
		sandbox: true,
		nodeIntegration: false,
		nodeIntegrationInSubFrames: false,
		webSecurity: true,
		allowRunningInsecureContent: false,
		spellcheck: false,
		...extra,
	};
}
