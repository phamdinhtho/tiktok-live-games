/**
 * Temple engine tests.
 *
 * The behaviours that are easy to break by accident:
 *
 *   representation  one devotee per uniqueId, never per nickname
 *   rank is seat    merit decides who kneels where; nothing stores a position
 *   reward latency  a gift's ritual is in the same call that delivered it
 *   entry threshold any event seats you, a join is enough
 *   bounded state   seats, sticks and the registry all have a ceiling
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CONFIG, crowdSeats } from "../public/games/temple/config.js";
import { FORTUNES } from "../public/games/temple/fortunes.js";
import { TempleEngine } from "../public/games/temple/temple-engine.js";

const T0 = 1_700_000_000_000;

const viewer = (n, over = {}) => ({
	uniqueId: `u${n}`,
	nickname: `Viewer ${n}`,
	profilePictureUrl: `https://example.test/${n}.jpg`,
	...over,
});

const join = (n) => ({ type: "join", user: viewer(n) });
const chat = (n, comment = "hay quá") => ({ type: "chat", user: viewer(n), comment });
const like = (n, likeCount = 3) => ({ type: "like", user: viewer(n), likeCount, totalLikeCount: 100 });
const share = (n) => ({ type: "share", user: viewer(n) });
const gift = (n, coins, over = {}) => ({
	type: "gift",
	user: viewer(n),
	giftName: "Rose",
	count: 1,
	unitCoins: coins,
	coins,
	tier: "small",
	...over,
});

const ops = (cmds, op) => cmds.filter((c) => c.op === op);
const ritual = (cmds) => ops(cmds, "ritual")[0];
const seatOf = (engine, n) => engine.active.get(`u${n}`)?.slot;

describe("seats", () => {
	it("has six cushions followed by forty hall seats", () => {
		const seats = CONFIG.seats;
		assert.equal(seats.length, 46);
		assert.equal(CONFIG.maxDevotees, 46);
		assert.deepEqual(seats.slice(0, 6).map((s) => s.kind), Array(6).fill("cushion"));
		assert.ok(seats.slice(6).every((s) => s.kind === "hall"));
	});

	it("labels the cushions and the first eighteen hall seats", () => {
		const labeled = CONFIG.seats.filter((s) => s.labeled).length;
		assert.equal(labeled, 6 + 18);
	});

	it("keeps every seat on the 1080×1920 stage and gives none the same spot", () => {
		const keys = new Set();
		for (const s of CONFIG.seats) {
			assert.ok(s.x >= 0 && s.x <= CONFIG.stage.width, `x ${s.x}`);
			assert.ok(s.y >= 0 && s.y <= CONFIG.stage.height, `y ${s.y}`);
			keys.add(`${s.x},${s.y}`);
		}
		assert.equal(keys.size, CONFIG.seats.length);
	});

	it("never seats anyone on the carpet", () => {
		for (const s of CONFIG.seats) assert.ok(Math.abs(s.x - 540) > 100, `seat at x=${s.x}`);
	});
});

describe("crowded seats", () => {
	const crowded = CONFIG.seatSets.crowd;
	const neat = CONFIG.seatSets.orderly;

	it("holds far more people than the neat hall: 126 places and 6 cushions", () => {
		assert.equal(neat.length, 46);
		assert.equal(crowded.length, 132);
		assert.equal(crowded.filter((s) => s.kind === "cushion").length, 6);
		assert.equal(crowded.filter((s) => s.kind === "hall").length, 126);
	});

	it("starts with the same cushions, so rank 1–6 is the same place in either hall", () => {
		for (let i = 0; i < 6; i++) {
			assert.equal(crowded[i].kind, "cushion");
			assert.equal(crowded[i].x, neat[i].x);
			assert.equal(crowded[i].y, neat[i].y);
		}
	});

	it("labels the cushions and eighteen hall seats nearest the carpet", () => {
		assert.equal(crowded.filter((s) => s.labeled).length, 6 + 18);
		const labeled = crowded.slice(6).filter((s) => s.labeled);
		const worstLabeled = Math.max(...labeled.map((s) => Math.abs(s.x - 540)));
		const best = Math.min(...crowded.slice(6).filter((s) => !s.labeled).map((s) => Math.abs(s.x - 540)));
		assert.ok(worstLabeled <= best + CONFIG.crowd.jitterX * 2 + 1, "labeled seats are the ones by the aisle");
	});

	it("is deterministic, so a seat looks the same on every load", () => {
		const grid = [{ kind: "hall", x: 100, y: 1300, scale: 1, w: 92, h: 120, labeled: false }, { kind: "hall", x: 900, y: 1400, scale: 1, w: 92, h: 120, labeled: false }];
		assert.deepEqual(crowdSeats(grid, CONFIG.crowd), crowdSeats(grid, CONFIG.crowd));
	});

	it("draws the nearest rows larger than the neat hall does, and the far ones smaller to fit", () => {
		const max = (set) => Math.max(...set.slice(6).map((s) => s.scale));
		const min = (set) => Math.min(...set.slice(6).map((s) => s.scale));
		assert.ok(max(crowded) > max(neat), "front rows are bigger");
		assert.ok(min(crowded) < min(neat), "back rows are smaller, so nine rows fit the same depth");
		assert.ok(crowded.slice(6).every((s) => s.scale > 0.5 && s.scale < 1.4));
	});

	it("stays on the stage and off the carpet", () => {
		for (const s of crowded.slice(6)) {
			assert.ok(s.x >= 30 && s.x <= 1050, `x ${s.x}`);
			assert.ok(s.y > 1100 && s.y < 1800, `y ${s.y}`);
			assert.ok(Math.abs(s.x - 540) >= CONFIG.crowd.minFromCarpet, `x ${s.x} is on the carpet`);
		}
	});

	it("puts people on both sides", () => {
		const hall = crowded.slice(6);
		const left = hall.filter((s) => s.x < 540).length;
		assert.equal(left, hall.length / 2);
	});
});

describe("hall mode and capacity", () => {
	const copy = () => ({ ...CONFIG });

	it("starts with the neat hall", () => {
		const e = new TempleEngine(copy());
		assert.equal(e.seats.length, 46);
	});

	it("holds every crowd seat and no more", () => {
		const big = CONFIG.seatSets.crowd.length;
		const e = new TempleEngine(copy());
		e.setHallMode("crowd");
		for (let n = 1; n <= big + 30; n++) e.apply(join(n), T0 + n);
		assert.equal(e.active.size, big);
		const slots = [...e.active.values()].map((x) => x.slot);
		assert.equal(new Set(slots).size, big, "no two share a seat");
		assert.ok(slots.every((s) => s >= 0 && s < big));
	});

	it("does not move or remove anyone when the hall grows", () => {
		const e = new TempleEngine(copy());
		for (let n = 1; n <= 46; n++) e.apply(join(n), T0 + n);
		const before = new Map([...e.active].map(([id, x]) => [id, x.slot]));
		const cmds = e.setHallMode("crowd");
		assert.equal(ops(cmds, "despawn").length, 0);
		assert.equal(ops(cmds, "seat").length, 0);
		for (const [id, slot] of before) assert.equal(e.active.get(id).slot, slot);
	});

	it("frees the lowest merit first when the hall shrinks, and tells the renderer", () => {
		const e = new TempleEngine(copy());
		const big = CONFIG.seatSets.crowd.length;
		e.setHallMode("crowd");
		for (let n = 1; n <= big; n++) e.apply(like(n, n % 15 || 1), T0 + n);
		// Give the last arrival a gift so the cut is unambiguous.
		e.apply(gift(big, 5), T0 + 1000);
		const cmds = e.setHallMode("orderly");
		const gone = ops(cmds, "despawn");
		assert.equal(gone.length, big - 46);
		assert.ok(gone.every((d) => d.reason === "capacity"));
		assert.equal(e.active.size, 46);
		assert.ok(e.active.has(`u${big}`), "the gifter is not the one freed");
		const slots = [...e.active.values()].map((x) => x.slot);
		assert.ok(slots.every((s) => s >= 0 && s < 46));
		assert.equal(new Set(slots).size, 46);
	});

	it("keeps a freed viewer's merit, so they return where they were", () => {
		const e = new TempleEngine(copy());
		const big = CONFIG.seatSets.crowd.length;
		e.setHallMode("crowd");
		for (let n = 1; n <= big; n++) e.apply(join(n), T0 + n);
		e.apply(gift(big, 5), T0 + 1000);
		const victim = "u60";
		e.setHallMode("orderly");
		assert.ok(!e.active.has(victim));
		assert.equal(e.registry.get(victim).merit, 1);
	});

	it("is a no-op when the mode does not change", () => {
		const e = new TempleEngine(copy());
		assert.deepEqual(e.setHallMode("orderly"), []);
		e.setHallMode("crowd");
		assert.deepEqual(e.setHallMode("crowd"), []);
	});

	it("treats an unknown mode as the neat hall", () => {
		const e = new TempleEngine(copy());
		e.setHallMode("crowd");
		e.setHallMode("nonsense");
		assert.equal(e.seats.length, 46);
	});

	it("does not touch the shared config", () => {
		const e = new TempleEngine(CONFIG);
		e.setHallMode("crowd");
		assert.equal(CONFIG.seats.length, 46);
		assert.equal(CONFIG.seatSets.orderly.length, 46);
	});
});

describe("presence", () => {
	it("seats a viewer on any event, a join included", () => {
		const e = new TempleEngine();
		for (const [n, ev] of [[1, join(1)], [2, chat(2)], [3, like(3)], [4, share(4)], [5, gift(5, 1)]]) {
			const cmds = e.apply(ev, T0);
			assert.equal(ops(cmds, "spawn").length, 1, `event ${ev.type}`);
			assert.ok(seatOf(e, n) >= 0, `event ${ev.type} left the viewer without a seat`);
		}
	});

	it("keys on uniqueId, so two Viewer 1 are two devotees", () => {
		const e = new TempleEngine();
		e.apply({ type: "join", user: viewer(1, { nickname: "Minh" }) }, T0);
		e.apply({ type: "join", user: viewer(2, { nickname: "Minh" }) }, T0);
		assert.equal(e.active.size, 2);
	});

	it("treats a repeated join as a touch, not an arrival", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		const merit = e.registry.get("u1").merit;
		const again = e.apply(join(1), T0 + 1000);
		assert.equal(ops(again, "spawn").length, 0);
		assert.equal(e.registry.get("u1").merit, merit, "a repeat join must not earn merit again");
	});

	it("ignores an event with no viewer", () => {
		const e = new TempleEngine();
		assert.deepEqual(e.apply({ type: "chat", comment: "hi" }, T0), []);
		assert.deepEqual(e.apply({ type: "chat", user: {}, comment: "hi" }, T0), []);
		assert.equal(e.active.size, 0);
	});

	it("relabels when a viewer changes name or avatar", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		const cmds = e.apply({ type: "chat", user: viewer(1, { nickname: "Tên Mới" }), comment: "hay quá" }, T0 + 5000);
		assert.equal(ops(cmds, "relabel")[0]?.name, "Tên Mới");
	});
});

describe("merit — what each action is worth", () => {
	const merit = (e, n) => e.registry.get(`u${n}`).merit;

	it("join is 1, once", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		assert.equal(merit(e, 1), 1);
	});

	it("a heart is 1 and a burst is capped", () => {
		const e = new TempleEngine();
		const cmds = e.apply(like(1, 4), T0);
		assert.equal(ritual(cmds).kind, "strike");
		assert.equal(ritual(cmds).merit, 4);
		const big = e.apply(like(2, 5000), T0);
		assert.equal(ritual(big).count, 15);
	});

	it("share rings the bell for 10", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(share(1), T0));
		assert.equal(r.kind, "bell");
		assert.equal(r.merit, 10);
	});

	it("lighting incense is 3 sticks × 5 = 15", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(chat(1, "thắp hương"), T0));
		assert.equal(r.kind, "incense");
		assert.equal(r.sticks, 3);
		assert.equal(r.merit, 15);
	});

	it("a comment opening with 'cầu' lights incense and keeps the wish as its text", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(chat(1, "cầu bình an"), T0));
		assert.equal(r.kind, "incense");
		assert.equal(r.sticks, 3);
		assert.equal(r.merit, 15);
		assert.equal(r.text, "cầu bình an");
	});

	it("a prayer is 10, a bell 10, a fortune 10", () => {
		const e = new TempleEngine();
		assert.equal(ritual(e.apply(chat(1, "nam mô a di đà phật"), T0)).merit, 10);
		assert.equal(ritual(e.apply(chat(2, "thỉnh chuông"), T0)).merit, 10);
		assert.equal(ritual(e.apply(chat(3, "xin xăm"), T0)).merit, 10);
	});

	it("saying 'gõ mõ' strikes three times", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(chat(1, "gõ mõ"), T0));
		assert.equal(r.kind, "strike");
		assert.equal(r.count, 3);
		assert.equal(r.merit, 3);
	});

	it("any other comment is one stick, worth 5, without a walk", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(chat(1, "hay quá"), T0));
		assert.equal(r.kind, "plain");
		assert.equal(r.merit, 5);
	});

	it("earns nothing for a comment too short to mean anything", () => {
		const e = new TempleEngine();
		const cmds = e.apply(chat(1, "1"), T0);
		assert.equal(ritual(cmds), undefined);
		assert.equal(e.registry.get("u1").merit, 0);
	});

	it("still shows the bubble when the comment earns nothing", () => {
		const e = new TempleEngine();
		e.apply(chat(1, "cầu bình an"), T0);
		const cmds = e.apply(chat(1, "cầu bình an nữa"), T0 + 100);
		assert.equal(ritual(cmds), undefined, "inside the cooldown");
		assert.equal(ops(cmds, "bubble").length, 1, "a comment that passed moderation must still be seen");
	});
});

describe("gifts", () => {
	it("small: 1–4 coins is a lotus, 20 merit a coin", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(gift(1, 3), T0));
		assert.equal(r.kind, "offering");
		assert.equal(r.offering.type, "lotus");
		assert.equal(r.merit, 60);
	});

	it("medium: 5–99 coins is 30 a coin", () => {
		const e = new TempleEngine();
		const lamp = ritual(e.apply(gift(1, 5), T0));
		assert.equal(lamp.offering.type, "lamp");
		assert.equal(lamp.merit, 150);
		const fruit = ritual(e.apply(gift(2, 50), T0));
		assert.equal(fruit.offering.type, "fruit");
		assert.equal(fruit.merit, 1500);
	});

	it("large: 100+ coins is the grand ceremony, 50 a coin", () => {
		const e = new TempleEngine();
		const r = ritual(e.apply(gift(1, 100), T0));
		assert.equal(r.kind, "grand");
		assert.equal(r.offering.type, "dragon");
		assert.equal(r.merit, 5000);
	});

	it("tiers on the TOTAL, so a 20× rose streak is not a lotus", () => {
		const e = new TempleEngine();
		// The normalizer already collapsed the streak: count 20, coins 20.
		const r = ritual(e.apply(gift(1, 20, { count: 20, unitCoins: 1 }), T0));
		assert.equal(r.offering.type, "fruit");
		assert.equal(r.count, 20);
	});

	it("delivers the ritual in the same call as the gift", () => {
		const e = new TempleEngine();
		const cmds = e.apply(gift(1, 10), T0);
		assert.ok(ritual(cmds), "a gift must not wait for a timer");
	});

	it("lights incense and adds to the lifetime total", () => {
		const e = new TempleEngine();
		e.apply(gift(1, 10), T0);
		assert.equal(e.registry.get("u1").coins, 10);
		assert.equal(e.sticks.length, CONFIG.incense.gift);
	});

	it("promotes when lifetime coins cross a tier", () => {
		const e = new TempleEngine();
		const cmds = e.apply(gift(1, 10), T0);
		const p = ops(cmds, "promote")[0];
		assert.equal(p.from, "sprout");
		assert.equal(p.to, "bud");
	});

	it("survives a gift with no coins field", () => {
		const e = new TempleEngine();
		assert.doesNotThrow(() => e.apply({ type: "gift", user: viewer(1) }, T0));
	});
});

describe("fortune", () => {
	it("draws from the deck, deterministically when random is injected", () => {
		const e = new TempleEngine(CONFIG, { random: () => 0 });
		const r = ritual(e.apply(chat(1, "xin xăm"), T0));
		assert.equal(r.kind, "fortune");
		assert.equal(r.fortune.number, FORTUNES[0].number);
		assert.ok(r.fortune.poem.includes("\n"));
	});

	it("never indexes past the deck, even for random() === 1", () => {
		const e = new TempleEngine(CONFIG, { random: () => 1 });
		const r = ritual(e.apply(chat(1, "xin xăm"), T0));
		assert.equal(r.fortune.number, FORTUNES.at(-1).number);
	});

	it("limits one viewer to a fortune a minute, so the card cannot be monopolised", () => {
		const e = new TempleEngine();
		assert.ok(ritual(e.apply(chat(1, "xin xăm"), T0)));
		assert.equal(ritual(e.apply(chat(1, "xin xăm lại"), T0 + 10_000)), undefined);
		assert.ok(ritual(e.apply(chat(1, "xin xăm nữa"), T0 + 61_000)));
	});

	it("is the same for everyone: a second viewer is not blocked", () => {
		const e = new TempleEngine();
		e.apply(chat(1, "xin xăm"), T0);
		assert.ok(ritual(e.apply(chat(2, "xin xăm"), T0 + 100)));
	});
});

describe("cooldown", () => {
	it("blocks a second ritual comment inside 3.5 seconds, then allows it", () => {
		const e = new TempleEngine();
		assert.ok(ritual(e.apply(chat(1, "thắp hương"), T0)));
		assert.equal(ritual(e.apply(chat(1, "thắp hương"), T0 + 3000)), undefined);
		assert.ok(ritual(e.apply(chat(1, "thắp hương"), T0 + 3600)));
	});

	it("does not throttle hearts or gifts", () => {
		const e = new TempleEngine();
		assert.ok(ritual(e.apply(like(1, 2), T0)));
		assert.ok(ritual(e.apply(like(1, 2), T0 + 10)));
		assert.ok(ritual(e.apply(gift(1, 1), T0 + 20)));
	});
});

describe("rank is seat", () => {
	it("seats the first arrival first, and does not shuffle equals", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		e.apply(join(2), T0 + 1);
		e.apply(join(3), T0 + 2);
		assert.deepEqual([seatOf(e, 1), seatOf(e, 2), seatOf(e, 3)], [0, 1, 2]);
		e.apply(join(2), T0 + 5000);
		assert.deepEqual([seatOf(e, 1), seatOf(e, 2), seatOf(e, 3)], [0, 1, 2]);
	});

	it("moves a viewer up when their merit passes someone else's", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		e.apply(join(2), T0 + 1);
		const cmds = e.apply(gift(2, 5), T0 + 2);
		assert.equal(seatOf(e, 2), 0);
		assert.equal(seatOf(e, 1), 1);
		const seats = ops(cmds, "seat");
		assert.equal(seats.length, 2, "only the two that moved");
		assert.ok(seats.some((s) => s.id === "u2" && s.slot === 0));
	});

	it("emits no seat command when nobody moved", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		assert.equal(ops(e.apply(like(1, 1), T0 + 100), "seat").length, 0);
	});

	it("puts the six highest on cushions", () => {
		const e = new TempleEngine();
		for (let n = 1; n <= 10; n++) e.apply(gift(n, n), T0 + n);
		for (let n = 5; n <= 10; n++) {
			assert.equal(CONFIG.seats[seatOf(e, n)].kind, "cushion", `viewer ${n}`);
		}
		for (let n = 1; n <= 4; n++) {
			assert.equal(CONFIG.seats[seatOf(e, n)].kind, "hall", `viewer ${n}`);
		}
	});

	it("never gives two viewers the same seat", () => {
		const e = new TempleEngine();
		for (let n = 1; n <= 30; n++) e.apply(n % 3 === 0 ? gift(n, n) : chat(n), T0 + n);
		const slots = [...e.active.values()].map((x) => x.slot);
		assert.equal(new Set(slots).size, slots.length);
		assert.ok(slots.every((s) => s >= 0 && s < CONFIG.seats.length));
	});
});

describe("capacity", () => {
	const fill = (e, count = CONFIG.maxDevotees) => {
		for (let n = 1; n <= count; n++) e.apply(join(n), T0 + n);
	};

	it("never seats more than the hall holds", () => {
		const e = new TempleEngine();
		fill(e, CONFIG.maxDevotees + 20);
		assert.equal(e.active.size, CONFIG.maxDevotees);
	});

	it("frees the seat of the lowest merit, oldest first", () => {
		const e = new TempleEngine();
		fill(e);
		e.apply(like(2, 5), T0 + 1000); // u2 now outranks the other lurkers
		const cmds = e.apply(join(999), T0 + 2000);
		const gone = ops(cmds, "despawn")[0];
		assert.equal(gone.reason, "capacity");
		assert.equal(gone.id, "u1", "u1 joined first and has the same merit as the rest");
		assert.ok(e.active.has("u2"));
	});

	it("does not bump someone who just gave", () => {
		const e = new TempleEngine();
		fill(e);
		e.apply(gift(1, 1), T0 + 1000);
		for (let n = 1000; n < 1060; n++) e.apply(join(n), T0 + 2000 + n);
		assert.ok(e.active.has("u1"), "a gifter's seat is protected for a while");
	});

	it("lets a viewer back in after being bumped, keeping their merit", () => {
		const e = new TempleEngine();
		fill(e);
		e.apply(join(999), T0 + 2000); // bumps u1
		assert.ok(!e.active.has("u1"));
		const rec = e.registry.get("u1");
		assert.equal(rec.merit, 1);
		e.apply(join(1), T0 + 3000);
		assert.ok(e.active.has("u1"));
	});
});

describe("incense", () => {
	it("starts with the minimum standing", () => {
		const e = new TempleEngine();
		assert.equal(e.stickCount(), CONFIG.incense.minimum);
	});

	it("grows as sticks are lit and reports the change once", () => {
		const e = new TempleEngine();
		const first = ops(e.apply(chat(1, "thắp hương"), T0), "incense");
		assert.equal(first.length, 1);
		assert.equal(first[0].count, 3);
		e.apply(chat(2, "thắp hương"), T0 + 1);
		e.apply(chat(3, "thắp hương"), T0 + 2);
		assert.equal(e.stickCount(), 9);
		assert.equal(ops(e.apply(like(1, 1), T0 + 3), "incense").length, 0, "no change, no command");
	});

	it("burns out on sweep and says so", () => {
		const e = new TempleEngine();
		e.apply(chat(1, "thắp hương"), T0);
		e.apply(chat(2, "thắp hương"), T0 + 1);
		assert.equal(e.stickCount(), 6);
		const cmds = e.sweep(T0 + CONFIG.incense.burnMs + 10);
		assert.equal(ops(cmds, "incense")[0]?.count, CONFIG.incense.minimum);
	});

	it("is bounded, however much is lit", () => {
		const e = new TempleEngine();
		for (let n = 1; n <= 50; n++) e.apply(gift(n, 5), T0 + n);
		assert.equal(e.sticks.length, CONFIG.incense.maximum);
	});
});

describe("board", () => {
	it("lists the top rows by merit with counters", () => {
		const e = new TempleEngine();
		const rows = CONFIG.hud.boardRows;
		for (let n = 1; n <= rows + 2; n++) e.apply(gift(n, n), T0 + n);
		const board = ops(e.apply(like(1, 1), T0 + 100), "board")[0];
		assert.equal(board.top.length, rows);
		assert.deepEqual(board.top.slice(0, 3).map((t) => t.id), [`u${rows + 2}`, `u${rows + 1}`, `u${rows}`]);
		assert.ok(board.totals.merit > 0);
	});

	it("is sent only when something on it changed", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		assert.equal(ops(e.apply(join(1), T0 + 100), "board").length, 0);
		assert.equal(ops(e.apply(like(1, 1), T0 + 200), "board").length, 1);
	});
});

describe("sweep", () => {
	it("removes the silent and closes the gap", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		e.apply(join(2), T0 + 1);
		e.apply(join(3), T0 + 2);
		e.apply(chat(2, "hay quá"), T0 + CONFIG.activeTTL);
		e.apply(chat(3, "hay quá"), T0 + CONFIG.activeTTL);
		const cmds = e.sweep(T0 + CONFIG.activeTTL + 10);
		assert.deepEqual(ops(cmds, "despawn").map((d) => d.id), ["u1"]);
		assert.ok(seatOf(e, 2) < 2 && seatOf(e, 3) < 2, "the remaining viewers move up");
	});

	it("does nothing when nothing has changed", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		assert.deepEqual(e.sweep(T0 + 1000), []);
	});
});

describe("registry stays bounded", () => {
	it("forgets a silent viewer with no gifts, and keeps a gifter", () => {
		const e = new TempleEngine();
		e.apply(chat(1), T0);
		e.apply(gift(2, 5), T0);
		const later = T0 + CONFIG.activeTTL + CONFIG.registryIdleMs + 1000;
		e.sweep(later);
		assert.equal(e.active.size, 0);
		assert.ok(!e.registry.has("u1"), "a comment-only record has nothing to restore");
		assert.ok(e.registry.has("u2"), "a gifter's standing is worth keeping");
	});

	it("holds the cap even under churn", () => {
		const cfg = { ...CONFIG, maxRegistry: 50 };
		const e = new TempleEngine(cfg);
		for (let n = 0; n < 400; n++) e.apply(join(n), T0 + n);
		e.sweep(T0 + CONFIG.activeTTL + 1000);
		assert.ok(e.registry.size <= 50, `registry grew to ${e.registry.size}`);
	});
});

describe("persistence seam", () => {
	const saved = {
		version: 1,
		fish: [{ id: "u1", name: "Cũ", avatar: "", coins: 100, visits: 3, lastSeen: T0 }],
	};

	it("rebuilds merit from lifetime coins at the restore rate", () => {
		const e = new TempleEngine();
		assert.equal(e.restore(saved), 1);
		assert.equal(e.registry.get("u1").merit, 100 * CONFIG.merit.restorePerCoin);
	});

	it("seats a returning gifter above a newcomer", () => {
		const e = new TempleEngine();
		e.restore(saved);
		e.apply(join(2), T0 + 1);
		e.apply(join(1), T0 + 2);
		assert.equal(seatOf(e, 1), 0);
		assert.equal(seatOf(e, 2), 1);
	});

	it("restores nothing from a payload it does not know", () => {
		const e = new TempleEngine();
		assert.equal(e.restore({ version: 99, fish: [] }), 0);
		assert.equal(e.restore(null), 0);
	});

	it("forget removes a viewer everywhere and re-seats the rest", () => {
		const e = new TempleEngine();
		e.apply(join(1), T0);
		e.apply(join(2), T0 + 1);
		e.forget("u1");
		assert.ok(!e.active.has("u1") && !e.registry.has("u1"));
		assert.equal(seatOf(e, 2), 0);
	});
});

describe("fortunes data", () => {
	it("has a valid shape for every quẻ", () => {
		assert.ok(FORTUNES.length > 0);
		const numbers = new Set();
		for (const f of FORTUNES) {
			assert.ok(Number.isInteger(f.number) && !numbers.has(f.number), `duplicate or bad number ${f.number}`);
			numbers.add(f.number);
			for (const k of ["rank", "title", "poem", "meaning"]) {
				assert.ok(typeof f[k] === "string" && f[k].length > 0, `quẻ ${f.number} missing ${k}`);
			}
			assert.equal(f.poem.split("\n").length, 4, `quẻ ${f.number} poem must be 4 lines`);
		}
	});
});
