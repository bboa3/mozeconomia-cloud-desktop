"use strict";

// Setup wizard: 1 Endereço → 2 Este computador. One question per step.

const $ = (id) => document.getElementById(id);
const form = $("form");
const address = $("address");
const nextBtn = $("next");
const backBtn = $("back");

// Gestão ▸ Empresa ▸ Adicionar empresa…: the address step only; the PC keeps its role.
const ADD = new URLSearchParams(location.search).get("mode") === "add";
const LAST = ADD ? 1 : 2;
let info = null;
let step = 1;
let reached = 1;
let busy = false;
/** Last successful address check: {input, host, origin}. */
let verified = null;
let checkSeq = 0;
let debounce = 0;

// ---------- helpers ----------

function setError(n, text) {
	$(`err-${n}`).textContent = text || "";
}

function selectedRole() {
	return form.querySelector('input[name="pcRole"]:checked')?.value || "";
}

function shortHost(host) {
	const sfx = `.${info.cloudDomain}`;
	return host.endsWith(sfx) ? host.slice(0, -sfx.length) : host;
}

function looksFull(v) {
	return v.includes(".") || v.includes(":") || v.includes("/");
}

function updateSuffix() {
	const sfx = $("suffix");
	sfx.textContent = `.${info.cloudDomain}`;
	sfx.hidden = looksFull(address.value.trim());
}

function finishLabel() {
	if (ADD) return "Adicionar empresa";
	if (info.configured) return "Guardar";
	return selectedRole() === "gestao" ? "Concluir e abrir a gestão" : "Concluir e abrir o caixa";
}

// ---------- step navigation ----------

function render() {
	for (const s of document.querySelectorAll(".step")) s.hidden = Number(s.dataset.step) !== step;
	for (const li of document.querySelectorAll(".steps li")) {
		const n = Number(li.dataset.step);
		li.classList.toggle("now", n === step);
		li.classList.toggle("done", n !== step && n <= reached);
	}
	backBtn.hidden = step === 1;
	nextBtn.textContent = step === LAST ? finishLabel() : "Continuar";
	nextBtn.disabled = busy;

	if (step === 1) address.focus();
	if (step === 2) (form.querySelector('input[name="pcRole"]:checked') || form.querySelector('input[name="pcRole"]')).focus();
}

function go(n) {
	step = Math.max(1, Math.min(LAST, n));
	reached = Math.max(reached, step);
	render();
}

// ---------- step 1: address ----------

function showFound(res) {
	$("found-host").textContent = res.host;
	$("found-meta").textContent = res.origin.startsWith("https:")
		? "Ligação segura"
		: "Ligação local (desenvolvimento)";
	$("found").hidden = false;
	$("addr").classList.remove("bad");
	$("sum-1").textContent = shortHost(res.host);
}

function clearFound() {
	$("found").hidden = true;
	$("checking").hidden = true;
	$("addr").classList.remove("bad");
	$("sum-1").textContent = "";
}

/** Check the typed address once. Returns true when it is a MozEconomia Cloud site. */
async function checkAddress() {
	const v = address.value.trim();
	if (!v) return false;
	if (verified?.input === v) return true;

	const seq = ++checkSeq;
	setError(1, "");
	$("found").hidden = true;
	$("checking").hidden = false;
	const res = await window.mzLocal.validateTenant(v);
	if (seq !== checkSeq || address.value.trim() !== v) return false; // typed again meanwhile
	$("checking").hidden = true;

	if (!res.ok) {
		verified = null;
		$("addr").classList.add("bad");
		setError(1, res.error);
		return false;
	}
	verified = { input: v, host: res.host, origin: res.origin };
	showFound(res);
	return true;
}

address.addEventListener("input", () => {
	updateSuffix();
	verified = null;
	checkSeq++;
	clearFound();
	setError(1, "");
	clearTimeout(debounce);
	if (address.value.trim()) debounce = setTimeout(checkAddress, 900);
});

// ---------- step 2: role ----------

form.addEventListener("change", (e) => {
	if (e.target.name !== "pcRole") return;
	const role = selectedRole();
	$("autostart-row").hidden = role !== "caixa";
	$("sum-2").textContent = role === "caixa" ? "Caixa" : "Gestão";
	setError(2, "");
});

// ---------- actions ----------

async function finish() {
	if (!selectedRole()) return setError(2, "Escolha a função deste computador.");
	busy = true;
	nextBtn.disabled = true;
	nextBtn.innerHTML = '<span class="spinner"></span> A ligar…';
	try {
		const res = await window.mzLocal.saveSetup({
			address: address.value,
			pcRole: selectedRole(),
			autostart: $("autostart").checked,
		});
		if (!res.ok) {
			// The address is checked again on save; send the technician back if that is what failed.
			if (/função/.test(res.error || "")) setError(2, res.error);
			else {
				verified = null;
				clearFound();
				go(1);
				setError(1, res.error);
			}
		}
	} catch {
		setError(2, "Não foi possível guardar. Tente outra vez.");
	} finally {
		busy = false;
		render();
	}
}

form.addEventListener("submit", async (e) => {
	e.preventDefault();
	if (busy) return;

	if (step === 1) {
		if (!address.value.trim()) return setError(1, "Escreva o endereço da empresa.");
		clearTimeout(debounce);
		busy = true;
		nextBtn.disabled = true;
		const ok = await checkAddress();
		busy = false;
		if (ok && ADD) return finish();
		if (ok) go(2);
		else render();
		return;
	}
	await finish();
});

backBtn.addEventListener("click", () => go(step - 1));

for (const li of document.querySelectorAll(".steps li")) {
	li.addEventListener("click", () => {
		const n = Number(li.dataset.step);
		if (!busy && li.classList.contains("done")) go(n);
	});
}

// ---------- start ----------

(async function init() {
	info = await window.mzLocal.info();
	updateSuffix();
	$("footer").textContent = `Versão ${info.version}${info.isDev ? " · desenvolvimento" : ""}`;
	$("dev-hint").hidden = !info.isDev;

	if (ADD) {
		$("rail-product").textContent = "Cloud · Adicionar empresa";
		document.title = "MozEconomia Cloud · Adicionar empresa";
		document.querySelector('.steps li[data-step="2"]').hidden = true;
		const radio = form.querySelector(`input[name="pcRole"][value="${info.pcRole}"]`);
		if (radio) radio.checked = true;
	} else if (info.configured) {
		$("rail-product").textContent = "Cloud · Definições";
		if (info.tenant) {
			address.value = shortHost(info.tenant.host);
			updateSuffix();
			checkAddress();
		}
		const radio = form.querySelector(`input[name="pcRole"][value="${info.pcRole}"]`);
		if (radio) {
			radio.checked = true;
			$("sum-2").textContent = info.pcRole === "caixa" ? "Caixa" : "Gestão";
		}
		$("autostart").checked = Boolean(info.autostart);
		$("autostart-row").hidden = info.pcRole !== "caixa";
		reached = LAST;
	}
	render();
})();
