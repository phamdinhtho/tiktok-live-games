# TikTok Live Overlay

Interactive overlays for TikTok Live, rendered in OBS. Viewers comment and send
gifts; the scene reacts in real time.

One Node process serves the API, the Socket.IO gateway and the frontend. No
build step, no database. Multi-tenant: several streamers can share one server
and never see each other's traffic.

**Status:** pipeline and the aquarium overlay both work end to end, driven by a
mock source so no live stream is needed to develop. `horse-racing`, inherited
from the upstream project, still runs as a second scene.

---

## Quick start

```bash
npm install
npm run dev:mock
```

Open <http://localhost:3000/debug.html?id=anything>. Mock mode invents realistic
Vietnamese traffic, so **no live stream is required** — any username works.

Against a real stream:

```bash
npm run dev
```

Open <http://localhost:3000>, paste a streamer's username (the part after `@`,
while they are actually live), and generate an overlay URL for OBS.

Requires Node.js ≥ 20.

---

## Commands

```bash
npm start                  # production
npm test                   # node --test, no dependency
npm run dev                # auto-reload, real TikTok connection

npm run dev:mock           # offline, ~5 events/sec of realistic VN traffic
npm run dev:mock:stress    # 50 events/sec — FPS, RAM, entity-cap measurement
npm run dev:mock:streak    # gift streaks only
```

Recording a real session to replay offline forever:

```powershell
$env:DUMP_EVENTS=1; npm start                      # → fixtures/<username>.jsonl
$env:MOCK=1; $env:MOCK_MODE="replay"; $env:MOCK_FILE="fixtures/x.jsonl"; npm start
```

---

## How it works

```
TikTok Webcast (protobuf over WS)
  → tiktok-live-connector 2.4.3     src/services/TikTokService.js
  → content filter + normalizer     src/filter/ · src/lib/tiktokEventNormalizer.js
  → [ CONTRACT ]                    docs/contract.md
  → io.to(username).emit(...)       src/server.js
  → TikTokBridge                    public/lib/tiktok-bridge.js
  → overlay                         public/games/<name>/
  → OBS Browser Source
```

`docs/contract.md` is the only thing the frontend is allowed to know about live
data. Both tiers share a repo, so nothing *forces* that boundary — it is written
down and checked instead.

**One connection per streamer**, shared by all their overlays, reused across
reconnects, and closed five minutes after the last client leaves. The grace
period exists because OBS tears down and rebuilds the browser source every time
the streamer switches scenes.

---

## What's built

| | |
| --- | --- |
| **Multi-tenant isolation** | Socket.IO room per streamer; every emit is room-scoped |
| **Event normalizer** | Raw TikTok payloads → one stable shape. Views never see upstream fields |
| **Gift streak collapsing** | A held gift button is one event with the true total, not twenty ticks |
| **Persistent viewer standing** | Lifetime gift totals per room, restored across streams. 90-day retention |
| **Aquarium overlay** | One fish per viewer, avatar attached. A comment is enough to appear |
| **Escalating rewards** | Five tiers from fry to leviathan, each a different silhouette, earned across streams; four gift effects up to a wave that parts the pond |
| **A crown worth contesting** | Exactly one fish wears it — whoever in the pond has given most. Permanent tiers, contested position |
| **Content filter** | Comments and nicknames screened before emission — see `docs/moderation.md` |
| **Mock source** | Four modes (random / stress / streak / replay) for offline development |
| **Event recorder** | Captures raw events to JSONL for replay and for building the blocklist |
| **Auto-reconnect** | Exponential backoff with jitter; distinguishes a stream ending from a dropped link |
| **Debug monitor** | `/debug.html` shows every event live |

### Known gaps

The filter's wordlist is empty by design. Structural spam (phone numbers,
links, bare domains, emails, off-platform funnels) is caught without one; the
profanity list is meant to be built from a real recording, not invented. See
`docs/moderation.md`.

---

## Documentation

Start with [AGENTS.md](AGENTS.md) for the tier map and rules.

| File | What it answers |
| --- | --- |
| [docs/contract.md](docs/contract.md) | **The boundary.** Every payload the frontend may read |
| [docs/architecture.md](docs/architecture.md) | Process and connection lifecycle |
| [docs/upstream.md](docs/upstream.md) | This is a fork — what is inherited, what may be touched |
| [docs/moderation.md](docs/moderation.md) | The content filter and how to build its wordlist |
| [docs/going-live.md](docs/going-live.md) | **First stream, step by step** — prerequisites, OBS, TikTok |
| [docs/platform-risk.md](docs/platform-risk.md) | What can get a streamer penalised, and the audit |
| [docs/music-starter.md](docs/music-starter.md) | A concrete starter playlist, with licences |
| [docs/state.md](docs/state.md) | Every long-lived collection and how it is cleaned |
| [docs/local-dev.md](docs/local-dev.md) | Env vars, mock modes, OBS remote debugging |
| [docs/conventions.backend.md](docs/conventions.backend.md) · [frontend](docs/conventions.frontend.md) | Patterns and naming |
| [docs/testing.md](docs/testing.md) | What is covered and how to test the rest |

---

## Music

**Your stream will have music. You are not going live in silence.**

A TikTok live needs sound — someone scrolling past decides in about a second,
and silence loses them. The music simply comes from OBS rather than from the
overlay, and the setup takes about five minutes. It is below.

### Instrumental music is not copyright-free

The most common and most expensive misunderstanding. A song carries **two**
separate copyrights:

| | |
| --- | --- |
| **Composition** | the melody and lyrics — owned by the songwriter or publisher |
| **Sound recording** | that specific recording — owned by the label or producer |

Removing the vocals removes neither. An instrumental, a lo-fi remix, a film
score, a piano cover of a hit — all fully protected. Content-ID systems match on
an audio fingerprint, not on whether anyone is singing.

What makes music safe is a **licence**, not the absence of a voice.

### Where to get music that is actually safe

**Check the platform, not just the price.** "Free for creators" usually means
YouTube and Twitch — TikTok is frequently excluded, and TikTok LIVE is the one
that matters here.

| Source | Cost | Covers TikTok? |
| --- | --- | --- |
| [StreamBeats](https://streambeats.com/) | Free | Ships a downloadable **sync + master use licence** — a document to point at if challenged. Best starting point |
| [Pixabay Music](https://pixabay.com/music/) | Free | Pixabay License: commercial use, **no attribution required**. Broad, and strong on remix genres |
| [Uppbeat](https://uppbeat.io/) · [Tunetank](https://tunetank.com/) | Free tier | Usually require credit on the free tier — read their terms |
| [Free-Stock-Music](https://www.free-stock-music.com/) | Free | Mostly **CC-BY**, so attribution is mandatory |
| [NCS](https://ncs.io/usage-policy) | Free tier | ⚠️ **Not for TikTok.** Their policy covers YouTube and Twitch with credit; for TikTok they state they cannot guarantee against a claim and point at a paid plan |
| [Epidemic Sound](https://www.epidemicsound.com/) · [Artlist](https://artlist.io/) | ~$10–15/mo | Paid, and the clearest position of the lot |

Two caveats worth knowing before relying on a free library:

- Free libraries generally offer **no indemnification** — if a claim lands, you
  are on your own. That is what a paid subscription actually buys.
- Some libraries now host AI-generated tracks with unsettled copyright status.

### Finding the Douyin / "pháp sư" remix sound

The genre those Chinese short-video edits use is mostly **phonk** and
**electro-house / hard bass**. Search a library for:

```
phonk · drift phonk · brazilian phonk · hard phonk
electro house · hard bass · house remix · china electronic
```

Pixabay's [electro house](https://pixabay.com/music/search/electro%20house/) and
[china electronic music](https://pixabay.com/music/search/china%20electronic%20music/)
searches land closest; StreamBeats' EDM and Hyperpop sets cover the high-energy
side.

### The XiuGou Disco club sound

A different genre from the phonk above, and worth separating.

Those Chinese "dog nightclub" streams run on **中文DJ版** — Mandopop remixed into
four-on-the-floor club edits — plus **bounce** and **big room house**. The
royalty-free way to that energy is the genre without the vocal hooks:

```
melbourne bounce · big room house · future house · club house
```

For the Chinese colour on top, layer in **国风电音** — traditional instruments
over an electronic beat:

```
guzheng · erhu · guqin · dizi · pipa
```

- [Pixabay — melbourne bounce](https://pixabay.com/music/search/melbourne%20bounce/)
- [Pixabay — guzheng](https://pixabay.com/music/search/guzheng/) ·
  [erhu](https://pixabay.com/music/search/erhu/)
- [Free-Stock-Music — Chinese](https://www.free-stock-music.com/chinese.html) (CC-BY, credit required)
- [TunePocket — guzheng](https://www.tunepocket.com/guzheng-music/) (lifetime royalty-free licence)

> ⚠️ **Do not copy what XiuGouDisco itself uses.** That repo bundles two Jay Chou
> tracks — commercial Mandopop from major film soundtracks. It is the single
> clearest strike risk anywhere near this project, and it is why
> `docs/upstream.md` forbids copying any asset out of it.

Typical tempos, for the `?bpm=` parameter: **phonk 130–150**, **electro house and
melbourne bounce 124–130**. Pick a playlist inside one band so a single number
works all stream.

### Setting it up — five minutes, once

1. Download 20–30 tracks from one of the sources above into a folder, e.g.
   `C:\stream-music\`. Pick a playlist with a **consistent tempo** — most phonk,
   lo-fi and EDM sets already are, and it makes step 6 work all stream.
   Keep the licence page or PDF in that folder too; if a claim ever lands, you
   want the evidence beside the files rather than in your browser history.
2. In OBS: **Sources → + → VLC Video Source**, name it `Music`.
   *(Not "Media Source" — that plays one file. VLC Video Source takes a whole
   folder, loops it, and shuffles.)*
3. In its properties: **Playlist → + → Add Folder →** pick your folder.
   Tick **Loop playlist**, and **Shuffle playlist**.
4. Untick **Visibility** on the video side if you only want the audio — or just
   drag the source below everything, it has no picture anyway.
5. In the **Audio Mixer**, find `Music` and pull it down to around **−18 dB**.
   Music should sit under your voice, not compete with it. Click the gear →
   **Advanced Audio Properties** to check it is going to your stream track.
6. Add the tempo to your overlay URL so the scene moves with it:
   `...?id=YOURNAME&bpm=128`

If VLC Video Source is missing from the list, install VLC — OBS uses it for that
source type.

### Why not just put the music in the overlay

One reason, and it is the one that matters: **a licence covers a person, not a
program.** Bundling an mp3 into the overlay turns *playing* music into
*distributing* it. Your Epidemic Sound subscription covers your streams; it does
not let you ship the audio to twenty other streamers. When each streamer adds
their own folder, each one is covered by their own licence automatically.

Two things this project previously claimed, which are **not** true and should not
be used as reasons:

- *"Autoplay is blocked in a browser source."* It is not — OBS launches its
  browser with autoplay permitted. Alert overlays play sounds this way all the
  time.
- *"You cannot mix a browser source."* You can. Enable **Control audio via OBS**
  and it gets its own fader like any other source.

So a music player inside the overlay would work. It is just worse: OBS's own
source already does playlists, shuffle, looping, hotkeys and ducking, and
rebuilding that badly inside a canvas overlay buys nothing.

### What the overlay does instead

It moves *in time* with whatever you are playing:

```
?bpm=128
```

Fish lift on the beat, the light in the water brightens with it, and gift glows
pulse. Set it to the tempo of your playlist. That is the visual half of stopping
a scroller — with no copyright exposure at all.

Off by default: a pulse on the wrong tempo reads as broken, which is worse than
no pulse. Accepted range is 40–220 BPM; anything else is ignored.

Finding your playlist's BPM: stream-safe libraries list it per track, or search
for a "tap tempo" page and tap along for ten seconds. If the playlist is mixed,
use the tempo of the majority — or leave `bpm` off rather than pulsing wrong.

---

## OBS setup

Browser Source, 1920×1080, 30 FPS.

| Setting | Value | Why |
| --- | --- | --- |
| Shutdown source when not visible | **OFF** | Otherwise every scene switch drops the connection |
| Refresh browser when scene becomes active | **OFF** | A reload loses all scene state |
| Custom CSS | `body { background-color: rgba(0,0,0,0); margin: 0; overflow: hidden; }` | Replace the default contents entirely |

Enable Settings → Advanced → **Browser Source Hardware Acceleration**, or the
overlay renders in software and stutters.

Debugging inside OBS — the CEF build differs from Chrome, so debug where it
actually runs:

```bash
"C:\Program Files\obs-studio\bin\64bit\obs64.exe" --remote-debugging-port=9222
```

Then open `http://localhost:9222` in Chrome.

---

## Tech stack

| Component | Technology |
| --- | --- |
| Runtime | Node.js ≥ 20, ES Modules |
| Server | Express 4 + Socket.IO 4 |
| TikTok | tiktok-live-connector 2.4.3 |
| Frontend | Vanilla JS, Canvas 2D, no build step |
| Tests | `node --test` |

Note that connector v2 delegates WebSocket signing to the
[Euler Stream](https://www.eulerstream.com) sign server — so there are two
upstream dependencies, not one. Relevant when choosing where to deploy.

---

## Credits

Built on [vamnguyen/tiktok-live-games](https://github.com/vamnguyen/tiktok-live-games),
which solved the connection, reconnect, normalization and multi-tenant routing
layers. See [docs/upstream.md](docs/upstream.md) for what is inherited and what
has been changed.
