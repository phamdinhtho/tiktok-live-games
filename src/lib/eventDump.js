/**
 * eventDump.js
 * Append-only recorder for raw TikTok events.
 *
 * Turn it on for one session against a busy real stream, and you get a file
 * that MockSource can replay forever. That recording is the only honest source
 * of truth for what the payloads actually look like — the shapes in any README,
 * including this project's, drift from reality.
 *
 * Enabled with DUMP_EVENTS=1. Off by default: it writes every event to disk,
 * which is not something a live overlay should be doing.
 *
 * @module lib/eventDump
 */

import fs from "node:fs";
import path from "node:path";

/** @type {Map<string, import('node:fs').WriteStream>} */
const streams = new Map();

const enabled = () => process.env.DUMP_EVENTS === "1";

/**
 * Where dumps land. One file per room so multi-tenant sessions stay separable.
 * @param {string} username
 * @returns {string}
 */
function dumpPath(username) {
	const dir = process.env.DUMP_DIR || "fixtures";
	const safe = username.replace(/[^a-z0-9_.-]/gi, "_");
	return path.join(dir, `${safe}.jsonl`);
}

/**
 * Record one raw event.
 *
 * The line shape is exactly what `MockSource` replay mode expects:
 * `{"type": "<WebcastEvent value>", "ts": <ms>, "data": {...}}`
 *
 * @param {string} username - Room the event belongs to
 * @param {string} type     - WebcastEvent value, e.g. "chat"
 * @param {Object} data     - Raw, un-normalized payload
 */
export function recordEvent(username, type, data) {
	if (!enabled()) return;

	let stream = streams.get(username);
	if (!stream) {
		const file = dumpPath(username);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		stream = fs.createWriteStream(file, { flags: "a" });
		streams.set(username, stream);
		console.log(`[eventDump] Recording ${username} -> ${file}`);
	}

	try {
		stream.write(`${JSON.stringify({ type, ts: Date.now(), data })}\n`);
	} catch (err) {
		// A payload with a circular reference must not take the stream down.
		console.error(`[eventDump] Skipped ${type}: ${err.message}`);
	}
}

/**
 * Close a room's dump file.
 * @param {string} username
 */
export function closeDump(username) {
	const stream = streams.get(username);
	if (!stream) return;
	stream.end();
	streams.delete(username);
}

/** Close every open dump file. Call on shutdown. */
export function closeAllDumps() {
	for (const username of [...streams.keys()]) closeDump(username);
}
