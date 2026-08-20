/**
 * welcome.test.js
 * The cap on simultaneous arrival highlights.
 *
 * A renderer is normally not worth unit-testing, but this one decision is:
 * without the cap a busy room lights up every fish at once, which is visually
 * identical to lighting up none — and the failure is silent, because it only
 * appears on a stream busy enough that nobody is reading code.
 *
 * `_capWelcomes` touches only `this.fish` and `this.cfg`, so it can be called
 * against a fake `this` with no canvas and no DOM.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AquariumRenderer } from "../public/games/aquarium/aquarium-render.js";
import { CONFIG } from "../public/games/aquarium/config.js";

const NOW = 10_000;

/**
 * @param {number[]} untils - welcomeUntil per fish, in insertion order
 * @param {number|undefined} max
 * @returns {number[]} welcomeUntil per fish afterwards
 */
function cap(untils, max) {
	const fish = new Map(untils.map((welcomeUntil, i) => [String(i), { welcomeUntil }]));
	const cfg = max === undefined ? {} : { welcome: { max } };
	AquariumRenderer.prototype._capWelcomes.call({ fish, cfg }, NOW);
	return [...fish.values()].map((f) => f.welcomeUntil);
}

describe("_capWelcomes", () => {
	it("leaves everything alone below the cap", () => {
		assert.deepEqual(cap([11_000, 12_000], 4), [11_000, 12_000]);
	});

	it("leaves everything alone exactly at the cap", () => {
		const at = [11_000, 12_000, 13_000, 14_000];
		assert.deepEqual(cap(at, 4), at);
	});

	it("drops the oldest highlights and keeps the newest", () => {
		// Six lit, cap of 4: the two earliest expiries lose their highlight.
		assert.deepEqual(
			cap([11_000, 12_000, 13_000, 14_000, 15_000, 16_000], 4),
			[0, 0, 13_000, 14_000, 15_000, 16_000],
		);
	});

	it("keeps the newest arrival even when it comes in last", () => {
		const out = cap([15_000, 15_100, 15_200, 15_300, 15_400], 2);
		assert.deepEqual(out, [0, 0, 0, 15_300, 15_400]);
	});

	/*
	 * The point of the cap is how many are lit *now*. Counting expired ones
	 * would make it clear live highlights while the tank was in fact quiet.
	 */
	it("ignores highlights that have already expired", () => {
		assert.deepEqual(
			cap([1_000, 2_000, 9_999, 11_000, 12_000], 2),
			[1_000, 2_000, 9_999, 11_000, 12_000],
		);
	});

	it("treats a highlight expiring exactly now as over", () => {
		assert.deepEqual(cap([NOW, NOW, NOW, 11_000], 1), [NOW, NOW, NOW, 11_000]);
	});

	it("falls back to a sane cap when the config has no welcome block", () => {
		const out = cap([11_000, 12_000, 13_000, 14_000, 15_000, 16_000], undefined);
		assert.equal(out.filter((v) => v === 0).length, 2, "default cap should be 4");
	});

	it("does nothing to an empty tank", () => {
		assert.deepEqual(cap([], 4), []);
	});
});

describe("the shipped welcome configuration", () => {
	it("highlights for long enough to be found but not to linger", () => {
		assert.ok(CONFIG.welcome.ms >= 2000 && CONFIG.welcome.ms <= 8000);
	});

	it("caps well below the fish limit, or the cap achieves nothing", () => {
		assert.ok(CONFIG.welcome.max >= 1);
		assert.ok(CONFIG.welcome.max <= 8, "more than a handful is no emphasis at all");
	});
});
