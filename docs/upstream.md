# Upstream — inherited code and what may be touched

This repo is not written from scratch. It is a fork used as a foundation: keep
the connection layer, replace the overlay layer.

## Provenance

| | |
| --- | --- |
| Upstream | `https://github.com/vamnguyen/tiktok-live-games` |
| Our remote | `https://github.com/phamdinhtho/tiktok-live-games` |
| Local history | **1 commit** (`3132e79`, "first commit", 2026-08-16) — upstream history was squashed away |
| Upstream commit we forked from | ⚠️ **UNKNOWN** — not recoverable from this clone |
| Pristine baseline | ⚠️ **none exists.** `3132e79` already contains our connector-v2 migration, so no commit in this repo represents unmodified upstream |
| Declared license | MIT (`package.json` → `"license": "MIT"`) |
| LICENSE file | ⚠️ **MISSING** — `README.md` links to it, the file does not exist |

### Licence status — decided 2026-08-16: not restoring, for now

MIT requires the copyright notice and permission text to travel with the code.
Squashing to a single commit under a new remote, with no LICENSE file, does not
satisfy that.

**The obligation attaches to _distribution_, not to sale.** Private use — this
repo stays private, the build never leaves your machine — carries no obligation,
so there is nothing to do today. `phamdinhtho/tiktok-live-games` is currently
private (GitHub API returns 404 unauthenticated), and the project is not being
sold. Decision recorded: leave it as is.

Reopen this the moment any of the following happens, because each one is
distribution:

- The GitHub repo is made public.
- A packaged build (`.exe`, zip, installer) is handed to a streamer — including
  for free, including to one friend.
- The overlay is deployed somewhere others download the client bundle from.

The fix at that point is two minutes:

1. Restore `LICENSE` with the upstream copyright line intact.
2. Add an attribution line to `README.md` naming `vamnguyen/tiktok-live-games`.

Worth doing anyway if it ever becomes convenient: it costs nothing and removes
the question permanently. `README.md:281` currently links to a `LICENSE` file
that does not exist, which is a broken link regardless of the legal question.

### Tracking upstream

There is no `upstream` remote configured and no shared history, so
`git merge upstream/main` will not work — a future update has to be diffed and
applied by hand. Worse, no commit here is clean upstream, so a three-way diff
has no base. The modification table below is the substitute: it is the list of
things a manual merge has to reapply.

```bash
git remote add upstream https://github.com/vamnguyen/tiktok-live-games.git
git fetch upstream
```

---

## Zone map

### 🟢 KEEP — the reason we forked

Working, non-trivial, and not our problem domain. Changing these means adopting
maintenance of code someone else already got right.

| Path | Why | Risk if touched |
| --- | --- | --- |
| `src/server.js` | Express wiring, Socket.IO room join/leave, graceful shutdown | Room routing is what guarantees tenant isolation |
| `src/services/TikTokService.js` | Connection reuse, client counting, 5-min idle teardown, reconnect orchestration | Subtle lifecycle logic; bugs here surface only under real load |
| `src/lib/tiktokReconnectPolicy.js` | Pure exponential backoff with ±30% jitter | Pure and correct; no reason to touch |
| `public/lib/tiktok-bridge.js` | Client SDK, auto-connect from `?id=`, event relay | Shared by every overlay — a change breaks all of them at once |

**Modifications made so far, with reasons** — `src/services/TikTokService.js`:

| Change | Reason |
| --- | --- |
| `TikTokLiveConnection` + `WebcastEvent`/`ControlEvent` enums | `WebcastPushConnection` does not exist in connector v2 — the file would not run |
| `STREAM_END` handled on `WebcastEvent` | Stream ending is not a failure; without this the server retries into a closed room 5 times |
| `intentionalDisconnects` flag | A deliberate teardown was scheduling a reconnect against itself |
| `MockSource` branch at connection creation | Offline development; one line, no downstream branching |
| `roomClients` deletes its key at zero (approved 2026-08-16) | The Map grew by one entry per username, forever |
| `getConnection()` added | Needed by the dev-only `/api/mock/fire` endpoint |
| A failed *first* connect now retries while clients remain (2026-08-18) | The overlay is loaded before the streamer goes live, so the first attempt answers "user isn't online" and nothing retried it — the tank stayed empty for the whole broadcast. Cost a real first stream |
| `_scheduleReconnect` re-checks clients *after* its sleep, and only reports giving up on genuine exhaustion (2026-08-18) | Fallout of the above: at a 15s interval the last viewer leaves mid-sleep, so it connected for an empty room; and an abort printed "gave up after 0 attempts" |

**Modifications to `src/server.js` and `public/lib/tiktok-bridge.js`** (2026-11-02):

| Change | Reason |
| --- | --- |
| `server.js`: `GET/PUT /api/overlay-settings`, and `overlay_settings` emitted on `join-room` before the TikTok connect | A control panel has to reach an overlay running in OBS, which shares no storage with the browser. Logic lives in `src/lib/overlaySettings.js` (ours); `server.js` gets one import, two routes and three lines |
| `tiktok-bridge.js`: relay `overlay_settings` as `settings` | Additive: a new handler key and one `socket.on`. Existing overlays never register for it |

Keep further edits minimal and local, and add a row here for each one — an
upstream merge is manual, and this table is the merge checklist.

### 🟡 LIGHT CHANGES — ours to shape

| Path | What it needs |
| --- | --- |
| `src/lib/tiktokEventNormalizer.js` | Boundary owner. Needs the streak collapser and the comment filter. See `docs/contract.md` gaps. |
| `public/index.html`, `public/js/dashboard.js` | Add a card for the new overlay; remove the two "Coming Soon" placeholders we won't build |
| `public/css/styles.css` | Dashboard chrome, restyled to our identity |
| `README.md` | Currently describes the upstream product, including its screenshot |
| `docs/GIFT_CATALOG.md` | Useful reference data. Keep, extend from real dumps. |

### 🔴 REPLACE — upstream's business logic, not ours

| Path | Disposition |
| --- | --- |
| `public/games/horse-racing/` | Upstream's demo game. **Keep running until the club scene works** — it is the only end-to-end proof the pipeline is alive. Read it for the `engine` / `renderer` split pattern, then retire it. Do not build on it. |

### ⚫ DO NOT USE

| Path | Why |
| --- | --- |
| ~~`preview.png`~~ | Upstream's marketing screenshot. **Deleted** — 3.5 MB of someone else's branding. |
| `.ignore` | Two lines for tooling we don't use (`.opencode`, `.beads`). Harmless; delete when convenient. |

---

## Second reference repo — `XiuGouDisco-master/`

Sits beside this repo in the workspace. **It is a reference only. Nothing from it
is imported, and it is not part of the build.**

| | |
| --- | --- |
| Stack | Java 17 / Spring Boot / Thymeleaf — Bilibili, not TikTok |
| License | **Mulan PSL v2** (木兰宽松许可证第2版) — permissive, commercial use allowed, attribution required |

### What it is actually worth

Concept and staging, not code. The scene logic in
`src/main/resources/templates/index.html` is roughly 12 lines: random x/y,
random GIF, `insertAdjacentHTML`. No TTL, no cap, no dedupe, and it keys DOM
elements on the nickname — which breaks on any name containing a space or emoji,
i.e. most Vietnamese nicknames.

Worth borrowing: the two-tier stage layout, the DJ centrepiece, the 3-second
chat bubble, and the "type a command to change your character" idea.

Not worth borrowing: the spawn code, and note it has **no avatar handling at
all** — characters are four fixed dog GIFs.

### ⛔ Non-code assets — do not ship

Mulan PSL2 covers the author's *contributions*. It does not grant rights to
media the author may not have owned.

| Asset | Problem |
| --- | --- |
| `static/music/*.mp3` (2 Jay Chou tracks) | Commercial music. Playing this over a livestream is a copyright strike on the streamer, not on us. |
| `static/img/gif/dog[1-4].gif` | Unknown provenance |
| `static/img/bg1.png`, `bg2.jpg`, `dj.gif` | Unknown provenance |

Every visual asset in our overlay must be self-made, purchased, or carry an
explicit license we have recorded. The overlay must never play audio — with one
narrow exception, `temple?audio=1`, which synthesises its instruments and ships
no recording (`docs/adr/003-temple-ritual-scene.md`).

### Temple artwork: provenance not yet recorded

`public/games/temple/assets/` (the sanctuary `stage.png` and eight devotee
frames) came from the business sample in `docs/business/chua-online/`. The
sample does not say how they were made or under what licence. Until that is
written down here, treat them as unverified and do not distribute a build that
contains them.

---

## Hard rules

1. Ask before modifying a 🟢 file. State the reason in the commit message.
2. Never copy an asset out of `XiuGouDisco-master/` into `public/`.
3. When a 🟢 file must change, keep the diff small and local — a future upstream
   merge is manual, and every line we touch is a line we merge by hand.
