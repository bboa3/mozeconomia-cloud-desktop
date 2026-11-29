// Gestão menu bar as a plain template (no Electron import, so tests can read it).

/**
 * @param {{
 *   tenants: {origin: string, host: string, label: string}[], activeOrigin: string,
 *   switchItem: "open-pos" | "back-to-desk" | null,
 *   update: {status: string, version: string|null} | null,
 *   act: Record<string, (arg?: any) => void>,
 * }} s
 */
export function gestaoMenuTemplate({ tenants, activeOrigin, switchItem, update, act }) {
	const many = tenants.length > 1;
	const empresa = [
		...(many
			? [
					...tenants.map((t) => ({
						label: t.host,
						type: "radio",
						checked: t.origin === activeOrigin,
						click: () => t.origin !== activeOrigin && act.switchTenant(t.origin),
					})),
					{ type: "separator" },
				]
			: []),
		{ label: "Adicionar empresa…", click: act.addTenant },
		...(many ? [{ label: "Remover esta empresa…", click: act.removeTenant }] : []),
		{ type: "separator" },
		{ label: "Recarregar", accelerator: "CmdOrCtrl+R", click: act.reload },
		{ label: "Terminar sessão", click: act.logout },
		{ type: "separator" },
		{ label: "Administração…", click: act.admin },
		{ type: "separator" },
		{ label: "Sair", role: "quit" },
	];

	const ready = update?.status === "ready";
	const ajuda = [
		...(ready ? [{ label: `Reiniciar para actualizar (${update.version})`, click: act.installUpdate }] : []),
		{ label: "Procurar actualizações", click: act.checkUpdates, enabled: !ready },
		{ type: "separator" },
		{ label: "Sobre o MozEconomia Cloud", click: act.about },
	];

	const template = [
		{ label: "Empresa", submenu: empresa },
		{
			label: "Editar",
			submenu: [
				{ label: "Desfazer", role: "undo" },
				{ label: "Refazer", role: "redo" },
				{ type: "separator" },
				{ label: "Cortar", role: "cut" },
				{ label: "Copiar", role: "copy" },
				{ label: "Colar", role: "paste" },
				{ label: "Seleccionar tudo", role: "selectAll" },
			],
		},
		{
			label: "Ver",
			submenu: [
				{ label: "Voltar", accelerator: "Alt+Left", registerAccelerator: false, click: act.back },
				{ label: "Avançar", accelerator: "Alt+Right", registerAccelerator: false, click: act.forward },
				{ type: "separator" },
				{ label: "Aumentar", accelerator: "CmdOrCtrl+Plus", registerAccelerator: false, click: () => act.zoom(1) },
				{ label: "Diminuir", accelerator: "CmdOrCtrl+-", registerAccelerator: false, click: () => act.zoom(-1) },
				{ label: "Tamanho normal", accelerator: "CmdOrCtrl+0", registerAccelerator: false, click: () => act.zoom(0) },
				{ type: "separator" },
				{ label: "Ecrã inteiro", role: "togglefullscreen" },
			],
		},
	];
	// A plain item in the bar (Windows shows it like a menu title and runs it on click).
	if (switchItem === "open-pos") template.push({ label: "Abrir Caixa", click: act.openPos });
	if (switchItem === "back-to-desk") template.push({ label: "Voltar à Gestão", click: act.backToDesk });
	template.push({ label: ready ? "Ajuda •" : "Ajuda", submenu: ajuda });
	return template;
}
