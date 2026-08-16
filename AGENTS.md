# AGENTS.md

This project's agent context lives in **[CLAUDE.md](CLAUDE.md)** and the `docs/`
set it references. Read those; this file is a pointer, kept short on purpose so
the two cannot drift apart.

Start here:

| File | What it answers |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | Tier map, data flow, rules, commands, current sprint |
| [docs/contract.md](docs/contract.md) | **The boundary.** Every payload the frontend may read |
| [docs/architecture.md](docs/architecture.md) | Process and connection lifecycle |
| [docs/upstream.md](docs/upstream.md) | This is a fork — what is inherited, what may be touched |
| [docs/state.md](docs/state.md) | Every long-lived collection and how it is cleaned |
| [docs/local-dev.md](docs/local-dev.md) | Env vars, mock modes, OBS remote debugging |

Two things worth knowing before touching anything:

1. **The frontend may only read fields declared in `docs/contract.md`.** Reaching
   past the normalizer into a raw upstream shape is the failure mode this whole
   documentation set exists to prevent.
2. **Most of the backend is inherited code.** `docs/upstream.md` marks which
   files to leave alone.

```bash
npm run dev:mock    # offline development, no live stream needed
```
