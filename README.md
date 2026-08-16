# TikTok Live Overlay

Interactive overlays for TikTok Live, rendered in OBS. Viewers comment and send
gifts; the scene reacts in real time.

One Node process serves the API, the Socket.IO gateway and the frontend. No
build step, no database. Multi-tenant: several streamers can share one server
and never see each other's traffic.

**Status:** the event pipeline is complete and tested. The club-scene overlay it
exists for is not built yet — `horse-racing`, inherited from the upstream
project, is the working reference in the meantime.

---

## Quick start

```bash
npm install
npm run dev:mock
```

Open <http://localhost:3000/debug.html?id=anything>. Mock mode invents realistic
Vietnamese traffic, so **no live stream is required** — any username works.

Against a real stream:

```bash
npm run dev
```

Open <http://localhost:3000>, paste a streamer's username (the part after `@`,
while they are actually live), and generate an overlay URL for OBS.

Requires Node.js ≥ 20.

---

## Commands

```bash
npm start                  # production
npm test                   # node --test, no dependency
npm run dev                # auto-reload, real TikTok connection

npm run dev:mock           # offline, ~5 events/sec of realistic VN traffic
npm run dev:mock:stress    # 50 events/sec — FPS, RAM, entity-cap measurement
npm run dev:mock:streak    # gift streaks only
```

Recording a real session to replay offline forever:

```powershell
$env:DUMP_EVENTS=1; npm start                      # → fixtures/<username>.jsonl
$env:MOCK=1; $env:MOCK_MODE="replay"; $env:MOCK_FILE="fixtures/x.jsonl"; npm start
```

---

## How it works

```
TikTok Webcast (protobuf over WS)
  → tiktok-live-connector 2.4.3     src/services/TikTokService.js
  → content filter + normalizer     src/filter/ · src/lib/tiktokEventNormalizer.js
  → [ CONTRACT ]                    docs/contract.md
  → io.to(username).emit(...)       src/server.js
  → TikTokBridge                    public/lib/tiktok-bridge.js
  → overlay                         public/games/<name>/
  → OBS Browser Source
```

`docs/contract.md` is the only thing the frontend is allowed to know about live
data. Both tiers share a repo, so nothing *forces* that boundary — it is written
down and checked instead.

**One connection per streamer**, shared by all their overlays, reused across
reconnects, and closed five minutes after the last client leaves. The grace
period exists because OBS tears down and rebuilds the browser source every time
the streamer switches scenes.

---

## What's built

| | |
| --- | --- |
| **Multi-tenant isolation** | Socket.IO room per streamer; every emit is room-scoped |
| **Event normalizer** | Raw TikTok payloads → one stable shape. Views never see upstream fields |
| **Content filter** | Comments and nicknames screened before emission — see `docs/moderation.md` |
| **Mock source** | Four modes (random / stress / streak / replay) for offline development |
| **Event recorder** | Captures raw events to JSONL for replay and for building the blocklist |
| **Auto-reconnect** | Exponential backoff with jitter; distinguishes a stream ending from a dropped link |
| **Debug monitor** | `/debug.html` shows every event live |

### Known gaps

Documented, not hidden. Both are in `docs/contract.md`:

- **Gift streaks are not collapsed.** A held gift button fires one event per
  tick; only the last carries `repeatEnd`. Consumers must ignore
  `giftKind === 1 && !repeatEnd` until this is fixed.
- **`giftValue` is a unit price, not a total**, and the tier is derived from it —
  so a 20× Rose streak is still tagged `small`.

The filter's wordlist is also empty by design. Structural spam (phone numbers,
links, bare domains, emails, off-platform funnels) is caught without one; the
profanity list is meant to be built from a real recording, not invented. See
`docs/moderation.md`.

---

## Documentation

Start with [CLAUDE.md](CLAUDE.md) for the tier map and rules.

| File | What it answers |
| --- | --- |
| [docs/contract.md](docs/contract.md) | **The boundary.** Every payload the frontend may read |
| [docs/architecture.md](docs/architecture.md) | Process and connection lifecycle |
| [docs/upstream.md](docs/upstream.md) | This is a fork — what is inherited, what may be touched |
| [docs/moderation.md](docs/moderation.md) | The content filter and how to build its wordlist |
| [docs/state.md](docs/state.md) | Every long-lived collection and how it is cleaned |
| [docs/local-dev.md](docs/local-dev.md) | Env vars, mock modes, OBS remote debugging |
| [docs/conventions.backend.md](docs/conventions.backend.md) · [frontend](docs/conventions.frontend.md) | Patterns and naming |
| [docs/testing.md](docs/testing.md) | What is covered and how to test the rest |

---

## OBS setup

Browser Source, 1920×1080, 30 FPS.

| Setting | Value | Why |
| --- | --- | --- |
| Shutdown source when not visible | **OFF** | Otherwise every scene switch drops the connection |
| Refresh browser when scene becomes active | **OFF** | A reload loses all scene state |
| Custom CSS | `body { background-color: rgba(0,0,0,0); margin: 0; overflow: hidden; }` | Replace the default contents entirely |

Enable Settings → Advanced → **Browser Source Hardware Acceleration**, or the
overlay renders in software and stutters.

Debugging inside OBS — the CEF build differs from Chrome, so debug where it
actually runs:

```bash
"C:\Program Files\obs-studio\bin\64bit\obs64.exe" --remote-debugging-port=9222
```

Then open `http://localhost:9222` in Chrome.

---

## Tech stack

| Component | Technology |
| --- | --- |
| Runtime | Node.js ≥ 20, ES Modules |
| Server | Express 4 + Socket.IO 4 |
| TikTok | tiktok-live-connector 2.4.3 |
| Frontend | Vanilla JS, Canvas 2D, no build step |
| Tests | `node --test` |

Note that connector v2 delegates WebSocket signing to the
[Euler Stream](https://www.eulerstream.com) sign server — so there are two
upstream dependencies, not one. Relevant when choosing where to deploy.

---

## Credits

Built on [vamnguyen/tiktok-live-games](https://github.com/vamnguyen/tiktok-live-games),
which solved the connection, reconnect, normalization and multi-tenant routing
layers. See [docs/upstream.md](docs/upstream.md) for what is inherited and what
has been changed.
