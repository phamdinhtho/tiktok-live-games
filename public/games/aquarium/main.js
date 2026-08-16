/**
 * main.js
 * Wires TikTokBridge to the engine, and the engine's commands to the renderer.
 * Contains no game logic of its own — that is the point of the split.
 *
 * @module games/aquarium/main
 */

import { CONFIG } from "./config.js";
import { AquariumEngine } from "./aquarium-engine.js";
import { AquariumRenderer } from "./aquarium-render.js";

const params = new URLSearchParams(location.search);
/** ?safe=1 renders nicknames only, no comment text. */
const safeMode = params.get("safe") === "1";
/** ?debug=1 shows an FPS and population readout. */
const debug = params.get("debug") === "1";
/**
 * ?bg=none|water|tank. Default `none` — OBS composites this over live video, so
 * an opaque background would paint a rectangle over the streamer. In a plain
 * browser tab that looks empty; use `?bg=water` to see the scene on its own.
 */
const background = params.get("bg") ?? CONFIG.background;
/**
 * ?bpm=128 makes the scene move in time with the music the streamer is playing
 * through OBS. The overlay plays no audio of its own — this is the visual half
 * of holding a scroller's attention, and the half with no copyright exposure.
 */
const bpm = params.get("bpm") ?? CONFIG.bpm;

const engine = new AquariumEngine(CONFIG);
const renderer = new AquariumRenderer(document.getElementById("stage"), CONFIG, {
	background,
	bpm,
});
renderer.start();

/**
 * @param {{op: string}[]} cmds
 */
function run(cmds) {
	if (safeMode) cmds = cmds.filter((c) => c.op !== "bubble");
	renderer.run(cmds);
}

// Earned history, sent once on join before any live event. Restoring seeds the
// ladder without spawning anything — fish appear when their viewer next acts.
TikTokBridge.on("registry", (data) => {
	const restored = engine.restore(data);
	console.log(`[aquarium] Restored ${restored} viewers from previous streams`);
});

TikTokBridge.on("chat", (d) => run(engine.apply({ ...d, type: "chat" })));
TikTokBridge.on("gift", (d) => run(engine.apply({ ...d, type: "gift" })));
TikTokBridge.on("like", (d) => run(engine.apply({ ...d, type: "like" })));
TikTokBridge.on("share", (d) => run(engine.apply({ ...d, type: "share" })));
// Entering the room is enough to get a fish — the lowest barrier there is.
TikTokBridge.on("join", (d) => run(engine.apply({ ...d, type: "join" })));

TikTokBridge.on("disconnected", () => console.warn("[aquarium] disconnected"));
TikTokBridge.on("reconnecting", (d) =>
	console.warn(`[aquarium] reconnecting, attempt ${d.attempt}`),
);

// A pond that goes quiet must still drain, so sweep on a timer rather than
// only when an event arrives.
setInterval(() => run(engine.sweep()), CONFIG.sweepIntervalMs);

if (debug) {
	// Exposed only under ?debug=1 — lets the scene be inspected from a console,
	// including OBS's remote debugger, without shipping a global in production.
	window.__aquarium = { engine, renderer, CONFIG };

	const hud = document.createElement("div");
	hud.className = "debug-hud";
	document.body.appendChild(hud);
	setInterval(() => {
		const s = engine.stats();
		hud.textContent =
			`${renderer.fps} fps · ${s.active}/${CONFIG.maxFish} fish · ` +
			`${s.known} known · ${renderer.fx.length} fx · ` +
			`${renderer.bpm ? `${renderer.bpm}bpm` : "no beat"} · ` +
			`crown:${s.crown ?? "—"} · ` +
			Object.entries(s.byTier)
				.map(([k, v]) => `${k}:${v}`)
				.join(" ");
	}, 500);
}
