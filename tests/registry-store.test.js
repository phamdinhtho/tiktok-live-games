/**
 * registryStore tests.
 *
 * This module writes personal data to disk and keeps it for months, so the
 * assertions that matter most are the ones about *removal*: retention, the cap,
 * and forget(). A store that only ever grows is the failure mode here.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "registry-test-"));
process.env.REGISTRY_DIR = DIR;

const store = await import("../src/storage/registryStore.js");
const { MAX_RECORDS, RETENTION_MS } = store;

const DAY = 24 * 60 * 60 * 1000;
const viewer = (n) => ({
	uniqueId: `u${n}`,
	nickname: `Viewer ${n}`,
	profilePictureUrl: `https://example.test/${n}.jpg`,
});

/** Fresh room name per test so cached state cannot leak between them. */
let seq = 0;
const room = () => `room${seq++}`;

beforeEach(() => store._reset());
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

describe("touch", () => {
	it("creates a record and accumulates coins", () => {
		const r = room();
		store.touch(r, viewer(1), 10);
		store.touch(r, viewer(1), 15);

		const [rec] = store.snapshot(r).fish;
		assert.equal(rec.id, "u1");
		assert.equal(rec.coins, 25);
	});

	it("ignores a viewer with no id", () => {
		const r = room();
		store.touch(r, { uniqueId: "", nickname: "x" }, 10);
		store.touch(r, null, 10);
		assert.equal(store.snapshot(r).fish.length, 0);
	});

	it("keeps the newest name and avatar", () => {
		const r = room();
		store.touch(r, { ...viewer(1), nickname: "Before" }, 1);
		store.touch(r, { ...viewer(1), nickname: "After" }, 1);
		assert.equal(store.snapshot(r).fish[0].name, "After");
	});

	it("does not blank an avatar when a later event carries none", () => {
		const r = room();
		store.touch(r, viewer(1), 1);
		store.touch(r, { ...viewer(1), profilePictureUrl: "" }, 1);
		assert.equal(store.snapshot(r).fish[0].avatar, "https://example.test/1.jpg");
	});

	it("counts a return after a long gap as a new visit", () => {
		const r = room();
		const t0 = 1_000_000;
		store.touch(r, viewer(1), 1, t0);
		store.touch(r, viewer(1), 1, t0 + 60_000); // same session
		assert.equal(store.snapshot(r).fish[0].visits, 1);

		store.touch(r, viewer(1), 1, t0 + 2 * 60 * 60 * 1000); // hours later
		assert.equal(store.snapshot(r).fish[0].visits, 2);
	});

	it("keeps rooms isolated", () => {
		const a = room();
		const b = room();
		store.touch(a, viewer(1), 100);
		store.touch(b, viewer(2), 200);

		assert.deepEqual(store.snapshot(a).fish.map((f) => f.id), ["u1"]);
		assert.deepEqual(store.snapshot(b).fish.map((f) => f.id), ["u2"]);
	});
});

describe("persistence across restarts", () => {
	it("round-trips through disk", () => {
		const r = room();
		store.touch(r, viewer(1), 1200);
		store.flushRoom(r);

		store._reset(); // simulate a restart
		const [rec] = store.snapshot(r).fish;
		assert.equal(rec.coins, 1200);
	});

	it("survives a corrupt file instead of throwing", () => {
		const r = room();
		fs.mkdirSync(DIR, { recursive: true });
		fs.writeFileSync(path.join(DIR, `${r}.json`), "{ this is not json");

		assert.deepEqual(store.snapshot(r).fish, []);
		store.touch(r, viewer(1), 5);
		assert.equal(store.snapshot(r).fish.length, 1);
	});

	it("ignores a file from a future format version", () => {
		const r = room();
		fs.writeFileSync(
			path.join(DIR, `${r}.json`),
			JSON.stringify({ version: 99, fish: [{ id: "u1", coins: 1 }] }),
		);
		assert.deepEqual(store.snapshot(r).fish, []);
	});

	it("leaves no temp file behind after a write", () => {
		const r = room();
		store.touch(r, viewer(1), 1);
		store.flushRoom(r);
		assert.ok(!fs.existsSync(path.join(DIR, `${r}.json.tmp`)));
	});
});

describe("retention", () => {
	it("drops records past the retention window on load", () => {
		const r = room();
		const now = Date.now();
		store.touch(r, viewer(1), 10, now - (RETENTION_MS + DAY)); // expired
		store.touch(r, viewer(2), 10, now - DAY); // fresh
		store.flushRoom(r);

		store._reset();
		assert.deepEqual(store.snapshot(r).fish.map((f) => f.id), ["u2"]);
	});

	it("keeps a record right at the edge of the window", () => {
		const r = room();
		const now = Date.now();
		store.touch(r, viewer(1), 10, now - (RETENTION_MS - 60_000));
		store.flushRoom(r);

		store._reset();
		assert.equal(store.snapshot(r).fish.length, 1);
	});

	it("caps a room at MAX_RECORDS, keeping the most recent", () => {
		const r = room();
		const base = Date.now() - MAX_RECORDS * 1000;
		for (let i = 0; i < MAX_RECORDS + 50; i++) {
			store.touch(r, { uniqueId: `u${i}`, nickname: `V${i}`, profilePictureUrl: "" }, 1, base + i * 1000);
		}
		store.flushRoom(r);

		const ids = new Set(store.snapshot(r).fish.map((f) => f.id));
		assert.equal(ids.size, MAX_RECORDS);
		assert.ok(!ids.has("u0"), "kept the oldest record");
		assert.ok(ids.has(`u${MAX_RECORDS + 49}`), "dropped the newest record");
	});
});

describe("forget", () => {
	it("removes a viewer from disk immediately", () => {
		const r = room();
		store.touch(r, viewer(1), 10);
		store.touch(r, viewer(2), 10);
		store.flushRoom(r);

		assert.equal(store.forget(r, "u1"), true);

		store._reset();
		assert.deepEqual(store.snapshot(r).fish.map((f) => f.id), ["u2"]);
	});

	it("reports false for a viewer it does not know", () => {
		const r = room();
		store.touch(r, viewer(1), 10);
		assert.equal(store.forget(r, "nobody"), false);
	});
});
