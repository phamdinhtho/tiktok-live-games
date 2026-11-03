# ADR 003 — Temple: a hall of devotees ranked by merit, replacing the lantern scene

- **Date:** 2026-11-02
- **Status:** Accepted
- **Tier:** frontend only. No contract change, no backend change.

## Context

`public/games/temple/` first existed as a lantern scene: one lantern per viewer,
built on the same entity engine as the aquarium. In parallel the business side
produced a standalone sample, "Chùa Linh Ứng Online", with its own Bun server,
Python TTS worker, JSON-RPC admin and a hand-written TikTok connector. The sample
is the product the business wants to ship; the lantern scene was a stand-in.

The sample is right about the experience and wrong about the architecture for
this repo: it re-implements the connection, comment filtering and persistence
that already exist here, and it bypasses the contract.

## Decision

Keep the sample's **experience and rules**, drop its **plumbing**.

| From the sample | Disposition |
| --- | --- |
| Sanctuary artwork, 8-frame devotee sprites | Ported. `public/games/temple/assets/` |
| Ritual rules (what each comment, heart, share and gift does, and its merit) | Ported to `config.js` + `rituals.js`; specified in `docs/business/chua-online/README.md` |
| Fortune deck | Ported verbatim to `fortunes.js` (10 quẻ) |
| Seat geometry, HUD, fortune card, grand-ceremony banner | Ported to canvas |
| `server.js`: TikTok connector, comment cleaning, persistence | **Dropped.** `TikTokService`, `src/filter/` and `registryStore` already do this, and a second path past the normalizer is exactly what `docs/contract.md` forbids |
| JSON-RPC `/rpc`, `/admin`, quick-dock | Dropped. `__temple.fire()` under `?debug=1` and `/api/mock/fire` cover testing |
| ZeroTTS (Python), `bg_chant.m4a` background chant | Dropped. See below |

Every ritual is derived from events the contract already carries —
`chat`, `like`, `share`, `join`, `gift`, `registry` — so `docs/contract.md` is
unchanged. One thing the sample had is missing from the contract: a **follow**
event (the sample gave +10 merit). `share` stands in for it; if follows matter,
add `tiktok_follow` to the contract first.

**Rank is seat.** The engine does not store positions. Viewers are sorted by merit
and the Nth gets seat N of 46 (six cushions, then hall seats nearest the carpet).
A gift can therefore lift someone onto a cushion with no special case, and the
renderer only has to move whoever's rank changed.

## Two exceptions to project rules, on purpose

**1. The overlay paints an opaque background by default** (AGENTS.md rule 6). The
rule exists so the overlay does not paint a rectangle over the streamer's video.
This scene *is* the 9:16 frame: there is no video behind it. `?bg=none` restores
the transparent behaviour for a streamer who wants it, and `html, body` stay
transparent regardless.

**2. The overlay can play sound, only with `?audio=1`** (AGENTS.md / upstream.md
"never plays audio"). That rule exists because copyrighted music over a
livestream earns the streamer a strike. The temple's sounds are Web Audio
oscillators (wooden fish, bell, chime). There is no recording to claim, no
background music and no speech. Off by default; capped at 24 concurrent voices.

Dropped rather than excepted: **the sample's background chant** (a recording of
unknown provenance, the exact situation the rule is about) and **TTS** (needs a
Python process; the project is Node-only, no build step).

## Consequences

- 80 new tests (`tests/temple-engine.test.js`, `tests/temple-rituals.test.js`)
  cover intent detection with and without accents, merit amounts, rank-as-seat,
  cooldowns, eviction, incense burn-down and registry pruning.
- Comment keywords match with or without Vietnamese accents. Single words that
  collide with common ones once the accents are gone (`cầu`/`câu`/`cậu`,
  `quẻ`/`quê`, `chuông`/`chương`) match only when written with accents, or when
  the whole comment is typed without any. Cost: "chuc cả nhà" (half-accented) is
  not recognised as a prayer. Accepted, because the alternative rings a bell for
  "chương trình".
- A viewer's fortune is limited to one a minute, and ritual comments to one per
  3.5s (the sample's value), so one viewer cannot own the altar.
- Merit is session-scoped except what can be rebuilt from persisted gift coins
  (`merit.restorePerCoin`, 20 per coin). The server stores nothing new.
- `temple-render.js` is ~1,900 lines, mostly pre-rendered canvases. Frame cost
  measured at 0.5 ms; 60 fps in an unthrottled tab.
- The assets' provenance is unrecorded (`docs/upstream.md`). **Resolve before
  distributing a build.**

## Not done

- `dev:mock` sends ordinary comments only, so it rarely triggers keyword rituals.
  `MockSource` was left alone: its event mix is calibrated against real traffic
  and tilting it toward Buddhist keywords would skew the aquarium too.
- No `?safe=1` / `?audio=1` controls on the dashboard; the streamer edits the URL.
  Same open item as the aquarium's `?safe=1` / `?bpm=`.
- No stress run at 50 events/s with the renderer attached. The engine is covered
  by tests; the renderer's particle arrays and queues are capped.
