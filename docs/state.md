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
| Earned viewer totals | backend, **on disk** | Must survive an OBS refresh and the gap between streams — the browser source is torn down every time the streamer switches scenes, so it cannot be the thing that remembers. |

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
| `rooms` (`src/lib/overlaySettings.js`) | `room → settings` a control panel saved | `set({})` clears a room; capped at 500 rooms, least recently saved forgotten first. Memory only, so a restart returns overlays to their URL parameters | ✅ |
| `rooms` (`src/storage/registryStore.js`) | `room → (uniqueId → earned record)` | pruned on load and before every write: 90 days since `lastSeen`, max 5000 per room | ✅ bounded in RAM **and** on disk |

### The persisted registry

`src/storage/registryStore.js` is the only thing in this project that writes
state to disk, so it is the only collection whose eviction policy has to hold
across restarts rather than just across a process lifetime.

**Retention: 90 days since `lastSeen`, capped at 5000 records per room.**

The reasoning is the product's, not the database's: the value of a record is
"that viewer will recognise their fish". After three months away, nobody
recognises anything — the data has no remaining value, and data with no value is
pure liability. The count cap is a separate guard on file size and load time,
the way `maxFish` bounds the pond independently of the TTL.

Two more decisions that limit what is stored at all:

- **Only viewers who have sent a gift get a record.** Someone who has only
  commented has nothing to restore, so writing them down buys nothing.
- **`forget(room, id)` erases a viewer immediately** and flushes to disk in the
  same call. A store holding personal data owes a deletion path, and one that
  only takes effect on the next scheduled flush is not one.

Writes go to a temp file and are renamed into place, so a crash mid-write cannot
leave a half-written file where the real one was. A corrupt or future-version
file loads as an empty room rather than throwing — losing history is better than
refusing to start.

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

### Temple (`public/games/temple/`)

| Collection | Contents | Cleanup | Bounded? |
| --- | --- | --- | --- |
| `engine.active` | devotees on screen | one per seat (46 in neat rows, 76 in the crowd hall; switching back frees the lowest merit); `_makeRoom` frees the lowest merit, oldest first; TTL sweep at 20 min | ✅ `cfg.maxDevotees` |
| `engine.registry` | `id → {coins, merit, …}` for every viewer seen | `sweep` drops records with no gifts after 1h unseen, oldest first past `maxRegistry` (2000). Records with gifts stay; the server persists those anyway | ✅ |
| `engine.sticks` | burn-out time of each lit incense stick | filtered on every `sweep`; capped at 36 | ✅ |
| `renderer.queue` | rituals waiting for the carpet | capped at 3; a stronger ritual replaces the weakest | ✅ |
| `renderer.fortuneQueue` | fortune cards waiting | capped at 3 | ✅ |
| `renderer.scrolls` | prayer scrolls rising | expire after 9.5s; capped at 5 | ✅ |
| particle arrays | smoke, petals, bursts, rings, floating text | each ages out; each has a hard cap | ✅ |
| `renderer.avatars` (base) | avatar images by URL | capped at 400, oldest evicted | ✅ |

Merit lives on the registry record in the browser. The server persists only
**gift coins**, and the engine rebuilds merit from them (`merit.restorePerCoin`),
so a returning donor keeps their standing but a comment-only viewer starts from
zero each stream — which is also all that is worth storing about them.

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
