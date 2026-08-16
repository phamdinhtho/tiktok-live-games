---
description: Add a feature that crosses both tiers, contract first
---

# /new-feature — $ARGUMENTS

The most important command in this project. Both tiers share a repo, so nothing
*forces* the contract to be updated first. This does.

**Do not write backend code before step 1 is committed to `docs/contract.md`.**
A field that reaches an overlay without passing through the contract is how the
boundary rots.

## Step 1 — Contract

Read @docs/contract.md.

Decide and write down:

- Is this a new event, or new fields on an existing one?
- Exact shape, with types and a real example payload.
- Which values are **pre-computed by the backend**? Anything every overlay would
  otherwise derive identically belongs upstream. Gift totals and streak
  collapsing were briefly left to consumers, ended up implemented in two tiers,
  and had to be pulled back into the normalizer. Don't repeat that.
- Is this a **breaking change**? Renaming or removing a field is. If so, plan the
  three-step migration — add alongside, move consumers, delete old — because an
  OBS source may be open across a server restart and both shapes must be valid
  during the transition.

Write it into `docs/contract.md` now. Then report the shape and continue.

## Step 2 — Backend emits it

1. `src/lib/tiktokEventNormalizer.js` — produce the contract shape. Read the
   input defensively (`?.`, `??`), emit strictly: no `undefined` on a contract
   field, fall back to a value of the right type.
2. `src/services/TikTokService.js` — wire the upstream event if it is new.
   Register handlers with the `WebcastEvent` / `ControlEvent` enums, never string
   literals. `STREAM_END` is on `WebcastEvent`.
3. Emit room-scoped: `io.to(username).emit(...)`. Never `io.emit(...)`.
4. If it introduces long-lived state, add it to @docs/state.md **with its
   eviction path** in the same change.

## Step 3 — Mock can produce it

Add it to `src/sources/MockSource.js`, emitting the **raw** upstream shape, not
the clean one. A mock that skips the normalizer does not test the normalizer.

If the event has awkward cases — streaks, bursts, empty fields, emoji names —
generate them. That is what the mock is for.

## Step 4 — Frontend consumes it

1. `public/lib/tiktok-bridge.js` — relay the socket event if it is new.
2. The overlay consumes it, reading **only** contract fields.
3. Logic goes in the engine, drawing in the renderer. No state in the renderer.

## Step 5 — Verify both ends

```bash
npm run dev:mock            # or dev:mock:streak for gift work
```

- Backend: the payload matches the contract exactly — no extra fields, no
  missing ones, no `undefined`.
- Frontend: the overlay reacts, and does not crash when the field is absent.
- Isolation: two rooms, no cross-talk.
- Run `/contract-check`.

## Checklist

- [ ] `docs/contract.md` updated **first**
- [ ] Breaking change? Three-step migration planned, not a rename in place
- [ ] Backend emits through the normalizer, room-scoped
- [ ] New long-lived state registered in `docs/state.md` with cleanup
- [ ] `MockSource` can produce it, including the awkward cases
- [ ] Frontend reads only contract fields
- [ ] Verified with a mock run
- [ ] `/contract-check` clean
