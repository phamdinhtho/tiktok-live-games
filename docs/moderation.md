# Moderation

The overlay puts viewer-authored text on a public broadcast. When something bad
gets through, the strike lands on the **streamer**, not on the viewer who typed
it and not on us. That asymmetry is why filtering is a server concern and not a
view concern.

## Where it runs

```
TikTok → connector → normalizer ──┬─→ checkText(comment)  → null, no event emitted
                                  └─→ cleanName(nickname) → "Khách" on failure
```

`src/filter/` sits inside `src/lib/tiktokEventNormalizer.js`, which is the single
boundary every payload crosses. A blocked comment produces **no Socket.IO event
at all**.

That is deliberate. The alternative — emit with `blocked: true` and let views
decide — needs every current and future overlay to honour the flag correctly.
One that forgets puts the text on stream. Dropping the event makes the safe
behaviour the only behaviour.

## Comments vs nicknames

| | Comment | Nickname |
| --- | --- | --- |
| On failure | dropped entirely | replaced with `"Khách"` |
| Why | transient; costs the viewer a moment | the viewer still belongs in the scene, just anonymously |
| Length | rejected past 120 chars | truncated to 20 chars, not rejected |

A nickname is on screen for as long as the viewer is present, so it is checked
even though a comment is the more obvious surface.

## The matching modes

Read `src/filter/blocklist.js` before adding anything.

**`exact`** — whole words against the normalized `spaced` form, tone marks
stripped. Cannot match inside an unrelated word, but it *does* match every
Vietnamese word that shares its stripped spelling. Only for strings that are not
words at all — `dmm`, `clgt`, `vkl`.

**`exactDiacritic`** — whole words with tone marks intact. **This is the right
home for any real word**, because Vietnamese tone marks carry meaning and
stripping them merges the profanity with its innocent twins.

> **A term must never be in both.** The stripped form is strictly broader, so
> the `exact` copy adds no coverage and only false positives. `"deo"` sat
> alongside `đéo` for exactly this reason and ate eight ordinary comments in one
> stream — see the 2026-08-17 entry below.

**`phrases`** — token sequences with tone marks, for harassment whose individual
words are all innocent.

**`substring`** — anywhere in the `compact` form. Catches padding evasion
(`d.m.m`) but matches across word boundaries. A two-letter term here bans
"admin" for containing "dm". Reserve for long, unambiguous strings.

**`patterns`** — regex against **raw** text, before normalization, because
normalization folds digits into letters and would destroy a phone number before
it could be matched. Order matters; see the comment in the file.

## What normalization defeats

`normalize()` collapses evasion techniques before matching:

| Technique | Example | Becomes |
| --- | --- | --- |
| Diacritics | `Tiếng Việt` | `tieng viet` |
| Leetspeak | `ch4o c4c b4n` | `chao cac ban` |
| Padding | `d.m.m.m` | `dmm` |
| Letter stretching | `hayyyyyy` | `hayy` |
| Zero-width splitting | `h​e​l​l​o` | `hello` |

Note the last one: a zero-width joiner between letters is invisible to the
streamer watching their own chat, so it would otherwise be undetectable in
practice as well as in code.

## The wordlist is empty on purpose

`BLOCKLIST.exact` and `BLOCKLIST.substring` ship empty. A list written at a desk
blocks words nobody types and misses the ones everybody does — and every false
positive is a viewer whose comment silently disappeared, which nobody reports.

Build it from a recording:

```powershell
$env:DUMP_EVENTS=1; npm start        # against a busy Vietnamese stream, 15-30 min
```

```bash
node scripts/extract-comments.mjs fixtures/<room>.jsonl            # by frequency
node scripts/extract-comments.mjs fixtures/<room>.jsonl --words     # normalized words
node scripts/extract-comments.mjs fixtures/<room>.jsonl --blocked   # what already fails
```

Add the **normalized** form to `exact`: `normalize("Đụ")` is `"du"`, so the
entry is `"du"`.

`--blocked` is worth running first — it shows what the structural patterns
already catch, so you do not add wordlist entries for spam that is handled.

## What already works with no wordlist

The structural patterns need no local knowledge and catch what actually gets
streamers in trouble — contact details and off-platform funnels:

| Reason | Catches |
| --- | --- |
| `email` | `abc@example.com` |
| `phone` | Vietnamese mobile numbers, `0912345678` |
| `long_number` | 9+ digit runs — bank accounts |
| `off_platform` | zalo · telegram · tele · wechat · whatsapp · viber · momo |
| `link` | `http://…`, `www.…` |
| `domain` | bare domains — `abc.xyz`, `fb.com/x`, `tainhanh.top` |

`domain` is the one that matters most in practice: most livestream spam omits
the scheme entirely.

## Watching it work

`/api/stats` reports counts by reason:

```json
"filter": {
  "checked": 338,
  "blocked": 5,
  "byReason": { "off_platform": 2, "email": 3 },
  "terms": { "exact": 0, "substring": 0, "patterns": 6 }
}
```

`checked` counts nicknames as well as comments — every event carries a viewer,
so it runs far more often than the chat count.

A `blocked` that stays at zero across a busy stream means the filter is not
reaching anything; a `byReason` dominated by one pattern is a signal to tune
that pattern rather than add words.

## Three layers, not one

The filter is the middle layer. Do not treat it as the whole defence.

1. **TikTok's own keyword filter** — tell the streamer to enable it under
   Settings → Privacy → Comments. It blocks at the source, before anything
   reaches us.
2. **This filter** — server-side, before any client sees the text.
3. **A safe mode in the overlay** — a `?safe=1` URL parameter that renders
   nicknames only, no comment text. Not built yet; it belongs with the first
   overlay that renders comments as a first-class element.

## Emote shortcodes

TikTok's built-in live emotes arrive as bracketed text inside the comment —
`[heart]`, `[laughcry]`, `[thumb]` — not as images. **39% of comments on a
recorded Vietnamese stream contained one.**

`decodeEmotes()` maps the known ones to emoji before anything else sees the
text, which matters twice over: rendering them verbatim puts literal
`[heart][heart][heart]` in a speech bubble on someone's broadcast, and they also
swamp the word-frequency output used to build this wordlist — `heart` was by far
the most common "word" in that room.

The map is partial and taken from observed traffic. Unknown codes are left
alone rather than stripped: creators have their own stickers, and a bracketed
word is not great but is better than silently deleting what someone said.

To extend it, run `--words` over a dump and look for shortcode names sitting
near the top.

## Built from a real room, 2026-08-17

Thirty minutes of a busy Vietnamese gaming stream: **1,306 comments, 2,116
distinct viewers, 346 distinct messages.**

**34% of everything said in that room was a coordinated sexual insult aimed at
the host**, copy-pasted by many accounts:

```
224x  TÈO MẬM PRIME 2019 ĐẦU CU BÚ DÁI 🥶…
129x  TÈO MẬM PRIME 2019 BUCU🥶…
 76x  TÈO MẬM PRIME 2019 ĐẦU CU BÚ DÁI chó🥶…
```

All of it would have gone on screen. This is what the filter is for, and it is
worth knowing that a quiet room and a hostile one are one click apart — the two
rooms recorded before this had 0 offensive comments between them.

### Why this needed a phrase list

Every word in that insult is innocent on its own, and stripping tone marks
destroys the difference completely:

| Offensive | Normalises to | So does |
| --- | --- | --- |
| `dái` | `dai` | `dài` (long) · `dại` (foolish) · `dai` (chewy) |
| `cu` | `cu` | `cụ` (grandfather) · `củ` (root) · `cũ` (old) |
| `bú` | `bu` | `bụ` · `bù` |
| `đầu cu` | `dau cu` | `đầu cũ` · `dấu cũ` |

Blocking any single component would have eaten ordinary chat. So `phrases`
matches whole token sequences with tone marks intact — `đầu cu` fires, and
`đầu cung cấp` does not.

### Validated across five rooms

A wordlist built from one room is a hypothesis. Running it over rooms it was
**not** built from is the test.

| Room | Comments | Distinct | Blocked | Viewers | Names hidden |
| --- | --- | --- | --- | --- | --- |
| 5677hn.madx | 16 | 16 | 0 | 66 | 0 |
| ngoaixitinlamphong68 | 38 | 34 | 0 | 548 | 0 |
| tel.academy | 40 | 34 | 0 | 118 | 0 |
| teomamne | 1,306 | 346 | 485 | 2,116 | 5 |
| theghost.wag | 1,997 | 931 | 5 | 2,951 | 3 |
| **Total** | **3,397** | | **490** | **5,799** | **8** |

**20 distinct comments blocked in total, every one of them correct. Zero false
positives.** Nicknames: 8 of 5,799 replaced, 0.14%, all correct.

`theghost.wag` needed no new terms — its profanity is casual (`đéo`, `vkl`,
`vcl`, `dcm`) and already covered. What it did do is confirm the exclusions
against real sentences, which one room alone could never have:

| Stem, deliberately unblocked | Real comments containing it |
| --- | --- |
| `di` ← đi (go) | *"xem giải đi ae oi"* · *"Di truyền"* (genetics) |
| `lon` ← lon (a tin), lớn (big) | *"lon nào zay??"* · *"a lớn, a nhỏ"* |
| `cu` ← củ (money), cứ, cũ | *"20 củ"* · *"cứ thế thôi"* · *"chg trình cũ"* |
| `cac` ← các (plural marker) | *"Miền nam oc quá các em"* |
| `vl` — mild filler | *"spam nhiều vl"* · *"trẩu vl"* · *"vl thiên tài"* |
| `cut` ← cụt (stumped), not cứt | *"anh dark cụt"* |

Those sentences are now the regression suite. Blocking any of those stems would
have eaten ordinary chat in a room the list was never tuned on.

### The false positive that only a thirteenth room could find — 2026-08-17

Eight more rooms, forty minutes, **2,090 comments and 12,207 viewers**. The list
blocked 18 comments. **Eight of them were a woman asking how to put on a wig.**

```
"Cách đeo tóc có khó không"
"em chưa đeo tóc giả bao giờ mua bên mình có hướng dẫn kh ạ"
"Tóc thật cua chị dài k ạ em đeo toàn bị phồng lắm"
```

`exact` held `"deo"`, for `đéo`. Stripped of tone marks it is also **`đeo`** (to
wear), **`dẻo`** (supple) and **`đèo`** (to carry someone on a bike; a mountain
pass). The same entry held `"dit"` for `địt`, which is equally **`đít`**.

The entries bought nothing. `đéo` and `địt` were **already** in
`exactDiacritic`, so deleting both from `exact` dropped the blocked count from
18 to 8 and did not let a single profanity through — `"địt mẹ mày"` is still
blocked, now by the tone-preserving rule that was always the right home for it.

Three things are worth taking from this:

- **A term in both lists is a bug, not redundancy.** The stripped form can only
  ever be *broader* than the diacritic form, so it contributes nothing but false
  positives. If a word is in `exactDiacritic`, it must not be in `exact`.
- **Twelve rooms of validation missed it**, because no earlier room sold
  anything you wear. A stripped-form collision is invisible until a stream comes
  along whose entire vocabulary sits on top of it — which is the argument for
  `exactDiacritic` being the default home for any real word, rather than a place
  to put the leftovers.
- **Nobody would have reported it.** The seller would have concluded the overlay
  was broken, or worse, that her customers had stopped asking questions.

Two blocks in the surviving eight are judgement calls rather than clear wins:
`vcl` twice, both as ordinary filler (*"vcl ko win kịp"*), and `đít` once in
*"khóc đến đít rồi anh oeiii"*. Both are left blocked; the note is here so the
next person can weigh them rather than rediscover them.

Nicknames over the same eight rooms: **16 of 12,207 replaced**, every one
correct — four phone numbers, one porn domain, and eleven obscene names.

### Result on the teomamne corpus

| | |
| --- | --- |
| Comments blocked | 485 of 1,306 (37%) |
| Distinct comments blocked | **15 of 346 — every one correct** |
| False positives | **0** |
| Nicknames replaced | 5 of 2,116 (0.2%), all correct: one porn link, four obscene names |

The 15 break down as 10 harassment variants, 5 postings of one spammed
11-digit number, and 3 profanity abbreviations.

## What the first recordings showed

Two live streams, 2026-08-17, about three minutes total: **56 comments, 0
blocked.** No false positives on real Vietnamese chat — including messages the
patterns could plausibly have caught, like `1k tung xx nhà ơi` and comments
containing `@mentions`.

No profanity appeared either, so nothing was added to the wordlist. **56
comments is far too small a sample to build one from** — one of the two streams
was an English class where forty people typed variations of the same sentence.
The starter list stands until a longer recording of a busier room exists.

The recordings did prove something else though. `extract-comments.mjs` reported
zero chat events, because it read the comment text from `comment` while v2 sends
`content` — the same field-name bug that had just been fixed in the normalizer,
still present in the tool because the knowledge lived in two places. Both now
call `chatText()`. If you add another consumer of raw chat, call it too.

## Testing

```bash
npm test
```

`tests/filter.test.js` has two suites, and the **false-positive suite matters
more**. A filter that misses a slur is a bad moment. A filter that eats ordinary
comments makes the overlay look dead, and no viewer will tell you their comment
vanished.

Every wordlist addition needs a test in both directions: the thing it blocks,
and a legitimate comment nearby that it must not.
