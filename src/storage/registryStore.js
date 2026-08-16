/**
 * registryStore.js
 * Per-room persistence for what viewers have earned across streams.
 *
 * One JSON file per room under `data/`. Deliberately not a database: a few
 * thousand small records, written in batches, read once at join. A native
 * SQLite binding would be a heavier dependency than the problem justifies, and
 * native modules are the first thing to break when packaging a `.exe` for a
 * streamer to double-click.
 *
 * RETENTION — 90 days since last seen, and at most 5000 records per room.
 *
 * The product value of a record is "that viewer will recognise their fish".
 * After three months away nobody recognises anything, so the data has no
 * remaining value — and data with no value is pure liability. The count cap is
 * a separate guard: it bounds file size and load time independently of time,
 * the way `maxFish` bounds the pond independently of TTL.
 *
 * @module storage/registryStore
 */

import fs from "node:fs";
import path from "node:path";

/** Records older than this since `lastSeen` are dropped. */
export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** Hard cap per room. Beyond this, the least recently seen are dropped. */
export const MAX_RECORDS = 5000;

/** How often a dirty room is written to disk. */
const FLUSH_INTERVAL_MS = 30_000;

/**
 * A gap longer than this counts as a separate visit. Matches the pond's
 * `activeTTL`: once a viewer's fish has left, coming back is a new visit.
 */
const SESSION_GAP_MS = 20 * 60 * 1000;

const DATA_DIR = process.env.REGISTRY_DIR || "data";

/** @type {Map<string, Map<string, Object>>} room → (uniqueId → record) */
const rooms = new Map();
/** @type {Set<string>} rooms with unsaved changes */
const dirty = new Set();
/** @type {NodeJS.Timeout|null} */
let flushTimer = null;

/**
 * @param {string} room
 * @returns {string}
 */
function filePath(room) {
	const safe = room.replace(/[^a-z0-9_.-]/gi, "_");
	return path.join(DATA_DIR, `${safe}.json`);
}

/**
 * Drop expired and surplus records.
 * @param {Map<string, Object>} records
 * @param {number} now
 * @returns {number} records removed
 */
function prune(records, now) {
	let removed = 0;

	for (const [id, r] of records) {
		if (now - (r.lastSeen ?? 0) > RETENTION_MS) {
			records.delete(id);
			removed++;
		}
	}

	if (records.size > MAX_RECORDS) {
		// Keep the most recently seen. Sorting only happens on overflow.
		const surplus = [...records.values()]
			.sort((a, b) => (a.lastSeen ?? 0) - (b.lastSeen ?? 0))
			.slice(0, records.size - MAX_RECORDS);
		for (const r of surplus) {
			records.delete(r.id);
			removed++;
		}
	}

	return removed;
}

/**
 * Load a room's records from disk, pruning as we go. Cached after the first
 * call; a corrupt or missing file yields an empty room rather than an error.
 *
 * @param {string} room
 * @param {number} [now]
 * @returns {Map<string, Object>}
 */
export function load(room, now = Date.now()) {
	const cached = rooms.get(room);
	if (cached) return cached;

	const records = new Map();
	rooms.set(room, records);

	const file = filePath(room);
	if (!fs.existsSync(file)) return records;

	try {
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		if (parsed?.version === 1 && Array.isArray(parsed.fish)) {
			for (const r of parsed.fish) {
				if (r?.id) records.set(r.id, r);
			}
		}
	} catch (err) {
		// A truncated file from a hard kill must not stop the room from
		// working. Losing history is better than refusing to start.
		console.error(`[registryStore] Unreadable ${file}: ${err.message}`);
		return records;
	}

	const removed = prune(records, now);
	console.log(
		`[registryStore] Loaded ${room}: ${records.size} records` +
			(removed ? ` (${removed} expired)` : ""),
	);
	if (removed) dirty.add(room);

	return records;
}

/**
 * Snapshot for sending to a client.
 * @param {string} room
 * @returns {{version: number, fish: Object[]}}
 */
export function snapshot(room) {
	return { version: 1, fish: [...load(room).values()] };
}

/**
 * Record activity, and optionally add earned coins.
 *
 * The server accumulates coins because it is the thing that survives an OBS
 * refresh. It does not derive the tier — that ladder belongs to the scene.
 *
 * @param {string} room
 * @param {{uniqueId: string, nickname: string, profilePictureUrl: string}} viewer
 * @param {number} [coins]
 * @param {number} [now]
 */
export function touch(room, viewer, coins = 0, now = Date.now()) {
	if (!viewer?.uniqueId) return;

	const records = load(room, now);
	let r = records.get(viewer.uniqueId);
	const isNew = !r;
	if (isNew) {
		r = { id: viewer.uniqueId, name: viewer.nickname, avatar: "", coins: 0, visits: 0, lastSeen: 0 };
		records.set(r.id, r);
	}

	r.name = viewer.nickname;
	if (viewer.profilePictureUrl) r.avatar = viewer.profilePictureUrl;
	if (coins > 0) r.coins += coins;

	// A new record is always visit 1. Deriving that from `now - lastSeen` when
	// lastSeen is 0 only works if `now` happens to be large, which is true of
	// wall-clock time and false of any injected timestamp.
	if (isNew || now - r.lastSeen > SESSION_GAP_MS) r.visits += 1;
	r.lastSeen = now;

	dirty.add(room);
	scheduleFlush();
}

/**
 * Erase one viewer from one room. The deletion path a persistent store owes.
 * @param {string} room
 * @param {string} uniqueId
 * @returns {boolean} whether anything was removed
 */
export function forget(room, uniqueId) {
	const removed = load(room).delete(uniqueId);
	if (removed) {
		dirty.add(room);
		flushRoom(room);
	}
	return removed;
}

/**
 * Write one room to disk. Writes to a temp file and renames, so a crash
 * mid-write cannot leave a half-written file where the real one was.
 * @param {string} room
 */
export function flushRoom(room) {
	const records = rooms.get(room);
	if (!records) return;

	const file = filePath(room);
	const tmp = `${file}.tmp`;

	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		prune(records, Date.now());
		fs.writeFileSync(tmp, JSON.stringify({ version: 1, fish: [...records.values()] }));
		fs.renameSync(tmp, file);
		dirty.delete(room);
	} catch (err) {
		console.error(`[registryStore] Failed to write ${file}: ${err.message}`);
	}
}

/** Write every dirty room. */
export function flushAll() {
	for (const room of [...dirty]) flushRoom(room);
}

/** Stop the flush timer and write everything out. Call on shutdown. */
export function close() {
	if (flushTimer) {
		clearInterval(flushTimer);
		flushTimer = null;
	}
	flushAll();
}

/** @returns {{rooms: number, records: number, dirty: number}} */
export function getStoreStats() {
	let records = 0;
	for (const r of rooms.values()) records += r.size;
	return { rooms: rooms.size, records, dirty: dirty.size };
}

/** Reset in-memory state. Tests only. */
export function _reset() {
	rooms.clear();
	dirty.clear();
	if (flushTimer) {
		clearInterval(flushTimer);
		flushTimer = null;
	}
}

function scheduleFlush() {
	if (flushTimer) return;
	flushTimer = setInterval(flushAll, FLUSH_INTERVAL_MS);
	// Do not hold the process open just to flush an idle room.
	flushTimer.unref?.();
}
