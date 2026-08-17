/**
 * blocklist.js
 * What gets blocked, and in which matching mode.
 *
 * Three modes, in increasing order of danger:
 *
 *   exact      whole-word match against the `spaced` form. SAFEST — a term here
 *              can never match inside an unrelated word. Default choice.
 *
 *   substring  match anywhere in the `compact` form. Catches padding evasions
 *              ("d.m.m") that whole-word matching misses, but it matches across
 *              word boundaries and inside longer words. A two-letter term here
 *              is how "admin" gets blocked for containing "dm". Reserve this
 *              for long, unambiguous strings.
 *
 *   patterns   regex against the RAW text, before normalization — so digits are
 *              still digits and URLs are still URLs.
 *
 * @module filter/blocklist
 */

export const BLOCKLIST = {
	/**
	 * Whole-word blocks against the NORMALIZED form — no diacritics, leetspeak
	 * folded, repeats collapsed. So an entry is `"dm"`, and it catches "đm",
	 * "Đ.M", "đmmm" and "d.m." alike.
	 *
	 * Only terms whose stripped form does not collide with ordinary Vietnamese
	 * belong here. See EXCLUDED below for the ones that do.
	 *
	 * This is a starter list, not a finished one. Replace it with terms taken
	 * from a real recording:
	 *
	 *   1. $env:DUMP_EVENTS=1; npm start   — against a busy Vietnamese stream
	 *   2. node scripts/extract-comments.mjs fixtures/<room>.jsonl --words
	 *   3. read the frequency-sorted output and pick what actually shows up
	 *
	 * @type {string[]}
	 */
	exact: [
		// Profanity abbreviations. None of these are words in their own right.
		"dm",
		"dmm",
		"dkm",
		"dcm",
		"dcmm",
		"vcl",
		"vkl",
		"vloz",
		"clgt",
		"cmm",
		"cmnl",
		"dmml",
		// Spelled out.
		"ditme",
		"ditmemay",
		"dume",
		"duma",
		"dumemay",
		"cutt",
		"condi",
		"conme",
		// Slurs and insults with no innocent reading.
		"suctvat",
		"docho",
		"thangcho",
		"conditme",
	],

	/**
	 * Whole-word blocks against the DIACRITIC-PRESERVING form.
	 *
	 * The crudest Vietnamese words lose their identity when tone marks are
	 * stripped — `lồn` and `lon` (a tin) become the same string, as do `cặc`
	 * and `các`. Matching them here keeps them blockable without eating
	 * "lon nước" or "các bạn".
	 *
	 * The trade is explicit: someone who writes them without diacritics gets
	 * past. That is the correct side to err on — a missed profanity is a bad
	 * moment, while blocking "các bạn" silently eats a third of the chat and
	 * nobody reports it.
	 *
	 * @type {string[]}
	 */
	exactDiacritic: ["lồn", "cặc", "buồi", "đụ", "đéo", "đĩ", "địt", "đụt", "cứt", "đít", "bucu"],

	/**
	 * Whole PHRASES, matched with tone marks intact and on token boundaries.
	 *
	 * Some harassment is only offensive as a phrase — every word in it is
	 * innocent alone, and stripping diacritics destroys the distinction
	 * completely:
	 *
	 *   bú dái  → "bu dai", and so do  bù dài · bụ dại · bú dai
	 *   đầu cu  → "dau cu", and so do  đầu cũ · dấu cũ · đau cu
	 *
	 * Blocking either component on its own would be far worse: `cu` collides
	 * with cụ / củ / cũ, `bú` with bụ / bù, `dái` with dài / dại / dai.
	 *
	 * Taken from a real stream where **34% of all comments** were one of three
	 * copy-pasted sexual insults aimed at the host. Every one of them would
	 * have gone on screen.
	 *
	 * Matching is on whole tokens, so "đầu cu" does not fire inside
	 * "đầu cung cấp".
	 *
	 * @type {string[]}
	 */
	phrases: ["bú dái", "đầu cu", "bú cu", "bú buồi", "liếm dái"],

	/**
	 * ⛔ DELIBERATELY NOT BLOCKED, and why. Do not "fix" these.
	 *
	 *   lon    "lon nước" — a tin. Same stripped form as the profanity.
	 *   buoi   "buổi sáng" — a session. Same stripped form.
	 *   cac    "các bạn" — the plural marker, in a third of all comments.
	 *   cu     "cụ", "củ", "cũ" — grandfather, root, old.
	 *   vl     mild filler in ordinary Vietnamese chat; blocking it would eat
	 *          a large share of normal messages for very little gain.
	 *   cc     collides with too much, including ordinary abbreviations.
	 *   deo    ← đéo, but also **đeo** (to wear), **dẻo** (supple) and **đèo**
	 *          (to carry on a bike; a mountain pass). Removed from `exact`
	 *          2026-08-17 after it silently ate 8 of 9 blocks in a wig-selling
	 *          stream — "Cách đeo tóc có khó không" and seven like it.
	 *   dit    ← địt, but also **đít** (backside).
	 *
	 * Both are still blocked in their real form by `exactDiacritic` below, so
	 * removing them from `exact` costs no coverage at all. That is the pattern
	 * to copy: a term whose stripped form is ambiguous belongs in
	 * `exactDiacritic`, never in both.
	 *
	 * The rule: if you cannot say confidently that no ordinary sentence
	 * contains it, it does not go in `exact` — put it in `exactDiacritic`, or
	 * leave it out.
	 */

	/**
	 * Substring blocks against the compact form.
	 *
	 * Empty on purpose, and the bar for adding is high: this matches across
	 * word boundaries and inside longer words. A two-letter term here is how
	 * "admin" gets banned for containing "dm".
	 *
	 * Reasonable candidates are long and unambiguous — an account-selling
	 * phrase that only ever appears in spam.
	 *
	 * @type {string[]}
	 */
	substring: [],

	/**
	 * Structural spam. These need no wordlist — they are objective, and they
	 * are what actually gets a streamer in trouble: contact details and
	 * off-platform funnels displayed on a public broadcast.
	 *
	 * Tested against RAW text.
	 *
	 * ORDER MATTERS. First match wins, and its `reason` is what shows up in
	 * `/api/stats`. Specific patterns come first so the counters stay useful —
	 * an email address also contains a domain, and `t.me/x` is both a domain
	 * and an off-platform funnel. Putting `domain` first would label everything
	 * "domain" and tell you nothing about what viewers are actually posting.
	 *
	 * @type {{ re: RegExp, reason: string }[]}
	 */
	patterns: [
		{ re: /\b[\w.-]+@[\w-]+\.[\w.]{2,}\b/, reason: "email" },
		{ re: /\b0\d{9}\b/, reason: "phone" },
		{ re: /\b\d{9,}\b/, reason: "long_number" },
		{
			re: /\b(zalo|telegram|tele|wechat|whatsapp|viber|momo)\b/i,
			reason: "off_platform",
		},
		{ re: /(https?:\/\/|www\.)\S+/i, reason: "link" },
		/**
		 * Bare domains — "vào abc.xyz nhận quà". This is the dominant form of
		 * livestream spam, and the scheme-based pattern above misses all of it.
		 * Last, because it is the broadest.
		 *
		 * The TLD list is an allowlist rather than `\.[a-z]{2,}` on purpose: the
		 * open form matches any missing space after a full stop, and fast chat
		 * is full of those. Extend the list from real dumps rather than guessing.
		 */
		{
			re: /\b[a-z0-9][a-z0-9-]{0,61}\.(com|net|org|info|biz|xyz|top|vip|club|live|shop|online|site|store|link|click|cc|tv|io|me|vn)\b/i,
			reason: "domain",
		},
	],
};

/**
 * Longest comment we will forward. Anything past this is a wall of text that
 * cannot be rendered legibly in a chat bubble anyway.
 */
export const MAX_COMMENT_LENGTH = 120;

/** Longest nickname we will render. Longer names are truncated, not rejected. */
export const MAX_NAME_LENGTH = 20;

/** Shown in place of a nickname that fails the filter. */
export const FALLBACK_NAME = "Khách";
