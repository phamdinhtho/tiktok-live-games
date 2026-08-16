---
description: Find drift between docs/contract.md, what the backend emits, and what the frontend reads
---

# /contract-check

Run before every PR. Nothing in this project enforces the contract at build
time — no TypeScript, no schema validation. This command is the enforcement.

Read @docs/contract.md first and hold its field list in mind.

## Scan 1 — What the backend actually emits

Find every emit:

```
grep -rn "\.emit(" src/
```

For each one:

- Is the event name in the contract?
- Does the payload go through a `normalize*` function, or is a raw object being
  passed? `emit(event, rawData)` and `res.json(rawData)` are violations.
- Does the built object contain a field the contract does not list?
- Is it `io.to(room).emit`? A bare `io.emit` is a tenant leak — report it as
  Critical regardless of shape.

Then read `src/lib/tiktokEventNormalizer.js` end to end and list every field each
`normalize*` returns. Diff that list against the contract in both directions.

## Scan 2 — What the frontend actually reads

```
grep -rn "\.on(\"" public/lib/tiktok-bridge.js
grep -rn "d\.\|data\.\|payload\." public/games/
```

For each field access on an event payload:

- Is the field in the contract?
- **Depth > 2** (`d.user.avatarThumb.urlList[0]`) — almost always a raw upstream
  shape leaking through. Report it.
- **Optional chain with a fallback** (`d.giftDetails?.diamondCount ?? 0`) — the
  consumer does not trust the shape, which means the shape is not guaranteed,
  which means it is not really in the contract.
- **A field name carrying vendor vocabulary** — `diamondCount`, `giftDetails`,
  `avatarThumb`, `repeatEnd` in a *view* — is upstream terminology that should
  have been renamed at the boundary.
- **The same concept under two names** across different views.

## Scan 3 — Computation on the wrong tier

- Frontend computing something every client computes identically — a total, a
  tier, a ranking. It belongs in the backend. This has happened once already:
  gift totals and streak filtering lived in two tiers at once until the contract
  absorbed them.
- Backend formatting for display — dates, UI strings, localized text. That pins
  the backend to one presentation.
- The same business rule implemented on both tiers, free to drift apart.

## Scan 4 — Unhandled contract events

Events the contract declares that no overlay handles, and events the bridge
relays that no overlay subscribes to. Both are either dead weight or a missing
feature; say which.

## Report

Group by severity. Every finding gets file, line, and **which tier to fix it on**.

**🔴 Critical** — a tenant leak (`io.emit`), a raw upstream object crossing the
boundary, or a frontend read of a field the backend does not send.

**🟡 Important** — field present in code but absent from the contract (or the
reverse), computation on the wrong tier, vendor vocabulary in a view.

**🟢 Minor** — naming inconsistency, dead event, stale contract prose.

Then state plainly whether the contract document is currently accurate. If the
code is right and the document is stale, say so — the fix is the document.
