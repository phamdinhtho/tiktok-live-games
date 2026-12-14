/**
 * main.js
 * Wires TikTokBridge to the engine, and the engine's commands to the renderer.
 * Contains no game logic of its own — that is the point of the split.
 *
 * URL parameters (the streamer-facing list is in docs/local-dev.md):
 *   ?id=<username>   the TikTok room (read by TikTokBridge)
 *   ?bg=none         no sanctuary artwork: devotees and effects over your video
 *   ?audio=1         bell, wooden fish and chime. Off by default — see audio.js
 *   ?demo=1          a pretend crowd of viewers, generated in the page. Off by default
 *
 * A control panel can override all of the above for a room, live, without
 * touching the URL: see `applySettings` and docs/contract.md (`overlay_settings`).
 *
 * The same switches as URL parameters, in the order they are described:
 *   ?vol=0.6         master volume for ?audio=1
 *   ?hall=crowd      jostling hall; everyone lighting incense walks up at once
 *                    (default `orderly`: neat rows, one at a time)
 *   ?hud=0           hide the status bars
 *   ?hints=0         hide the rotating explainer line
 *   ?safe=1          names only: no chat bubbles, no prayer text on screen
 *   ?debug=1         FPS readout, and `window.__temple` for the console
 *
 * @module games/temple/main
 */

import { TempleAudio } from "./audio.js";
import { buildConfig } from "./config.js";
import { startCrowd } from "./crowd-sim.js";
import { TempleEngine } from "./temple-engine.js";
import { TempleRenderer } from "./temple-render.js";

const params = new URLSearchParams(location.search);

const cfg = buildConfig();
const safeMode = params.get("safe") === "1";
const debug = params.get("debug") === "1";

/**
 * The scene is the whole 9:16 frame, so the artwork is on by default. `?bg=none`
 * is for a streamer compositing over their own video.
 */
const background = params.get("bg") === "none" ? "none" : "stage";

if (params.get("hints") === "0") cfg.hints = { ...cfg.hints, enabled: false };

/**
 * What the URL asked for. A control panel can override each of these live
 * (`overlay_settings`); a key it does not mention falls back to this.
 */
const fromUrl = {
	hall: params.get("hall") === "crowd" ? "crowd" : "orderly",
	bg: background,
	audio: params.get("audio") === "1",
	vol: Number.isFinite(Number(params.get("vol") ?? 0.6)) ? Number(params.get("vol") ?? 0.6) : 0.6,
	hud: params.get("hud") !== "0",
	hints: params.get("hints") !== "0",
	demo: params.get("demo") === "1",
};

/**
 * Sound is opt-in. Nothing here is a recording, but a streamer who did not ask
 * for audio should never get any. Created when asked for, dropped when not.
 * @type {TempleAudio|null}
 */
let audio = null;
// Outside OBS the browser holds audio until the page is touched.
window.addEventListener("pointerdown", () => audio?.unlock());
window.addEventListener("keydown", () => audio?.unlock());

/**
 * Sound was asked for but the browser is still holding it. Say so, instead of
 * leaving a silent overlay for the streamer to puzzle over. OBS never holds
 * audio, so this never shows there.
 */
const audioHint = document.createElement("div");
audioHint.className = "audio-hint";
audioHint.textContent = "🔇 Bấm vào trang này một lần để bật tiếng";
audioHint.hidden = true;
document.body.appendChild(audioHint);
setInterval(() => {
	audioHint.hidden = !(audio?.ctx && audio.ctx.state !== "running");
}, 700);

// Engine and renderer must share one config: the engine seats viewers at
// `cfg.seats` (or `cfg.seatSets.crowd`), and the renderer draws those same seats.
const engine = new TempleEngine(cfg);
const renderer = new TempleRenderer(document.getElementById("stage"), cfg, {
	background,
	hud: fromUrl.hud,
	hallMode: fromUrl.hall,
});
renderer.start();

/**
 * Apply the streamer's saved choices over the URL's. Absent key = no opinion.
 * Everything here switches live, so nobody reloads an OBS source to see it.
 *
 * @param {{hall?: string, bg?: string, audio?: boolean, vol?: number, hud?: boolean, hints?: boolean}} [saved]
 */
/**
 * The hall's size and its look change together: the engine decides who fits, the
 * renderer draws where. The engine goes first so anyone it removes is gone
 * before the renderer re-lays the hall.
 * @param {string} mode
 */
function applyHall(mode) {
	run(engine.setHallMode(mode));
	renderer.setHallMode(mode);
}

function applySettings(saved = {}) {
	const pick = (key) => (saved[key] === undefined ? fromUrl[key] : saved[key]);

	applyHall(pick("hall"));
	renderer.setBackground(pick("bg"));
	renderer.setHud(pick("hud"));
	cfg.hints = { ...cfg.hints, enabled: pick("hints") };

	if (pick("audio")) {
		if (!audio) audio = new TempleAudio({ volume: pick("vol") });
		audio.setVolume(pick("vol"));
		audio.unlock();
	} else {
		audio = null;
	}
	renderer.onCue = audio ? (cue) => audio.play(cue) : null;

	setDemo(pick("demo"));
}

/**
 * A pretend crowd, in this page, for trying the scene with nobody watching.
 * From `?demo=1` or the control panel's saved setting; never on by default. It
 * needs no `?id=`, and with one it mixes in with real viewers. Idempotent.
 * @type {(() => void)|null}
 */
let stopDemo = null;
function setDemo(on) {
	if (on && !stopDemo) {
		stopDemo = startCrowd((event) => run(engine.apply(event)));
		console.warn("[temple] demo crowd is ON: these viewers are not real");
	} else if (!on && stopDemo) {
		stopDemo();
		stopDemo = null;
		console.warn("[temple] demo crowd is OFF");
	}
}
applySettings();

/**
 * @param {{op: string}[]} cmds
 */
function run(cmds) {
	if (safeMode) {
		cmds = cmds
			.filter((c) => c.op !== "bubble")
			.map((c) => (c.op === "ritual" && c.text ? { ...c, text: "" } : c));
	}
	renderer.run(cmds);
}

// Earned history, sent once on join before any live event. Restoring seeds the
// ranking without seating anyone — a devotee appears when their viewer next acts.
TikTokBridge.on("registry", (data) => {
	const restored = engine.restore(data);
	console.log(`[temple] Restored ${restored} viewers from previous streams`);
});

// Sent on join and whenever the control panel saves. Must never be required:
// a room that has saved nothing never receives it.
TikTokBridge.on("settings", (d) => applySettings(d?.settings ?? {}));

TikTokBridge.on("chat", (d) => run(engine.apply({ ...d, type: "chat" })));
TikTokBridge.on("gift", (d) => run(engine.apply({ ...d, type: "gift" })));
TikTokBridge.on("like", (d) => run(engine.apply({ ...d, type: "like" })));
TikTokBridge.on("share", (d) => run(engine.apply({ ...d, type: "share" })));
// Entering the room is enough to get a place in the hall — the lowest barrier there is.
TikTokBridge.on("join", (d) => run(engine.apply({ ...d, type: "join" })));

TikTokBridge.on("disconnected", () => console.warn("[temple] disconnected"));
TikTokBridge.on("reconnecting", (d) => console.warn(`[temple] reconnecting, attempt ${d.attempt}`));

// A hall that goes quiet must still drain, and incense must still burn down, so
// sweep on a timer rather than only when an event arrives.
setInterval(() => run(engine.sweep()), cfg.sweepIntervalMs);

if (debug) {
	// Exposed only under ?debug=1 — lets the scene be driven from a console,
	// including OBS's remote debugger, without shipping a global in production.
	window.__temple = {
		engine,
		renderer,
		audio,
		CONFIG: cfg,
		/** Switch the hall live: `setHall("crowd")`. Engine and renderer together. */
		setHall: applyHall,
		/** Feed one contract-shaped event: `__temple.fire({type: "chat", user, comment})`. */
		fire: (event) => run(engine.apply(event)),
	};

	const hud = document.createElement("div");
	hud.className = "debug-hud";
	document.body.appendChild(hud);
	setInterval(() => {
		const s = engine.stats();
		hud.textContent =
			`${renderer.fps} fps · ${s.active}/${engine.seats.length} devotees · ${s.known} known · ` +
			`${s.sticks} sticks · queue ${renderer.queue.length} · ` +
			`${renderer.smoke.length}s ${renderer.petals.length}p ${renderer.bursts.length}b particles · ` +
			`${audio ? "audio on" : "silent"} · ${background}`;
	}, 500);
}
