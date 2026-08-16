/**
 * vietnamese.js
 * Text normalization for Vietnamese content matching.
 *
 * The job is to collapse the many ways one word can be written into a form a
 * blocklist can match: diacritics stripped, leetspeak folded back to letters,
 * padding characters removed, repeated letters squashed.
 *
 * Everything here is a pure function of its input.
 *
 * @module filter/vietnamese
 */

/**
 * Characters people substitute for letters to slip past a filter.
 * Digits map to the letter they visually resemble.
 */
const LEET = {
	"0": "o",
	"1": "i",
	"3": "e",
	"4": "a",
	"5": "s",
	"6": "g",
	"7": "t",
	"8": "b",
	"9": "g",
	"@": "a",
	$: "s",
	"|": "l",
	// Deliberately NOT mapped: "!" → "i". Exclamation marks are ordinary
	// punctuation in chat, so folding them into letters corrupts far more
	// normal comments ("hay quá!!!" → "quaii") than it catches evasions.
};

const LEET_CHARS = /[013456789@$|]/g;

/**
 * Control characters (Cc), format characters (Cf — zero-width space, ZWJ,
 * direction marks, BOM), and line/paragraph separators.
 *
 * A zero-width joiner placed between two letters is the cheapest filter bypass
 * there is, and it is invisible to the streamer reading their own chat.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Nonspacing marks — Vietnamese tone and vowel marks, after NFD splits them off. */
const COMBINING = /\p{Mn}/gu;

/**
 * Reduce text to two matchable forms.
 *
 * - `spaced`  — words separated by single spaces. Match whole words against
 *               this. Safe: cannot produce a match inside an unrelated word.
 * - `compact` — all separators removed. Match against this only for terms that
 *               are meaningless as substrings of real words, because it *will*
 *               match across word boundaries. Searching `compact` for a
 *               two-letter term is how "admin" gets banned for containing "dm".
 *
 * @param {unknown} input
 * @returns {{ compact: string, spaced: string }}
 *
 * @example
 * normalize("Đ.M.M.M!!!")        // → { compact: "dmm",        spaced: "d m m m" }
 * normalize("ch4o c4c b4n")      // → { compact: "chaocacban", spaced: "chao cac ban" }
 */
export function normalize(input) {
	let s = String(input ?? "").toLowerCase();

	s = s.replace(INVISIBLE, "");
	s = s.replace(LEET_CHARS, (c) => LEET[c] ?? c);

	// Strip Vietnamese tone and vowel marks. "ế" → "e", "ạ" → "a".
	s = s.normalize("NFD").replace(COMBINING, "");
	// đ / Đ do not decompose — they are their own code points.
	s = s.replace(/đ/g, "d");

	const spaced = collapseRuns(s.replace(/[^a-z0-9]+/g, " ").trim());
	const compact = collapseRuns(s.replace(/[^a-z0-9]+/g, ""));

	return { compact, spaced };
}

/**
 * "dmmmmmm" → "dmm". Squash to two, not one: doubled letters occur in real
 * words, so collapsing all the way would fuse distinct words together.
 *
 * Runs *after* separators are removed, so padding characters cannot keep a
 * repeated letter apart: "d.m.m.m" compacts to "dmmm" and then to "dmm".
 *
 * @param {string} s
 * @returns {string}
 */
function collapseRuns(s) {
	return s.replace(/([a-z0-9])\1{2,}/g, "$1$1");
}

/**
 * Strip characters that must never reach the screen, whatever the verdict.
 * Invisible characters break layout and are used to pad a name past a length
 * check.
 *
 * @param {unknown} input
 * @returns {string}
 */
export function stripInvisible(input) {
	return String(input ?? "")
		.replace(INVISIBLE, "")
		.trim();
}
