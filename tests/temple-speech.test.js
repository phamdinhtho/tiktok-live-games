/**
 * What the temple says, and how the voice queues it. The queue is the part worth
 * testing: a busy room makes rituals faster than a voice can read, and the rule
 * is that it falls behind by dropping, never by talking about people who left.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { TempleVoice } from "../public/games/temple/speech.js";
import {
	cleanForSpeech,
	speakerName,
	speechFor,
	speechForFortune,
} from "../public/games/temple/speech-text.js";

describe("cleanForSpeech", () => {
	it("drops emoji and symbols, keeps Vietnamese letters", () => {
		assert.equal(cleanForSpeech("🌸 Hương ★ Phật Tử 🌸"), "Hương Phật Tử");
		assert.equal(cleanForSpeech("Cầu bình an, tài lộc!"), "Cầu bình an, tài lộc!");
	});

	it("squeezes a held key and repeated punctuation", () => {
		assert.equal(cleanForSpeech("namooooooo"), "namoo");
		assert.equal(cleanForSpeech("hay quá!!!!!"), "hay quá!");
	});

	it("caps the length without cutting a word in half", () => {
		const out = cleanForSpeech("một hai ba bốn năm sáu bảy tám chín mười", 20);
		assert.ok(out.length <= 20, out);
		assert.ok(!/\s$/.test(out));
		assert.ok("một hai ba bốn năm sáu bảy tám chín mười".startsWith(out));
	});

	it("survives garbage", () => {
		assert.equal(cleanForSpeech(null), "");
		assert.equal(cleanForSpeech(undefined), "");
		assert.equal(cleanForSpeech(42), "42");
	});
});

describe("speakerName", () => {
	it("reads a real name", () => {
		assert.equal(speakerName("Quỳnh_Finn"), "Quỳnh Finn");
	});

	it("falls back when a name is only symbols", () => {
		assert.equal(speakerName("🌸🌸🌸"), "thí chủ");
		assert.equal(speakerName("★彡"), "thí chủ", "no Latin or Vietnamese letters");
		assert.equal(speakerName(""), "thí chủ");
	});
});

describe("speechFor", () => {
	const base = { name: "Minh Tâm", text: "cầu bình an", merit: 15 };

	it("thanks the incense burner by name and says how many sticks", () => {
		const s = speechFor({ ...base, kind: "incense", sticks: 3 });
		assert.ok(s.text.includes("Minh Tâm"));
		assert.ok(s.text.includes("3 nén hương"));
		assert.ok(s.text.includes("cầu bình an"));
	});

	it("reads a prayer with the viewer's words", () => {
		const s = speechFor({ ...base, kind: "prayer" });
		assert.ok(s.text.includes("Lời cầu nguyện của thí chủ Minh Tâm: cầu bình an"));
	});

	it("leaves the wish out when it is empty, as in ?safe=1", () => {
		const s = speechFor({ ...base, kind: "prayer", text: "" });
		assert.ok(!s.text.includes(": ."), s.text);
		assert.ok(s.text.includes("Minh Tâm"));
	});

	it("names the gift and the merit", () => {
		const s = speechFor({ ...base, kind: "offering", giftName: "Hoa hồng", merit: 60 });
		assert.ok(s.text.includes("Hoa hồng"));
		assert.ok(s.text.includes("60 điểm công đức"));
	});

	it("gives the grand ceremony the highest priority", () => {
		const g = speechFor({ ...base, kind: "grand", giftName: "Kim Long", merit: 9950 });
		const i = speechFor({ ...base, kind: "incense" });
		assert.ok(g.priority > i.priority);
	});

	it("says nothing for hearts, plain comments and fortunes (read with the card)", () => {
		for (const kind of ["strike", "plain", "fortune", "nonsense"]) {
			assert.equal(speechFor({ ...base, kind }), null, kind);
		}
		assert.equal(speechFor(null), null);
	});

	it("never reads an emoji-only gift name as its Unicode name", () => {
		const s = speechFor({ ...base, kind: "offering", giftName: "🌹🌹" });
		assert.ok(s.text.includes("lễ vật"), s.text);
		assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(s.text));
	});
});

describe("speechForFortune", () => {
	const c = {
		name: "Quỳnh",
		fortune: {
			number: 1,
			rank: "Thượng Thượng Cát",
			title: "Nhật Xuất Đông Phương — Mặt Trời Mọc Phương Đông",
			meaning: "Mọi sự mưu cầu đều đại cát đại lợi.",
		},
	};

	it("reads the number, rank and name of the quẻ, not its gloss", () => {
		const s = speechForFortune(c);
		assert.ok(s.text.includes("quẻ số 1"));
		assert.ok(s.text.includes("Thượng Thượng Cát"));
		assert.ok(s.text.includes("Nhật Xuất Đông Phương"));
		assert.ok(!s.text.includes("Mặt Trời Mọc"));
		assert.ok(s.text.includes("đại cát đại lợi"));
	});
});

// ---------------------------------------------------------------------------
// The voice, against a fake synth.
// ---------------------------------------------------------------------------

class FakeUtterance {
	constructor(text) {
		this.text = text;
	}
}

function fakeSynth({ voices = [{ name: "Microsoft Hoài My Online (Natural)", lang: "vi-VN" }] } = {}) {
	const synth = {
		spoken: [],
		cancelled: 0,
		getVoices: () => voices,
		speak(u) {
			synth.spoken.push(u);
		},
		cancel() {
			synth.cancelled++;
		},
	};
	return synth;
}

const make = (synthOpts, opts = {}) => {
	const synth = fakeSynth(synthOpts);
	const voice = new TempleVoice({ synth, Utterance: FakeUtterance, maxSpeakMs: 1e9, ...opts });
	return { synth, voice };
};

/** Finish whatever is being said, as the browser would. */
const finish = (synth) => synth.spoken.at(-1).onend();

describe("TempleVoice", () => {
	// The queue reads the real clock when a line ends, so stamp lines with it.
	const T = Date.now();

	it("picks a Vietnamese voice, preferring a neural one", () => {
		const { voice } = make({
			voices: [
				{ name: "Microsoft David", lang: "en-US" },
				{ name: "Old An", lang: "vi-VN" },
				{ name: "Microsoft Nam Minh Online (Natural)", lang: "vi-VN" },
			],
		});
		assert.equal(voice.voice().name, "Microsoft Nam Minh Online (Natural)");
		assert.equal(voice.status().state, "ok");
	});

	it("stays silent rather than read Vietnamese in an English voice", () => {
		const { voice, synth } = make({ voices: [{ name: "Microsoft David", lang: "en-US" }] });
		assert.equal(voice.say("Nam mô A Di Đà Phật"), false);
		assert.equal(synth.spoken.length, 0);
		assert.equal(voice.status().state, "no-voice");
	});

	it("reports no speech at all when the browser has none", () => {
		const voice = new TempleVoice({ synth: null, Utterance: null });
		assert.equal(voice.say("x"), false);
		assert.equal(voice.status().state, "unavailable");
	});

	it("speaks with the chosen voice, language, volume and rate", () => {
		const { voice, synth } = make({}, { volume: 0.5, rate: 0.9 });
		voice.say("Nam mô");
		const u = synth.spoken[0];
		assert.equal(u.text, "Nam mô");
		assert.equal(u.lang, "vi-VN");
		assert.equal(u.volume, 0.5);
		assert.equal(u.rate, 0.9);
		assert.equal(u.voice.lang, "vi-VN");
	});

	it("ignores empty text", () => {
		const { voice, synth } = make();
		assert.equal(voice.say("   "), false);
		assert.equal(synth.spoken.length, 0);
	});

	it("reads one line at a time, the next when the first ends", () => {
		const { voice, synth } = make();
		voice.say("một", 1, T + 0);
		voice.say("hai", 1, T + 1);
		assert.deepEqual(synth.spoken.map((u) => u.text), ["một"]);
		finish(synth);
		assert.deepEqual(synth.spoken.map((u) => u.text), ["một", "hai"]);
	});

	it("reads the most important waiting line first", () => {
		const { voice, synth } = make();
		voice.say("đang đọc", 1, T + 0);
		voice.say("thường", 1, T + 1);
		voice.say("lễ lớn", 3, T + 2);
		finish(synth);
		assert.equal(synth.spoken.at(-1).text, "lễ lớn");
	});

	it("is bounded: past the limit the least important waiting line is dropped", () => {
		const { voice } = make({}, { maxQueue: 2 });
		voice.say("đang đọc", 1, T + 0);
		voice.say("a", 1, T + 1);
		voice.say("b", 1, T + 2);
		assert.equal(voice.queue.length, 2);
		assert.equal(voice.say("quan trọng", 3, T + 3), true);
		assert.equal(voice.queue.length, 2);
		assert.ok(voice.queue.some((q) => q.text === "quan trọng"));
		assert.ok(!voice.queue.some((q) => q.text === "a"), "the oldest of the equals went");
	});

	it("drops a new line that is the least important of all", () => {
		const { voice } = make({}, { maxQueue: 1 });
		voice.say("đang đọc", 1, T + 0);
		voice.say("lễ lớn", 3, T + 1);
		assert.equal(voice.say("thường", 1, T + 2), false);
		assert.deepEqual(voice.queue.map((q) => q.text), ["lễ lớn"]);
	});

	it("does not read a line that waited too long", () => {
		const { voice, synth } = make({}, { maxAgeMs: 1000 });
		voice.say("đang đọc", 1, T);
		// Queued five seconds ago: by the time the first line ends it is stale.
		voice.say("cũ rồi", 1, T - 5000);
		finish(synth);
		assert.deepEqual(synth.spoken.map((u) => u.text), ["đang đọc"]);
		assert.equal(voice.queue.length, 0, "the stale line is discarded, not kept");
	});

	it("holds the queue when the browser says not-allowed, and resumes on unlock", () => {
		const { voice, synth } = make();
		voice.say("lời cầu", 1, T + 0);
		synth.spoken[0].onerror({ error: "not-allowed" });
		assert.equal(voice.blocked, true);
		assert.equal(voice.status().state, "blocked");
		assert.equal(voice.queue.length, 1, "the line is kept, not lost");

		voice.say("thêm", 1, T + 1);
		assert.equal(synth.spoken.length, 1, "nothing is attempted while blocked");

		voice.unlock();
		assert.equal(voice.blocked, false);
		assert.equal(synth.spoken.at(-1).text, "lời cầu");
	});

	it("moves on after an ordinary error", () => {
		const { voice, synth } = make();
		voice.say("một", 1, T + 0);
		voice.say("hai", 1, T + 1);
		synth.spoken[0].onerror({ error: "interrupted" });
		assert.equal(synth.spoken.at(-1).text, "hai");
		assert.equal(voice.blocked, false);
	});

	it("clear() stops and forgets", () => {
		const { voice, synth } = make();
		voice.say("một", 1, T + 0);
		voice.say("hai", 1, T + 1);
		voice.clear();
		assert.equal(voice.queue.length, 0);
		assert.equal(voice.speaking, false);
		assert.equal(synth.cancelled, 1);
	});

	it("clamps volume to 0–1 and ignores garbage", () => {
		const { voice } = make();
		voice.setVolume(5);
		assert.equal(voice.volume, 1);
		voice.setVolume(-1);
		assert.equal(voice.volume, 0);
		voice.setVolume("loud");
		assert.equal(voice.volume, 0, "unchanged");
	});
});
