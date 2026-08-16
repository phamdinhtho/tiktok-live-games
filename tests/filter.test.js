/**
 * Content filter tests.
 *
 * The false-positive suite matters more than the blocking suite. A filter that
 * misses a slur is a bad moment; a filter that silently eats ordinary comments
 * makes the overlay look broken and nobody reports it, because the viewer never
 * learns their comment vanished.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkText, cleanName } from "../src/filter/index.js";
import { normalize } from "../src/filter/vietnamese.js";

/**
 * Invisible characters are built rather than pasted in.
 * Embedding them literally makes the test unreviewable — and a stray NUL byte
 * makes git treat this whole file as binary.
 */
const ZWSP = String.fromCharCode(0x200b); // zero-width space
const NUL = String.fromCharCode(0x00); // control character

/** Insert a separator between every character, e.g. h<ZWSP>e<ZWSP>l<ZWSP>l<ZWSP>o */
const split = (s, sep = ZWSP) => s.split("").join(sep);

describe("normalize", () => {
	it("strips Vietnamese diacritics", () => {
		assert.equal(normalize("Tiếng Việt có dấu").spaced, "tieng viet co dau");
	});

	it("folds đ to d", () => {
		assert.equal(normalize("Đường").compact, "duong");
	});

	it("folds leetspeak digits back to letters", () => {
		assert.equal(normalize("ch4o c4c b4n").spaced, "chao cac ban");
	});

	it("removes zero-width characters used to split words", () => {
		assert.equal(normalize(split("hello")).compact, "hello");
	});

	it("collapses repeated letters to two", () => {
		assert.equal(normalize("hayyyyyy").compact, "hayy");
	});

	it("collapses runs that separators were hiding", () => {
		// "d.m.m.m" must reduce the same way "dmmm" does, or padding defeats it.
		assert.equal(normalize("d.m.m.m").compact, "dmm");
		assert.equal(normalize("dmmm").compact, "dmm");
	});

	it("does not turn exclamation marks into letters", () => {
		assert.equal(normalize("hay quá!!!").spaced, "hay qua");
	});

	it("survives non-string input", () => {
		assert.deepEqual(normalize(null), { compact: "", spaced: "" });
		assert.deepEqual(normalize(undefined), { compact: "", spaced: "" });
		// Every leetspeak digit is folded: 1→i, 3→e, 4→a, 5→s. 2 has no letter
		// it resembles closely enough to be worth mapping, so it stays.
		assert.equal(normalize(12345).compact, "i2eas");
	});
});

describe("checkText — ordinary comments must pass", () => {
	const allowed = [
		"hay quá",
		"chào cả nhà",
		"ad ơi mở bài kia đi",
		"1",
		"😍😍😍",
		"ai ở Hà Nội điểm danh",
		"CHO XIN 1 TYM",
		"stream lúc mấy giờ v ad",
		"đẹp trai ghê",
		"admin ơi",             // contains "dm" — must not trip substring logic
		"cảm ơn Đại ca nhiều",
		"số 1 luôn",
		"2k5 đây",
		"nhà mình ở quận 7",
		"hôm nay 20/10 chúc mừng",
		// Missing spaces after a full stop must not read as a domain — this is
		// why the domain pattern uses a TLD allowlist and not \.[a-z]{2,}
		"hay quá.tôi thích bài này",
		"mình ở tp.hcm nhé",
		"ok.bye ad",
		"v.v và v.v",
	];

	for (const text of allowed) {
		it(`allows ${JSON.stringify(text)}`, () => {
			const r = checkText(text);
			assert.equal(r.ok, true, `blocked as "${r.reason}"`);
		});
	}
});

describe("checkText — structural spam must be blocked", () => {
	const blocked = [
		["lh 0912345678 nhé", "phone"],
		["stk 19001234567 vietcombank", "long_number"],
		["vào https://example.com nhận quà", "link"],
		["truy cập www.example.com", "link"],
		["vào web abc.xyz nhận quà", "domain"],
		["tải app tại tainhanh.top", "domain"],
		["ghé fb.com/abcd", "domain"],
		["telegram t.me/abcxyz", "off_platform"],
		["mail cho mình abc@example.com", "email"],
		["kết bạn zalo nhé", "off_platform"],
		["ib telegram", "off_platform"],
		["chuyển momo giúp mình", "off_platform"],
	];

	for (const [text, reason] of blocked) {
		it(`blocks ${JSON.stringify(text)} as ${reason}`, () => {
			const r = checkText(text);
			assert.equal(r.ok, false);
			assert.equal(r.reason, reason);
		});
	}
});

describe("checkText — edge cases", () => {
	it("rejects empty and whitespace-only text", () => {
		assert.equal(checkText("").reason, "empty");
		assert.equal(checkText("   ").reason, "empty");
	});

	it("rejects text that is only invisible characters", () => {
		assert.equal(checkText(ZWSP.repeat(3)).reason, "empty");
		assert.equal(checkText(NUL + " " + ZWSP).reason, "empty");
	});

	it("rejects non-strings rather than throwing", () => {
		assert.equal(checkText(null).reason, "not_text");
		assert.equal(checkText(undefined).reason, "not_text");
		assert.equal(checkText(42).reason, "not_text");
		assert.equal(checkText({}).reason, "not_text");
	});

	it("rejects a wall of text", () => {
		assert.equal(checkText("a".repeat(121)).reason, "too_long");
	});

	it("allows text right at the length limit", () => {
		assert.equal(checkText("a".repeat(120)).ok, true);
	});

	it("does not let a stateful regex skip every other match", () => {
		// A /g regex keeps lastIndex between calls. Same input twice must give
		// the same verdict.
		const text = "gọi 0912345678";
		assert.equal(checkText(text).ok, false);
		assert.equal(checkText(text).ok, false);
	});
});

describe("cleanName", () => {
	it("keeps an ordinary name unchanged", () => {
		assert.equal(cleanName("Minh Anh"), "Minh Anh");
	});

	it("keeps emoji and decorated names", () => {
		assert.equal(cleanName("🌸 Hương 🌸"), "🌸 Hương 🌸");
		assert.equal(cleanName("ミ★ Bé Na ★彡"), "ミ★ Bé Na ★彡");
	});

	it("truncates rather than rejecting a long name", () => {
		const out = cleanName("nguyenvanaaaaaaaaaaaaaaaaaaaaaaaaaa");
		assert.equal(out.length, 20);
		assert.notEqual(out, "Khách");
	});

	it("falls back for a name that is contact spam", () => {
		assert.equal(cleanName("zalo 0912345678"), "Khách");
	});

	it("strips invisible padding but keeps the visible name", () => {
		assert.equal(cleanName(ZWSP + "Minh Anh" + ZWSP), "Minh Anh");
	});

	it("falls back for empty, invisible and non-string names", () => {
		assert.equal(cleanName(""), "Khách");
		assert.equal(cleanName("   "), "Khách");
		assert.equal(cleanName(ZWSP.repeat(2)), "Khách");
		assert.equal(cleanName(null), "Khách");
		assert.equal(cleanName(undefined), "Khách");
	});

	it("never returns an empty string", () => {
		for (const input of ["", " ", null, undefined, NUL, ZWSP, 0, {}]) {
			assert.ok(cleanName(input).length > 0, `empty for ${String(input)}`);
		}
	});
});
