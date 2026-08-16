# ADR 001 — Single-process fork instead of two repos or a rewrite

- **Date:** 2026-08-16
- **Status:** Accepted
- **Tier:** both

## Context

The product is an OBS overlay driven by TikTok Live events: viewers comment, a
character appears and dances; viewers send gifts, effects fire.

Four of the five hard parts were already solved by
`vamnguyen/tiktok-live-games`: connecting to TikTok's Webcast service, reconnect
with backoff, normalizing events, and routing them per streamer through
Socket.IO rooms. The fifth — the scene itself — was not; that repo ships a 2D
canvas horse race.

A second repo, `XiuGouDisco`, has the scene *concept* we want, but it is Java,
Spring Boot and Bilibili. Its actual scene code is about a dozen lines, with no
TTL, no cap, no avatars, and DOM ids keyed on nicknames.

The deployment target is a streamer's own Windows machine running OBS, not a
cluster.

## Decision

Fork `tiktok-live-games` and keep it as a **single process**: Express serves the
API, the Socket.IO gateway and the static frontend from one port. Replace only
the overlay layer. Treat `XiuGouDisco` as visual reference and import nothing
from it.

Enforce a written boundary — `docs/contract.md` — between the two tiers, since
sharing a repo removes the network boundary that would otherwise force one.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Build on `XiuGouDisco` | Wrong platform (Bilibili), wrong language, and its scene logic is ~12 lines — we would keep the hard part we don't have and throw away the hard part we do |
| Write the backend from scratch | Two weeks reimplementing reconnect, tenancy and event normalization — all already working. The guide we planned from calls this the biggest trap in the project, and it is right |
| Split backend and frontend into two repos | Two deploys and CORS to solve a coordination problem we do not have at one developer and one process |
| TypeScript from day one | The event contract is still unstable; typing an unknown shape produces types that are confidently wrong. Revisit once real recordings have settled the shapes |

The closest call was TypeScript. What would have tipped it: more than one person
editing both tiers.

## Consequences

**Accepted costs**

- No compiler enforces the contract. `/contract-check` and discipline stand in
  for it, and both are weaker.
- Living with someone else's code style and structure in the 🟢 zone.
- A future upstream merge is manual — there is no shared git history.
- MIT attribution must be restored before shipping (see `docs/upstream.md`).

**Contract impact** — this decision creates the contract. Without a network
boundary, nothing else stops the frontend reading backend internals.

**Revisit when**

- More than one person is editing both tiers → adopt TypeScript.
- The overlay is served to streamers we do not control → split the repos and
  make the contract a versioned public API.
- Real recordings show sustained event rates a single Node process cannot serve.
