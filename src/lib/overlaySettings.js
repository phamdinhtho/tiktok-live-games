/**
 * overlaySettings.js
 * What a streamer chose in an overlay's control panel, kept per room so an
 * overlay that is already open (OBS, another tab) can change without a reload.
 *
 * Pure apart from the store, which is a bounded in-memory Map. Nothing here is
 * persisted: after a restart the overlay falls back to its URL parameters, which
 * is the behaviour it had before settings existed.
 *
 * The shape is documented in docs/contract.md (`overlay_settings`).
 *
 * @module lib/overlaySettings
 */

/** One validator per allowed key. Returns the cleaned value, or `undefined` to reject. */
const VALIDATORS = {
	hall: (v) => (v === "orderly" || v === "crowd" ? v : undefined),
	bg: (v) => (v === "stage" || v === "none" ? v : undefined),
	audio: (v) => (typeof v === "boolean" ? v : undefined),
	hud: (v) => (typeof v === "boolean" ? v : undefined),
	hints: (v) => (typeof v === "boolean" ? v : undefined),
	voice: (v) => (typeof v === "boolean" ? v : undefined),
	demo: (v) => (typeof v === "boolean" ? v : undefined),
	vol: (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : undefined),
	voiceVol: (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : undefined),
};

/** Most rooms remembered. Past this the least recently saved is forgotten. */
export const MAX_ROOMS = 500;

/**
 * Lowercase, trim, drop a leading "@", and accept only what a TikTok username
 * can contain.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeRoom(raw) {
	if (typeof raw !== "string") return null;
	const room = raw.trim().toLowerCase().replace(/^@/, "");
	return /^[a-z0-9_.]{1,64}$/.test(room) ? room : null;
}

/**
 * Keep only known keys with valid values. Never throws on garbage.
 * @param {unknown} input
 * @returns {{settings: Object, rejected: string[]}}
 */
export function sanitizeSettings(input) {
	const settings = {};
	const rejected = [];
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		return { settings, rejected: input === undefined ? [] : ["settings"] };
	}
	for (const [key, value] of Object.entries(input)) {
		const validate = Object.hasOwn(VALIDATORS, key) ? VALIDATORS[key] : null;
		const clean = validate ? validate(value) : undefined;
		if (clean === undefined) rejected.push(key);
		else settings[key] = clean;
	}
	return { settings, rejected };
}

/**
 * The `overlay_settings` event body.
 * @param {Object} settings
 * @param {number} [now]
 */
export function settingsPayload(settings, now = Date.now()) {
	return { version: 1, settings: { ...settings }, timestamp: now };
}

export class OverlaySettingsStore {
	/** @param {number} [max] */
	constructor(max = MAX_ROOMS) {
		this.max = max;
		/** @type {Map<string, Object>} room → settings; insertion order is save order */
		this.rooms = new Map();
	}

	/** @param {string} room @returns {Object} a copy; `{}` when nothing is saved */
	get(room) {
		return { ...(this.rooms.get(room) ?? {}) };
	}

	/**
	 * Replace a room's settings. An empty object clears the room.
	 * @param {string} room
	 * @param {Object} settings Already sanitised.
	 */
	set(room, settings) {
		this.rooms.delete(room); // re-insert so this room is the newest
		if (Object.keys(settings).length === 0) return;
		this.rooms.set(room, { ...settings });
		while (this.rooms.size > this.max) this.rooms.delete(this.rooms.keys().next().value);
	}

	get size() {
		return this.rooms.size;
	}
}
