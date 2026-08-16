---
description: Add an overlay under public/games/ (frontend only)
---

# /new-view — $ARGUMENTS

Frontend only. If you need a field the backend doesn't send, stop and use
`/new-feature` instead — do not reach past the normalizer.

Read @docs/contract.md and @docs/conventions.frontend.md first.

## Structure

```
public/games/<name>/
├── index.html
├── <name>-engine.js    pure state — no DOM, no canvas, no timers
├── <name>-render.js    drawing only
├── config.js           caps, TTLs, gift → effect mapping
└── style.css
```

`index.html`:

```html
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>…</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div id="stage"></div>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/lib/tiktok-bridge.js"></script>
  <script src="config.js"></script>
  <script src="<name>-engine.js"></script>
  <script src="<name>-render.js"></script>
  <script src="main.js"></script>
</body>
</html>
```

`style.css` opens with the two lines that are not optional:

```css
html, body { margin: 0; padding: 0; overflow: hidden; background: transparent; }
canvas { display: block; }
```

## Engine / renderer split

The engine returns instructions; the renderer executes them.

```js
apply(event) {
  const cmds = [];
  // ... mutate state, push { op: "spawn" | "despawn" | "bubble" | "effect" }
  return cmds;
}
```

This is what makes caps, TTL and eviction testable in Node in milliseconds
instead of twenty-minute rounds through OBS.

## Wiring

```js
TikTokBridge.on("gift", (d) => run(engine.apply(d)));
TikTokBridge.on("chat", (d) => run(engine.apply(d)));
TikTokBridge.on("disconnected", () => showOfflineBadge());
```

Read only fields named in `docs/contract.md`. A deep optional chain
(`d.user.avatarThumb?.urlList?.[0]`) means you are reading a raw upstream shape —
that is the bug, not the fallback.

You get one `tiktok_gift` per completed gift, with `coins` already the total —
streaks are collapsed in the normalizer. Fire an effect on every gift event you
receive; there is nothing to filter. If you find yourself writing streak logic
in a view, the contract has regressed.

## Long-lived state

An overlay runs for hours. From the first commit, not later:

- Hard cap on entities; past it, evict least-recently-active.
- TTL sweep on a timer, so a room that goes quiet still drains.
- Explicit teardown on removal — PixiJS `destroy({ children: true })`.
- Capped avatar texture cache, keyed by URL.
- Never key a DOM element or map entry on `nickname`. Use `uniqueId`.

## Register it

Add a card in `public/index.html`:

```html
<div class="game-card" data-game="<name>" data-entry="index.html" data-param="id">
```

## Verify

```bash
npm run dev:mock          # does it feel alive?
npm run dev:mock:stress   # FPS and RAM at 50 events/sec
npm run dev:mock:streak   # one burst must produce ONE effect
```

Then load it in OBS and check it over live video, not a white page — see
@docs/local-dev.md § Debugging inside OBS.

## Checklist

- [ ] Engine has no DOM or canvas references
- [ ] Reads only contract fields
- [ ] Streak-in-progress gifts ignored
- [ ] Entity cap + TTL sweep + explicit teardown
- [ ] Keyed on `uniqueId`
- [ ] Transparent background, `overflow: hidden`, no audio
- [ ] Survives `dev:mock:stress` for an hour without heap growth
- [ ] Verified inside OBS, not only in Chrome
- [ ] Card added to the dashboard
