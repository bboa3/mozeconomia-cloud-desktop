// Pure zoom maths (no Electron), so it can be unit-tested.
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
const ZOOM_STEP = 0.1;

/** Next zoom factor for a direction (+1, -1, 0 = reset), rounded and clamped. */
export function nextZoom(current, direction) {
	if (direction === 0) return 1;
	const next = Math.round((clampZoom(current) + direction * ZOOM_STEP) * 10) / 10;
	return clampZoom(next);
}

export function clampZoom(value) {
	return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(value) || 1));
}
