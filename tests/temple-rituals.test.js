/**
 * Temple ritual rules: what a comment means, what a like is worth, and when
 * each pose of a prostration happens.
 *
 * The rule most worth pinning is the accent handling. Vietnamese viewers type
 * both ways, and several keywords collide with ordinary words once the accents
 * are gone ("chuông" / "chương", "cầu" / "câu" / "cậu", "quẻ" / "quê").
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CONFIG } from "../public/games/temple/config.js";
import {
	clipWish,
	detectIntent,
	foldText,
	poseAt,
	ritualTimeline,
	strikeForLikes,
	wavePoseAt,
} from "../public/games/temple/rituals.js";

const kind = (s) => detectIntent(s).kind;

describe("foldText", () => {
	it("drops accents, folds case and đ, collapses spaces", () => {
		assert.equal(foldText("Xin  Xăm Nhé"), "xin xam nhe");
		assert.equal(foldText("Đức Phật"), "duc phat");
		assert.equal(foldText(null), "");
	});
});

describe("detectIntent — keywords", () => {
	it("recognises each ritual", () => {
		assert.equal(kind("xin xăm"), "fortune");
		assert.equal(kind("gieo quẻ đầu năm"), "fortune");
		assert.equal(kind("thỉnh chuông"), "bell");
		assert.equal(kind("gõ mõ đi"), "strike");
		assert.equal(kind("tụng kinh"), "strike");
		assert.equal(kind("thắp hương"), "incense");
		assert.equal(kind("Dâng hương cho Phật"), "incense");
		assert.equal(kind("bái phật"), "incense");
		assert.equal(kind("Nam mô A Di Đà Phật"), "prayer");
		assert.equal(kind("cầu cho gia đình bình an"), "incense");
		assert.equal(kind("chúc cả nhà"), "prayer");
	});

	it("matches with no accents at all", () => {
		assert.equal(kind("xin xam"), "fortune");
		assert.equal(kind("thinh chuong"), "bell");
		assert.equal(kind("thap huong"), "incense");
		assert.equal(kind("cau binh an"), "incense");
		assert.equal(kind("chuc ca nha"), "prayer");
	});

	it("lights incense when the comment opens with 'cầu'", () => {
		assert.equal(kind("cầu bình an"), "incense");
		assert.equal(kind("Cầu cho cả nhà khỏe mạnh"), "incense");
		assert.equal(kind("  CẦU   tài lộc"), "incense");
		assert.equal(kind("🙏 cầu bình an"), "incense", "leading emoji is not a word");
		assert.equal(kind("- cầu an"), "incense");
		assert.equal(kind("cau tai loc"), "incense", "typed with no accents at all");
	});

	it("keeps 'cầu' in the middle of a sentence a prayer scroll", () => {
		assert.equal(kind("con xin cầu bình an"), "prayer");
		assert.equal(kind("mọi người cùng cầu nguyện"), "prayer");
	});

	it("does not light incense for 'cầu' look-alikes or half-accented typing", () => {
		assert.equal(kind("cậu ơi cho hỏi"), "plain");
		assert.equal(kind("câu hỏi hay"), "plain");
		assert.equal(kind("cau ơi cho hỏi"), "plain", "an accent elsewhere makes a bare 'cau' ambiguous");
		assert.equal(kind("cầuvồng đẹp"), "plain", "a longer word is not 'cầu'");
	});

	it("trades a miss for no false positive when a risky single word is half-accented", () => {
		// An unaccented "chuc" is "chúc" or "chức" (position). Once the comment
		// shows the writer does use accents, a bare "chuc" is ambiguous, so it
		// stays a plain comment rather than becoming a prayer scroll by guesswork.
		assert.equal(kind("chuc cả nhà"), "plain");
		assert.equal(kind("chức vụ của tôi"), "plain");
		assert.equal(kind("chúc cả nhà"), "prayer");
	});

	it("matches a phrase typed with accents on only part of it", () => {
		assert.equal(kind("xin xam nhé"), "fortune");
		assert.equal(kind("thap hương"), "incense");
	});

	it("is not fooled by case or spacing", () => {
		assert.equal(kind("  XIN   XĂM  "), "fortune");
		assert.equal(kind("NAM MÔ"), "prayer");
	});
});

describe("detectIntent — look-alikes stay plain", () => {
	it("does not ring the bell for 'chương trình'", () => {
		assert.equal(kind("chương trình hay quá"), "plain");
	});

	it("does not pray for 'câu' or 'cậu'", () => {
		assert.equal(kind("cậu ơi cho hỏi"), "plain");
		assert.equal(kind("câu hỏi hay"), "plain");
	});

	it("does not draw a fortune for 'quê'", () => {
		assert.equal(kind("quê mình ở Nghệ An"), "plain");
	});

	it("matches whole words only", () => {
		assert.equal(kind("queen"), "plain");
		assert.equal(kind("que"), "fortune", "a lone unaccented 'que' is a typed-plain 'quẻ'");
	});
});

describe("detectIntent — precedence and thresholds", () => {
	it("fortune outranks everything, incense outranks prayer", () => {
		assert.equal(kind("xin xăm cầu bình an"), "fortune");
		assert.equal(kind("thắp hương cầu bình an"), "incense");
		assert.equal(kind("thỉnh chuông cầu bình an"), "bell");
	});

	it("ignores comments too short to mean anything", () => {
		assert.equal(kind("1"), "none");
		assert.equal(kind("ok"), "none");
		assert.equal(kind(""), "none");
		assert.equal(kind(undefined), "none");
	});

	it("treats any other real comment as plain worship", () => {
		assert.equal(kind("hay quá"), "plain");
		assert.equal(kind("chào cả nhà"), "plain");
	});
});

describe("strikeForLikes", () => {
	it("is one merit per heart", () => {
		assert.deepEqual(strikeForLikes(3), { hits: 3, merit: 3 });
	});

	it("caps a burst so a bot cannot buy the leaderboard", () => {
		assert.deepEqual(strikeForLikes(9999), { hits: CONFIG.merit.likeMaxPerEvent, merit: CONFIG.merit.likeMaxPerEvent });
	});

	it("survives garbage", () => {
		assert.deepEqual(strikeForLikes(undefined), { hits: 0, merit: 0 });
		assert.deepEqual(strikeForLikes(-5), { hits: 0, merit: 0 });
		assert.deepEqual(strikeForLikes("abc"), { hits: 0, merit: 0 });
	});
});

describe("clipWish", () => {
	it("collapses whitespace and leaves short text alone", () => {
		assert.equal(clipWish("  cầu   bình an "), "cầu bình an");
	});

	it("clips to the limit, ellipsis included", () => {
		const out = clipWish("a".repeat(200), 20);
		assert.equal(out.length, 20);
		assert.ok(out.endsWith("…"));
	});
});

describe("ritualTimeline", () => {
	it("walks, kneels, bows three times, then settles", () => {
		const t = ritualTimeline();
		assert.equal(t.walkMs, CONFIG.ritual.walkMs);
		assert.equal(t.steps[0][1], "walk1");
		assert.equal(t.steps[1][1], "walk2");
		assert.equal(t.steps.filter(([, p]) => p === "prostrateDeep").length, CONFIG.ritual.bows);
		assert.equal(t.steps.at(-1)[1], "kneel");
		assert.equal(t.durationMs, CONFIG.ritual.finishMs);
	});

	it("is in time order, or poseAt would skip frames", () => {
		for (const opts of [{}, { walk: false }, { bows: false }]) {
			const { steps } = ritualTimeline(opts);
			for (let i = 1; i < steps.length; i++) {
				assert.ok(steps[i][0] >= steps[i - 1][0], `step ${i} goes back in time for ${JSON.stringify(opts)}`);
			}
		}
	});

	it("skips the walk for a ritual done kneeling", () => {
		const t = ritualTimeline({ walk: false });
		assert.equal(t.walkMs, 0);
		assert.ok(!t.steps.some(([, p]) => p === "walk1"));
		assert.equal(t.steps[0][1], "kneel");
	});

	it("only walks and waits when there are no bows", () => {
		const t = ritualTimeline({ bows: false });
		assert.ok(!t.steps.some(([, p]) => p === "prostrateDeep"));
		assert.equal(t.steps.at(-1)[1], "kneel");
	});

	it("poseAt returns the last pose started", () => {
		const { steps } = ritualTimeline();
		assert.equal(poseAt(steps, 0), "walk1");
		assert.equal(poseAt(steps, CONFIG.ritual.stepMs + 1), "walk2");
		assert.equal(poseAt(steps, CONFIG.ritual.walkMs + 1), "kneelDown");
		assert.equal(poseAt(steps, CONFIG.ritual.walkMs + 200), "kneel");
		assert.equal(poseAt(steps, CONFIG.ritual.bowsStartMs + 500), "prostrateDeep");
		assert.equal(poseAt(steps, 1e9), "kneel");
	});
});

describe("wavePoseAt", () => {
	it("bows deep in the middle and is kneeling before and after", () => {
		assert.equal(wavePoseAt(-10), "kneel");
		assert.equal(wavePoseAt(100), "forehead");
		assert.equal(wavePoseAt(400), "prostrateDeep");
		assert.equal(wavePoseAt(2000), "kneel");
	});
});
