#!/usr/bin/env node
/**
 * extract-comments.mjs
 * Turn a recorded dump into a frequency-sorted comment list, so the blocklist
 * can be written from what viewers actually type.
 *
 * The blocklist in src/filter/blocklist.js ships empty on purpose. This is the
 * tool that fills it.
 *
 * Usage:
 *   node scripts/extract-comments.mjs fixtures/<room>.jsonl
 *   node scripts/extract-comments.mjs fixtures/<room>.jsonl --words
 *   node scripts/extract-comments.mjs fixtures/<room>.jsonl --blocked
 *
 *   (default)   unique comments, most frequent first
 *   --words     unique normalized words — the form a blocklist entry takes
 *   --blocked   only comments the current filter already rejects, with reasons
 */

import fs from "node:fs";
import readline from "node:readline";

import { checkText } from "../src/filter/index.js";
import { normalize } from "../src/filter/vietnamese.js";
// Same helper the pipeline uses, so this tool cannot drift from it on a field
// rename — which is exactly what happened once already.
import { chatText } from "../src/lib/tiktokEventNormalizer.js";

const [, , file, mode = ""] = process.argv;

if (!file) {
	console.error("usage: node scripts/extract-comments.mjs <dump.jsonl> [--words|--blocked]");
	process.exit(1);
}
if (!fs.existsSync(file)) {
	console.error(`No such file: ${file}`);
	process.exit(1);
}

const comments = new Map(); // text → count
const words = new Map(); // normalized word → count
let total = 0;
let malformed = 0;

const rl = readline.createInterface({
	input: fs.createReadStream(file),
	crlfDelay: Number.POSITIVE_INFINITY,
});

for await (const line of rl) {
	if (!line.trim()) continue;

	let rec;
	try {
		rec = JSON.parse(line);
	} catch {
		malformed++;
		continue;
	}
	if (rec?.type !== "chat") continue;

	const text = chatText(rec.data);
	if (!text) continue;

	total++;
	comments.set(text, (comments.get(text) ?? 0) + 1);

	for (const w of normalize(text).spaced.split(" ")) {
		if (w) words.set(w, (words.get(w) ?? 0) + 1);
	}
}

const byCount = (a, b) => b[1] - a[1];

if (mode === "--words") {
	// Copy candidates straight into BLOCKLIST.exact — already normalized.
	for (const [word, count] of [...words].sort(byCount)) {
		console.log(`${String(count).padStart(5)}  ${word}`);
	}
} else if (mode === "--blocked") {
	let blocked = 0;
	for (const [text, count] of [...comments].sort(byCount)) {
		const r = checkText(text);
		if (r.ok) continue;
		blocked++;
		console.log(`${String(count).padStart(5)}  [${r.reason}] ${text}`);
	}
	console.error(`\n${blocked} of ${comments.size} unique comments already blocked`);
} else {
	for (const [text, count] of [...comments].sort(byCount)) {
		console.log(`${String(count).padStart(5)}  ${text}`);
	}
}

console.error(
	`\n${total} chat events · ${comments.size} unique comments · ${words.size} unique words` +
		(malformed ? ` · ${malformed} unparseable lines skipped` : ""),
);
