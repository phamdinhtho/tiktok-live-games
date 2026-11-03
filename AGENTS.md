# AGENTS.md

# TikTok Live Overlay Platform

One Node.js process serves the API, Socket.IO gateway, and static frontend. Overlays run inside OBS Browser Source.

This file is the single source of agent instructions for this project. Read it before making changes. Supporting technical documentation lives in `docs/`.

---

## 1. Project Architecture

### Two tiers

| Path | Tier | Role | Verify with |
| --- | --- | --- | --- |
| `src/server.js` | backend | Express + Socket.IO entry, room routing | `npm start`, then `curl localhost:3000/api/health` |
| `src/services/` | backend | Upstream connection lifecycle, multi-tenancy | `npm run dev:mock` and watch logs |
| `src/lib/` | backend | Pure functions: normalizer, backoff, dump writer | Import and call directly with `node -e` |
| `src/filter/` | backend | Content moderation — comments and nicknames | `npm test` |
| `src/sources/` | backend | Event sources — real connector or `MockSource` | `npm run dev:mock:streak` |
| `public/lib/` | frontend | Client SDK (`TikTokBridge`) | Browser console |
| `public/games/<name>/` | frontend | One overlay per folder | Open `/games/<name>/index.html?id=x` |
| `public/index.html`, `public/js/` | frontend | Streamer-facing dashboard | Open `localhost:3000` |

### Data flow — one direction only

```text
TikTok Webcast (protobuf over WS)
  → tiktok-live-connector 2.4.3
  → src/services/TikTokService.js
  → normalizer
  → src/lib/tiktokEventNormalizer.js
  → [ CONTRACT ] ← the only boundary
  → docs/contract.md
  → io.to(username).emit(...)
  → src/server.js
  → TikTokBridge
  → public/lib/tiktok-bridge.js
  → overlay
  → public/games/<name>/
  → OBS Browser Source
```

**Room ID = lowercased TikTok username.**

Streamer A's events must never reach streamer B's overlay.

---

## 2. Mandatory Reading Order

Before touching existing code, read the relevant documentation:

| File | What it answers |
| --- | --- |
| `docs/upstream.md` | Which files are inherited, which are ours, and what must not be shipped |
| `docs/contract.md` | The boundary. Every payload the frontend may read |
| `docs/architecture.md` | Process lifecycle and connection lifecycle |
| `docs/state.md` | Every long-lived Map/Set and how it is cleaned |
| `docs/moderation.md` | Content filter and wordlist development |
| `docs/platform-risk.md` | Platform penalties, risks, and audit |
| `docs/conventions.backend.md` | Backend coding conventions |
| `docs/conventions.frontend.md` | Frontend coding conventions |
| `docs/local-dev.md` | Environment variables, mock modes, OBS debugging |
| `docs/testing.md` | Testing strategy and verification procedures |
| `docs/adr/002-aquarium-scene.md` | Why the project moved from club to aquarium |

**Start with `docs/upstream.md` before touching anything.**

Most backend code is inherited. Do not refactor inherited files without a specific, documented reason.

---

## 3. The Contract Boundary

Everything the frontend may know must be declared in `docs/contract.md`.

If a view needs a field that does not exist in the contract:

1. Add the field to `docs/contract.md`.
2. Teach `src/lib/tiktokEventNormalizer.js` to produce it.
3. Check every `public/games/*/` overlay that reads the changed field.
4. Run `/contract-check`.

**Never bypass the normalizer to access raw upstream data.**

### Cross-layer change requirements

| If you change... | You must check... |
| --- | --- |
| `src/lib/tiktokEventNormalizer.js` | `docs/contract.md` and every `public/games/*/` that reads the changed field |
| `docs/contract.md` | Normalizer and `/contract-check` |
| An emit in `src/services/TikTokService.js` | Matching `socket.on` in `public/lib/tiktok-bridge.js` |
| `public/lib/tiktok-bridge.js` | Every overlay, because it is shared by all overlays |

---

## 4. Non-Negotiable Development Rules

### 4.1 Data integrity

1. **No raw upstream shapes past the normalizer.** Never `emit(event, rawData)`.
2. **`uniqueId` is the identity key.** Never identify or key a viewer using `nickname`. Nicknames are not unique and can change.
3. **Every in-memory Map/Set needs an eviction path.** See `docs/state.md`.

### 4.2 Content moderation

4. **Comments are displayed on a public broadcast.**

   - Viewer comments must pass through `src/filter/` before emission.
   - A blocked comment produces no event at all.
   - Any new surface rendering viewer input must use the same moderation gate.
   - Never bypass moderation for convenience.

   See `docs/moderation.md`.

### 4.3 Assets and platform safety

5. **Never ship copyrighted media.**

   - No copyrighted music.
   - No borrowed sprites.
   - Use only original or appropriately licensed assets.

   See `docs/upstream.md` § Non-code assets.

6. **Every overlay must use a transparent background.**

   - `backgroundAlpha: 0`
   - Transparent CSS background.
   - OBS composites the canvas over the live video.
   - Exception: `temple` paints its sanctuary by default (it is the whole 9:16
     frame) and is transparent with `?bg=none`. See `docs/adr/003-temple-ritual-scene.md`.

7. **Do not refactor inherited files without a stated reason.**

   See `docs/upstream.md` for file ownership and restrictions.

---

## 5. Development Commands

```bash
npm start                  # Production
npm test                   # Node built-in test runner, no dependency
npm run dev                 # Auto-reload, real TikTok connection
npm run dev:mock            # Offline, ~5 realistic Vietnamese events/sec
npm run dev:mock:stress     # 50 events/sec — FPS, RAM, cap measurement
npm run dev:mock:streak     # Gift streaks only
```

### Verification principles

- Prefer `npm run dev:mock` for normal offline development.
- Use `npm run dev:mock:stress` to evaluate performance and memory limits.
- Use `npm run dev:mock:streak` to validate gift streak handling.
- Use `npm test` after changes to moderation or backend behavior.
- Test the real TikTok connection only when necessary and when a suitable LIVE session is available.
- Check the browser console when debugging frontend overlays.
- Check OBS Browser Source when validating actual compositing and rendering.

The full environment-variable table and OBS debugging instructions are in `docs/local-dev.md`.

---

## 6. Current Project State

### Infrastructure

- No TypeScript.
- No build step.
- No linter configuration.
- No CI pipeline.
- Tests use Node's built-in test runner.
- Current tests cover `src/filter/` only.
- Frontend is served directly from `public/` using `express.static`.

### Event contract

The gift contract is settled:

- One event per completed gift.
- `coins` already represents the total coin value.
- Gift tier is calculated from that total.
- No frontend view needs to know that gift streaks exist.

### Overlays

- `horse-racing` is the inherited demo overlay.
- `aquarium` is the product overlay.
- `temple` (Chùa Linh Ứng Online) is the second product overlay: a 9:16 hall of
  devotees ranked by merit. Business rules: `docs/business/chua-online/README.md`.
  Design: `docs/adr/003-temple-ritual-scene.md`.

### Completed work

- [x] Upgraded `tiktok-live-connector` from 1.1.9 to 2.4.3.
- [x] Implemented `MockSource` and event recorder for offline development.
- [x] Implemented structural patterns for the Vietnamese comment filter. Wordlist remains empty pending real-world data.
- [x] Built aquarium engine: identity, capacity, TTL, tier ladder, persistence seam.
- [x] Built aquarium renderer using Canvas 2D, measured at 120 fish. PixiJS is not needed.
- [x] Implemented JSON persistence per room, with 90-day retention and 5,000-record cap.
- [x] Collapsed gift streaks and standardized `coins` as the total value.
- [x] Closed gift contract gaps.
- [x] Implemented `tiktok_join`: entering the room is enough to appear.
- [x] Implemented portrait layout through `?layout=portrait`.
  - Resolution: 1080 × 1920.
  - Water, throne, entity scale, and capacity are independently recalculated for portrait layout.
  - This is a real layout adaptation, not merely resizing.
- [x] Verified against a real TikTok LIVE on 2026-08-17.
  - Chat, likes, joins, avatars, and sign server confirmed.
  - Identified three outdated v1 field names surviving the v2 upgrade that silently broke chat and likes.
- [x] Verified gift shapes against real traffic on 2026-08-17 across 13 rooms.
  - 95 gifts.
  - 15 distinct gift types.
  - 20 gifts arrived as collapsed streaks.
  - `large` confirmed by a real 40× Finger Heart (200 coins) and Balloon Box (100 coins).
  - A single gift worth at least 1,000 coins remains unobserved in real traffic. The top tier currently relies on injected events.

### Pending work

- [ ] Record a real Vietnamese LIVE stream.
  - Populate `BLOCKLIST.exact` using real-world data.
  - Recalibrate the mock event mix.
  - Confirm real avatar and gift payload shapes.
- [ ] Add `?safe=1` and `?bpm=` controls to the dashboard.
  - A streamer should not need to manually edit a URL.

### External prerequisite

**TikTok requires 1,000 followers before LIVE access is available**, whether using a phone or PC.

This is a platform prerequisite, not a code issue.

---

## 7. Current Sprint — Aquarium Scene

The project is rebuilding the overlay layer as an aquarium scene.

The original direction was a club scene. The decision changed to an aquarium. See:

`docs/adr/002-aquarium-scene.md`

The four axes behind this decision are documented in that ADR.

Keep `horse-racing` until the aquarium is working reliably.

Priorities:

1. Maintain the existing data contract.
2. Preserve room isolation and multi-tenancy.
3. Keep moderation intact.
4. Maintain stable performance under high event volume.
5. Keep OBS rendering transparent and reliable.
6. Avoid unnecessary dependencies and architectural complexity.

---

## 8. Agent Workflow

When implementing a task:

1. Identify the affected tier: backend, frontend, or both.
2. Read `docs/upstream.md` before editing existing files.
3. Read `docs/contract.md` before changing event data or frontend behavior.
4. Check ownership of every file being modified.
5. Follow the existing architecture and coding conventions.
6. Make the smallest change that correctly solves the task.
7. Check the opposite tier whenever a shared contract or event interface changes.
8. Run the appropriate verification command.
9. Report:
   - Files changed.
   - Behavior changed.
   - Tests or verification performed.
   - Known limitations or remaining risks.

### Default development mode

When no real TikTok LIVE session is required, start with:

```bash
npm run dev:mock
```

This provides offline development without depending on a live stream.

---

## 9. Reference

| Document | Purpose |
| --- | --- |
| `docs/contract.md` | The frontend/backend boundary |
| `docs/architecture.md` | Process and connection lifecycle |
| `docs/upstream.md` | Inherited code, project-owned code, asset restrictions |
| `docs/moderation.md` | Content filtering and wordlist |
| `docs/platform-risk.md` | Platform safety and penalty risks |
| `docs/state.md` | Long-lived Maps/Sets and eviction |
| `docs/conventions.backend.md` | Backend conventions |
| `docs/conventions.frontend.md` | Frontend conventions |
| `docs/local-dev.md` | Environment variables, mock modes, OBS debugging |
| `docs/testing.md` | Testing and verification |
| `docs/adr/002-aquarium-scene.md` | Aquarium scene decision |
| `docs/adr/003-temple-ritual-scene.md` | Temple scene decision and its two rule exceptions |
| `docs/business/chua-online/README.md` | What the temple product promises viewers and streamers |

---

**Final instruction:** Treat this file and the referenced `docs/` documents as the project's source of truth. When documentation and assumptions conflict, inspect the actual implementation and relevant documentation before making changes. Never bypass the contract, moderation, room isolation, or inherited-file ownership rules.