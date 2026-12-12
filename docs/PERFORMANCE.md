# Performance notes

Measurement first: every number below came from a probe in `tests/`, not from a
guess. `tests/interaction_latency.mjs` is the standing regression probe — it
clicks each frequently-used control and reports click → next-paint latency, plus
the perf tier, platform and DOM/CSS size the app settled on.

## What was actually slow

| Symptom | Cause | Fix |
| --- | --- | --- |
| Home took ~2.6 s to appear after a route change (198 ms with animations off) | `.page-slide`/`.page-fade` animated `transform` on the page wrapper, which promotes the whole subtree — the cost scaled with page weight | page transitions are opacity-only; `transform` is banned at that level |
| "Everything feels laggy" on borderline machines, forever | the adaptive perf watchdog sampled every frame and stepped the tier back **up** after 20 s of good frames, re-styling the entire app each time | samples 240 frames per window, retires after three comfortable windows, never climbs back on its own |
| First open of the full player felt stuck (534 ms) | cover palette + dynamic accent extraction (image load, decode, canvas read) ran in the same commit as the sheet mounting | extraction runs on `requestIdleCallback`; the sheet opens in 33–45 ms |
| History page made the whole app heavier (4625 DOM nodes) | 300 rows rendered unwindowed, every row ~20 nodes | 60 rows per page with "load more"; rows get `content-visibility: auto` |
| Idle app kept the GPU busy | three 62vw ambient radial gradients re-blended every frame, forever | the drift plays once on arrival and settles; re-armed on accent/theme/visibility change |

## Budgets

- Latency budget for the probe: average median ≤ 120 ms (`LATENCY_OK`). Current: **63–87 ms**.
- Tap targets: nothing interactive below 26 px (enforced by `tests/deep_stress.mjs`).
- The time-of-day bar adds one flex row: ~34 px tall, fixed chrome + ≤6 nodes per chip, zero mutations while idle, zero requests of its own.

## Mood grid + hour-fit (the "songs for this mood at this time" pass)

| Change | Why | Cost |
| --- | --- | --- |
| `HourShape.byTrack` — 24 smoothed weights per played track | a category queue leads with the songs the listener plays *at this hour*, not just the genre at this hour | one extra 24-float array per played track; built inside the existing cached shape pass |
| Hour-fit lift in `libraryTracksForChip` (taste × (1 + 0.6·fit)) | enough to overtake a close rival, never enough to resurrect a disliked song | arithmetic at click time |
| Primary-category weighting in the shape (1.0 vs 0.45) | a lo-fi track that merely *fits* focus must not make Focus the 7am identity | none |
| `ownership.ts` — one definition of "yours" (played ≥2s / liked / saved / offline / local) shared by bar, grid, Stats | the merged store also holds the feed's catalogue cache; counting it as owned told fresh listeners "9 of yours" about tracks they never chose | one Set build per library change |
| `moodOrder` — pure ordering for the grid (unit-tested) | the grid and the bar read the same shape, so they cannot disagree | memoised on (pool, engaged, history, hour) |

## Category bar (why it stopped feeling generic)

Two bugs, both measured rather than guessed:

| Symptom | Cause | Fix |
| --- | --- | --- |
| A chip played one or two songs, then fell through to a public stream that had nothing to do with the listener | the chip played `library tracks whose title guessed this genre`, and a chip could be offered for a genre the listener owned *nothing* in | a chip only exists when the library has music for it, and it now builds a **queue**: your tracks ranked by taste, then chart/album searches seeded with your own tracks, deduped by artist (cap 3) |
| Clicking a chip froze for a second or more | the queue (and its network top-up) had to finish before playback began | playback starts instantly from the library; the top-up is appended behind the music via `addToQueue` |
| Cold start offered Pop/Rock/Electronic to a jazz-only library | "no music, no chip" was skipped during cold start, and unowned categories got the fallback bonus | the "I own this" rule always wins; the row is padded with best-fit categories only to reach three, and always *after* the owned ones |
| A tag could be stale after a title correction | the category cache was keyed on track id alone | keyed on id + title + artist + album |

Costs: hour shape is cached on a history signature (not rebuilt on the hour tick),
per-track categories are cached, and the whole suggestion is memoised on
hour / history head / top genres / reactions / pool. Latency stayed at
**58–67 ms** average median (budget 120). Play counts are unaffected: the bar
still issues no requests until a chip is tapped.

## Lossless: prove the stream, don't trust the catalogue

Reported symptom: "songs majorly pull JioSaavn even with adaptive off". The FLAC
tier was *enabled*; it was returning URLs that do not play.

| What was assumed | What the wire actually did |
| --- | --- |
| `/stream/:id` returning a url ⇒ the FLAC exists | it returns a url string eagerly; the file 401s (`tracks.monochrome.st`, every Indian-pop request) |
| the search's first match is the recording to use | "Strobe" had 18 matches, all pointing at the 401 host; "Excuses" had 19 and #1 played |
| `format: flac` ⇒ FLAC | the working CDN serves real FLAC bytes with `content-type: audio/mpeg` |
| a song missing from a mirror is a mirror failure | one dead song parked the *working* mirror for 10 minutes |

Now the resolver fetches the first four bytes and believes the magic number
(`fLaC` / `ID3` / `OggS` / `ftyp`), probes candidates four at a time, remembers
the verified recording per track, searches two catalogue views × three query
variants (the bare title and the de-spaced spelling recover songs the combined
query misses), and treats "not in the catalogue" as a fact about the *song* —
never as mirror downtime.

Measured by running the shipped resolver against the live catalogue
(`esbuild` the real module, 14 well-known songs, adaptive OFF):

| | before | after |
| --- | --- | --- |
| verified FLAC | 4/12 (unverified, 12 of them 401'd) | **10/14 verified** |
| avg resolve | 2334 ms | **682 ms** |

The 4 misses are genuinely absent from the catalogue (no candidate at all, or
only an MP3) — they fall back rather than pretending. No Rust was added: the
whole gain came from verifying and ranking in the existing client (~120 lines),
so there is no second toolchain, no binary, no build step to keep working.

## Mood engine (why the grid stopped being "16 genres")

The grid asked a narrow question — which category has the most plays near this
clock time — so a play at 7pm meant "you want jazz" when it actually meant "you
want *unwinding*". `src/lib/moodEngine.ts` learns the mood instead of the label:

| Signal | What it is | Where it comes from |
| --- | --- | --- |
| `intensity` / `valence` | the 2-D mood of a track (sleep .10/.35 … party .95/.85) | its categories, energy-weighted |
| hour mood | weighted mean of the plays in that hour, decayed 30 d, smoothed ±2 h | your history |
| session mood | mean + intensity trend of the last 45 min | the tail of your history |
| activity | how much of your listening happens at this hour, vs your peak hour | your history |
| clock prior | evening = high energy, 3am = low | a fixed curve, used only when no history |

Tiles are 8 mood groups (Workout, Focus, Wind down, Feel-good, Party, Smooth,
Loud, Sleep), each carrying the categories that create it, ranked
`fit × 0.58 + familiarity × 0.42`. Familiarity is **relative** across groups and
distance-weighted by hour, because the first version normalised against a
constant: every tile saturated at 1.0 and all of them claimed "your usual around
now" — the same generic-feeling bug, one layer down.

Measured, same library at two hours (probe, Chromium, frozen clock):

| | 19:20 | 23:10 |
| --- | --- | --- |
| top tile | **Workout · EDM mix** — your usual around now · 8 tracks | **Focus · at night** — your usual around now · 8 tracks |
| 2nd | Party · EDM mix | Wind down — you play this around now too |
| queue | Charlotte de Witte, Peggy Gou, Calvin Harris, Zedd… | Max Richter, Nils Frahm, Nujabes, Jinsang… |

## Refinement pass (accessibility + honesty)

`tests/a11y_audit.mjs` is the standing probe: it walks every route and fails on a
control with no accessible name, an image with no `alt`, an input with no label,
text under 4.5:1 against its *composited* background, a tap target under 26 px,
or anything still looping under `prefers-reduced-motion`. Current: **11/11
routes × {Chromium, Firefox, WebKit}**.

What it caught and what it cost to fix:

| Finding | Reality | Fix |
| --- | --- | --- |
| `--faint` measured **3.95:1** on the panel (used for sidebar sections, hints, counts) | small text, below the 4.5:1 floor | lifted `--faint` `#6f6784` → `#8a82a0` (≈5.4:1); one token, app-wide |
| Time-of-day actions at `opacity .30/.38` | ≈1.6:1 effective — effectively invisible to low-vision users | `.75` at rest, `1` on hover/focus |
| Skeleton shimmer + spinners running under reduced motion | OS setting ignored on 6 surfaces | global `prefers-reduced-motion` block: no looping animations anywhere |
| Info-tip "?" buttons were **13×13 px** | 4 settings tooltips, untappable | 26 px target with a negative margin so the label stays tight |
| Settings inputs (media server, proxies, API URL…) had a visual `<label>` with no `for`/`id` | screen readers announced "text field" | row label is passed down as the control's accessible name; hidden file pickers taken out of the tab order |
| Search box relied on its placeholder | placeholder is not a name | `aria-label` + `role="searchbox"` |

## Rules of thumb that came out of this

1. Never animate `transform` on a container that holds a whole page.
2. Never sample frames continuously to detect slowness; sample on interaction and on a slow cadence, and stop once healthy.
3. Never do image work (decode, canvas, palette) inside the commit that a user's tap is waiting on.
4. Long lists are a whole-app cost, not a page cost — window them.
5. An idle app should be doing nothing: no rAF loops, no infinite background animations, no timers.
