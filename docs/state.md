# State

Where state lives, and how each long-lived collection is emptied.

This process is designed to run for days. Every `Map` and `Set` that outlives a
request is a leak until proven otherwise, and OBS keeps a browser source open
for an entire stream — so the frontend has the same obligation.

## Split

| State | Tier | Why there |
| --- | --- | --- |
| Upstream connections | backend | One per streamer, shared by all their viewers. Cannot live in a browser. |
| Viewer/room bookkeeping | backend | Decides when to open and close upstream connections. |
| Scene state (who is on screen, where) | frontend | Per-overlay and presentational. Two overlays on the same room may legitimately differ. |
| Nothing | persisted | The process holds no database. A restart drops all state, and that is fine — everything rebuilds from the live feed. |

## Backend collections

All in `src/services/TikTokService.js` unless noted.

| Collection | Contents | Cleanup | Bounded? |
| --- | --- | --- | --- |
| `connections` | `username → { connection, lastActivity }` | `disconnect()`; sweep every 60s removes rooms idle 5min with 0 clients | ✅ bounded by live streamers |
| `roomClients` | `username → client count` | decremented on leave; key deleted when it reaches 0 | ✅ bounded by rooms with live viewers |
| `reconnectState` | `username → { attempting, attempt }` | deleted on success, failure, and fresh connect | ✅ |
| `intentionalDisconnects` | `Set<username>` | consumed by the `DISCONNECTED` handler; cleared on fresh connect | ✅ |
| `streams` (`src/lib/eventDump.js`) | `username → WriteStream` | `closeDump()` on disconnect, `closeAllDumps()` on SIGINT | ✅ (only when `DUMP_EVENTS=1`) |
| `pending` (`src/sources/MockSource.js`) | outstanding streak timers | every id cleared in `disconnect()` | ✅ |

### `roomClients` — fixed 2026-08-16

It previously decremented to zero but never deleted the key, accumulating one
entry per distinct username the process had ever served. Now the key is dropped
when the count reaches zero.

This is safe because `getClientCount` reads a missing key as `0`, so an empty
room and an absent room are already indistinguishable to every caller.

**One visible consequence:** `getStats()` — and therefore `/api/stats` and
`/api/health` — no longer lists rooms at `0` clients. A username can appear in
`connections` but not in `rooms`; that is a live upstream connection inside its
5-minute grace period, waiting for OBS to reconnect. It is not a bug.

The grace period itself is unaffected: `checkInactiveConnections` iterates
`connections`, not `roomClients`, and asks `getClientCount` — which still
answers `0` for a missing key.

## Frontend state

Today only `horse-racing` holds state, in `RaceEngine` — a plain object graph
reset on every race cycle. Short-lived, no leak surface.

The club scene will be the first overlay with genuinely long-lived state, and it
must be built with these three rules from the start:

1. **Hard cap on characters.** Past the cap, evict the least recently active
   rather than adding. An unbounded viewer list is unbounded memory.
2. **TTL sweep.** A viewer who has been silent past their TTL leaves the scene.
   Sweep on a timer, not only on incoming events — a room that goes quiet must
   still drain.
3. **Explicit teardown on removal.** For PixiJS, `destroy({ children: true })`.
   Removing a sprite from a container without destroying it keeps its textures
   alive. Three hours of live streaming turns that into gigabytes and OBS
   freezes.

Also bounded: any avatar texture cache. Key by URL, cap the entry count, evict
oldest. 120 characters re-fetching an avatar on every spawn is 120 HTTP requests
you did not need.

## Diagnosing a leak

Backend:

```bash
node --expose-gc --inspect src/server.js
# then Chrome → chrome://inspect → Memory → heap snapshot, 10 minutes apart
```

Frontend inside OBS: see `docs/local-dev.md` § OBS remote debugging. Snapshot
the overlay 10 minutes apart under `npm run dev:mock:stress`; if retained size
climbs monotonically, something is not being destroyed.
