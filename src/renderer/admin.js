"use strict";

// Admin panel: opened with Ctrl+Shift+F12 (or the Gestão menu). No local PIN: access to company data
// is controlled by each user's login and roles on the server.

const $ = (id) => document.getElementById(id);
let busy = false;

let version = "";

function renderUpdate(u) {
	const ready = u?.status === "ready";
	$("install-update").hidden = !ready;
	if (ready) $("update-title").textContent = `Instalar a versão ${u.version}`;
	const note = u?.status === "downloading" ? ` · a transferir ${u.version}` : "";
	$("footer").textContent = `MozEconomia Cloud ${version}${note}`;
}

function renderAutostart(on) {
	$("autostart-state").textContent = on ? "Sim" : "Não";
}

$("actions").addEventListener("click", async (e) => {
	const action = e.target.closest("[data-action]")?.dataset.action;
	if (!action || busy) return;
	busy = true;
	const res = await window.mzLocal.adminAction(action);
	busy = false;
	if (action === "toggle-autostart" && res.ok) renderAutostart(res.autostart);
});

$("done").addEventListener("click", () => window.mzLocal.closeWindow());
document.addEventListener("keydown", (e) => {
	if (e.key === "Escape") window.mzLocal.closeWindow();
});

(async function init() {
	const info = await window.mzLocal.info();
	const caixa = info.pcRole === "caixa";
	$("where").textContent = `${caixa ? "Caixa" : "Gestão"} · ${info.tenant?.host || ""}`;
	$("exit-kiosk").hidden = !caixa || !info.kiosk;
	$("enter-kiosk").hidden = !caixa || info.kiosk;
	$("autostart").hidden = !caixa;
	renderAutostart(info.autostart);
	version = info.version;
	renderUpdate(info.update);
	window.mzLocal.onUpdate?.(renderUpdate);
})();
