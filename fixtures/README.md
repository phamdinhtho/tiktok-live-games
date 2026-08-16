# fixtures/

Recorded event dumps, one `.jsonl` file per room.

## Recording

```bash
DUMP_EVENTS=1 npm start          # bash
$env:DUMP_EVENTS=1; npm start    # PowerShell
```

Then open the overlay against a **busy, currently-live** Vietnamese stream and
leave it for 15–30 minutes. Every raw event lands in `fixtures/<username>.jsonl`.

## Replaying

```bash
MOCK=1 MOCK_MODE=replay MOCK_FILE=fixtures/<username>.jsonl npm start
```

Timing between events is preserved, capped at 2s so quiet stretches don't stall
the session.

## Line format

```json
{ "type": "chat", "ts": 1712345678901, "data": { "user": { ... }, "comment": "..." } }
```

`data` is the payload exactly as tiktok-live-connector delivered it — un-normalized
on purpose, so a replay exercises the normalizer, the streak collapser and the
comment filter the same way a real stream does.

## Why these aren't committed

Dumps contain real viewers' nicknames, comments and avatar URLs. It's public
data, but redistributing it isn't ours to do. `.gitignore` excludes `*.jsonl`
here; keep it that way.
