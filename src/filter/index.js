/**
 * filter/index.js
 * The moderation gate. Everything viewer-authored passes through here before it
 * can reach an overlay.
 *
 * Comments and nicknames are treated differently on purpose:
 *
 *   comment   rejected outright — it is transient, and dropping one costs the
 *             viewer nothing but a moment.
 *   nickname  replaced with a fallback, never rejected — the viewer still
 *             appears in the scene, just anonymously. Rejecting the person
 *             because of their name is a worse outcome than showing "Khách".
 *
 * @module filter
 */

import {
	BLOCKLIST,
	FALLBACK_NAME,
	MAX_COMMENT_LENGTH,
	MAX_NAME_LENGTH,
} from "./blocklist.js";
import { normalize, hasRenderableGlyph, stripInvisible } from "./vietnamese.js";

/** Word lookups are O(1); the list is walked once per comment otherwise. */
const exactSet = new Set(BLOCKLIST.exact);
const diacriticSet = new Set(BLOCKLIST.exactDiacritic ?? []);

/**
 * Counts by rejection reason, for tuning the blocklist.
 * Reported through `/api/stats` — a filter you cannot observe is a filter you
 * cannot tell is broken.
 * @type {Record<string, number>}
 */
const stats = { checked: 0, blocked: 0 };

/**
 * @typedef {Object} FilterResult
 * @property {boolean} ok      - true when the text may be displayed
 * @property {string} [reason] - why it was rejected
 */

/**
 * Decide whether a piece of viewer text may be shown on stream.
 *
 * @param {unknown} raw - Text as received from TikTok
 * @param {{skipPatterns?: string[], maxLength?: number}} [opts]
 * @returns {FilterResult}
 */
export function checkText(raw, opts = {}) {
	stats.checked++;

	if (typeof raw !== "string") return reject("not_text");

	const visible = stripInvisible(raw);
	// Also empty in the only sense that matters: a comment of nothing but
	// combining marks passes every check and then renders as a blank bubble.
	if (!visible || !hasRenderableGlyph(visible)) return reject("empty");
	if (visible.length > (opts.maxLength ?? MAX_COMMENT_LENGTH)) return reject("too_long");

	// Patterns run against the raw text: normalization folds digits into
	// letters, which would destroy phone numbers before they can be matched.
	for (const { re, reason } of BLOCKLIST.patterns) {
		if (opts.skipPatterns?.includes(reason)) continue;
		// Guard against a stateful regex from a stray /g flag.
		re.lastIndex = 0;
		if (re.test(raw)) return reject(reason);
	}

	const { compact, spaced, spacedDia } = normalize(visible);

	if (exactSet.size > 0) {
		for (const word of spaced.split(" ")) {
			if (exactSet.has(word)) return reject("exact");
		}
	}

	// Matched with tone marks intact, so `lồn` is caught while `lon nước`
	// is not. See the note in blocklist.js.
	if (diacriticSet.size > 0) {
		for (const word of spacedDia.split(" ")) {
			if (diacriticSet.has(word)) return reject("profanity");
		}
	}

	// Phrases, also with tone marks, and padded so a match must land on token
	// boundaries — "đầu cu" must not fire inside "đầu cung cấp".
	if (BLOCKLIST.phrases?.length) {
		const padded = ` ${spacedDia} `;
		for (const phrase of BLOCKLIST.phrases) {
			if (padded.includes(` ${phrase} `)) return reject("phrase");
		}
	}

	for (const term of BLOCKLIST.substring) {
		if (compact.includes(term)) return reject("substring");
	}

	return { ok: true };
}

/**
 * Produce a nickname that is always safe to render.
 *
 * Never returns an empty string, and never returns something that failed the
 * filter — callers can use the result directly.
 *
 * @param {unknown} raw - Nickname as received from TikTok
 * @returns {string}
 */
export function cleanName(raw) {
	const visible = stripInvisible(raw);
	// A nickname of only combining marks survives stripInvisible and then
	// draws as nothing, which reads as a broken overlay rather than a viewer
	// with an odd name.
	if (!hasRenderableGlyph(visible)) return FALLBACK_NAME;

	// Truncate before checking. A 300-character name is a layout problem, not a
	// moderation one, and rejecting it outright would hide the viewer entirely.
	const truncated = visible.slice(0, MAX_NAME_LENGTH).trim();
	if (!truncated) return FALLBACK_NAME;

	/*
	 * Nicknames are judged more loosely than comments, and `domain` is the
	 * reason why. It matches any word ending in a known TLD, which is right for
	 * a comment — a bare domain is the dominant spam form — and wrong for a
	 * 20-character display name. Observed on a real stream: "Anhnongdan.VN"
	 * became "Khách", and putting .VN in a name is ordinary in Vietnam.
	 *
	 * The narrower patterns still apply. A nickname cannot be clicked, so a
	 * domain-shaped name is close to harmless, while a phone number or an
	 * off-platform handle in a name is still a funnel worth stopping.
	 */
	return checkText(truncated, { skipPatterns: ["domain"] }).ok
		? truncated
		: FALLBACK_NAME;
}

/**
 * Rejection counts since start, plus the current blocklist size.
 * @returns {{checked: number, blocked: number, byReason: Object, terms: {exact: number, substring: number, patterns: number}}}
 */
export function getFilterStats() {
	const { checked, blocked, ...byReason } = stats;
	return {
		checked,
		blocked,
		byReason,
		terms: {
			exact: BLOCKLIST.exact.length,
			substring: BLOCKLIST.substring.length,
			patterns: BLOCKLIST.patterns.length,
		},
	};
}

/**
 * @param {string} reason
 * @returns {FilterResult}
 */
function reject(reason) {
	stats.blocked++;
	stats[reason] = (stats[reason] ?? 0) + 1;
	return { ok: false, reason };
}
