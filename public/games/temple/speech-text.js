/**
 * speech-text.js
 * What the temple says aloud for each ritual. Pure: text in, text out.
 *
 * Everything spoken is a viewer's name, their words, or a gift's name, so it is
 * cleaned before it reaches a voice: emoji and symbols are dropped (a speech
 * engine reads them as their Unicode names, or stalls), repeated letters are
 * squeezed ("nammmmm" → "namm"), and the length is capped. The words themselves
 * already passed the comment filter on the server (docs/moderation.md); this is
 * about being pronounceable, not about being safe.
 *
 * @module games/temple/speech-text
 */

/** Letters (any script Vietnamese uses), digits, spaces and light punctuation. */
const KEEP = /[^\p{L}\p{N}\s.,!?]/gu;

/**
 * @param {unknown} s
 * @param {number} [max] Characters kept.
 * @returns {string}
 */
export function cleanForSpeech(s, max = 100) {
	let t = String(s ?? "")
		.normalize("NFC")
		.replace(KEEP, " ")
		// A held key: no voice wants "aaaaaaaaaa".
		.replace(/(.)\1{2,}/gu, "$1$1")
		.replace(/([.,!?])\1+/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
	if (t.length > max) t = `${t.slice(0, max).replace(/\s\S*$/, "").trim() || t.slice(0, max)}`;
	return t;
}

/**
 * How to address a viewer. A name that is only emoji or symbols is "thí chủ".
 * @param {unknown} name
 */
export function speakerName(name) {
	const n = cleanForSpeech(name, 24);
	// Latin only: a Vietnamese voice cannot read CJK, Thai or Arabic names, and
	// `\p{L}` would count them as letters.
	return /\p{Script=Latin}/u.test(n) ? n : "thí chủ";
}

/** Higher is more important when the queue is full. */
const PRIORITY = { grand: 3, offering: 2, fortune: 2, incense: 1, prayer: 1, bell: 1 };

/**
 * Line for a ritual when it starts. `strike`, `plain` and `fortune` return null:
 * hearts and plain comments would never stop talking, and a fortune is read when
 * its card appears (`speechForFortune`).
 *
 * @param {{kind: string, name?: string, text?: string, sticks?: number, merit?: number, giftName?: string}} c
 * @returns {{text: string, priority: number}|null}
 */
export function speechFor(c) {
	if (!c || !(c.kind in PRIORITY) || c.kind === "fortune") return null;
	const who = speakerName(c.name);
	const wish = cleanForSpeech(c.text, 100);
	const merit = Number(c.merit) > 0 ? `, tích thêm ${Math.round(Number(c.merit))} điểm công đức` : "";
	const gift = cleanForSpeech(c.giftName, 40) || "lễ vật";

	let text;
	switch (c.kind) {
		case "incense":
			text = `Nam mô A Di Đà Phật. Cảm tạ thí chủ ${who} đã thành tâm thắp ${c.sticks || 3} nén hương thơm.${wish ? ` ${wish}.` : ""}`;
			break;
		case "prayer":
			text = `Lời cầu nguyện của thí chủ ${who}${wish ? `: ${wish}` : ""}. Nam mô A Di Đà Phật.`;
			break;
		case "bell":
			text = `Thí chủ ${who} thỉnh Đại Hồng Chung cầu nguyện.`;
			break;
		case "offering":
			text = `Công đức vô lượng! Cảm tạ thí chủ ${who} đã phát tâm dâng cúng ${gift}${merit}.`;
			break;
		case "grand":
			text = `Công đức vô lượng! Đại thí chủ ${who} dâng cúng ${gift}${merit}. Nguyện cầu chư Phật gia hộ cho thí chủ vạn sự cát tường như ý.`;
			break;
		default:
			return null;
	}
	return { text, priority: PRIORITY[c.kind] };
}

/**
 * Line for a drawn fortune, read as its card appears.
 * @param {{name?: string, fortune: {number: number, rank: string, title: string, meaning: string}}} c
 * @returns {{text: string, priority: number}}
 */
export function speechForFortune(c) {
	const f = c.fortune;
	// "Nhật Xuất Đông Phương — Mặt Trời Mọc Phương Đông": the name, not its gloss.
	const title = cleanForSpeech(String(f.title).split("—")[0], 60);
	return {
		text: `Thí chủ ${speakerName(c.name)} vừa gieo được quẻ số ${f.number}, ${f.rank}, ${title}. ${cleanForSpeech(f.meaning, 220)}`,
		priority: PRIORITY.fortune,
	};
}
