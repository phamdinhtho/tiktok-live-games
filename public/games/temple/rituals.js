/**
 * rituals.js
 * Pure helpers that turn a viewer's action into a ritual: what a comment means,
 * what a gift becomes, and when each pose of a prostration happens.
 *
 * No DOM, no timers, no state — so every rule here is unit-tested in Node.
 *
 * @module games/temple/rituals
 */

import { CONFIG } from "./config.js";

/**
 * Lowercase, strip Vietnamese accents, collapse spaces. "Xin Xăm  nhé" → "xin xam nhe".
 * `đ` is not decomposed by NFD, so it is mapped by hand.
 * @param {unknown} s
 * @returns {string}
 */
export function foldText(s) {
	return String(s ?? "")
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/đ/g, "d")
		.replace(/\s+/g, " ")
		.trim();
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A phrase bounded by non-letters, so "que" never matches inside "queen" and
 * "nam mô" never matches inside a longer word. `\p{L}` needs the `u` flag;
 * lookbehind is Chrome 62+, older than any OBS that can run this overlay.
 */
const bounded = (phrase) =>
	new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase)}(?![\\p{L}\\p{N}])`, "u");

/**
 * Like `bounded`, but only when the word opens the comment. Leading emoji or
 * punctuation ("🙏 cầu an", "- cầu an") does not count as a word.
 */
const opening = (phrase) =>
	new RegExp(`^[^\\p{L}\\p{N}]*${escapeRe(phrase)}(?![\\p{L}\\p{N}])`, "u");

/** @type {WeakMap<object, {kind: string, phrases: {accent: RegExp, plain: RegExp}[], words: {accent: RegExp, plain: RegExp}[], starts: {accent: RegExp, plain: RegExp}[]}[]>} */
const compiled = new WeakMap();

function compile(intents) {
	let out = compiled.get(intents);
	if (out) return out;
	const build = (p, wrap = bounded) => {
		const accent = p.toLowerCase().normalize("NFC");
		return { accent: wrap(accent), plain: wrap(foldText(accent)) };
	};
	out = intents.map((rule) => ({
		kind: rule.kind,
		phrases: (rule.phrases ?? []).map((p) => build(p)),
		words: (rule.words ?? []).map((p) => build(p)),
		starts: (rule.starts ?? []).map((p) => build(p, opening)),
	}));
	compiled.set(intents, out);
	return out;
}

/**
 * What a comment asks for.
 *
 * @param {unknown} comment
 * @param {typeof CONFIG} [cfg]
 * @returns {{kind: "none"|"plain"|"fortune"|"bell"|"strike"|"incense"|"prayer"}}
 *   `none` — too short to count; `plain` — worship with no keyword.
 */
export function detectIntent(comment, cfg = CONFIG) {
	const lower = String(comment ?? "")
		.toLowerCase()
		.normalize("NFC")
		.replace(/\s+/g, " ")
		.trim();
	const folded = foldText(lower);
	if (folded.length < cfg.minCommentChars) return { kind: "none" };

	// Typed with no accent anywhere: "cau binh an" is a prayer. Typed with an
	// accent somewhere else: "chuong trinh" is not a bell.
	const typedPlain = folded === lower;

	for (const rule of compile(cfg.intents)) {
		for (const p of rule.phrases) {
			if (p.accent.test(lower) || p.plain.test(folded)) return { kind: rule.kind };
		}
		for (const w of rule.words) {
			if (w.accent.test(lower) || (typedPlain && w.plain.test(folded))) return { kind: rule.kind };
		}
		// Opening words follow the same accent rule as `words`.
		for (const s of rule.starts) {
			if (s.accent.test(lower) || (typedPlain && s.plain.test(folded))) return { kind: rule.kind };
		}
	}
	return { kind: "plain" };
}

/**
 * Merit for a like burst. Capped so a bot sending likeCount=9999 cannot buy the
 * leaderboard.
 * @param {number} count
 * @param {typeof CONFIG} [cfg]
 * @returns {{hits: number, merit: number}}
 */
export function strikeForLikes(count, cfg = CONFIG) {
	const hits = Math.max(0, Math.min(Math.floor(Number(count) || 0), cfg.merit.likeMaxPerEvent));
	return { hits, merit: hits * cfg.merit.likePerHit };
}

/**
 * Trim a viewer's words for the prayer scroll. Moderation already ran upstream
 * (docs/moderation.md); this is only about fitting the scroll.
 * @param {unknown} text
 * @param {number} [max]
 * @returns {string}
 */
export function clipWish(text, max = CONFIG.wishMaxChars) {
	const s = String(text ?? "").replace(/\s+/g, " ").trim();
	if (s.length <= max) return s;
	return `${s.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The poses of one ritual, as `[offsetMs, pose]` pairs in time order, plus how
 * long the walk lasts.
 *
 * Poses are the eight sprite frames: walk1, walk2, kneelDown, kneel, forehead,
 * bowMid, prostrate, prostrateDeep. One bow is: hands to forehead → bend 45° →
 * hands down → forehead to the ground → and back up.
 *
 * @param {{walk?: boolean, bows?: boolean}} [opts]
 *   `walk:false` for a ritual performed already kneeling (the bell).
 *   `bows:false` for one that only walks up and waits (the fortune shake).
 * @param {typeof CONFIG} [cfg]
 * @returns {{walkMs: number, steps: [number, string][], durationMs: number}}
 */
export function ritualTimeline(opts = {}, cfg = CONFIG) {
	const r = cfg.ritual;
	const walk = opts.walk !== false;
	const bows = opts.bows !== false;

	const steps = [];
	let t0 = 0;

	if (walk) {
		for (let i = 0; i * r.stepMs < r.walkMs; i++) {
			steps.push([i * r.stepMs, i % 2 === 0 ? "walk1" : "walk2"]);
		}
		t0 = r.walkMs;
		steps.push([t0, "kneelDown"]);
		steps.push([t0 + 160, "kneel"]);
	} else {
		steps.push([0, "kneel"]);
	}

	// Where the first bow starts, relative to arriving at the burner.
	const bowStart = walk ? r.bowsStartMs : 320;
	let end = steps[steps.length - 1][0];

	if (bows) {
		for (let b = 0; b < r.bows; b++) {
			const t = bowStart + b * r.bowGapMs;
			steps.push([t, "forehead"]);
			steps.push([t + 170, "bowMid"]);
			steps.push([t + 330, "prostrate"]);
			steps.push([t + 490, "prostrateDeep"]);
			steps.push([t + 860, "prostrate"]);
			steps.push([t + 1020, "bowMid"]);
			steps.push([t + 1180, "kneel"]);
			end = t + 1180;
		}
		const fin = walk ? r.finishMs : end + 1500;
		steps.push([fin - 550, "forehead"]);
		steps.push([fin, "kneel"]);
		end = fin;
	}

	return { walkMs: walk ? r.walkMs : 0, steps, durationMs: end };
}

/**
 * The pose showing at `elapsedMs` into a timeline.
 * @param {[number, string][]} steps
 * @param {number} elapsedMs
 * @returns {string}
 */
export function poseAt(steps, elapsedMs) {
	let pose = steps[0]?.[1] ?? "kneel";
	for (const [at, p] of steps) {
		if (at > elapsedMs) break;
		pose = p;
	}
	return pose;
}

/**
 * The pose of a hall devotee `elapsedMs` after a wave reached them. Idle is
 * kneeling; a bow is short, so the whole hall can do it twice a second.
 * @param {number} elapsedMs
 * @returns {string}
 */
export function wavePoseAt(elapsedMs) {
	if (elapsedMs < 0) return "kneel";
	if (elapsedMs < 140) return "forehead";
	if (elapsedMs < 300) return "bowMid";
	if (elapsedMs < 620) return "prostrateDeep";
	if (elapsedMs < 780) return "bowMid";
	return "kneel";
}
