# Frontend conventions

Vanilla JavaScript, no framework, no build step. Files in `public/` are served
verbatim by `express.static`. Edit, refresh, done.

The consumer is OBS Browser Source, not a normal browser tab. That changes the
requirements: the page runs for hours without a reload, composites over live
video, and cannot be inspected without the remote debugger.

## One overlay = one folder

```
public/games/<name>/
├── index.html        entry, loads socket.io + bridge + main script
├── <name>-engine.js  pure state machine — no DOM, no canvas, no timers
├── <name>-render.js  drawing only
├── config.js         tunables: caps, TTLs, gift → effect mapping
└── style.css         transparent background, no scrollbars
```

`horse-racing` follows this with `race-engine.js` + `game.js`. Follow it.

## Engine / renderer split

The engine holds state and returns instructions. It never touches the DOM:

```js
apply(event) {
	const cmds = [];
	switch (event.type) {
		case "chat":
			cmds.push(...this._touch(event.viewer, event));
			break;
	}
	return cmds;                     // [{ op: "spawn", ... }, { op: "bubble", ... }]
}
```

The renderer executes those instructions and owns nothing else.

This is not architectural neatness — it is the only way to test. Caps, TTL and
eviction get unit-tested in Node in milliseconds. Debugging "the floor is full
but it still spawns" through OBS takes twenty minutes per attempt.

## Consuming events

Only through `TikTokBridge`. Never open your own socket.

```js
TikTokBridge.on("gift", (d) => run(engine.apply(d)));
TikTokBridge.on("chat", (d) => run(engine.apply(d)));
TikTokBridge.on("disconnected", () => showOfflineBadge());
```

The bridge auto-connects when the URL carries `?id=<username>` or
`?username=<username>`.

**Read only fields listed in `docs/contract.md`.** Two smells that mean you have
reached past the boundary:

```js
d.user.avatarThumb.urlList[0]    // ❌ raw upstream shape
d.giftDetails?.diamondCount ?? 0 // ❌ deep optional chain with a fallback
d.user.profilePictureUrl         // ✅ contract field
```

If the contract lacks what you need, change the contract and the normalizer.

## OBS requirements

Non-negotiable, and each one is a bug that only appears on stream:

1. **Transparent background** — `background: transparent` on `html, body`, and
   `backgroundAlpha: 0` if using PixiJS. Otherwise OBS shows a black rectangle
   over the video. *Exception: `temple`, whose artwork is the whole 9:16 frame
   and has no camera behind it. It paints the sanctuary by default and is fully
   transparent with `?bg=none`; `html, body` stay transparent either way. See
   `docs/adr/003-temple-ritual-scene.md`.*
2. **`overflow: hidden`** on `html, body`. A scrollbar renders on stream.
3. **Destroy on removal.** Removing a node or sprite is not enough; release it.
   Leaks that are invisible in a 5-minute test freeze OBS after three hours.
4. **No audio.** The overlay never plays sound — see `docs/upstream.md`.
   *Exception: `temple` can play a bell, a wooden fish and a chime, only with
   `?audio=1`. All three are Web Audio oscillators — no recording, no music, no
   speech — so there is nothing to claim. See `docs/adr/003-temple-ritual-scene.md`.*
5. **Fixed logical size**, typically 1920×1080, scaled by CSS. OBS sets the
   browser source dimensions; do not fight it with responsive breakpoints.
6. **Assume an old browser.** OBS embeds its own Chromium and lags desktop
   Chrome by years. A missing Canvas or DOM method usually *throws*, which kills
   the animation frame — the overlay goes blank rather than degrading, on the
   streamer's machine, mid-broadcast, with no console anyone is reading. Load
   `/lib/canvas-compat.js` before any renderer and add to it rather than
   assuming a recent API is present.

## Rendering

Canvas 2D is adequate for a handful of moving objects. Past roughly 50 sprites
with avatars and labels, move to WebGL (PixiJS) — and measure with
`npm run dev:mock:stress` before deciding, not after.

Either way:

- **Scale motion by elapsed time, never by the frame.** `x += speed` makes the
  whole scene run at whatever frame rate it happens to get, and OBS caps a
  browser source at 30fps — so a scene tuned in Chrome at 60fps plays at half
  speed on the actual broadcast, which is the one place nobody is watching a
  frame counter. Multiply by `dt / (1000/60)` and clamp the factor (~4) so a
  scene switch or a GC pause resumes rather than teleporting everything.
- Create `Text` objects once and mutate `.text`. Allocating text per frame is
  the classic overlay FPS leak.
- Cache avatar textures by URL, with a capped cache.
- Always ship a fallback avatar. TikTok CDN URLs expire mid-stream.
- Never read pixels back from an avatar — cross-origin images taint the canvas.

## Naming

| Thing | Style | Example |
| --- | --- | --- |
| Folders | kebab-case | `games/horse-racing/` |
| Files | kebab-case | `race-engine.js`, `tiktok-bridge.js` |
| Functions / variables | camelCase | `buildLaneLabels` |
| CSS classes | kebab-case, BEM-ish | `.lane-label`, `.game-card-title` |
| DOM ids | camelCase | `raceCanvas`, `winnerOverlay` |

Scripts are wrapped in an IIFE — `(() => { ... })()` — since there is no module
bundler and everything shares one global scope.

**Never key a DOM element on a nickname.** Vietnamese nicknames contain spaces
and emoji; `document.getElementById(nickname)` breaks on both. Use `uniqueId`.

## Adding an overlay to the dashboard

Add a card in `public/index.html` alongside the existing ones:

```html
<div class="game-card" data-game="club" data-entry="index.html" data-param="id">
```

`public/js/dashboard.js` reads those attributes to build the overlay URL.
