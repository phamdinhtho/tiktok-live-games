# CLAUDE.md

TikTok Live overlay platform. One Node process serves the API, the Socket.IO
gateway and the static frontend. Overlays run inside OBS Browser Source.

Forked from `vamnguyen/tiktok-live-games` — read `docs/upstream.md` before
touching anything, it says which files are inherited and which are ours.

## Two tiers

| Path | Tier | Role | Verify with |
| --- | --- | --- | --- |
| `src/server.js` | backend | Express + Socket.IO entry, room routing | `npm start`, then `curl localhost:3000/api/health` |
| `src/services/` | backend | Upstream connection lifecycle, multi-tenancy | `npm run dev:mock` and watch the logs |
| `src/lib/` | backend | Pure functions: normalizer, backoff, dump writer | import and call directly with `node -e` |
| `src/filter/` | backend | Content moderation — comments and nicknames | `npm test` |
| `src/sources/` | backend | Event sources — real connector or `MockSource` | `npm run dev:mock:streak` |
| `public/lib/` | frontend | Client SDK (`TikTokBridge`) | browser console |
| `public/games/<name>/` | frontend | One overlay per folder | open `/games/<name>/index.html?id=x` |
| `public/index.html`, `public/js/` | frontend | Streamer-facing dashboard | open `localhost:3000` |

## Data flow — one direction only

```
TikTok Webcast (protobuf over WS)
  → tiktok-live-connector 2.4.3          src/services/TikTokService.js
  → normalizer                            src/lib/tiktokEventNormalizer.js
  → [ CONTRACT ]  ← the only boundary     docs/contract.md
  → io.to(username).emit(...)             src/server.js
  → TikTokBridge                          public/lib/tiktok-bridge.js
  → overlay                               public/games/<name>/
  → OBS Browser Source
```

Room ID = lowercased TikTok username. Streamer A's events never reach
streamer B's overlay.

## The boundary rule

Everything the frontend may know is declared in @docs/contract.md. If a view
needs a field that isn't there, the fix is to add it to the contract and teach
the normalizer to produce it — never to reach past the normalizer.

**Editing one side means checking the other:**

| If you change… | You must check… |
| --- | --- |
| `src/lib/tiktokEventNormalizer.js` | `docs/contract.md`, then every `public/games/*/` that reads the changed field |
| `docs/contract.md` | the normalizer, and run `/contract-check` |
| an emit in `src/services/TikTokService.js` | the matching `socket.on` in `public/lib/tiktok-bridge.js` |
| `public/lib/tiktok-bridge.js` | every overlay — it is shared by all of them |

## Rules

1. **No raw upstream shapes past the normalizer.** Never `emit(event, rawData)`.
2. **`uniqueId` is the identity key.** Never key a viewer on `nickname` — people
   rename themselves, and nicknames are not unique.
3. **Every in-memory Map/Set needs an eviction path.** See @docs/state.md.
4. **Comments are shown on a public broadcast.** Viewer text passes `src/filter/`
   before it can be emitted; a blocked comment produces no event at all. Any new
   surface rendering viewer input goes through the same gate. See
   @docs/moderation.md.
5. **Never ship copyrighted media.** No music, no borrowed sprites. See
   `docs/upstream.md` § non-code assets.
6. **`backgroundAlpha: 0` / transparent CSS on every overlay** — OBS composites
   the canvas over live video.
7. **Do not refactor 🟢 inherited files without a stated reason.** See
   @docs/upstream.md.

## Commands

```bash
npm start                  # production
npm test                   # node --test, no dependency
npm run dev                # auto-reload, real TikTok connection
npm run dev:mock           # offline, ~5 events/sec of realistic VN traffic
npm run dev:mock:stress    # 50 events/sec — FPS, RAM, cap measurement
npm run dev:mock:streak    # gift streaks only
```

Full env-var table and OBS debugging: @docs/local-dev.md

## State of the project

- No TypeScript, no build step, no linter config, no CI. Tests run on Node's
  built-in runner and currently cover `src/filter/` only.
  Frontend is served straight from `public/` by `express.static`.
- The gift contract is settled: one event per completed gift, `coins` already
  the total, tiered on that total. No view needs to know streaks exist.
- `horse-racing` is the inherited demo overlay; `aquarium` is the product. Both
  run.

## Reference

- @docs/contract.md — the boundary. Read before touching either tier.
- @docs/architecture.md — process lifecycle, connection lifecycle
- @docs/upstream.md — what is inherited, what is ours, what must not be shipped
- @docs/moderation.md — the content filter, and how to build its wordlist
- @docs/platform-risk.md — what can get a streamer penalised, and the audit
- @docs/state.md — every long-lived Map and how it is cleaned
- @docs/conventions.backend.md · @docs/conventions.frontend.md
- @docs/local-dev.md — env vars, mock modes, OBS remote debugging
- @docs/testing.md — there is no runner yet; this says how to test anyway

## Current sprint

Rebuilding the overlay layer as a club scene.

- [x] Upgrade `tiktok-live-connector` 1.1.9 → 2.4.3
- [x] `MockSource` + event recorder for offline development
- [x] Vietnamese comment filter — structural patterns live, wordlist empty
      pending real data
- [x] Aquarium engine — identity, capacity, TTL, tier ladder, persistence seam
- [x] Aquarium renderer — Canvas 2D, measured at 120 fish; PixiJS not needed
- [x] Persistence — JSON per room, 90-day retention, 5000-record cap
- [x] Collapse gift streaks and send `coins` as a total (contract gaps closed)
- [x] `tiktok_join` — entering the room is enough to appear
- [x] **Portrait layout** — `?layout=portrait` gives 1080×1920 with the water,
      throne, entity scale and cap all re-laid out, not merely resized
- [x] **Verified against a real TikTok live** (2026-08-17). Chat, likes, joins,
      avatars and the sign server all confirmed. It found three v1 field names
      that had survived the v2 upgrade and were silently breaking chat and likes
- [x] **Gift shape verified on real traffic** (2026-08-17, 13 rooms). 95 gifts,
      15 distinct types, 20 arriving as collapsed streaks. `large` confirmed by
      a real 40× Finger Heart (200 coins) and a Balloon Box (100). Still
      unobserved: a single gift ≥1,000 coins, so the top of the ladder rests on
      injected events rather than recorded ones
- [ ] Record a live Vietnamese stream → populate `BLOCKLIST.exact`, recalibrate
      the mock's event mix, confirm real avatar and gift shapes
- [ ] `?safe=1` and `?bpm=` on the dashboard, so a streamer never edits a URL

Blocking prerequisite outside the code: **TikTok requires 1,000 followers** before
LIVE is available at all, on phone or PC.

The scene target changed from a club to an aquarium — see @docs/adr/002-aquarium-scene.md
for the four axes behind that call. `horse-racing` stays until the aquarium works.
