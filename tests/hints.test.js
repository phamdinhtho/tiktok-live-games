/**
 * hints.test.js
 * Timing of the rotating explainer line.
 *
 * Worth testing even though it only moves pixels: this text is the one thing
 * that tells a viewer the fish are them, and every failure mode here is silent.
 * A line stuck on the first string, or never reaching full opacity, looks like
 * a design choice rather than a bug.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONFIG, hintAt } from "../public/games/aquarium/config.js";

/** holdMs 1000, gapMs 500, fadeMs 100 — small numbers, easy arithmetic. */
const cfg = {
	hints: { enabled: true, holdMs: 1000, gapMs: 500, fadeMs: 100, lines: ["a", "b", "c"] },
};

describe("hintAt — which line, when", () => {
	it("shows the first line at the start of the first cycle", () => {
		assert.equal(hintAt(500, cfg).text, "a");
	});

	it("advances one line per cycle and wraps", () => {
		assert.equal(hintAt(500, cfg).text, "a");
		assert.equal(hintAt(2000, cfg).text, "b");
		assert.equal(hintAt(3500, cfg).text, "c");
		assert.equal(hintAt(5000, cfg).text, "a", "should wrap back round");
	});

	it("returns null during the gap between lines", () => {
		assert.equal(hintAt(1000, cfg), null, "gap starts the instant the hold ends");
		assert.equal(hintAt(1400, cfg), null);
		assert.notEqual(hintAt(1500, cfg), null, "next cycle begins");
	});
});

describe("hintAt — opacity", () => {
	it("fades in from nothing", () => {
		assert.equal(hintAt(0, cfg).alpha, 0);
		assert.equal(hintAt(50, cfg).alpha, 0.5);
	});

	it("holds fully opaque in the middle", () => {
		assert.equal(hintAt(500, cfg).alpha, 1);
	});

	it("fades out before the gap", () => {
		assert.equal(hintAt(950, cfg).alpha, 0.5);
		assert.equal(hintAt(999, cfg).alpha, 0.01);
	});

	it("never returns an alpha outside 0..1", () => {
		for (let t = 0; t < 5000; t += 7) {
			const h = hintAt(t, cfg);
			if (!h) continue;
			assert.ok(h.alpha >= 0 && h.alpha <= 1, `alpha ${h.alpha} at t=${t}`);
		}
	});

	/*
	 * A fade longer than half the hold would otherwise overlap itself and the
	 * line would never be fully readable — the failure being that the text just
	 * looks washed out, which nobody would report as a bug.
	 */
	it("still reaches full opacity when fadeMs is absurdly long", () => {
		const greedy = {
			hints: { enabled: true, holdMs: 1000, gapMs: 0, fadeMs: 9000, lines: ["a"] },
		};
		assert.equal(hintAt(500, greedy).alpha, 1);
	});
});

describe("hintAt — off switches and bad input", () => {
	it("returns null when disabled", () => {
		assert.equal(hintAt(500, { hints: { ...cfg.hints, enabled: false } }), null);
	});

	it("returns null with no lines to show", () => {
		assert.equal(hintAt(500, { hints: { ...cfg.hints, lines: [] } }), null);
	});

	it("returns null when the config has no hints block at all", () => {
		assert.equal(hintAt(500, {}), null);
	});

	it("returns null rather than throwing on nonsense time", () => {
		for (const t of [-1, Number.NaN, undefined, null, "500"]) {
			assert.equal(hintAt(t, cfg), null, `should reject ${String(t)}`);
		}
	});
});

describe("the shipped configuration", () => {
	it("is enabled, so a new viewer is actually told what they are seeing", () => {
		assert.equal(CONFIG.hints.enabled, true);
		assert.ok(CONFIG.hints.lines.length >= 1);
	});

	it("keeps every line short enough to fit the portrait tank", () => {
		// 1080 wide at 30px: past roughly 60 characters the renderer has to
		// shrink the font, and past 80 it shrinks it to the point of illegibility.
		for (const line of CONFIG.hints.lines) {
			assert.ok(line.length <= 60, `too long (${line.length}): ${line}`);
		}
	});

	it("cycles every line within one full rotation", () => {
		const seen = new Set();
		const cycle = CONFIG.hints.holdMs + CONFIG.hints.gapMs;
		for (let i = 0; i < CONFIG.hints.lines.length; i++) {
			seen.add(hintAt(i * cycle + CONFIG.hints.holdMs / 2).text);
		}
		assert.equal(seen.size, CONFIG.hints.lines.length);
	});
});
