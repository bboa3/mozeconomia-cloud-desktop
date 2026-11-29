// Preload for the app's own local pages (setup, admin). The main process also
// rejects these channels from any page that is not a bundled file:// page.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld(
	"mzLocal",
	Object.freeze({
		info: () => ipcRenderer.invoke("mz:info"),
		validateTenant: (address) => ipcRenderer.invoke("mz:validate-tenant", String(address ?? "")),
		saveSetup: (payload) =>
			ipcRenderer.invoke("mz:save-setup", {
				address: String(payload?.address ?? ""),
				pcRole: String(payload?.pcRole ?? ""),
				autostart: Boolean(payload?.autostart),
			}),
		adminAction: (action) => ipcRenderer.invoke("mz:admin-action", String(action ?? "")),
		closeWindow: () => ipcRenderer.invoke("mz:close-window"),
		/** Update state pushed by the main process while the admin panel is open. */
		onUpdate: (fn) => {
			if (typeof fn === "function") ipcRenderer.on("mz:update", (_e, u) => fn(u));
		},
	}),
);
