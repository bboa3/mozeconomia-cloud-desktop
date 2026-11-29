// Automatic updates from https://mozeconomia.co.mz/desktop/ (electron-updater, generic feed;
// the URL is written into the installed app by electron-builder.yml → publish).
//
// Every PC downloads new versions in the background. Then:
//   - Caixa: installs only when the app is closed (never during a shift), or from the admin panel;
//   - Gestão: the menu offers "Reiniciar para actualizar", and installs on close otherwise.
// The autoUpdater is passed in so tests can drive this with a fake.

export const FIRST_CHECK_MS = 30 * 1000; // let the POS start first
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/**
 * @param {{autoUpdater: import("electron-updater").AppUpdater, onChange?: (state: UpdateState) => void,
 *          log?: (msg: string) => void, timers?: {setTimeout: Function, setInterval: Function,
 *          clearTimeout: Function, clearInterval: Function}}} opts
 *
 * @typedef {{status: "idle"|"checking"|"downloading"|"ready"|"latest"|"error", version: string|null, percent: number}} UpdateState
 */
export function createUpdater({ autoUpdater, onChange = () => {}, log = () => {}, timers = globalThis }) {
	/** @type {UpdateState} */
	let state = { status: "idle", version: null, percent: 0 };
	let first = null;
	let every = null;

	autoUpdater.autoDownload = true;
	autoUpdater.autoInstallOnAppQuit = true;
	autoUpdater.allowDowngrade = false;
	autoUpdater.allowPrerelease = false;
	autoUpdater.logger = null; // one line per event below is enough

	const set = (patch) => {
		state = { ...state, ...patch };
		onChange({ ...state });
	};

	autoUpdater.on("checking-for-update", () => {
		if (state.status !== "ready") set({ status: "checking" });
	});
	autoUpdater.on("update-available", (info) => {
		log(`update ${info?.version} available, downloading`);
		set({ status: "downloading", version: info?.version || null, percent: 0 });
	});
	autoUpdater.on("download-progress", (p) => {
		if (state.status === "downloading") state = { ...state, percent: Math.round(p?.percent || 0) };
	});
	autoUpdater.on("update-not-available", () => {
		if (state.status !== "ready") set({ status: "latest" });
	});
	autoUpdater.on("update-downloaded", (info) => {
		log(`update ${info?.version} ready`);
		set({ status: "ready", version: info?.version || state.version, percent: 100 });
	});
	autoUpdater.on("error", (err) => {
		log(`update check failed: ${err?.message || err}`);
		// A failed check (no internet) never hides an update that is already downloaded.
		if (state.status !== "ready") set({ status: "error" });
	});

	/** One check; never throws (the error event reports it). */
	async function check() {
		if (state.status === "ready" || state.status === "downloading") return { ...state };
		try {
			await autoUpdater.checkForUpdates();
		} catch {
			/* reported by the "error" event */
		}
		return { ...state };
	}

	return {
		start() {
			first = timers.setTimeout(check, FIRST_CHECK_MS);
			every = timers.setInterval(check, CHECK_EVERY_MS);
		},
		stop() {
			timers.clearTimeout(first);
			timers.clearInterval(every);
		},
		check,
		state: () => ({ ...state }),
		/** Close, install silently and open the new version. Only when an update is ready. */
		installNow() {
			if (state.status !== "ready") return false;
			autoUpdater.quitAndInstall(true, true);
			return true;
		},
	};
}
