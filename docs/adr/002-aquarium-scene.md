# ADR 002 — Aquarium as the first scene, on a shared entity engine

- **Date:** 2026-08-16
- **Status:** Accepted
- **Tier:** frontend (with a pending backend decision on persistence)

## Context

The inherited `horse-racing` overlay works and is a useful reference, but it is
weak where it matters most: **the viewer is not on screen.** They give a gift to
"Vietnam", not to themselves. There is no "that one is me" moment — and that
moment is what makes a scene spread.

Four axes decide how compelling a scene is:

| Axis | horse-racing | What is better |
| --- | --- | --- |
| Representation | 5 fixed lanes | one entity per viewer |
| Reward latency | ~120s (a race) | under 2s |
| Entry threshold | must send a gift to appear | a comment is enough |
| Persistence | resets every round | state survives across streams |

**The third axis is the one most often skipped and matters most.** If only
gifters appear, you have written off 95% of the audience. Put everyone in the
scene and let gifts make you *prominent* — presence is free, prominence is paid.
That converts far better than gating presence behind payment.

## Decision

Build an **aquarium**: every viewer is a fish carrying their avatar; gifts change
colour, size and finally promote the fish to a dragon.

Chosen over the club scene as the first target because it scores best on the two
axes that are hardest to retrofit — the lowest entry threshold (a comment gets
you a fish) and the highest persistence (your fish is still there next stream) —
and because it has **no win/lose state**, so nobody leaves because they lost.

Implemented as a **pure engine plus a renderer**, with the engine owning
identity, capacity, TTL, the tier ladder and eviction. The club scene is the same
engine with different art and a different motion model; that is the cheapest way
to add a second scene later.

### Scarcity is separate from the ladder

A tier ladder cannot stay scarce on its own. A stress run filled the pond with
**18 dragons out of 120**, at which point being a dragon signalled nothing — and
raising the threshold only delays that, because any absolute number is cleared
by a stream with big spenders.

So the two jobs are split:

| | Rule | Can it be lost? |
| --- | --- | --- |
| **Tier** | absolute, from lifetime coins | **Never.** What you earned is yours |
| **Crown** | exactly one, whoever present has given most | Yes, by being outgiven |

Keeping them separate is what makes the crown safe to contest. Losing it costs a
viewer nothing they earned — only a position — so a takeover is a reason to come
back rather than a punishment. And scarcity is exactly one regardless of how
wealthy the audience is.

Ties go to the incumbent. Without that, two viewers on equal totals hand the
crown back and forth on every event, which reads as a bug and cheapens the thing
being contested.

The crown sits on the avatar rather than above the name plate, so it survives the
name fading when that viewer goes quiet: a king who stops talking is still king.

**A badge was not enough.** The first version drew a small crown on the avatar
and it disappeared into a pond of 120 fish — on a phone screen it was a gold
speck. A prize nobody can see is a prize nobody competes for, and competition is
the entire purpose.

Position carries it instead. The king patrols a lit band at the top of the tank
and **everyone else is pushed out of it**, so they swim alone, above the crowd,
under a beam from the surface. Emptiness around a subject is the strongest
emphasis available — which is why the commoners are repelled rather than
gathered into a court, since a crowd would simply bury the king again.

The ascent is given its own speed. The top tiers are the slowest by design, so a
newly crowned leviathan took about half a minute to climb and the coronation was
invisible. Rising to the throne is an event and patrolling it is a state: the
climb runs at its own pace and settles back to stately on arrival. 30 seconds
became 4.

This also stays clear of the coercion line in `docs/upstream.md` — a crown on a
fish is a status display, where a "500 coins to take the crown" counter would be
a progress bar aimed at spending.

### Two lifetimes

The engine distinguishes them, and the distinction is the scene:

- **active** — fish currently swimming. Bounded by `maxFish` and `activeTTL`.
- **registry** — what a viewer has earned. Outlives the swim, and once persisted,
  the stream.

Leaving the pond is not losing your place on the ladder. A returning viewer's
fish comes back at the tier they earned.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Club scene first | Same engine, but no persistence hook and no obvious progression ladder. Better as scene #2 once the engine is proven |
| Keep iterating on horse-racing | It fails three of the four axes structurally, not incidentally. No amount of polish adds per-viewer representation to five fixed lanes |
| Gift-gated presence | Simpler to build and far more legible on screen, but it discards the audience that converts later. Presence free, prominence paid |
| PixiJS from the start | Deferred, then **ruled out by measurement** — see below. No build step means Pixi has to be vendored into `public/` by hand, a cost worth paying only once a number demands it |

## Consequences

**Accepted costs**

- A persistent pond is **empty on a new streamer's first stream** — exactly when
  the scene most needs to look alive. Mitigated by `ambientFish`: non-viewer fish
  that fill the water and are never counted against the cap.
- Persistence only pays off with a **returning audience**. For a streamer without
  one, the headline feature is invisible. This is a reason to keep the scene
  attractive with zero history, not a reason to skip persistence.
- The registry grows without bound unless a retention policy exists. The lesson
  from `roomClients` applies: a collection with no eviction path is a leak, and
  here it is a leak in a file rather than in RAM.

**Contract impact** — the engine initially worked around two contract gaps by
filtering mid-streak gifts and multiplying a unit price itself. That put the same
rule in two tiers, free to drift — and a drift between what the scene shows and
what the server banks promotes a viewer on screen and demotes them tomorrow. Both
gaps were closed in the normalizer instead, and the workarounds are gone.

**Privacy** — this is the real change. In-memory state for five minutes is
transient processing. A file holding viewer ids, display names and avatar URLs
for months is a personal data store. `toJSON`/`restore`/`forget` exist for that
reason: `forget(id)` is the deletion path, and it must stay wired up to whatever
storage is chosen.

### Canvas 2D is enough — measured 2026-08-16

Desktop Chrome, `npm run dev:mock:stress`: 50 events/sec against a 400-viewer
pool, so the pond fills to its cap and *every* fish is active and labelled. This
is the pathological case, not a typical one.

| | FPS |
| --- | --- |
| First run, 150 fish | **18** |
| After removing `shadowBlur` and per-frame `measureText` | **32** |
| Realistic traffic, 57 fish at 5 events/sec | **60** |

Two costs dominated, both classic Canvas 2D traps:

- **`ctx.shadowBlur`** re-blurs on every draw. Ten glowing dragons were enough
  to halve the frame rate. Replaced with a radial-gradient sprite rendered once
  into an offscreen canvas and blitted with `drawImage`.
- **`ctx.measureText` per fish per frame** is a layout call. Widths are now
  cached on the sprite and recomputed only when the text changes.

`maxFish` set to 120 rather than 150: 32 FPS meets the 30 FPS OBS target with no
margin at all, and OBS's bundled CEF is older and slower than desktop Chrome.

The stress mode itself had to be fixed first — its viewer pool was 60, so it
could never fill a 150-fish pond and the cap and eviction path had never once
run under load. A stress test that cannot reach the limit is not a stress test.

**Revisit when**

- A scene needs materially more than 120 entities, or per-entity art gets more
  expensive than a filled ellipse → re-measure, then consider PixiJS.
- The registry passes a few thousand records → decide a retention window rather
  than growing forever.
- A second scene is requested → the engine should move out of
  `public/games/aquarium/` into somewhere shared.
