# Architecture

One repo, one process. Express serves the API, the Socket.IO gateway and the
static frontend from a single port.

## Serving model

`express.static(join(__dirname, "../public"))` — **model (a)**: the backend
serves a static folder. There is no build step, no bundler, no framework. Files
in `public/` are shipped byte-for-byte as authored. Editing one and refreshing
the browser is the whole dev loop for the frontend.

## Full data flow

```
TikTok Webcast service
  │  protobuf frames over an authenticated WebSocket
  │  (URL signing delegated to eulerstream.com — a second upstream)
  ▼
tiktok-live-connector 2.4.3
  │  decoded WebcastEvent.CHAT / GIFT / LIKE / SHARE / STREAM_END
  ▼
src/services/TikTokService.js
  │  one connection per username, shared by every viewer of that room
  ▼
src/lib/tiktokEventNormalizer.js          ◄── THE BOUNDARY
  │  raw nested payload → flat contract shape
  │  (src/lib/eventDump.js taps here when DUMP_EVENTS=1)
  ▼
io.to(username).emit("tiktok_*", payload)
  │  Socket.IO room = lowercased username
  ▼
public/lib/tiktok-bridge.js
  │  socket.on("tiktok_gift") → dispatch("gift")
  ▼
public/games/<name>/game.js
  │  engine (pure state) → renderer (canvas / DOM)
  ▼
OBS Browser Source
```

Substituting `src/sources/MockSource.js` for the connector replaces the top two
boxes and nothing else — it emits the same raw shapes, so everything downstream
is exercised identically. That property is the whole point of the mock.

## Directory responsibilities

| Path | Tier | Responsibility |
| --- | --- | --- |
| `src/server.js` | backend | HTTP routes, Socket.IO join/leave, static serving, shutdown |
| `src/services/TikTokService.js` | backend | Connection lifecycle, room bookkeeping, reconnect |
| `src/lib/tiktokEventNormalizer.js` | backend | **Boundary.** Raw → contract shape |
| `src/lib/tiktokReconnectPolicy.js` | backend | Pure backoff maths |
| `src/lib/eventDump.js` | backend | Append-only JSONL recorder |
| `src/sources/MockSource.js` | backend | Fake event source for offline dev |
| `public/lib/tiktok-bridge.js` | frontend | Client SDK — the only Socket.IO consumer |
| `public/games/<name>/` | frontend | One overlay per folder |
| `public/index.html`, `public/js/` | frontend | Streamer dashboard |
| `public/debug.html` | frontend | Raw event monitor |
| `docs/`, `fixtures/` | shared | Documentation, recorded event dumps |

There is no shared code directory. Contract types live in `docs/contract.md` as
prose, not as importable declarations — a consequence of having no TypeScript.
Drift is caught by `/contract-check`, not by a compiler.

## Process lifecycle

1. **Boot** — Express and Socket.IO start. **No upstream connection is opened.**
   The server sits idle until someone joins a room.
2. **First join** — a client emits `join-room <username>`. `TikTokService`
   creates the upstream connection, registers handlers, connects.
3. **Subsequent joins to the same room** — the existing connection is reused and
   its `lastActivity` refreshed. Never a second connection for one username.
4. **Steady state** — events flow; every emit is scoped to one room.
5. **Last client leaves** — the connection stays open. A sweep every 60s closes
   connections that have had 0 clients for 5 minutes. This grace period exists
   because OBS drops and re-establishes the browser source whenever the streamer
   switches scenes; closing immediately would thrash the upstream connection.
6. **SIGINT** — every connection is disconnected, dump files are flushed, the
   HTTP server closes.

## Connection lifecycle (upstream)

| Event | Handling |
| --- | --- |
| `ControlEvent.CONNECTED` | Emit `tiktok_connected` to the room |
| `WebcastEvent.STREAM_END` | Set `streamEnded` — a normal ending, **never** reconnect |
| `ControlEvent.DISCONNECTED` | Reconnect only if: not `streamEnded`, not an intentional teardown, and clients remain |
| `ControlEvent.ERROR` | Relay the message to the room |

Reconnect is exponential backoff with ±30% jitter: 2s → 4s → 8s → 16s → 32s,
capped at 60s, 5 attempts (`src/lib/tiktokReconnectPolicy.js`). The loop aborts
early if clients drop to zero or a connection is re-established elsewhere.

`STREAM_END` sits on `WebcastEvent`, not `ControlEvent` — `ControlEvent.STREAM_END`
is `undefined`, and registering a handler on it silently never fires.

## Multi-tenancy

Isolation rests on one invariant: **every emit is `io.to(username).emit(...)`,
never a broadcast.** A bare `io.emit()` anywhere in the codebase leaks one
streamer's viewers into another's overlay. Treat it as a bug class, not a style
preference.

## Two upstream dependencies, not one

Since connector v2, WebSocket URL signing goes through the Euler Stream sign
server. An outage or rate-limit there breaks connections even when TikTok is
fine. Relevant when choosing a deployment model: a cloud deployment shares one
IP with TikTok's rate limiter *and* one quota with the sign server.
