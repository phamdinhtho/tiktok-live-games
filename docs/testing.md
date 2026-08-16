# Testing

```bash
npm test        # node --test "tests/**/*.test.js"
```

Node's built-in runner, no dependency. There is no CI yet — adding one before
coverage grows would be a green checkmark that means nothing.

**Covered today:** `tests/filter.test.js` — normalization, the content filter,
and nickname handling. Everything else is tested by hand using the two
techniques below.

Two things make the rest tractable without a framework: the pure functions in
`src/lib/` and `src/filter/`, and `MockSource`, which drives the real pipeline
without a live stream.

## What is testable right now

### Pure backend functions — `node -e`

Everything in `src/lib/` takes a literal object and returns one:

```bash
node -e "
import('./src/lib/tiktokEventNormalizer.js').then(n => {
  const v2gift = {
    user: { uniqueId: 'thopham', nickname: 'Thọ',
            avatarThumb: { urlList: ['https://big.jpg','https://small.jpg'] } },
    giftId: '5655', repeatCount: 20, repeatEnd: 1,
    giftDetails: { giftName: 'Rose', giftType: 1, diamondCount: 1 }
  };
  console.log(JSON.stringify(n.normalizeGift(v2gift)));
});
"
```

Assert against `docs/contract.md`: is `profilePictureUrl` the *small* avatar? is
`repeatEnd` a boolean? is `giftKind` present?

### The whole pipeline — a fake `io`

`TikTokService` only needs an object with `.to(room).emit(event, payload)`. That
is enough to exercise the real service, the real normalizer and the real room
routing without a socket or a browser:

```js
process.env.MOCK = "1";
const svc = (await import("./src/services/TikTokService.js")).default;

const seen = [];
const fakeIo = { to: (room) => ({ emit: (event, payload) => seen.push({ room, event, payload }) }) };

svc.addClientToRoom("testroom");
await svc.connect("testroom", fakeIo);
await new Promise(r => setTimeout(r, 3000));
svc.disconnect("testroom");

console.log(seen.filter(e => e.event === "tiktok_gift").length);
```

This is the highest-value test shape in the project. It catches contract drift,
tenant leaks (check every `seen[].room`) and lifecycle bugs at once.

### Frontend engines — Node, no browser

Engines are pure by convention (`docs/conventions.frontend.md`), so caps, TTL
and eviction test the same way. A renderer is not unit-testable and should not
contain logic worth testing.

## The three tests that matter most

**1. Streak collapse.** Run `npm run dev:mock:streak`. One burst must produce
exactly **one** effect, carrying the final `repeatCount`. Today it produces one
per tick — the gap is documented, not fixed.

**2. Tenant isolation.** Connect two rooms with one fake `io` and assert no
payload from room A carries room B's `room` value. One stray `io.emit()` breaks
this, and nothing else will catch it.

**3. Memory under load.** `npm run dev:mock:stress` for an hour with the overlay
open in OBS. Heap snapshots 10 minutes apart; retained size must not climb
monotonically.

## Boundary fixtures

Recorded dumps in `fixtures/` are the shared fixture between tiers: the backend
replays them through the normalizer, the frontend consumes the resulting
contract payloads. Same bytes, both sides. See `fixtures/README.md`.

Prefer a real recording to a hand-written fixture — hand-written fixtures encode
what you *believe* the shape is, which is exactly the assumption under test.

## Mocking the upstream source

Already solved: `MockSource` mimics `TikTokLiveConnection`'s surface and emits
raw payloads. Nothing downstream knows the difference, so a mocked run exercises
the same code a real stream does.

## What to add next

```
tests/
├── filter.test.js              ✅ done
├── normalizer.test.js          contract shape assertions
├── isolation.test.js           two rooms, fake io, no cross-talk
└── club-engine.test.js         cap, TTL, eviction — once the scene exists
```

Reach for Vitest only if watch mode or coverage reporting starts to matter;
`node --test` covers everything this project does today.

### A note on false-positive tests

`tests/filter.test.js` spends more assertions on comments that must **pass** than
on ones that must be blocked. That ratio is deliberate and worth copying wherever
something silently discards data: a rule that is too strict produces no error,
no log line and no complaint — just a feature that quietly does nothing.
