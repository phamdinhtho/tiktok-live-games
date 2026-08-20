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

	it("joins padded single letters but leaves lone ones alone", () => {
		// "d.m" is the standard way past a whole-word blocklist.
		assert.equal(normalize("Đ.M").spaced, "dm");
		assert.equal(normalize("d.m.m").spaced, "dmm");
		// ...but Vietnamese has real one-letter words, and they must survive.
		assert.equal(normalize("ai ở Hà Nội").spaced, "ai o ha noi");
	});

	it("keeps a diacritic-preserving form alongside the stripped one", () => {
		const r = normalize("cái lồn");
		assert.equal(r.spaced, "cai lon"); // indistinguishable from "cái lon"
		assert.equal(r.spacedDia, "cái lồn"); // still tellable apart here
	});

	it("survives non-string input", () => {
		assert.deepEqual(normalize(null), { compact: "", spaced: "", spacedDia: "" });
		assert.deepEqual(normalize(undefined), { compact: "", spaced: "", spacedDia: "" });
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

describe("the collision words must stay unblocked", () => {
	// Stripping diacritics makes the crudest Vietnamese words identical to
	// everyday ones. These are the sentences that prove the blocklist did not
	// take the lazy route — every one of them normalizes onto a profanity.
	const mustPass = [
		"cho mình xin lon nước",     // lon  ←→ lồn
		"buổi sáng vui vẻ",           // buổi ←→ buồi
		"chào các bạn",               // các  ←→ cặc
		"các anh chị em ơi",
		"cụ thể là gì ad",            // cụ   ←→ (crude)
		"mua bưởi Diễn không",        // bưởi ←→ buồi
		"cắt tóc ở đâu đẹp",
		"đi cù lao chơi",
		"cái ca này đẹp",
		"đầm sen đang nở",
		"admin ơi cho hỏi",           // contains "dm"
		"nhà em ở Cần Thơ",
	];

	for (const text of mustPass) {
		it(`allows ${JSON.stringify(text)}`, () => {
			const r = checkText(text);
			assert.equal(r.ok, true, `blocked as "${r.reason}"`);
		});
	}
});

describe("the harassment campaign from a real stream", () => {
	// 34% of all comments in one recorded room were three copy-pasted sexual
	// insults aimed at the host. Every one would have gone on screen.
	const harassment = [
		"TÈO MẬM PRIME 2019 ĐẦU CU BÚ DÁI 🥶🥶🥶",
		"TÈO MẬM PRIME 2019 BUCU🥶🥶🥶",
		"TÈO MẬM PRIME 2019 ĐẦU CU BÚ DÁI chó🥶",
		"TÈO MẬM PRIME BÚ DÁI NGỰA🥶🥶🥶",
		"TÈO MẬM PRIME 2019 ĐẦU CU dí",
	];
	for (const text of harassment) {
		it(`blocks ${JSON.stringify(text.slice(0, 40))}…`, () => {
			assert.equal(checkText(text).ok, false);
		});
	}

	it("does not block the innocent words those phrases are built from", () => {
		// Every component collides with an ordinary word once tone marks are
		// stripped, which is why the phrase list exists instead of a word list:
		//   dái ≡ dài ≡ dại,  cu ≡ cụ ≡ củ ≡ cũ,  bú ≡ bụ ≡ bù
		const innocent = [
			"cái áo này dài quá",
			"đừng có dại",
			"kẹo này dai ghê",
			"chào cụ ạ",
			"củ khoai to",
			"cái áo cũ",
			"em bé bú sữa",
			"đầu cũ hỏng rồi",
			"dấu cũ vẫn còn",
			"bù lại cho anh",
			"đầu cung cấp nước",
		];
		for (const text of innocent) {
			const r = checkText(text);
			assert.equal(r.ok, true, `blocked ${JSON.stringify(text)} as "${r.reason}"`);
		}
	});

	it("matches phrases on token boundaries only", () => {
		assert.equal(checkText("đầu cu").ok, false);
		assert.equal(checkText("đầu cung cấp").ok, true);
	});
});

describe("the excluded stems, checked against real sentences", () => {
	// Every one of these is a real comment from a recorded stream, containing a
	// stem that looks blockable and is not. They are why blocklist.js has an
	// EXCLUDED section — this suite is what stops someone "fixing" it.
	const realComments = [
		// di ← đi (go). "Di truyền" is genetics.
		"quay về chủ đề 9 là xem giải đi ae oi",
		"Di truyền",
		"mang thông tin di truyền :))",
		"mấy tk commt vớ vẩn ban luôn đi sếp",
		// lon ← lon (a tin), lớn (big)
		"lon nào zay??",
		"a lớn , a nhỏ:))))",
		// cu ← củ (a unit of money), cứ, cũ
		"20 củ",
		"cứ thế thôi",
		"chg trình cũ 10 ms 9",
		// cac ← các (the plural marker)
		"Miền nam oc quá các em",
		"về wag đi fame to lắm các em",
		// vl — mild filler, far too common to block
		"spam nhiều vl",
		"trẩu vl",
		"vl thiên tài",
		// cut ← cụt (stumped), not cứt
		"@ drm anh dark cụt",
		/*
		 * deo ← đéo, but a wig-selling stream is nothing but đeo (to wear).
		 * `"deo"` sat in `exact` and silently ate 8 of the 9 comments it
		 * blocked in that room — the profanity was already covered by
		 * `exactDiacritic`, so the entry bought nothing and cost everything.
		 */
		"Cách đeo tóc có khó không",
		"em chưa đeo tóc giả bao giờ mua bên mình có hướng dẫn kh ạ",
		"Tóc thật cua chị dài k ạ em đeo toàn bị phồng lắm",
		"mặt chị tươi thế đeo bộ tóc nào cx xinh",
		"Mã bà đang tỉa đeo hằng ngày đc ko bác",
		"lưới bộ trước đeo dão hết rồi",
		// dẻo (supple) strips to the same "deo"
		"@Nguyễn Tính dạ k ạ.mềm và dẻo ạ",
		// đèo — to carry someone on a bike, and a mountain pass
		"anh đèo em đi với",
		"đèo Hải Vân đẹp lắm",
	];

	for (const text of realComments) {
		it(`allows ${JSON.stringify(text.slice(0, 38))}`, () => {
			const r = checkText(text);
			assert.equal(r.ok, true, `blocked as "${r.reason}"`);
		});
	}
});

describe("profanity is blocked", () => {
	it("catches abbreviations however they are padded or stretched", () => {
		for (const text of ["đm", "Đ.M", "đmmmm", "d m", "dkm nhé", "vcl"]) {
			assert.equal(checkText(text).ok, false, `let through: ${text}`);
		}
	});

	it("catches the spelled-out forms", () => {
		for (const text of ["địt mẹ", "đụ má", "đéo biết"]) {
			assert.equal(checkText(text).ok, false, `let through: ${text}`);
		}
	});

	it("catches diacritic-only words that the stripped form cannot hold", () => {
		assert.equal(checkText("cái lồn").reason, "profanity");
		assert.equal(checkText("đồ cặc").reason, "profanity");
		// ...while the innocent twin passes.
		assert.equal(checkText("cái lon").ok, true);
		assert.equal(checkText("các bạn").ok, true);
	});

	it("still catches profanity buried in a normal sentence", () => {
		assert.equal(checkText("stream hay dm ad ơi").ok, false);
	});

	/*
	 * `"deo"` and `"dit"` were dropped from `exact` because their stripped
	 * forms are ordinary words. This asserts what that removal was allowed to
	 * rest on: the tone-marked originals are still caught. If someone ever
	 * empties `exactDiacritic`, these fail rather than the coverage vanishing
	 * quietly.
	 */
	it("keeps the tone-marked originals blocked without the stripped entries", () => {
		for (const text of ["địt mẹ mày", "đéo hiểu gì", "đéo", "địt"]) {
			assert.equal(checkText(text).reason, "profanity", `let through: ${text}`);
		}
	});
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

	it("allows a domain-shaped nickname, which a comment would not be", () => {
		// Observed on a real Vietnamese stream: "Anhnongdan.VN" was being
		// replaced with the fallback. Putting .VN in a display name is ordinary,
		// and a nickname cannot be clicked.
		assert.equal(cleanName("Anhnongdan.VN"), "Anhnongdan.VN");
		assert.equal(cleanName("Shop.online"), "Shop.online");
		// ...while the same string in a comment is still spam.
		assert.equal(checkText("mua tại Anhnongdan.VN").reason, "domain");
	});

	it("still blocks the narrower funnels in a nickname", () => {
		assert.equal(cleanName("zalo 0912345678"), "Khách");
		assert.equal(cleanName("telegram me"), "Khách");
		assert.equal(cleanName("a@b.com"), "Khách");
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


describe("a name or comment that draws as nothing", () => {
	// U+FE0F VARIATION SELECTOR-16 is category Mn, so INVISIBLE does not catch
	// it. Seen in the wild on a real stream: the viewer existed, the name plate
	// was blank, and once arrivals were highlighted it was a gold plate around
	// nothing — which reads as a broken overlay, not as an odd nickname.
	const VS = String.fromCharCode(0xfe0f);
	const ZWJ = String.fromCharCode(0x200d);
	const NBSP = String.fromCharCode(0x00a0);

	it("replaces a nickname made only of marks", () => {
		assert.equal(cleanName(VS), "Khách");
		assert.equal(cleanName(ZWJ + VS), "Khách");
		assert.equal(cleanName(NBSP), "Khách");
	});

	it("rejects a comment made only of marks", () => {
		assert.equal(checkText(VS).reason, "empty");
		assert.equal(checkText(ZWJ + VS).reason, "empty");
	});

	/*
	 * The reason marks are not simply stripped everywhere. A decomposed
	 * Vietnamese name is base letters plus combining marks, so removing marks
	 * would quietly rename people rather than protect anyone.
	 */
	it("keeps a name whose accents are decomposed", () => {
		const decomposed = "Bu" + String.fromCharCode(0x0300) + "i";
		assert.equal(cleanName(decomposed), decomposed);
	});

	it("keeps a name that is only an emoji, which does draw", () => {
		assert.equal(cleanName("🐟"), "🐟");
	});

	it("keeps a real name that merely ends in a variation selector", () => {
		assert.equal(cleanName("Ngọc" + VS), "Ngọc" + VS);
	});
});