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
	 * Whole-word blocks.
	 *
	 * INTENTIONALLY EMPTY. A wordlist invented at a desk blocks words nobody
	 * types and misses the ones everybody does. Build this from a real
	 * recording instead:
	 *
	 *   1. $env:DUMP_EVENTS=1; npm start   — against a busy Vietnamese stream
	 *   2. node scripts/extract-comments.mjs fixtures/<room>.jsonl
	 *   3. read the frequency-sorted output and pick the terms that matter
	 *
	 * Add the *normalized* form: lowercase, no diacritics, no leetspeak.
	 * `normalize("Đụ")` → `"du"`, so the entry is `"du"`, not `"Đụ"`.
	 *
	 * @type {string[]}
	 */
	exact: [],

	/**
	 * Substring blocks against the compact form.
	 *
	 * Also empty by default. Before adding a term, ask: does any ordinary
	 * Vietnamese or English word contain this sequence? If you cannot answer
	 * confidently, put it in `exact` instead.
	 *
	 * Reasonable candidates are long and unambiguous, e.g. an account-selling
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
