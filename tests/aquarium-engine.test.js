/**
 * Aquarium engine tests.
 *
 * The four design axes the scene is built around are all here, because each
 * one is a behaviour that is easy to break by accident:
 *
 *   representation  one fish per uniqueId, never per nickname
 *   reward latency  a gift produces a command on the same call
 *   entry threshold every event type grants presence, not just gifts
 *   persistence     tier survives leaving the pond and reloading
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AquariumEngine } from "../public/games/aquarium/aquarium-engine.js";
import { CONFIG, tierForCoins } from "../public/games/aquarium/config.js";

const viewer = (n, over = {}) => ({
	uniqueId: `u${n}`,
	nickname: `Viewer ${n}`,
	profilePictureUrl: `https://example.test/${n}.jpg`,
	...over,
});

const chat = (n, comment = "hi") => ({ type: "chat", user: viewer(n), comment });
const like = (n, count = 3) => ({ type: "like", user: viewer(n), count });
const gift = (n, over = {}) => ({
	type: "gift",
	user: viewer(n),
	giftName: "Rose",
	giftValue: 1,
	repeatCount: 1,
	giftType: "small",
	giftKind: 0,
	repeatEnd: true,
	...over,
});

const ops = (cmds, op) => cmds.filter((c) => c.op === op);

describe("tierForCoins", () => {
	it("maps cumulative coins to the ladder", () => {
		assert.equal(tierForCoins(0).name, "fry");
		assert.equal(tierForCoins(9).name, "fry");
		assert.equal(tierForCoins(10).name, "gold");
		assert.equal(tierForCoins(99).name, "gold");
		assert.equal(tierForCoins(100).name, "koi");
		assert.equal(tierForCoins(1000).name, "dragon");
		assert.equal(tierForCoins(99999).name, "dragon");
	});
});

describe("entry threshold — presence is free", () => {
	for (const [label, event] of [
		["chat", chat(1)],
		["like", like(1)],
		["gift", gift(1)],
		["share", { type: "share", user: viewer(1) }],
		["join", { type: "join", user: viewer(1) }],
	]) {
		it(`${label} spawns a fish`, () => {
			const e = new AquariumEngine();
			assert.equal(ops(e.apply(event), "spawn").length, 1);
			assert.equal(e.stats().active, 1);
		});
	}

	it("ignores an event with no identifiable viewer", () => {
		const e = new AquariumEngine();
		assert.deepEqual(e.apply({ type: "chat", user: { uniqueId: "" } }), []);
		assert.deepEqual(e.apply({ type: "chat" }), []);
		assert.deepEqual(e.apply(null), []);
		assert.equal(e.stats().active, 0);
	});
});

describe("representation — one fish per uniqueId", () => {
	it("does not spawn twice for the same viewer", () => {
		const e = new AquariumEngine();
		e.apply(chat(1));
		const second = e.apply(chat(1, "again"));
		assert.equal(ops(second, "spawn").length, 0);
		assert.equal(e.stats().active, 1);
	});

	it("keeps one fish when the nickname changes, and relabels it", () => {
		const e = new AquariumEngine();
		e.apply({ type: "chat", user: viewer(1, { nickname: "Before" }), comment: "a" });
		const cmds = e.apply({ type: "chat", user: viewer(1, { nickname: "After" }), comment: "b" });

		assert.equal(e.stats().active, 1);
		assert.equal(e.active.get("u1").name, "After");
		assert.equal(ops(cmds, "relabel")[0].name, "After");
	});

	it("does not relabel when nothing changed", () => {
		const e = new AquariumEngine();
		e.apply(chat(1));
		assert.equal(ops(e.apply(chat(1, "again")), "relabel").length, 0);
	});

	it("relabels when a late event finally carries an avatar", () => {
		const e = new AquariumEngine();
		e.apply({ type: "chat", user: viewer(1, { profilePictureUrl: "" }), comment: "a" });
		const cmds = e.apply(chat(1, "b"));
		assert.equal(ops(cmds, "relabel")[0].avatar, "https://example.test/1.jpg");
	});

	it("emits a chat bubble for the right fish", () => {
		const e = new AquariumEngine();
		const cmds = e.apply(chat(1, "xin chào"));
		const [bubble] = ops(cmds, "bubble");
		assert.equal(bubble.id, "u1");
		assert.equal(bubble.text, "xin chào");
	});

	it("caps like bubbles so a spammer cannot flood the pond", () => {
		const e = new AquariumEngine();
		const [rise] = ops(e.apply(like(1, 500)), "rise");
		assert.equal(rise.count, CONFIG.maxBubblesPerLike);
	});
});

describe("reward latency — a gift lands immediately", () => {
	it("returns an effect on the same call", () => {
		const e = new AquariumEngine();
		const cmds = e.apply(gift(1));
		assert.equal(ops(cmds, "effect").length, 1);
	});

	it("scales the effect preset with the gift tier", () => {
		const e = new AquariumEngine();
		const [small] = ops(e.apply(gift(1, { giftType: "small" })), "effect");
		const [large] = ops(e.apply(gift(2, { giftType: "large" })), "effect");
		assert.equal(small.preset.type, "sparkle");
		assert.equal(large.preset.type, "spotlight");
	});

	it("promotes across the tier boundary in one step", () => {
		const e = new AquariumEngine();
		const cmds = e.apply(gift(1, { giftValue: 100, giftType: "large" }));
		const [promote] = ops(cmds, "promote");
		assert.equal(promote.from, "fry");
		assert.equal(promote.to, "koi");
	});

	it("does not emit promote when the tier is unchanged", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { giftValue: 200 }));
		const cmds = e.apply(gift(1, { giftValue: 1 }));
		assert.equal(ops(cmds, "promote").length, 0);
		assert.equal(ops(cmds, "effect").length, 1);
	});
});

describe("gift streaks", () => {
	it("ignores ticks of a streak still in progress", () => {
		const e = new AquariumEngine();
		for (let i = 1; i < 20; i++) {
			const cmds = e.apply(gift(1, { giftKind: 1, repeatEnd: false, repeatCount: i }));
			assert.equal(ops(cmds, "effect").length, 0, `tick ${i} fired an effect`);
		}
		assert.equal(e.registry.get("u1").coins, 0);
	});

	it("counts the whole streak once, on the terminating event", () => {
		const e = new AquariumEngine();
		for (let i = 1; i < 20; i++) {
			e.apply(gift(1, { giftKind: 1, repeatEnd: false, repeatCount: i }));
		}
		const cmds = e.apply(gift(1, { giftKind: 1, repeatEnd: true, repeatCount: 20, giftValue: 1 }));
		assert.equal(ops(cmds, "effect").length, 1);
		// 20 units at 1 coin — not 1, and not 190 from summing every tick.
		assert.equal(e.registry.get("u1").coins, 20);
	});

	it("still spawns a fish for a viewer whose only event is a mid-streak tick", () => {
		// Presence must not depend on the gift being complete.
		const e = new AquariumEngine();
		const cmds = e.apply(gift(1, { giftKind: 1, repeatEnd: false }));
		assert.equal(ops(cmds, "spawn").length, 1);
	});
});

describe("capacity", () => {
	const small = { ...CONFIG, maxFish: 3 };

	it("evicts the least recently seen fish when full", () => {
		const e = new AquariumEngine(small);
		e.apply(chat(1), 1000);
		e.apply(chat(2), 2000);
		e.apply(chat(3), 3000);
		e.apply(chat(2), 4000); // u2 is now the most recent, u1 the oldest

		const cmds = e.apply(chat(4), 5000);
		const [despawn] = ops(cmds, "despawn");
		assert.equal(despawn.id, "u1");
		assert.equal(despawn.reason, "capacity");
		assert.equal(e.stats().active, 3);
	});

	it("never evicts someone who just sent a gift", () => {
		const e = new AquariumEngine(small);
		e.apply(gift(1), 1000); // oldest, but protected
		e.apply(chat(2), 2000);
		e.apply(chat(3), 3000);

		const [despawn] = ops(e.apply(chat(4), 4000), "despawn");
		assert.equal(despawn.id, "u2", "evicted the gifter instead of the next oldest");
		assert.ok(e.active.has("u1"));
	});

	it("runs one over capacity rather than evicting a protected fish", () => {
		const e = new AquariumEngine(small);
		e.apply(gift(1), 1000);
		e.apply(gift(2), 1000);
		e.apply(gift(3), 1000);

		const cmds = e.apply(chat(4), 2000);
		assert.equal(ops(cmds, "despawn").length, 0);
		assert.equal(e.stats().active, 4);
	});
});

describe("TTL", () => {
	it("removes a fish idle past the TTL", () => {
		const e = new AquariumEngine();
		e.apply(chat(1), 0);
		assert.equal(e.sweep(CONFIG.activeTTL).length, 0, "swept exactly at the TTL");

		const cmds = e.sweep(CONFIG.activeTTL + 1);
		assert.equal(ops(cmds, "despawn")[0].id, "u1");
		assert.equal(e.stats().active, 0);
	});

	it("keeps the earned record after the fish leaves", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { giftValue: 150 }), 0);
		e.sweep(CONFIG.activeTTL + 1);

		assert.equal(e.stats().active, 0);
		assert.equal(e.stats().known, 1);
		assert.equal(e.registry.get("u1").coins, 150);
	});

	it("restores the earned tier when the viewer comes back", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { giftValue: 150 }), 0);
		e.sweep(CONFIG.activeTTL + 1);

		const [spawn] = ops(e.apply(chat(1), CONFIG.activeTTL + 2), "spawn");
		assert.equal(spawn.fish.tier, "koi");
		assert.equal(spawn.fish.coins, 150);
		assert.equal(spawn.fish.returning, true);
		assert.equal(spawn.fish.visits, 2);
	});
});

describe("persistence", () => {
	it("round-trips earned state through JSON", () => {
		const a = new AquariumEngine();
		a.apply(gift(1, { giftValue: 1200 }));
		a.apply(chat(2));

		const b = new AquariumEngine();
		b.restore(JSON.parse(JSON.stringify(a.toJSON())));

		assert.equal(b.stats().known, 2);
		assert.equal(b.stats().active, 0, "restore must not spawn anything");

		const [spawn] = ops(b.apply(chat(1)), "spawn");
		assert.equal(spawn.fish.tier, "dragon");
		assert.equal(spawn.fish.returning, true);
	});

	it("ignores unknown or malformed payloads instead of throwing", () => {
		const e = new AquariumEngine();
		assert.equal(e.restore(null), 0);
		assert.equal(e.restore({}), 0);
		assert.equal(e.restore({ version: 99, fish: [] }), 0);
		assert.equal(e.restore({ version: 1, fish: "nope" }), 0);
		assert.equal(e.restore({ version: 1, fish: [{ name: "no id" }] }), 0);
	});

	it("repairs missing fields on restore", () => {
		const e = new AquariumEngine();
		e.restore({ version: 1, fish: [{ id: "u9" }] });
		const r = e.registry.get("u9");
		assert.equal(r.coins, 0);
		assert.equal(r.visits, 0);
		assert.equal(typeof r.name, "string");
	});

	it("forget() removes both the fish and the record", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { giftValue: 500 }));

		const cmds = e.forget("u1");
		assert.equal(ops(cmds, "despawn")[0].reason, "forgotten");
		assert.equal(e.stats().active, 0);
		assert.equal(e.stats().known, 0);
	});

	it("forget() is safe for an unknown viewer", () => {
		const e = new AquariumEngine();
		assert.deepEqual(e.forget("nobody"), []);
	});
});

describe("spawn placement", () => {
	it("stays inside the water", () => {
		const e = new AquariumEngine();
		for (let i = 0; i < 200; i++) {
			const [spawn] = ops(e.apply(chat(i)), "spawn");
			if (!spawn) continue;
			const { x, y } = spawn.fish;
			assert.ok(x >= CONFIG.water.left && x <= CONFIG.water.right, `x=${x}`);
			assert.ok(y >= CONFIG.water.top && y <= CONFIG.water.bottom, `y=${y}`);
		}
	});

	it("does not stack consecutive spawns on the same spot", () => {
		const e = new AquariumEngine();
		const [a] = ops(e.apply(chat(1)), "spawn");
		const [b] = ops(e.apply(chat(2)), "spawn");
		assert.notEqual(a.fish.x, b.fish.x);
	});
});
