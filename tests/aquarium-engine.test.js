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
import { CONFIG, effectForCoins, tierForCoins } from "../public/games/aquarium/config.js";

const viewer = (n, over = {}) => ({
	uniqueId: `u${n}`,
	nickname: `Viewer ${n}`,
	profilePictureUrl: `https://example.test/${n}.jpg`,
	...over,
});

const chat = (n, comment = "hi") => ({ type: "chat", user: viewer(n), comment });
const like = (n, count = 3) => ({ type: "like", user: viewer(n), count });
/**
 * A contract-shaped gift: one event per completed gift, `coins` already the
 * total. Streak collapsing happens in the normalizer, not here.
 */
const gift = (n, over = {}) => ({
	type: "gift",
	user: viewer(n),
	giftName: "Rose",
	count: 1,
	unitCoins: 1,
	coins: 1,
	tier: "small",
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
		assert.equal(tierForCoins(9999).name, "dragon");
	});

	it("keeps headroom above dragon", () => {
		// Without a rung above dragon, someone at 50,000 lifetime coins looks
		// identical to someone at 1,000 — the biggest spenders stop earning
		// anything visible.
		assert.equal(tierForCoins(10000).name, "leviathan");
		assert.equal(tierForCoins(500000).name, "leviathan");
	});

	it("grows monotonically in size and slows down", () => {
		const ladder = [0, 10, 100, 1000, 10000].map((c) => tierForCoins(c));
		for (let i = 1; i < ladder.length; i++) {
			assert.ok(ladder[i].scale > ladder[i - 1].scale, `${ladder[i].name} not larger`);
			assert.ok(ladder[i].speed < ladder[i - 1].speed, `${ladder[i].name} not statelier`);
		}
	});
});

describe("effectForCoins", () => {
	it("scales the moment with the size of the gift", () => {
		assert.equal(effectForCoins(1).type, "sparkle");
		assert.equal(effectForCoins(9).type, "sparkle");
		assert.equal(effectForCoins(10).type, "ripple");
		assert.equal(effectForCoins(100).type, "spotlight");
		assert.equal(effectForCoins(1000).type, "surge");
		assert.equal(effectForCoins(7000).type, "surge");
	});

	it("distinguishes a huge gift from a merely large one", () => {
		// The gap this closes: a 100-coin gift and a 7000-coin gift used to
		// produce exactly the same spotlight.
		assert.notEqual(effectForCoins(100).type, effectForCoins(7000).type);
	});

	it("falls back rather than returning undefined for junk", () => {
		assert.equal(effectForCoins(0).type, "sparkle");
		assert.equal(effectForCoins(-5).type, "sparkle");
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

	it("picks the effect from the gift's coins, not the contract's coarse tier", () => {
		const e = new AquariumEngine();
		// Both are `tier: "large"` in the contract. The scene must still tell
		// them apart, or the biggest gifts land like the smallest large ones.
		const [big] = ops(e.apply(gift(1, { coins: 100, tier: "large" })), "effect");
		const [huge] = ops(e.apply(gift(2, { coins: 7000, tier: "large" })), "effect");
		assert.equal(big.preset.type, "spotlight");
		assert.equal(huge.preset.type, "surge");
	});

	it("carries the coin total on the effect for the renderer", () => {
		const e = new AquariumEngine();
		const [fx] = ops(e.apply(gift(1, { coins: 250 })), "effect");
		assert.equal(fx.coins, 250);
	});

	it("promotes across the tier boundary in one step", () => {
		const e = new AquariumEngine();
		const cmds = e.apply(gift(1, { coins: 100, tier: "large" }));
		const [promote] = ops(cmds, "promote");
		assert.equal(promote.from, "fry");
		assert.equal(promote.to, "koi");
	});

	it("does not emit promote when the tier is unchanged", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 200 }));
		const cmds = e.apply(gift(1, { coins: 1 }));
		assert.equal(ops(cmds, "promote").length, 0);
		assert.equal(ops(cmds, "effect").length, 1);
	});

	it("banks the total, not the unit price", () => {
		// A 20x Rose streak arrives as one event worth 20 coins. Reading
		// unitCoins here would bank 1 and mis-tier the whole streak.
		const e = new AquariumEngine();
		e.apply(gift(1, { count: 20, unitCoins: 1, coins: 20, tier: "medium" }));
		assert.equal(e.registry.get("u1").coins, 20);
		assert.equal(e.active.get("u1").tier, "gold");
	});

	it("labels the effect with the unit count", () => {
		const e = new AquariumEngine();
		const [fx] = ops(e.apply(gift(1, { count: 20, coins: 20 })), "effect");
		assert.equal(fx.count, 20);
		assert.equal(fx.giftName, "Rose");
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
		e.apply(gift(1, { coins: 150 }), 0);
		e.sweep(CONFIG.activeTTL + 1);

		assert.equal(e.stats().active, 0);
		assert.equal(e.stats().known, 1);
		assert.equal(e.registry.get("u1").coins, 150);
	});

	it("restores the earned tier when the viewer comes back", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 150 }), 0);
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
		a.apply(gift(1, { coins: 1200 }));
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
		e.apply(gift(1, { coins: 500 }));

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

describe("the crown — scarcity of exactly one", () => {
	const crownOf = (cmds) => ops(cmds, "crown")[0];

	it("goes to nobody while nobody has given", () => {
		const e = new AquariumEngine();
		e.apply(chat(1));
		e.apply(chat(2));
		assert.equal(e.crownId, null);
		assert.equal(e.stats().crown, null);
	});

	it("goes to the first giver", () => {
		const e = new AquariumEngine();
		e.apply(chat(1));
		const c = crownOf(e.apply(gift(2, { coins: 5 })));
		assert.equal(c.id, "u2");
		assert.equal(c.previous, null);
		assert.equal(e.active.get("u2").crowned, true);
	});

	it("passes to whoever goes past the holder", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 100 }));
		const c = crownOf(e.apply(gift(2, { coins: 101 })));
		assert.equal(c.previous, "u1");
		assert.equal(c.id, "u2");
		assert.equal(e.active.get("u1").crowned, false);
		assert.equal(e.active.get("u2").crowned, true);
	});

	it("never has two holders at once", () => {
		const e = new AquariumEngine();
		for (let i = 1; i <= 12; i++) e.apply(gift(i, { coins: i * 10 }));
		const crowned = [...e.active.values()].filter((f) => f.crowned);
		assert.equal(crowned.length, 1);
		assert.equal(crowned[0].id, "u12");
	});

	it("stays with the incumbent on a tie", () => {
		// Otherwise two viewers on equal totals swap it on every event, which
		// reads as a bug and cheapens the thing being contested.
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 50 }));
		assert.equal(e.crownId, "u1");

		const cmds = e.apply(gift(2, { coins: 50 }));
		assert.equal(ops(cmds, "crown").length, 0, "crown moved on a tie");
		assert.equal(e.crownId, "u1");
	});

	it("emits nothing when the holder simply gives again", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 50 }));
		const cmds = e.apply(gift(1, { coins: 50 }));
		assert.equal(ops(cmds, "crown").length, 0);
		assert.equal(e.crownId, "u1");
	});

	it("passes on when the holder leaves the pond", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 500 }), 0);
		e.apply(gift(2, { coins: 10 }), CONFIG.activeTTL - 1000);

		const cmds = e.sweep(CONFIG.activeTTL + 1); // u1 idles out, u2 does not
		assert.equal(crownOf(cmds).id, "u2");
		assert.equal(crownOf(cmds).previous, "u1");
	});

	it("is unclaimed again when the last giver leaves", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 500 }), 0);
		const cmds = e.sweep(CONFIG.activeTTL + 1);
		assert.equal(crownOf(cmds).id, null);
		assert.equal(e.crownId, null);
	});

	it("returns to a viewer who comes back still holding the top total", () => {
		// The tier is permanent and the crown is not, but coming back with the
		// highest total should reclaim it — nothing was lost, only vacated.
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 500 }), 0);
		e.sweep(CONFIG.activeTTL + 1);
		assert.equal(e.crownId, null);

		const cmds = e.apply(chat(1), CONFIG.activeTTL + 2);
		assert.equal(crownOf(cmds).id, "u1");
	});

	it("passes on when the holder is forgotten", () => {
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 500 }));
		e.apply(gift(2, { coins: 10 }));
		assert.equal(e.crownId, "u1");

		const cmds = e.forget("u1");
		assert.equal(crownOf(cmds).id, "u2");
	});

	it("respects a minimum total", () => {
		const strict = { ...CONFIG, crownMinCoins: 100 };
		const e = new AquariumEngine(strict);
		e.apply(gift(1, { coins: 99 }));
		assert.equal(e.crownId, null, "crowned someone below the minimum");
		e.apply(gift(1, { coins: 1 }));
		assert.equal(e.crownId, "u1");
	});

	it("does not take away the tier it sits on top of", () => {
		// Losing the crown must never demote anyone — that is the whole reason
		// the two are separate.
		const e = new AquariumEngine();
		e.apply(gift(1, { coins: 1000 }));
		e.apply(gift(2, { coins: 2000 }));
		assert.equal(e.crownId, "u2");
		assert.equal(e.active.get("u1").tier, "dragon");
		assert.equal(e.registry.get("u1").coins, 1000);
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
