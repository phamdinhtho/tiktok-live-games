# A starter playlist

Concrete tracks to build the first stream playlist from, for the XiuGou-Disco
club sound. Read off the libraries on 2026-08-17.

## What has and has not been checked

| | |
| --- | --- |
| ✅ | These tracks exist on Pixabay under these titles and artists |
| ✅ | Pixabay's licence allows commercial use with **no attribution required** |
| ✅ | StreamBeats is free, perpetual, no attribution, and monetisation is allowed |
| ❌ | **Nobody has listened to them.** Titles and durations only |
| ❌ | No detector can be guaranteed against. Nothing here is a promise |

**Preview every track before it goes on a stream.** Some titles here are club
tracks with club names — check they suit your audience, and remember the title
can end up on screen if you ever add a now-playing display.

---

## Layer 1 — the club engine

The four-on-the-floor energy the Chinese club streams run on. This is the bulk
of the playlist.

**Pixabay → [melbourne bounce](https://pixabay.com/music/search/melbourne%20bounce/)**

Freccero is the find here — one producer, five full-length bounce tracks, so the
set holds together instead of lurching between styles:

- Freccero — *Dale (Miami)* · 5:03
- Freccero — *Tricking* · 4:02
- Freccero — *#TeamNoSleep* · 3:39
- Freccero — *Booty Drop* · 3:11
- Freccero — *Jen Selter* · 2:55
- JuliusH — *Melbourne Bounce - Electro House - Shuffle Dance Music* · 3:14

**Pixabay → [electro house](https://pixabay.com/music/search/electro%20house/)**

- Rizzlas — *Melodic Symbiose* · 5:18
- Eliza_music — *Kind of Electro House* · 3:08
- PaulYudin — *House Energetic Upbeat* · 2:25
- JonasBlakewood — *Fashion House* · 2:22
- Music_Unlimited — *Slap House Dance Background Music* · 1:42

**StreamBeats → EDM**

The whole [EDM album](https://streambeats.com/) in one download. Weakest match
for the exact bounce sound, but the strongest licence position of anything free
— they publish a sync licence document you can point at.

## Layer 2 — the Chinese colour

What makes it read as *that* kind of stream rather than a generic EDM set. Use
sparingly: a few per hour, not half the playlist.

**Pixabay → [china electronic music](https://pixabay.com/music/search/china%20electronic%20music/)**

- VPRODMUSIC_Asia_BGM — *Asian Cheerful Party* · 3:40
- VPRODMUSIC_Asia_BGM — *The Pulse Of Asia* · 4:06
- VPRODMUSIC_Asia_BGM — *China Night Streets* · 2:37
- Sonican — *Energetic Electronic Music - Asian Drift V2* · 1:58
- Sonican — *Chinese Tale - Beat Loop* · 1:12
- Sonican — *Asian Drift - Energetic Chinese Loop* · 1:01
- Sonican — *Motion Dragon Electronic Asian Music Loop No.2* · 0:43

Two notes. **VPRODMUSIC_Asia_BGM** labels its tracks in Vietnamese — "Nhạc Nền
Cho Vlog, Editor" — so it is worth browsing that producer's whole catalogue.
And **Sonican's are loops**, some under a minute: fine as texture, but a
playlist made of them gets repetitive fast.

---

## The folder is already prepared

`C:\stream-music\` exists, with a click-through download checklist and the
licence evidence already in it:

```
C:\stream-music\
├── TAI-NHAC.md                     ← direct link per track, tick them off
└── _giay-phep\
    └── pixabay-license.md          ← terms, quoted, dated
```

**The mp3s themselves are not downloaded, deliberately.** Pixabay's download
flow is account-bound and its terms do not contemplate scripted bulk fetching —
and a project that has spent this much care on licence hygiene should not
acquire its music by working around the distributor's own front door. The links
are one click each.

StreamBeats is different: bulk download *is* their intended flow, so take the
whole EDM album at once.

## Building it

Roughly 20 tracks at 3 minutes each is an hour before the shuffle repeats, which
is enough — viewers rarely stay long enough to notice a second pass.

```
C:\stream-music\
├── LICENSE-pixabay.txt      ← save the licence page next to the files
├── LICENSE-streambeats.pdf
├── 01 Freccero - Dale (Miami).mp3
└── ...
```

Keep the licence text in the folder. If a claim ever lands, the evidence should
be beside the music, not in a browser history from three months ago.

Then, in OBS, a **VLC Video Source** pointed at that folder with Loop and
Shuffle on — full setup in the README's Music section.

Tempo: this set sits around **124–130 BPM**, so run the overlay with `?bpm=128`.

## Replacing this list

Track lists rot; producers last. If a link dies, search the producer name — 
**Freccero**, **JuliusH**, **Sonican**, **VPRODMUSIC_Asia_BGM** — rather than the
track.
