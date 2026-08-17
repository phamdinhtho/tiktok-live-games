# Going live — the whole path, for someone doing it the first time

Checked 2026-08-17.

## Before anything else: can you go live at all?

**TikTok requires 1,000 followers to use LIVE.** No exceptions on a normal
account, and it applies to phone and PC alike. Below that threshold there is no
"Go Live" button and no stream key, and none of the rest of this page can be
done.

Check now, before installing anything: open TikTok, tap **+**. If **LIVE** is not
among the options next to Camera and Upload, the account is not eligible yet.

Going live from a PC additionally needs an account in good standing and a
**stream key**, which TikTok issues on the Go Live screen once eligible.

## Prerequisites checklist

| | |
| --- | --- |
| TikTok account with **1,000+ followers** | Hard requirement |
| **OBS Studio** 30 or newer | <https://obsproject.com/download> — free |
| **VLC** | Only for the music playlist source |
| **Node.js 20+** | To run this server |
| Music in `C:\stream-music\` | See `docs/music-starter.md` |

## Step 1 — Start the server

```bash
cd tiktok-live-games
npm install        # first time only
npm start
```

Leave that window open for the whole stream. Closing it kills the overlay.

To check it is alive, open <http://localhost:3000> in a browser. You should see
the dashboard.

## Step 2 — Get your overlay URL

On the dashboard, paste your TikTok username — the part after `@`, no `@` — and
press Generate. Or write it by hand:

```
http://localhost:3000/games/aquarium/index.html?id=YOURNAME&layout=portrait&safe=1&bpm=128
```

`safe=1` is deliberate for a first stream: viewers get their fish, but no comment
text is drawn. See `docs/platform-risk.md` for why that matters until the
wordlist has been built from real data.

## Step 3 — OBS: the overlay

1. **Sources → + → Browser**, name it `Aquarium`.
2. URL: paste the URL from step 2.
3. Width and Height: match your canvas — see the orientation note below.
4. **FPS: 30.**
5. Custom CSS: clear the box completely and put in
   `body { background-color: rgba(0,0,0,0); margin: 0; overflow: hidden; }`
6. Untick **Shutdown source when not visible**.
7. Untick **Refresh browser when scene becomes active**.

Steps 6 and 7 matter: with them ticked, every scene switch wipes the pond and
drops the TikTok connection.

Then **Settings → Advanced → Browser Source Hardware Acceleration: on.** Without
it the overlay renders in software and stutters.

## Step 4 — OBS: the music

1. **Sources → + → VLC Video Source**, name it `Music`.
2. **Playlist → + → Add Folder →** `C:\stream-music\`
3. Tick **Loop playlist** and **Shuffle playlist**.
4. Drag the source to the bottom of the list — it has no picture.
5. In the **Audio Mixer**, pull `Music` down to about **−18 dB**.

If VLC Video Source is missing from the source list, install VLC.

## Step 5 — OBS: connect to TikTok

1. On TikTok (phone or web), go to **Go Live** and copy the **Server URL** and
   **Stream Key**.
2. In OBS: **Settings → Stream → Service: Custom…**
3. Paste the Server URL into Server, and the Stream Key into Stream Key.
4. **Settings → Output → Bitrate: 2500–4000 Kbps**.
5. **Settings → Video → Base and Output resolution:** see below.

Treat the stream key like a password. Anyone with it can broadcast to your
account.

## Orientation — read this before setting resolution

TikTok accepts both, but it is a phone-first platform. A landscape stream shows
on a phone as a narrow strip across the middle with black above and below — for
a scene whose whole purpose is stopping someone mid-scroll, that is the wrong
shape. **Use portrait unless you have a reason not to.**

Three settings have to agree, or you get black bars or a cropped scene:

| | OBS Base/Output | Browser source W×H | Overlay URL |
| --- | --- | --- | --- |
| **Portrait** — for TikTok | 1080 × 1920 | 1080 × 1920 | `&layout=portrait` |
| **Landscape** — PC-style streams | 1920 × 1080 | 1920 × 1080 | *(default)* |

Portrait is not just a resize. The scene re-lays itself out: the water is taller
and narrower, the throne band moves, the fish are scaled down so a leviathan does
not span half the screen, and the cap drops from 120 to 90 because fewer fish fit
side by side before it reads as soup.

## Step 6 — Test before you go live

With the server running and the overlay in OBS, use OBS's **Start Recording**
rather than Start Streaming, and record two minutes. Watch it back:

- Is the pond visible and not black? (Black = the transparent-background setup
  in step 3 went wrong.)
- Is the music audible but under your voice?
- Is there a red banner across the top of the overlay? That is the preflight
  check saying your OBS browser is too old — update OBS.

Only then press **Start Streaming**.

## While you stream

- The first fish appears when the first viewer does anything at all — entering
  the room is enough.
- The connection needs the streamer to be **actually live**. Connecting to an
  offline room fails, and that is expected.
- If the pond empties and stops filling, check the server window for
  `reconnecting`.

## After your first stream

Record it, and build the real wordlist from what people actually typed:

```powershell
$env:DUMP_EVENTS=1; npm start        # run it this way during the stream
```

```bash
node scripts/extract-comments.mjs fixtures/YOURNAME.jsonl --words
```

Then fill in `src/filter/blocklist.js` and drop `safe=1` on the next stream. See
`docs/moderation.md`.
