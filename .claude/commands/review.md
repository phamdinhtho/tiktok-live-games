---
description: Pre-PR review across backend, frontend and the boundary
---

# /review

Review the current diff. Skip sections the diff does not touch, and skip
anything that does not apply to this stack — there is no TypeScript, no
bundler, no SSR, no database, and no auth here, so findings about them are noise.

Read @docs/contract.md and @docs/upstream.md first.

## Backend

- **Raw shapes crossing the boundary.** `emit(event, rawData)`, `res.json(raw)`,
  spreading an upstream object into a payload. Everything goes through a
  `normalize*` function.
- **Tenant isolation.** Every emit is `io.to(username).emit`. A bare `io.emit`
  is a Critical finding on its own.
- **Unbounded state.** Any new `Map`/`Set`/array that outlives a request needs an
  eviction path, and an entry in `docs/state.md`.
  (Known existing case: `roomClients` never deletes keys.)
- **Timers and listeners.** Every `setInterval`/`setTimeout` cleared on teardown;
  every listener registered once, not per event.
- **Reconnect correctness.** Does an intentional disconnect avoid scheduling a
  reconnect? Is `STREAM_END` treated as a normal ending rather than a failure?
- **Error handling.** `err?.message ?? String(err)` — the argument is not always
  an `Error`. A malformed payload must not kill the process.
- **Leaked internals.** No stack traces, file paths or upstream error text
  forwarded to clients unexamined.
- **Enum usage.** Handlers registered with `WebcastEvent.*` / `ControlEvent.*`,
  not string literals. `ControlEvent.STREAM_END` is `undefined` — a handler on it
  silently never fires.
- **Secrets.** Nothing hardcoded; nothing new committed under `fixtures/`.

## Frontend

- **Contract fields only.** Depth-3 access or an optional chain with a fallback
  means a raw shape is leaking. See `/contract-check`.
- **Identity key.** `uniqueId`, never `nickname`. Nicknames are editable, not
  unique, and contain spaces and emoji — which also breaks any DOM id built from
  one.
- **Streak logic in a view.** There should be none — the normalizer collapses
  streaks and sends `coins` as a total. A view filtering gift events, or
  multiplying a unit price, means that rule has escaped the boundary again.
- **Engine/renderer split.** No DOM or canvas references in the engine; no state
  in the renderer.
- **OBS requirements.** Transparent background, `overflow: hidden`, no audio,
  fixed logical size.
- **Teardown.** Removed entities destroyed, not just detached. Caches capped.
  `Text`/`Sprite` objects reused, not allocated per frame.
- **Degradation.** Missing avatar, empty nickname, absent optional field — does
  the view survive? Is there a visible state for disconnected and reconnecting?

## Boundary

- Is `docs/contract.md` updated in this same diff, if a payload changed?
- Breaking change handled as add → migrate → remove, rather than a rename in
  place? An OBS source can outlive a server restart.
- Anything computed on the frontend that every client would compute identically?
- Any vendor vocabulary (`diamondCount`, `giftDetails`, `avatarThumb`) that
  escaped the normalizer into a view?

## Inherited code

- Does the diff touch a 🟢 file in `docs/upstream.md`? If so, is the reason
  stated, and is the change minimal? Every line touched is a line merged by hand
  when upstream updates.
- Any asset copied out of `XiuGouDisco-master/`? That is a hard no — see
  `docs/upstream.md` § non-code assets.

## Output

Group as 🔴 Critical / 🟡 Important / 🟢 Minor. For each: file, line, what breaks,
the concrete fix, and **which tier** it belongs on.

Say explicitly if the diff is clean. Do not invent findings to fill sections.
