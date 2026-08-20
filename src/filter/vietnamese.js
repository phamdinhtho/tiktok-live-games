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
 * Separators for the diacritic-preserving form. Must be Unicode-aware: an
 * ASCII `[^a-z0-9]` would treat every accented Vietnamese letter as a
 * separator and shred the word it was meant to keep.
 */
const NON_WORD_UNICODE = /[^\p{L}\p{N}]+/gu;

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
 * A third form, `spacedDia`, keeps the diacritics.
 *
 * Stripping tone marks is what defeats evasion, but in Vietnamese it also
 * destroys the only thing separating the crudest words from everyday ones:
 *
 *   lồn → "lon"   and so does   lon (a tin)
 *   buồi → "buoi" and so does   buổi (a session, as in "buổi sáng")
 *   cặc → "cac"   and so does   các (the plural marker, in every third comment)
 *
 * A blocklist working on the stripped form cannot contain those words without
 * eating ordinary chat. `spacedDia` gives the filter somewhere to match them
 * spelled properly. Someone who drops the diacritics gets past — that is the
 * accepted trade, and it is far better than blocking "các bạn".
 *
 * @param {unknown} input
 * @returns {{ compact: string, spaced: string, spacedDia: string }}
 *
 * @example
 * normalize("Đ.M.M.M!!!")        // → { compact: "dmm",        spaced: "d m m m" }
 * normalize("ch4o c4c b4n")      // → { compact: "chaocacban", spaced: "chao cac ban" }
 */
export function normalize(input) {
	let s = String(input ?? "").toLowerCase();

	s = s.replace(INVISIBLE, "");
	s = s.replace(LEET_CHARS, (c) => LEET[c] ?? c);

	// Everything above applies to both forms; the split is only about marks.
	const spacedDia = collapseRuns(joinLetterRuns(s.replace(NON_WORD_UNICODE, " ").trim()));

	// Strip Vietnamese tone and vowel marks. "ế" → "e", "ạ" → "a".
	s = s.normalize("NFD").replace(COMBINING, "");
	// đ / Đ do not decompose — they are their own code points.
	s = s.replace(/đ/g, "d");

	const spaced = collapseRuns(joinLetterRuns(s.replace(/[^a-z0-9]+/g, " ").trim()));
	const compact = collapseRuns(s.replace(/[^a-z0-9]+/g, ""));

	return { compact, spaced, spacedDia };
}

/**
 * Rejoin runs of two or more single-character tokens: "d m" → "dm".
 *
 * Padding a short word out with dots or spaces is the standard way past a
 * whole-word blocklist, and short profanity abbreviations are exactly what
 * gets padded. Matching the compact form instead would catch it, but compact
 * matching also fires inside unrelated words — "admin" contains "dm".
 *
 * A run of ONE single-letter token is left alone, because Vietnamese has
 * genuine one-letter words: "ai ở Hà Nội" must not become "ai ohanoi".
 *
 * @param {string} s - space-separated tokens
 * @returns {string}
 */
function joinLetterRuns(s) {
	if (!s) return s;
	const out = [];
	let run = [];

	const flush = () => {
		if (run.length > 1) out.push(run.join(""));
		else if (run.length === 1) out.push(run[0]);
		run = [];
	};

	for (const token of s.split(" ")) {
		if ([...token].length === 1) run.push(token);
		else {
			flush();
			out.push(token);
		}
	}
	flush();
	return out.join(" ");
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

/**
 * Anything that is not a mark, a space, or invisible. One match is enough.
 *
 * Note what is NOT added to INVISIBLE above: combining marks. stripInvisible
 * runs over nicknames, and a decomposed Vietnamese name is base letters plus
 * marks, so stripping marks there would quietly rename people.
 */
const RENDERABLE = /[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\p{Mn}\p{Me}\s]/u;

/**
 * Whether a string contains at least one character that actually draws.
 *
 * A nickname made only of combining marks passes every length and content
 * check and then renders as an empty name plate. U+FE0F alone is the one seen
 * in the wild: it is a VARIATION SELECTOR, category Mn, so INVISIBLE does not
 * catch it and nothing downstream noticed until an arrival highlight put a
 * gold plate around the nothing.
 *
 * Marks are only rejected when there is nothing else in the string, so a
 * decomposed name keeps its accents.
 *
 * @param {unknown} input
 * @returns {boolean}
 */
export function hasRenderableGlyph(input) {
	return RENDERABLE.test(String(input ?? ""));
}
