/**
 * Overlay settings: what a control panel may set, and how a room's choices are
 * remembered. The server forwards these straight to overlays, so the whitelist
 * is the thing worth pinning.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	OverlaySettingsStore,
	normalizeRoom,
	sanitizeSettings,
	settingsPayload,
} from "../src/lib/overlaySettings.js";

describe("normalizeRoom", () => {
	it("lowercases, trims and drops a leading @", () => {
		assert.equal(normalizeRoom("  @NhiNhi22562 "), "nhinhi22562");
	});

	it("accepts what a TikTok username can hold", () => {
		assert.equal(normalizeRoom("a.b_c9"), "a.b_c9");
	});

	it("rejects anything else, so a room name cannot smuggle a path or markup", () => {
		for (const bad of ["", "   ", "a b", "../x", "<b>", "a/b", "x".repeat(65), null, undefined, 5, {}]) {
			assert.equal(normalizeRoom(bad), null, JSON.stringify(bad));
		}
	});
});

describe("sanitizeSettings", () => {
	it("keeps every valid key", () => {
		const input = { hall: "crowd", bg: "none", audio: true, vol: 0.3, voice: true, voiceVol: 0.8, hud: false, hints: false, demo: true };
		const { settings, rejected } = sanitizeSettings(input);
		assert.deepEqual(settings, input);
		assert.deepEqual(rejected, []);
	});

	it("drops unknown keys and says so", () => {
		const { settings, rejected } = sanitizeSettings({ hall: "crowd", evil: 1, __proto__: { x: 1 } });
		assert.deepEqual(settings, { hall: "crowd" });
		assert.deepEqual(rejected, ["evil"]);
	});

	it("drops values of the wrong type or outside the allowed set", () => {
		const { settings, rejected } = sanitizeSettings({
			hall: "mosh pit",
			bg: 1,
			audio: "yes",
			hud: 1,
			vol: 1.5,
			voice: "on",
			voiceVol: 2,
			hints: null,
			demo: "on",
		});
		assert.deepEqual(settings, {});
		assert.deepEqual(rejected.sort(), ["audio", "bg", "demo", "hall", "hints", "hud", "voice", "voiceVol", "vol"]);
	});

	it("bounds the volume to 0–1 and rejects NaN and Infinity", () => {
		assert.equal(sanitizeSettings({ vol: 0 }).settings.vol, 0);
		assert.equal(sanitizeSettings({ vol: 1 }).settings.vol, 1);
		for (const v of [-0.1, 1.01, Number.NaN, Number.POSITIVE_INFINITY, "0.5"]) {
			assert.equal(sanitizeSettings({ vol: v }).settings.vol, undefined, String(v));
			assert.equal(sanitizeSettings({ voiceVol: v }).settings.voiceVol, undefined, String(v));
		}
	});

	it("is not fooled by inherited property names", () => {
		const { settings, rejected } = sanitizeSettings({ constructor: "crowd", toString: true });
		assert.deepEqual(settings, {});
		assert.equal(rejected.length, 2);
	});

	it("does not throw on a body that is not an object", () => {
		for (const bad of [null, "hall", 5, [], [1]]) {
			assert.deepEqual(sanitizeSettings(bad).settings, {});
		}
	});

	it("accepts an absent body as 'nothing to set'", () => {
		assert.deepEqual(sanitizeSettings(undefined), { settings: {}, rejected: [] });
	});
});

describe("settingsPayload", () => {
	it("is versioned, stamped by the server, and a copy", () => {
		const s = { hall: "crowd" };
		const p = settingsPayload(s, 123);
		assert.deepEqual(p, { version: 1, settings: { hall: "crowd" }, timestamp: 123 });
		p.settings.hall = "orderly";
		assert.equal(s.hall, "crowd");
	});
});

describe("OverlaySettingsStore", () => {
	it("remembers a room and returns a copy", () => {
		const st = new OverlaySettingsStore();
		st.set("a", { hall: "crowd" });
		const got = st.get("a");
		got.hall = "orderly";
		assert.equal(st.get("a").hall, "crowd");
	});

	it("returns {} for a room that never saved anything", () => {
		assert.deepEqual(new OverlaySettingsStore().get("nobody"), {});
	});

	it("replaces rather than merges, so a control panel can remove a choice", () => {
		const st = new OverlaySettingsStore();
		st.set("a", { hall: "crowd", audio: true });
		st.set("a", { hall: "orderly" });
		assert.deepEqual(st.get("a"), { hall: "orderly" });
	});

	it("clears a room when given nothing", () => {
		const st = new OverlaySettingsStore();
		st.set("a", { hall: "crowd" });
		st.set("a", {});
		assert.deepEqual(st.get("a"), {});
		assert.equal(st.size, 0);
	});

	it("keeps rooms apart", () => {
		const st = new OverlaySettingsStore();
		st.set("a", { hall: "crowd" });
		st.set("b", { audio: true });
		assert.deepEqual(st.get("a"), { hall: "crowd" });
		assert.deepEqual(st.get("b"), { audio: true });
	});

	it("is bounded: the least recently saved room is forgotten first", () => {
		const st = new OverlaySettingsStore(3);
		for (const r of ["a", "b", "c"]) st.set(r, { hud: false });
		st.set("a", { hud: true }); // a is now the newest
		st.set("d", { hud: false });
		assert.equal(st.size, 3);
		assert.deepEqual(st.get("b"), {}, "b was oldest");
		assert.deepEqual(st.get("a"), { hud: true });
	});
});
