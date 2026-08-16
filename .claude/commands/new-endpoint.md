---
description: Add an HTTP route or Socket.IO handler (backend only)
---

# /new-endpoint — $ARGUMENTS

Backend only. If the frontend will read the response, its shape is part of the
contract — declare it before writing the handler.

## Step 1 — Declare the response

Read @docs/contract.md § Frontend → Backend and add the route to the REST table
with its request body and response shape. Skip this only for an endpoint no
overlay will ever call.

## Step 2 — Write the handler

Routes live in `src/server.js`. Express 4, ESM, `express.json()` is already
mounted.

```js
/**
 * One line on what it does.
 * @route POST /api/thing
 * @body {{ room: string, event: string }}
 */
app.post("/api/thing", (req, res) => {
  // 1. Guard dev-only endpoints FIRST
  if (process.env.MOCK !== "1") {
    return res.status(403).json({ error: "Mock mode is off (set MOCK=1)" });
  }

  // 2. Validate before touching anything
  const { room, event } = req.body ?? {};
  if (!room || !event) {
    return res.status(400).json({ error: "room and event are required" });
  }

  // 3. Delegate — no business logic in the handler
  const connection = tiktokService.getConnection(String(room).toLowerCase());
  if (!connection) {
    return res.status(404).json({ error: `No such room "${room}"` });
  }

  res.json({ ok: true });
});
```

Rules the example encodes:

- **Guard first.** A dev-only endpoint returns 403 before reading the body.
- **Validate before use.** `req.body` may be undefined; destructure from `?? {}`.
- **No business logic in the route.** Call a service method. Add one if missing.
- **Normalize the room key** with `.toLowerCase()` — the same rule `join-room`
  uses, or lookups silently miss.
- **Status codes carry meaning:** 400 malformed, 403 disabled, 404 unknown room,
  500 only for genuine faults.
- **Never leak internals** in an error message. No stack traces, no file paths.

## Socket.IO handlers

Same rules, in the `io.on("connection")` block:

```js
socket.on("thing", (arg) => {
  if (!arg || typeof arg !== "string") {
    socket.emit("error", { message: "Invalid argument" });
    return;
  }
  // ...
});
```

Reply to the caller with `socket.emit`. Reply to a room with
`io.to(username).emit`. **Never `io.emit`** — it crosses tenants.

## Step 3 — Verify

```bash
npm run dev:mock
curl -i localhost:3000/api/thing            # happy path
curl -i -X POST localhost:3000/api/thing    # missing body → 400
npm start && curl -i localhost:3000/api/thing   # dev-only → 403
```

## Checklist

- [ ] Response shape in `docs/contract.md` (if the frontend reads it)
- [ ] Dev-only? Guarded before anything else
- [ ] Input validated; no assumption that `req.body` exists
- [ ] Business logic in a service, not the handler
- [ ] Room key lowercased
- [ ] Error messages leak nothing internal
- [ ] Both the success and failure paths tested with `curl`
