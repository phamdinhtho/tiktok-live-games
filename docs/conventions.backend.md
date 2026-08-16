# Backend conventions

Node.js ≥18 (developed on 22), ES Modules, plain JavaScript with JSDoc. No
TypeScript, no transpiler. Tabs for indentation, double-quoted strings — match
the surrounding file.

## Layers

```
src/sources/    event sources (real connector, MockSource)
src/services/   lifecycle and orchestration, holds state
src/lib/        pure functions — no I/O, no state, no timers
src/server.js   HTTP + Socket.IO wiring only
```

A function in `src/lib/` you cannot call from `node -e` with a literal object is
in the wrong place.

## Normalizer — the most important pattern

Every raw payload crosses into contract shape in exactly one file. Read
defensively, emit strictly.

```js
export function normalizeUser(raw) {
	const user = raw?.user ?? raw ?? {};                     // tolerate both shapes
	const uniqueId = user.uniqueId || user.displayId || String(user.id || "");
	return {
		uniqueId,
		nickname: user.nickname || uniqueId || "Anonymous",   // never undefined
		profilePictureUrl: pickAvatar(user),                  // "" not undefined
	};
}
```

Three rules the example encodes:

1. **Optional-chain the input, never the output.** Upstream may change shape;
   the contract may not. A consumer should never need `?.` on a contract field.
2. **Fall back to a value of the right type**, not to `undefined`. Empty string
   for a URL, `"Anonymous"` for a name.
3. **Accept more than one input shape.** v1 flattened the user onto the root, v2
   nests it under `user`. Reading both costs one `??` and survives an upgrade.

## Event source adapters

An adapter mimics `TikTokLiveConnection`'s surface — `on`, `connect`,
`disconnect` — so the service wires handlers identically regardless of source:

```js
const connection = mock.enabled
	? new MockSource({ username, ...mock })
	: new TikTokLiveConnection(username, { processInitialData: false, ... });
```

Nothing downstream branches on which one it is. If you find yourself writing
`if (isMock)` below this line, the adapter is incomplete — fix the adapter.

A mock emits **raw** shapes, not clean ones. A mock that skips the normalizer
does not test the normalizer.

## Emitting to clients

Always room-scoped:

```js
io.to(username).emit("tiktok_gift", normalizeGift(data));   // ✅
io.emit("tiktok_gift", data);                               // ❌ leaks across tenants AND skips the normalizer
```

Event names are `tiktok_<noun>`, snake_case. The payload must match
`docs/contract.md` exactly.

## Long-lived state

State lives on the service singleton, never at module scope, and every
collection is registered in `docs/state.md` with its eviction path. Adding a
`Map` without an answer to "what deletes from this?" is not acceptable.

## Errors and logging

```js
connection.on(ControlEvent.ERROR, (err) => {
	const message = err?.message ?? String(err);      // err may not be an Error
	console.error(`[TikTokService] Error for ${username}:`, message);
	io.to(username).emit("tiktok_error", { message, timestamp: Date.now() });
});
```

- Prefix every log line with `[ModuleName]`. Many rooms interleave in one stream
  of output; without the prefix it is unreadable.
- Include the username in per-room logs.
- `console.error` for failures, `console.log` for lifecycle. No logger library.
- Never let one bad payload kill the process. Guard parsing and serialisation.

## Naming

| Thing | Style | Example |
| --- | --- | --- |
| Files | camelCase, or PascalCase for a class module | `tiktokEventNormalizer.js`, `MockSource.js` |
| Functions | camelCase, verb-first | `normalizeGift`, `pickAvatar` |
| Private helpers | leading `_` | `_streakBurst`, `_randomEvent` |
| Module constants | SCREAMING_SNAKE | `DUMPED_EVENTS`, `GIFTS` |
| Socket events | snake_case, `tiktok_` prefix | `tiktok_gift` |
| Env vars | SCREAMING_SNAKE | `MOCK_MODE`, `DUMP_EVENTS` |

## JSDoc

Every exported function gets `@param` and `@returns`. Without TypeScript this is
the only type information an editor has — and the only thing that stops the next
reader guessing whether `giftValue` is a unit price or a total. It is a unit
price; say so.

## Comments

Explain the non-obvious constraint, not the code:

```js
// v2 sends this as a number over the wire; the normalizer coerces it.
repeatEnd: repeatEnd ? 1 : 0,
```

Skip comments that restate the line.
