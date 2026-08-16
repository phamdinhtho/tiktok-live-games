/**
 * canvas-compat.js
 * Fills in Canvas 2D methods that OBS's bundled CEF may predate.
 *
 * Overlays are not run in the browser you tested them in. OBS embeds its own
 * Chromium, and it lags desktop Chrome by a long way — a streamer on an older
 * OBS build can be several years behind.
 *
 * `ctx.roundRect` landed in Chrome 99 (2022). Where it is missing the call
 * throws, which kills the whole animation frame, not just the rounded corner —
 * so the overlay does not degrade, it goes blank. That failure only appears on
 * the streamer's machine, mid-broadcast, with no console anyone is watching.
 *
 * Load as a classic script before any renderer.
 *
 * @module lib/canvas-compat
 */
(() => {
	const proto = globalThis.CanvasRenderingContext2D?.prototype;
	if (!proto || typeof proto.roundRect === "function") return;

	console.warn("[canvas-compat] roundRect missing — using fallback");

	/**
	 * Minimal roundRect. Supports the forms this project uses: a single radius
	 * number, or an array of up to four corner radii.
	 *
	 * @param {number} x
	 * @param {number} y
	 * @param {number} w
	 * @param {number} h
	 * @param {number|number[]} [radii=0]
	 */
	proto.roundRect = function roundRect(x, y, w, h, radii = 0) {
		const list = Array.isArray(radii) ? radii : [radii];
		const [a = 0, b = a, c = a, d = b] = list.map(Number);

		// Never let a radius exceed half the shorter side, or the arcs cross
		// over and the path folds in on itself.
		const limit = Math.min(Math.abs(w), Math.abs(h)) / 2;
		const tl = Math.min(a, limit);
		const tr = Math.min(b, limit);
		const br = Math.min(c, limit);
		const bl = Math.min(d, limit);

		this.moveTo(x + tl, y);
		this.lineTo(x + w - tr, y);
		this.arcTo(x + w, y, x + w, y + tr, tr);
		this.lineTo(x + w, y + h - br);
		this.arcTo(x + w, y + h, x + w - br, y + h, br);
		this.lineTo(x + bl, y + h);
		this.arcTo(x, y + h, x, y + h - bl, bl);
		this.lineTo(x, y + tl);
		this.arcTo(x, y, x + tl, y, tl);
		this.closePath();
	};
})();
