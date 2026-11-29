"use strict";

// The tenant window shows this page when the site cannot be reached.
// Navigating back is policed by the main process (only the tenant origin is allowed).
const RETRY_SECONDS = 15;
const target = new URLSearchParams(location.search).get("retry") || "";
const valid = /^https?:\/\//.test(target);
let left = RETRY_SECONDS;

function go() {
	if (valid) location.href = target;
}

function tick() {
	left -= 1;
	if (left <= 0) return go();
	document.getElementById("countdown").textContent = `Nova tentativa em ${left} s`;
}

document.getElementById("retry").addEventListener("click", go);
window.addEventListener("online", go);
if (valid) setInterval(tick, 1000);
