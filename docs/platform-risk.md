# Platform risk

What can get a streamer's account penalised, and what this project does about
it. Audited 2026-08-17; re-run before any release.

The asymmetry that drives all of it: **when something bad reaches the broadcast,
the penalty lands on the streamer** — not on the viewer who typed it, and not on
us. So the defaults are set for their safety, not for our convenience.

## Verified clean

| Checked | Result |
| --- | --- |
| Audio files in the repo | none |
| `<audio>`, `new Audio()`, `AudioContext`, `.play()` | none anywhere |
| Media assets rendered by an overlay | none — only viewer avatars, from TikTok's own CDN |
| External resources loaded by an overlay | none. Fonts are `system-ui, sans-serif` |
| Writes to TikTok (posting, following, liking) | none. The connection is read-only |
| "Unlock at N coins" / goal / countdown copy | none |
| Adult or alcohol themes | none — it is a fish tank |

Everything an overlay can draw is: a filtered nickname, a filtered comment, a
gift name with its count, and an avatar. There is no other text path to the
screen.

## Handled

**Music.** The overlay plays none, ever. Not squeamishness — a licence covers a
person, not a program, so bundling audio would turn playing music into
distributing it. Music belongs in OBS as the streamer's own source, where the
licence and the fader are theirs. `?bpm=` lets the scene move in time with it.
See the Music section of the README, including why instrumental tracks are not
copyright-free.

**Gift leaderboards.** `horse-racing` used to rank the top three supporters with
their contribution totals. Naming who gave is fine; ranking people by how much
they spent is a scoreboard pointed at wallets. Now it thanks them, unranked and
without amounts.

The aquarium's crown is deliberately on the right side of this line: it shows
*who is king*, not *who spent what*, and there is no "N more coins to take it"
counter anywhere.

**Upstream branding.** `preview.png` deleted.

**Comment and nickname content.** See `docs/moderation.md`. Both are filtered
before emission; a blocked comment produces no event at all.

## The remaining exposure

**The wordlist is a starter, not a finished list.** It covers unambiguous
profanity and the structural spam patterns, but it was written at a desk. Until
it has been rebuilt from a real recording, assume gaps.

**Nicknames are the weaker surface.** A comment is transient; a nickname sits on
screen for as long as that viewer is present, and `?safe=1` does not hide it.
Ask the streamer to enable TikTok's own keyword filter — Settings → Privacy →
Comments — which blocks at the source, before anything reaches us.

**The connector is a reverse-engineered client.** `tiktok-live-connector`'s own
README says: *"This is not a production-ready API. It is a reverse engineering
project."* This is a terms-of-service question about the connection, not a
copyright strike, and the usual consequence is an IP block rather than an
account penalty. The connection being read-only puts it at the lower-risk end,
but it is not zero, and it is worth saying plainly to anyone who is handed this
software.

Room ids are also visible to the Euler Stream sign server, which v2 uses to sign
the WebSocket URL.

## Going live for the first time

1. Turn on **TikTok's own keyword filter**: Settings → Privacy → Comments.
2. Run the overlay with **`?safe=1`** — nicknames only, no comment text.
   Verified: 11 chat events arrived, 0 reached the screen.
3. Record the session at the same time: `$env:DUMP_EVENTS=1; npm start`
4. Afterwards, build the real wordlist from what people actually typed:
   `node scripts/extract-comments.mjs fixtures/<room>.jsonl --words`
5. Only then drop `?safe=1`.

The first stream is a test. Safe mode makes it a test that cannot cost anything,
and it produces the data that makes the next one safe without it.
