/**
 * tiktokEventNormalizer.js
 * Pure functions that normalize raw tiktok-live-connector payloads
 * into a consistent shape for downstream consumers (games, bridge, debug).
 *
 * @module lib/tiktokEventNormalizer
 */

/**
 * Pick the smallest usable avatar URL.
 *
 * v2 nests the avatar under an ImageModel (`avatarThumb.urlList`). The list is
 * ordered largest-first by TikTok, so the last entry is the cheapest to load —
 * which is what we want for 100+ sprites on screen.
 *
 * @param {Object} user - Nested user object from a v2 payload
 * @returns {string} Avatar URL, or "" when none is present
 */
function pickAvatar(user) {
	const urls =
		user?.avatarThumb?.urlList ??
		user?.profilePicture?.urlList ??
		user?.profilePictureUrls;
	if (Array.isArray(urls) && urls.length > 0) return urls[urls.length - 1];
	return user?.profilePictureUrl || "";
}

import { checkText, cleanName } from "../filter/index.js";

/**
 * TikTok live emote shortcodes → the emoji they depict.
 *
 * Partial and taken from observed traffic, not from a spec. Extend it from a
 * recording: `node scripts/extract-comments.mjs <dump> --words` surfaces any
 * code still coming through as a bare word.
 */
const EMOTES = {
	heart: "❤️",
	laugh: "😄",
	laughcry: "😂",
	cry: "😢",
	thumb: "👍",
	clap: "👏",
	rose: "🌹",
	kiss: "😘",
	wink: "😉",
	angry: "😠",
	surprised: "😮",
	cool: "😎",
	fire: "🔥",
	star: "⭐",
	party: "🎉",
	cake: "🎂",
	gift: "🎁",
	smile: "🙂",
	sad: "🙁",
	love: "😍",
};

/**
 * Extract consistent user object from raw TikTok data.
 *
 * connector v2 nests the user under `raw.user`; v1 flattened it onto the root.
 * Both are accepted so a shape change upstream degrades instead of breaking.
 *
 * @param {Object} raw - Raw event data from tiktok-live-connector
 * @returns {{uniqueId: string, nickname: string, profilePictureUrl: string}}
 */
export function normalizeUser(raw) {
	const user = raw?.user ?? raw ?? {};
	const uniqueId = user.uniqueId || user.displayId || String(user.id || "");
	return {
		uniqueId,
		// A nickname sits on screen for as long as the viewer is in the scene,
		// so it goes through the filter even though a comment is more obviously
		// a moderation surface.
		nickname: cleanName(user.nickname || uniqueId),
		profilePictureUrl: pickAvatar(user),
	};
}

/**
 * Pull the comment text out of a raw chat event.
 *
 * v2 names it `content`; v1 called it `comment`. Reading only the old name
 * meant every comment normalised to "" and was then correctly rejected as
 * empty — 40 comments recorded from a real stream, 0 delivered, with the filter
 * taking the blame for a field-name bug.
 *
 * Exported so the dump-analysis tooling reads the text the same way the
 * pipeline does. When that knowledge lived in two places, the second copy was
 * still wrong after the first was fixed.
 *
 * @param {Object} raw
 * @returns {string}
 */
export function chatText(raw) {
	return decodeEmotes(String(raw?.content ?? raw?.comment ?? "").trim());
}

/**
 * TikTok's built-in live emotes arrive as bracketed shortcodes inside the
 * comment text, not as images. Rendering them verbatim puts literal
 * "[heart][heart][heart]" in a speech bubble on someone's broadcast.
 *
 * Observed on a real Vietnamese stream: **39% of comments contained one**, and
 * they dominated the word-frequency output used to build the blocklist —
 * "heart" was the single most common "word" in the room by a wide margin.
 *
 * Unknown codes are left alone rather than stripped. The list below is a
 * partial one taken from real traffic, creators can have their own stickers,
 * and showing a bracketed word is not great but is better than silently
 * deleting what someone said.
 *
 * @param {string} text
 * @returns {string}
 */
export function decodeEmotes(text) {
	if (!text.includes("[")) return text;
	return text.replace(/\[([a-z]+)\]/gi, (whole, code) => EMOTES[code.toLowerCase()] ?? whole);
}

/**
 * Normalize chat event.
 *
 * Returns `null` when the comment fails moderation. Dropping the event beats
 * emitting it with a `blocked: true` flag and trusting every current and future
 * overlay to honour it — one view that forgets puts the text on a live
 * broadcast.
 *
 * @param {Object} raw - Raw chat event
 * @returns {{user: Object, comment: string, timestamp: number}|null}
 */
export function normalizeChat(raw) {
	const comment = chatText(raw);
	if (!checkText(comment).ok) return null;

	return {
		// Casing is preserved: the club scene renders this text verbatim in a
		// speech bubble. Consumers that match commands lowercase it themselves
		// (see horse-racing `chatToLane`).
		user: normalizeUser(raw),
		comment,
		timestamp: Date.now(),
	};
}

/**
 * Normalize like event.
 * @param {Object} raw - Raw like event
 * @returns {{user: Object, likeCount: number, totalLikeCount: number, timestamp: number}}
 */
export function normalizeLike(raw) {
	// Same v1→v2 rename as the chat text: `count` and `total` now, and reading
	// only the old names reported every like as zero.
	return {
		user: normalizeUser(raw),
		likeCount: Number(raw.count ?? raw.likeCount ?? 0),
		totalLikeCount: Number(raw.total ?? raw.totalLikeCount ?? 0),
		timestamp: Date.now(),
	};
}

/**
 * Normalize share event.
 * @param {Object} raw - Raw social event (filtered for shares only)
 * @returns {{user: Object, timestamp: number}}
 */
export function normalizeShare(raw) {
	return {
		user: normalizeUser(raw),
		timestamp: Date.now(),
	};
}

/**
 * Categorize a gift by its TOTAL diamond value, not the unit price.
 * @param {number} coins - Total diamonds for the whole gift
 * @returns {"small"|"medium"|"large"}
 */
export function categorizeGift(coins) {
	if (coins >= 100) return "large";
	if (coins >= 10) return "medium";
	return "small";
}

/**
 * Normalize gift event — the canonical shape for all consumers.
 * Adds giftId which was previously missing.
 *
 * Collapses streaks and returns `null` for a tick that is not the end of one.
 *
 * `giftType === 1` upstream means the gift is streakable: while the sender holds
 * the button TikTok emits one message per tick with a rising `repeatCount`, and
 * only the last carries `repeatEnd`. Forwarding the ticks would make every
 * consumer reimplement the same filter, and any consumer that forgot would fire
 * its effect twenty times for one gift.
 *
 * `coins` is the total, not the unit price, for the same reason: every consumer
 * would otherwise compute `unit * count` identically, and the one that forgot
 * would tier a 20-gift streak as though it were a single Rose.
 *
 * @param {Object} raw - Raw gift event from tiktok-live-connector
 * @returns {{user: Object, giftId: number, giftName: string, count: number, unitCoins: number, coins: number, tier: string, timestamp: number}|null}
 */
export function normalizeGift(raw) {
	/*
	 * Field names below are taken from a recorded real stream. `giftDetails`
	 * does not exist in v2 at all — the gift sits in `raw.gift`, and inside it
	 * the name is `name` (not `giftName`) and the streak flag is `type` (not
	 * `giftType`). Reading the documented names gave every gift the name
	 * "Unknown Gift" and a streak flag of undefined, so no streak ever
	 * collapsed: five raw messages for three real gifts all went through.
	 */
	const details = raw.gift ?? raw.giftDetails ?? raw.extendedGiftInfo ?? {};

	// type 1 = streakable, and only its terminating message carries the true
	// count. Gate on streakable first: a one-shot gift also arrives with
	// repeatEnd 0, so keying on repeatEnd alone would drop it.
	const streakable = Number(details.type ?? details.giftType ?? raw.giftType ?? 0) === 1;
	if (streakable && !raw.repeatEnd) return null;

	const unitCoins = Number(
		details.diamondCount ?? raw.diamondCount ?? raw.giftValue ?? 1,
	);
	const count = Number(raw.repeatCount ?? 1) || 1;
	const coins = unitCoins * count;

	return {
		user: normalizeUser(raw),
		giftId: Number(raw.giftId ?? details.id ?? 0),
		giftName: details.name || raw.giftName || details.giftName || "Unknown Gift",
		count,
		unitCoins,
		coins,
		tier: categorizeGift(coins),
		timestamp: Date.now(),
	};
}

/**
 * Normalize a room-entry event.
 * @param {Object} raw - Raw member event
 * @returns {{user: Object, timestamp: number}}
 */
export function normalizeJoin(raw) {
	return {
		user: normalizeUser(raw),
		timestamp: Date.now(),
	};
}
