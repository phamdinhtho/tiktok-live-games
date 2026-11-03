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

**Music.** The overlay plays none — but the stream absolutely should. The
distinction matters: music comes from OBS as the streamer's own source, where
the licence and the fader are theirs. The README has the five-minute setup.

The reason is narrow and it is the only one: **a licence covers a person, not a
program.** Bundling audio would turn playing music into distributing it, and one
subscription does not cover every streamer handed a copy.

Two claims this project made earlier were wrong and should not be repeated:
autoplay is *not* blocked in an OBS browser source, and a browser source *can*
be mixed with its own fader. A player inside the overlay would work — it would
just be a worse version of what OBS already has.

The README also covers why instrumental tracks are not copyright-free, which is
the misconception most likely to cause an actual strike.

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

## Re-audit 2026-08-17, after the no-camera decision

The first audit checked what the software does. It did not check what the
*stream configuration* does, and the streamer has since chosen a scene with
**no camera and no face** — the aquarium fills the frame alone. That moves two
risks from theoretical to live.

> **Source quality, stated honestly.** TikTok's own LIVE FAQ is a JavaScript
> application and could not be read programmatically. What follows comes from
> secondary policy summaries, not from TikTok's primary text. Treat it as a
> strong signal, not as a quotation.

**Unattended LIVE is explicitly prohibited.** TikTok bans low-quality content
including *a blank screen, a static image, or a pre-recorded video looping for
extended periods*. Violations remove the content and add a strike; strikes
expire after 90 days.

The aquarium is not a static image — it animates and it reacts to real viewers,
so it does not meet the literal definition. But it resembles the target closely
enough that the call belongs to an automated classifier and a reviewer, not to
us. Every source agrees on the mitigation: **the host must talk and answer
comments.** A mic-only stream with an animated scene is a hosted stream. The
same scene left running while the streamer walks away is exactly what the rule
exists to catch.

This is a configuration risk, not a code risk, so it cannot be fixed here. It
belongs in `docs/going-live.md` as an instruction, and it is there.

**Music enforcement is stricter than this document claimed.** The earlier entry
reasoned about *licences* and stopped there. The licence is only half of it:

- TikTok runs **real-time audio detection during the broadcast** and can mute
  the audio or end the stream mid-session, without warning.
- Rights holders can request a mute while the stream is still running.
- Royalty-free is only safe when the licence **explicitly covers live
  streaming** — and holding a valid licence still does not prevent an automated
  system from matching the track.

For a scene with no camera, the music *is* the entire audio track, so a mute is
not a degradation — it is the whole broadcast gone. The practical instruction is
to watch the first fifteen minutes for a sudden mute and swap tracks if it
happens, and to keep the licence file (`C:\stream-music\_giay-phep\`) for an
appeal.

Nothing in the repository changes as a result of either finding. Both are
operating instructions, which is the point worth noticing: **this project's
remaining platform risk now lives in how the stream is run, not in what the
code does.**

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

## Open: unauthenticated overlay settings (2026-11-02)

`PUT /api/overlay-settings` changes how a room's overlay looks and sounds, and
has no authentication. This is a *server* exposure, not a TikTok one: anyone who
can reach the server and knows a room name (a public TikTok username) can set
that room's overlay to crowd mode, hide its HUD, or turn its audio on. The values
are a fixed whitelist, never text, so nothing can be injected or displayed. The
realistic harm is a nuisance on a live broadcast, with `audio: true` the worst.

Fine while the server runs on the streamer's own machine, which is how it is used
today. **Gate it before the server is reachable from the internet.**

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
