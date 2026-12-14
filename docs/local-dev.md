# Local development

## Requirements

Node.js ≥18 (developed on 22 — the mock scripts use `--env-file`, which needs
20+). No database, no Redis, no Docker. `npm install` and go.

## Commands

```bash
npm start                  # production
npm run dev                # auto-reload, real TikTok connection

npm run dev:mock           # offline, ~5 events/sec of realistic VN traffic
npm run dev:mock:stress    # 50 events/sec — FPS, RAM, cap measurement
npm run dev:mock:streak    # gift streaks only
```

With any mock script, open `http://localhost:3000/debug.html?id=anything` — the
username is not resolved against TikTok, so any string works.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `MOCK` | off | `1` replaces the upstream connector with `MockSource` |
| `MOCK_MODE` | `random` | `random` · `stress` · `streak` · `replay` |
| `MOCK_RATE` | `5` | Events/sec in `random` mode |
| `MOCK_STRESS_RATE` | `50` | Events/sec in `stress` mode |
| `MOCK_FILE` | — | JSONL dump to replay in `replay` mode |
| `DUMP_EVENTS` | off | `1` records every raw event to `fixtures/<username>.jsonl` |
| `DUMP_DIR` | `fixtures` | Where dumps are written |
| `REGISTRY_DIR` | `data` | Where persisted viewer registries are written |

The `.env.mock*` files hold these for the npm scripts. They contain no secrets
and are committed on purpose.

Setting one by hand:

```powershell
$env:DUMP_EVENTS=1; npm start          # PowerShell
```
```bash
DUMP_EVENTS=1 npm start                # bash
```

## Mock modes

| Mode | Use it for |
| --- | --- |
| `random` | Everyday development — does the scene feel alive? |
| `stress` | FPS, memory growth, character cap. Leave it running an hour. |
| `streak` | One gift streak every 4s and nothing else. Correct handling = **one** effect per burst. |
| `replay` | Reproducing a specific situation from a real recording. |

`MockSource` emits raw connector-shaped payloads, so mocked events pass through
the same normalizer and emit path as real ones. There is no second code path.

### Firing one event by hand

Useful for testing a specific gift effect without waiting for the dice.
Requires `MOCK=1` and a live room (open the overlay first):

```bash
curl -X POST localhost:3000/api/mock/fire -H 'Content-Type: application/json' -d '{
  "room": "test",
  "event": "gift",
  "data": {
    "user": { "uniqueId": "vip", "nickname": "Cá Mập" },
    "giftId": 6246, "repeatCount": 1, "repeatEnd": 1,
    "giftDetails": { "giftName": "Galaxy", "giftType": 0, "diamondCount": 1000 }
  }
}'
```

Returns 403 when `MOCK` is not `1`.

## Recording a real stream

Documented shapes drift. A recording does not.

```powershell
$env:DUMP_EVENTS=1; npm start
```

Point it at a **busy, currently-live** Vietnamese stream and leave it 15–30
minutes. Then replay it forever:

```powershell
$env:MOCK=1; $env:MOCK_MODE="replay"; $env:MOCK_FILE="fixtures/name.jsonl"; npm start
```

See `fixtures/README.md`. Dumps contain real viewers' nicknames and comments and
are gitignored — keep them local.

## The aquarium overlay

```
http://localhost:3000/games/aquarium/index.html?id=<username>
```

| Parameter | Effect |
| --- | --- |
| `?id=` | Room to join. Any string in mock mode. |
| `&debug=1` | FPS, population, cap and per-tier counts in the corner |
| `&safe=1` | Nicknames only — no comment bubbles |
| `&hints=0` | Hide the rotating explainer line. **On by default** — without it a new viewer has no way to learn that one of those fish is them, which is the whole point of the scene |
| `&bg=none` | **Default.** Fully transparent — fish over whatever OBS has underneath |
| `&bg=water` | Translucent blue wash. Reads as water, video still visible through it |
| `&bg=tank` | Opaque tank with gravel, plants and glass vignette. A full-screen scene |
| `&bpm=128` | Pulse the scene in time with the streamer's music. 40–220, off by default |
| `&layout=portrait` | 1080×1920 for TikTok. Re-lays the scene out, not just a resize. Default is landscape 1920×1080 |

**`bg=none` looks empty in a plain browser tab, and that is correct.** OBS
composites this page over live video, so an opaque background would paint a
rectangle over the streamer. Use `?bg=water` when you want to look at the scene
on its own.

`&debug=1` is how the entity cap gets set. Run `npm run dev:mock:stress` and
watch the FPS at the cap — the numbers behind the current value of `maxFish` are
in `docs/adr/002-aquarium-scene.md`.

The overlay plays no audio, but the stream should have music — added in OBS as a
VLC Video Source pointed at the streamer's own folder, where they hold the
licence and the fader. `?bpm=` makes the scene move with it. Full setup in the
README's Music section.

Persisted tiers live in `data/<room>.json`. To start from an empty pond, delete
the file. It contains real viewers' ids, names and avatar URLs, so it is
gitignored — see `docs/state.md`.

## The temple overlay (Chùa Linh Ứng Online)

```
http://localhost:3000/games/temple/index.html?id=<username>
```

Portrait only: set the OBS Browser Source to **1080 × 1920**.

| Parameter | Effect |
| --- | --- |
| `?id=` | Room to join. Any string in mock mode. |
| `&bg=none` | No sanctuary artwork: devotees and effects over your own video. Default is the artwork |
| `&audio=1` | Bell, wooden fish and chime, synthesised in the page. **Off by default.** In OBS tick "Control audio via OBS" to put it on a fader. In a normal tab, click the page once |
| `&vol=0.6` | Master volume for `audio=1`, 0–1 |
| `&hall=crowd` | Jostling hall: **76 places instead of 46**, off the grid and overlapping, and everyone who lights incense walks up at once, side by side. Default `orderly` (neat rows, one ritual at a time, the rest queue). Switchable live from the control panel |
| `&hud=0` | Hide the status bars (leaderboard, totals, notice and guide cards) |
| `&hints=0` | Hide the rotating explainer line |
| `&safe=1` | Names only — no chat bubbles, no prayer text |
| `&debug=1` | FPS and counts in the corner, and `window.__temple` in the console |
| `&demo=1` | A **pretend crowd**, generated in the page (a heart, comment, join, share or gift about every 1.3 s, from 20 made-up names). Needs no `?id=` and no server; with one, it mixes in with real viewers. **Also a control-panel setting (*Giả lập đông người xem*, then **Lưu và áp dụng**), so it can be switched on and off live and survives a panel reload. Off by default, and for trying the scene only** — the hint line tells viewers each devotee is someone watching, which fake ones are not |

**Control panel.** `http://localhost:3000/games/temple/control.html` is a test bench:
the real overlay on the left, buttons on the right (incense, prayer, wooden fish,
bell, fortune, gifts, grand ceremony, free comment, an auto crowd, volume). It has
two delivery modes: *direct* (straight into the scene, clears the per-viewer
cooldown) and *via server* (`POST /api/mock/fire` with raw v2 payloads, so the
normalizer and comment filter run; needs `npm run dev:mock`). Never add it to OBS.

**Applying settings to the real overlay.** The iframe on the left is only a
preview. Type the room (the TikTok username, no `@`), set the options, and press
**Lưu và áp dụng**: every overlay already open for that room — OBS, another tab —
changes at once, no reload. The server keeps the choice per room **in memory**,
so after a restart overlays fall back to their URL parameters. **Xóa đã lưu**
returns a room to its URL. A saved key overrides the URL; a key that was never
saved leaves the URL in charge. The route has no authentication: see
`docs/contract.md`.

To try a ritual by hand instead, open the overlay with `&debug=1` and paste into
the console:

```js
const u = { uniqueId: "demo1", nickname: "Quỳnh", profilePictureUrl: "" };
__temple.fire({ type: "chat", user: u, comment: "xin xăm đầu năm" });        // fortune card
__temple.fire({ type: "chat", user: u, comment: "thắp hương cầu bình an" }); // walk + three bows
__temple.fire({ type: "gift", user: u, giftName: "Galaxy", count: 1, unitCoins: 199, coins: 199, tier: "large" }); // grand ceremony
```

`dev:mock` itself sends ordinary comments, so it exercises seating, merit and the
leaderboard but rarely a keyword ritual. `__temple.fire` feeds the engine a
contract-shaped event directly — it skips the socket and the normalizer, so it
tests the scene, not the pipe.

## Browser requirements

The overlay does not run in the browser you develop in. OBS embeds its own
Chromium and lags desktop Chrome by years.

What the overlay needs:

| Feature | Notes |
| --- | --- |
| ES modules | `main.js` is `type="module"`. Without support it is **silently ignored** — no error, blank page |
| Optional chaining / nullish coalescing | Syntax, so it fails at parse time, not at the call site |
| Canvas 2D · `requestAnimationFrame` · WebSocket | |
| `ctx.roundRect` | Polyfilled by `/lib/canvas-compat.js`, so not a requirement |

`/lib/preflight.js` runs first on every overlay page and paints a red banner
naming whatever is missing. Without it, an old browser produces a black
rectangle indistinguishable from a crashed server or a wrong URL — and nobody
opens a console inside OBS.

Tested against OBS 30+. Older builds ship older Chromium; if one is too old the
banner will say which feature is missing rather than leaving you guessing.

## Debugging inside OBS

The overlay behaves differently in OBS than in Chrome: an older CEF build, some
APIs missing, and hardware acceleration off by default. Debug where it runs.

```bash
# Windows
"C:\Program Files\obs-studio\bin\64bit\obs64.exe" --remote-debugging-port=9222
# macOS
/Applications/OBS.app/Contents/MacOS/OBS --remote-debugging-port=9222
```

Then open `http://localhost:9222` in Chrome and pick the overlay page. Full
console, network and memory profiler.

### OBS Browser Source settings

| Setting | Value | Why |
| --- | --- | --- |
| Width × Height | 1920 × 1080 | Match the overlay's logical size |
| FPS | 30 | 60 costs CPU for no visible gain on an overlay |
| Shutdown source when not visible | **OFF** | Otherwise every scene switch drops the connection and clears the scene |
| Refresh browser when scene becomes active | **OFF** | A reload loses all state |
| Custom CSS | `body { background-color: rgba(0,0,0,0); margin: 0; overflow: hidden; }` | Replace the default contents entirely |

Also enable Settings → Advanced → **Browser Source Hardware Acceleration**.
Without it the overlay renders in software and stutters.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| "Failed to connect" while the streamer is live | Username wrong (no `@`), region-locked room, or a sign-server rate limit |
| Connected, no events | `processInitialData: false` means no backlog — correct. Or the room is genuinely quiet. |
| Every comment spawns a new character | Keying on `nickname` instead of `uniqueId` |
| One gift produces 20 effects | Streaks not collapsed — see `docs/contract.md` gap 1 |
| Black background in OBS | Missing transparent background, or OBS Custom CSS not applied |
| FPS decays after 1–2 hours | Something is not destroyed on removal — see `docs/state.md` |
