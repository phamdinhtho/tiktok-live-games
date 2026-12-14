# Data Contract — Backend ↔ Frontend

The single boundary in this project. Everything the frontend is allowed to know
about live data is declared here.

**Status: this documents the shape the code emits *today*, traced from
`src/lib/tiktokEventNormalizer.js`.** It is not an aspirational design. Anything
still wrong or incomplete is marked inline.

**Verified against two real TikTok lives on 2026-08-17** — chat, likes, joins,
gifts, streaks and avatars all confirmed end to end. That session found five
upstream field names that the v1→v2 upgrade had missed, every one of them
failing silently rather than loudly:

| Read | Actually | Symptom |
| --- | --- | --- |
| `comment` | `content` | every comment dropped as empty |
| `likeCount` / `totalLikeCount` | `count` / `total` | every like reported 0 |
| `giftDetails` | `gift` | — |
| `gift.giftName` | `gift.name` | every gift named "Unknown Gift" |
| `gift.giftType` | `gift.type` | no streak ever collapsed |

The lesson is in `docs/moderation.md` too: **a wrong field name looks exactly
like a working filter.** Nothing throws, nothing logs, the payload is simply
empty and gets rejected downstream for a reason that is technically true and
completely misleading.

**Rule:** the frontend must never read a field that is not listed here. If you
need a value TikTok provides but this document doesn't, add it here first, then
teach the normalizer to produce it. Never reach past the normalizer.

---

## Transport

| Direction | Channel |
| --- | --- |
| Backend → Frontend | Socket.IO events, room-scoped (`io.to(username).emit(...)`) |
| Frontend → Backend | Socket.IO events + a small REST surface |

Room ID is the lowercased TikTok username. A client only ever receives events
for the room it joined — see `docs/architecture.md`.

---

## Shared type: `Viewer`

Every viewer-originated event carries exactly this object. Nothing more.

```js
{
  uniqueId: string,           // stable identity — USE THIS AS THE KEY
  nickname: string,           // display name, may contain emoji and spaces
  profilePictureUrl: string,  // "" when TikTok gave us nothing
}
```

- `uniqueId` is the only safe identity key. `nickname` is user-editable and is
  not unique — keying on it produces duplicate characters on screen.
- `nickname` is **filtered and truncated** (20 chars). A name that fails the
  filter is replaced with `"Khách"` rather than dropped — the viewer still
  appears, just anonymously. It is never empty.
- `profilePictureUrl` is the *smallest* avatar TikTok offered. Always have a
  fallback; TikTok CDN URLs expire.

---

## Backend → Frontend

### `tiktok_connected`

```js
{ roomId: string, timestamp: number }
```

Emitted once when the upstream live connection is established.

### `tiktok_chat`

```js
{ user: Viewer, comment: string, timestamp: number }
```

`comment` is trimmed but otherwise verbatim — original casing preserved, because
views render it. Consumers matching commands lowercase it themselves.

**Filtered at the source.** A comment that fails `src/filter/` is **not emitted
at all** — no event, no flag, nothing for a view to mishandle. The frontend
therefore never has to decide whether a comment is safe to render; if it arrived,
it passed. See `docs/moderation.md`.

Consequence for consumers: chat event counts are not the room's comment counts.
Do not derive engagement metrics from them.

### `tiktok_like`

```js
{ user: Viewer, likeCount: number, totalLikeCount: number, timestamp: number }
```

`likeCount` is this burst; `totalLikeCount` is the room total.

### `tiktok_gift`

```js
{
  user: Viewer,
  giftId: number,
  giftName: string,
  count: number,       // units in this gift — 20 for a 20-gift streak
  unitCoins: number,   // diamonds for ONE unit
  coins: number,       // TOTAL — count × unitCoins. Use this.
  tier: "small" | "medium" | "large",   // derived from coins, the total
  timestamp: number,
}
```

Tiering on the **total**: `small` < 10, `medium` 10–99, `large` ≥ 100. A 20× Rose
streak is 20 coins and therefore `medium`, not `small`.

**One event per completed gift.** While a viewer holds the gift button TikTok
fires one message per tick, and only the last carries the true count. Those ticks
are collapsed in the normalizer and never reach a client, so a consumer can fire
an effect on every `tiktok_gift` it receives and be correct. There is nothing for
a view to filter and no streak state for it to track.

`unitCoins` is kept only so a view can say "Rose ×20" and reason about the gift
itself. Anything measuring generosity — a tier, a total, a leaderboard — uses
`coins`.

> Not deduplicated. TikTok is reported to occasionally repeat a message, but no
> duplicate has been observed in this project's own recordings. Adding a dedupe
> cache means adding long-lived state with an eviction policy, so it waits for
> evidence from a real dump rather than being written on spec.

### `tiktok_join`

```js
{ user: Viewer, timestamp: number }
```

A viewer entered the room. Emitted from `WebcastEvent.MEMBER`.

This is the cheapest possible presence signal: it costs the viewer nothing at
all, not even a comment. A scene that represents its audience should treat it as
the moment someone arrives.

High volume on a busy stream, and TikTok re-sends it for the same viewer more
than once per session. Consumers must be idempotent — key on `user.uniqueId` and
treat a repeat as a touch, not a new arrival.

### `tiktok_share`

```js
{ user: Viewer, timestamp: number }
```

### `tiktok_reconnecting`

```js
{ attempt: number, delayMs: number, timestamp: number }
```

### `tiktok_disconnected`

```js
{ timestamp: number, reason: "stream_ended" | "connection_lost" }
```

`stream_ended` is a normal ending — no reconnect will follow.

### `tiktok_error`

```js
{ message: string, timestamp: number }
```

⚠️ Upstream error text is passed through. Audit before exposing it in UI.

### `overlay_registry`

Sent once, immediately after `room-joined`, before any live event.

```js
{
  version: 1,
  fish: [
    { id: string, name: string, avatar: string,
      coins: number, visits: number, lastSeen: number }
  ]
}
```

What viewers of this room have earned across previous streams. A scene restores
from it so a returning viewer keeps the standing they built up.

- `coins` is **cumulative lifetime total** for this room — not a single gift, and
  not reset per stream.
- The server accumulates `coins` because it survives an OBS refresh. It does not
  interpret them: what a total is *worth* is the scene's business, and different
  scenes may draw the line in different places.
- `fish` is named for the first scene that used it. It is a per-viewer totals
  list, nothing aquarium-specific.
- Retention is 90 days since `lastSeen`, capped at 5000 records per room. A
  scene must therefore treat an absent record as "new viewer", never as an error.

**Only viewers who have sent a gift appear here.** Someone who has only commented
has nothing to restore — their tier is the default either way — so storing them
would be personal data kept for no product benefit. The scene still tracks every
viewer in memory for the session; that is a different thing from writing them to
disk for three months.

Empty on a room with no history — which is the normal case for a new streamer,
not a failure.

### `overlay_settings`

```js
{
  version: 1,
  settings: {
    hall?:   "orderly" | "crowd",   // seating and ritual style
    bg?:     "stage" | "none",      // sanctuary artwork, or transparent
    audio?:  boolean,               // synthesised bell / wooden fish
    vol?:    number,                // 0–1, master volume for audio
    voice?:  boolean,               // the browser's speech voice reads names, prayers, fortunes
    voiceVol?: number,              // 0–1, volume for voice
    hud?:    boolean,               // status bars
    hints?:  boolean,               // rotating explainer line
    demo?:   boolean,               // a pretend crowd, generated in the page (not real viewers)
  },
  timestamp: number,
}
```

What the streamer chose in a control panel for this room, so an overlay that is
already open — in OBS, in another tab — changes without a reload. Sent to a
client **right after it joins** (before the TikTok connection is attempted, so a
room that is not live yet still gets it) and again to the whole room whenever it
changes.

- Every key is optional. An **absent key means "no opinion"**: the overlay keeps
  whatever its URL parameter said. A present key overrides the URL.
- `settings: {}` means nothing is saved (or it was just cleared). A client that
  had applied a key and now sees it absent returns to its URL value.
- Validated and whitelisted server-side: an unknown key or a value of the wrong
  type is dropped, never forwarded. A view must still treat a field it does not
  recognise as absent.
- Not sent to a room that has never saved anything, so `overlay_settings` is
  never a precondition for the scene to start.
- Currently read by `temple` only. Another scene ignores keys it does not use.

### `room-joined` / `connection-error`

```js
{ room: string, message: string }     // room-joined
{ message: string }                   // connection-error
```

Lifecycle acknowledgements for the join handshake, not live data.

---

## Frontend → Backend

### Socket.IO

| Event | Payload | Meaning |
| --- | --- | --- |
| `join-room` | `string` (username) | Subscribe; server connects upstream if needed |
| `leave-room` | `string` (username) | Unsubscribe |
| `ping` | — | Liveness check; server replies `pong` |

Username is lowercased and trimmed server-side. Send it without the `@`.

### REST

| Route | Body | Returns |
| --- | --- | --- |
| `GET /api/health` | — | `{ status, timestamp, stats }` |
| `GET /api/stats` | — | `{ activeConnections, connections[], rooms{} }` |
| `POST /api/mock/fire` | `{ room, event, data }` | `{ ok, room, event }` — **dev only, 403 unless `MOCK=1`** |
| `GET /api/overlay-settings?room=` | — | `{ room, settings }` — `settings` is `{}` when nothing is saved |
| `PUT /api/overlay-settings` | `{ room, settings }` | `{ ok, room, settings, rejected }` — **replaces** the room's settings and emits `overlay_settings` to the room. `rejected` lists dropped keys. `400` for a bad room name |

**`PUT /api/overlay-settings` has no authentication**, like the rest of this API:
anyone who can reach the server and knows a room name can change that room's
overlay. The values are whitelisted cosmetic switches, but `audio: true` is a
nuisance if someone else sets it. Do not put this server on the public internet
without a proxy that gates it. See `docs/platform-risk.md`.

---

## Not in the contract

These exist upstream and are deliberately withheld. Do not plumb them through
without adding them here first.

- Raw `WebcastGiftMessage` / `WebcastChatMessage` objects
- `user.avatarLarge`, `user.badgeImageList`, `user.payGrade`, `user.fansClub`
- `extendedGiftInfo`
- Anything from `ControlEvent.RAW_DATA` or `DECODED_DATA`

---

## Payload design principles

1. **One `Viewer` shape, everywhere.** A view should never branch on where a
   viewer object came from.
2. **Pre-compute on the backend.** Values every client would otherwise derive
   identically belong upstream. (Gap 2 above is a live violation.)
3. **No spare fields.** Payload size is multiplied by every connected overlay and
   every event per second.
4. **Server timestamps.** `timestamp` is stamped by the backend, so TTL and
   ordering don't depend on client clocks.

---

## Changing this contract

1. Edit this file **first**.
2. Update `src/lib/tiktokEventNormalizer.js` to match.
3. Run `/contract-check` to find consumers that drifted.
4. Update every view that reads the changed field.

**Breaking changes** (renaming or removing a field) go in three steps, never one:
add the new field alongside the old → move all consumers → delete the old field.
There is no version negotiation between the server and overlays; an OBS source
can stay open for hours across a server restart, so both shapes must be valid at
once during the transition.
