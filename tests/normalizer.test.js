/**
 * Normalizer tests — the contract boundary.
 *
 * This is the only place raw TikTok payloads become contract shapes, so it is
 * the only place that can get the streak rule and the coin total right on
 * behalf of every consumer. When these pass, no view has to know that streaks
 * exist.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	categorizeGift,
	normalizeChat,
	normalizeGift,
	normalizeJoin,
	normalizeLike,
	normalizeUser,
} from "../src/lib/tiktokEventNormalizer.js";

/** A v2-shaped user, as tiktok-live-connector 2.x delivers it. */
const rawUser = (over = {}) => ({
	uniqueId: "thopham",
	nickname: "Thọ",
	avatarThumb: { urlList: ["https://cdn.test/big.jpg", "https://cdn.test/small.jpg"] },
	...over,
});

/*
 * Shapes below are copied from a recorded real stream, not from docs.
 * v2 puts the gift in `gift`, names it `name`, and flags streakability with
 * `type` — `giftDetails`/`giftName`/`giftType` do not exist. Getting this wrong
 * gave every gift the name "Unknown Gift" and collapsed no streaks at all.
 */

/** A streakable (type 1) raw gift tick — a real Rose. */
const rawStreak = (repeatCount, repeatEnd, over = {}) => ({
	user: rawUser(),
	giftId: "5655",
	repeatCount,
	repeatEnd: repeatEnd ? 1 : 0,
	gift: { id: "5655", name: "Rose", type: 1, diamondCount: 1 },
	...over,
});

/** A one-shot (type 2) raw gift — a real Love You, which arrives with repeatEnd 0. */
const rawOneShot = (over = {}) => ({
	user: rawUser(),
	giftId: "6671",
	repeatCount: 1,
	repeatEnd: 0,
	gift: { id: "6671", name: "Love You", type: 2, diamondCount: 199 },
	...over,
});

/** The v1 shape, still accepted so an upstream change degrades rather than breaks. */
const rawLegacy = (over = {}) => ({
	user: rawUser(),
	giftId: "6246",
	repeatCount: 1,
	repeatEnd: 1,
	giftDetails: { giftName: "Galaxy", giftType: 0, diamondCount: 1000 },
	...over,
});

describe("normalizeUser", () => {
	it("reads the v2 nested shape", () => {
		const u = normalizeUser({ user: rawUser() });
		assert.equal(u.uniqueId, "thopham");
		assert.equal(u.nickname, "Thọ");
	});

	it("still reads the v1 flattened shape", () => {
		const u = normalizeUser(rawUser());
		assert.equal(u.uniqueId, "thopham");
	});

	it("picks the smallest avatar offered", () => {
		// TikTok orders largest first; 150 sprites want the cheap one.
		const u = normalizeUser({ user: rawUser() });
		assert.equal(u.profilePictureUrl, "https://cdn.test/small.jpg");
	});

	it("returns a string, never undefined, when the avatar is missing", () => {
		const u = normalizeUser({ user: rawUser({ avatarThumb: undefined }) });
		assert.equal(u.profilePictureUrl, "");
	});

	it("falls back through displayId and id for identity", () => {
		assert.equal(normalizeUser({ user: { displayId: "abc" } }).uniqueId, "abc");
		assert.equal(normalizeUser({ user: { id: 12345 } }).uniqueId, "12345");
	});
});

describe("categorizeGift — tiers on the TOTAL", () => {
	it("maps totals to tiers", () => {
		assert.equal(categorizeGift(1), "small");
		assert.equal(categorizeGift(9), "small");
		assert.equal(categorizeGift(10), "medium");
		assert.equal(categorizeGift(99), "medium");
		assert.equal(categorizeGift(100), "large");
	});
});

describe("normalizeGift — streak collapsing", () => {
	it("drops every tick of a streak in progress", () => {
		for (let i = 1; i < 20; i++) {
			assert.equal(normalizeGift(rawStreak(i, false)), null, `tick ${i} escaped`);
		}
	});

	it("emits exactly one event, on the terminating tick", () => {
		let emitted = 0;
		for (let i = 1; i <= 20; i++) {
			if (normalizeGift(rawStreak(i, i === 20))) emitted++;
		}
		assert.equal(emitted, 1);
	});

	it("carries the whole streak's total on that one event", () => {
		const g = normalizeGift(rawStreak(20, true));
		assert.equal(g.count, 20);
		assert.equal(g.unitCoins, 1);
		assert.equal(g.coins, 20);
	});

	it("tiers a streak on its total, not its unit price", () => {
		// 20 Roses at 1 coin is 20 coins — medium. Tiering the unit price
		// would call it small and under-reward the viewer.
		assert.equal(normalizeGift(rawStreak(20, true)).tier, "medium");
		assert.equal(normalizeGift(rawStreak(1, true)).tier, "small");
		assert.equal(normalizeGift(rawStreak(150, true)).tier, "large");
	});

	it("passes a non-streakable gift straight through", () => {
		const g = normalizeGift(rawOneShot());
		assert.notEqual(g, null);
		assert.equal(g.coins, 199);
		assert.equal(g.tier, "large");
	});

	it("does not drop a one-shot gift just because repeatEnd is 0", () => {
		// Observed on a real stream: a type-2 gift arrives with repeatEnd 0.
		// Gating on repeatEnd alone would silently swallow every single gift
		// that is not part of a streak.
		const g = normalizeGift(rawOneShot({ repeatEnd: 0 }));
		assert.notEqual(g, null);
		assert.equal(g.giftName, "Love You");
	});

	it("reproduces a real recorded session exactly", () => {
		// Five raw messages from one live: a Love You, then a 5-Rose streak,
		// then a single Rose. Correct handling delivers three gifts worth 205
		// coins in total.
		const session = [
			rawOneShot(),
			rawStreak(5, false),
			rawStreak(5, true),
			rawStreak(1, false),
			rawStreak(1, true),
		].map((r) => normalizeGift(r));

		const delivered = session.filter(Boolean);
		assert.equal(delivered.length, 3, "streaks did not collapse");
		assert.deepEqual(
			delivered.map((g) => `${g.giftName} x${g.count}`),
			["Love You x1", "Rose x5", "Rose x1"],
		);
		assert.equal(delivered.reduce((s, g) => s + g.coins, 0), 205);
	});
});

describe("normalizeGift — the v1 shape still degrades gracefully", () => {
	it("reads giftDetails when gift is absent", () => {
		const g = normalizeGift(rawLegacy());
		assert.equal(g.giftName, "Galaxy");
		assert.equal(g.coins, 1000);
	});
});

describe("normalizeGift — shape", () => {
	it("reads gift details from the v2 nested location", () => {
		const g = normalizeGift(rawOneShot());
		assert.equal(g.giftName, "Love You");
		assert.equal(g.giftId, 6671);
	});

	it("coerces the string ids TikTok sends to numbers", () => {
		const g = normalizeGift(rawOneShot());
		assert.equal(typeof g.giftId, "number");
	});

	it("survives a gift with no details at all", () => {
		const g = normalizeGift({ user: rawUser() });
		assert.equal(g.giftName, "Unknown Gift");
		assert.equal(g.count, 1);
		assert.equal(g.coins, 1);
	});

	it("treats a zero repeatCount as one unit", () => {
		const g = normalizeGift(rawOneShot({ repeatCount: 0 }));
		assert.equal(g.count, 1);
		assert.equal(g.coins, 199);
	});

	it("exposes no streak plumbing to consumers", () => {
		const g = normalizeGift(rawOneShot());
		for (const gone of ["giftKind", "repeatEnd", "repeatCount", "giftValue", "giftType"]) {
			assert.equal(gone in g, false, `${gone} leaked into the contract`);
		}
	});
});

describe("normalizeChat / normalizeLike / normalizeJoin", () => {
	// The field names below are taken from a real recorded stream, not from
	// documentation. Reading only the v1 names shipped two silent failures:
	// every comment normalised to "" and was dropped as empty, and every like
	// reported a count of zero.
	it("reads the comment text from the v2 field", () => {
		const c = normalizeChat({ user: rawUser(), content: "Hay Quá" });
		assert.equal(c.comment, "Hay Quá");
	});

	it("still reads the v1 comment field", () => {
		const c = normalizeChat({ user: rawUser(), comment: "Hay Quá" });
		assert.equal(c.comment, "Hay Quá");
	});

	it("turns TikTok emote shortcodes into emoji", () => {
		// 39% of comments on a real stream carried one; rendering them verbatim
		// puts "[heart][heart]" in a speech bubble on someone's broadcast.
		const c = normalizeChat({ user: rawUser(), content: "hay quá [heart][thumb]" });
		assert.equal(c.comment, "hay quá ❤️👍");
	});

	it("leaves an unknown shortcode alone rather than deleting it", () => {
		// Creators have their own stickers. A bracketed word is not great; a
		// silently emptied comment is worse.
		const c = normalizeChat({ user: rawUser(), content: "[heart][rosiekisskiss]" });
		assert.equal(c.comment, "❤️[rosiekisskiss]");
	});

	it("drops a comment that fails the filter", () => {
		assert.equal(normalizeChat({ user: rawUser(), content: "zalo 0912345678" }), null);
	});

	it("reads like counts from the v2 fields", () => {
		const l = normalizeLike({ user: rawUser(), count: 15, total: 39198 });
		assert.equal(l.likeCount, 15);
		assert.equal(l.totalLikeCount, 39198);
	});

	it("still reads the v1 like fields", () => {
		const l = normalizeLike({ user: rawUser(), likeCount: 5, totalLikeCount: 900 });
		assert.equal(l.likeCount, 5);
		assert.equal(l.totalLikeCount, 900);
	});

	it("normalizes a room entry to just a viewer", () => {
		const j = normalizeJoin({ user: rawUser() });
		assert.equal(j.user.uniqueId, "thopham");
		assert.equal(typeof j.timestamp, "number");
	});
});
