import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TempleEngine } from "../public/games/temple/temple-engine.js";
import { nextAction, toEvent, viewerOf } from "../public/games/temple/crowd-sim.js";

/** A rand() that walks through fixed values, to pick each branch on purpose. */
const seq = (...values) => {
	let i = 0;
	return () => values[i++ % values.length];
};

describe("nextAction", () => {
	it("picks each kind from the roll", () => {
		const kind = (roll) => nextAction(seq(0, roll)).kind;
		assert.equal(kind(0.1), "like");
		assert.equal(kind(0.5), "chat");
		assert.equal(kind(0.8), "join");
		assert.equal(kind(0.9), "share");
		assert.equal(kind(0.99), "gift");
	});

	it("always names a viewer with a stable id", () => {
		const a = nextAction(seq(0, 0.1));
		assert.match(a.viewer.uniqueId, /^ctl_/);
		assert.ok(a.viewer.nickname);
		assert.equal(viewerOf("Minh Anh").uniqueId, viewerOf("minh anh").uniqueId);
	});
});

describe("toEvent", () => {
	const v = viewerOf("Minh Anh");

	it("shapes each kind the way the engine reads it", () => {
		assert.deepEqual(
			{ ...toEvent("chat", v, { comment: "hay quá" }, 5) },
			{ user: v, timestamp: 5, type: "chat", comment: "hay quá" },
		);
		assert.equal(toEvent("like", v, { count: 3 }).likeCount, 3);
		assert.equal(toEvent("share", v, {}).type, "share");
		assert.equal(toEvent("join", v, {}).type, "join");
		assert.equal(toEvent("gift", v, { name: "Kim Long", coins: 199 }).tier, "large");
		assert.equal(toEvent("gift", v, { name: "Hoa hồng", coins: 3 }).tier, "small");
		assert.equal(toEvent("nope", v, {}), null);
	});

	it("is accepted by the engine without throwing", () => {
		const engine = new TempleEngine();
		for (let i = 0; i < 200; i++) {
			const { kind, viewer, data } = nextAction();
			const cmds = engine.apply(toEvent(kind, viewer, data, 1_000_000 + i * 1300));
			assert.ok(Array.isArray(cmds));
		}
		assert.ok(engine.stats().active > 0, "the hall fills up");
	});
});
