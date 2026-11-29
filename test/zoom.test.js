import { test } from "node:test";
import assert from "node:assert/strict";
import { clampZoom, nextZoom, ZOOM_MAX, ZOOM_MIN } from "../src/main/zoom.js";

test("zoom steps by 10%, resets to 100% and stays within limits", () => {
	assert.equal(nextZoom(1, 1), 1.1);
	assert.equal(nextZoom(1.1, -1), 1);
	assert.equal(nextZoom(1.3, 0), 1);
	assert.equal(nextZoom(ZOOM_MAX, 1), ZOOM_MAX);
	assert.equal(nextZoom(ZOOM_MIN, -1), ZOOM_MIN);
	assert.equal(nextZoom(0.7, 1), 0.8, "no floating-point drift");
	assert.equal(clampZoom("garbage"), 1, "a corrupt saved value falls back to 100%");
	assert.equal(clampZoom(9), ZOOM_MAX);
});
