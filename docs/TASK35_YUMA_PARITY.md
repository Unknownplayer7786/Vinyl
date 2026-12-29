# Task 35 — Yuma parity & outperformance pass

Study of **YumaPlayer** (`MuwMx/YumaPlayer`, GPLv3 — studied for concepts only,
no code copied) plus the user's bar: *feels perfect, glassy and premium,
skips/load are butter, lyrics smooth + accurate, Opus for YT Music, decoder/
resampler understanding, best of every free lossless streamer, every tile
state understood, tested for performance — "outperform everything"*.

Local clone for reference: `/home/user/platform-mcp/YumaPlayer`.

## 1. What Yuma does (extracted specs)

### Motion system (YDS) — the "perfect feel"
| Token | Value |
|---|---|
| Press down | **60ms**, `cubic-bezier(0.25, 0.1, 0.25, 1)` → scale **0.96** (switches 0.93) |
| Press release | **spring** damping 0.6, stiffness medium (~300), no ripple (`indication = null`) |
| Press trigger | **immediate on pointer-down**, released on pointer-up / touch-slop |
| Effects | short **120ms**, medium **180ms** |
| Spatial springs | snappy 0.62/700, standard 0.78/380, gentle 0.88/260 |
| Sheet | backdrop scale **0.92** (−0.08), corner **28dp**, scrim **0.5**, no-bouncy/low-stiffness spring — **our sheet already matches these numbers** |
| Animations off | every spec collapses to `snap()` — same as our `data-animations=false` |

### Glass material
- Card radius **18dp**, glass border **0.7dp** as a **vertical gradient stroke:
  white @0.20 (top) → black @0.08 (bottom)** — highlight + chamfer in one edge.
- glassBackground = matte fill @ **0.68–0.80 alpha** over blur; border alpha 0.18–0.22.
- Cover art hairline: **1dp white @ 0.14**.
- Haze = blur overlays (GPU); pseudo-glass fallback layering when blur unavailable.

### Tile / row interaction model
- **Search rows**: click = navigate-or-play (container-transform to detail),
  **long-press = menu + haptic**, `isActive`/`isPlaying` row states, item
  insert/remove animations. Top-result card = big first hit.
- **Home grid tiles**: press-scale on pointer-down; play button = inline state
  change (playing indicator), no navigation.
- No ripple anywhere — press scale + haptics only.

### Audio pipeline
- **Codec rank for YT Music: opus (3) > mp4a/AAC (2) > other (1) > unknown (0)**;
  quality tiers LOW 70k / HIGH 160k / HIGHEST 320k, AUTO = HIGH on metered.
- **Preview guard**: reject formats <90% of expected duration (≥90s tracks).
- **Dual-deck continuous crossfade**: two synchronized decks, atomic role swap,
  zero silence; stall → auto hard-cut; **N+1 prefetch** of upcoming tracks.
- Own decoder/resampler: native FLAC (`flaccore`), 24-bit packed PCM, Kopus
  Opus decode, resample-to-device-rate. **Web analogue**: browser decodes; we
  control *selection* (opus-first, preview guard), *graph* (Web Audio EQ),
  *transitions* (deck volume ramps), *prefetch*.

## 2. Gaps in Vinyl → work plan (batched, each ships green)

| # | Batch | Concrete work |
|---|---|---|
| 1 | **Lyrics smooth + accurate** | (a) rAF-interpolated clock inside LyricsPanel (kills the 250ms stepping of karaoke/line-switch/scroll); (b) memoized line rows so 60fps re-renders cost one line; (c) LRCLIB search-result validation — duration ±3s + title/artist similarity gate, reject wrong-song matches → plain fallback; (d) LRC `[offset:±ms]` applied; (e) artist cleanup (feat/parens) for queries. |
| 2 | **Skip/load butter** | (a) spinner debounce ~300ms (no icon flash on quick skips); (b) artwork crossfade (previous art stays until new decodes); (c) micro volume-ramp on user skip (dual-deck concept via element volume ramps — CORS-safe); (d) global press states: `:active` scale 0.96, 60ms ease-down, springy release, no ripple; (e) verify/complete N+1 prefetch wiring. |
| 3 | **Opus-first YT streams** | codec-rank audioStreams (opus > aac > other) + `canPlayType` gate + preview-duration guard in `api.ts` stream picker; unit-tested selector. |
| 4 | **Glass premium** | gradient hairline borders (white .20 → black .08) on cards/glass surfaces; 18px card radius consistency; cover hairline; motion token pass (120/180ms effects, springy beziers) — guarded by a11y/ui/visual suites. |
| 5 | **Decoder/resampler (web)** | audit `audio.ts` graph: AudioContext lifecycle (resume-on-gesture), EQ chain integrity, sample-rate handling; document what the browser does vs what we control. |
| 6 | **Performance proof** | perf assertions (long-task budget on skip, lyrics scroll FPS), matrix + Lighthouse + MCP stress after each ship. |

Sequencing: **ship the pending WebKit/daily-health fix train first** (matrix →
commit → push → CI → dispatch), then batches 1→6, each with unit+e2e+matrix
gates.

### Implemented (batch status, all in the batch-A commit train)
- **1 lyrics** — rAF display-rate clock + memoized `LineRow` (only the active
  row re-renders per frame); `[offset:±ms]` applied to lines+words; LRCLIB
  search candidates validated (`normalizeLyricQuery` / `lyricCandidateMatches`:
  title + artist-token + ±3s duration, exact title+duration fingerprint
  bypass); unvalidated hits fall through to lyrics.ovh; translate/romaji
  writes are generation-guarded against cross-track races. +7 unit tests.
- **2 skip/load** — `useDelayedFlag(300ms)` spinner debounce on PlayerBar ×2,
  FullPlayer `.fp-play`, VinylTurntable (disc + tonearm follow the delayed
  flag); Artwork preload-then-commit (old art stays until the new image has
  decoded — no blank flash on rapid skips); audio handover = 60ms equal-power
  ramp for manual skips (was a hard cut) with old-deck unload deferred
  `rampSec+100ms`; press-DOWN is now 60ms material ease while release keeps
  the `.28s` spring (asymmetric like Yuma).
- **3 opus** — `codecRank` (flac 4 > opus/webm 3 > aac 2 > other 1) sorts
  Piped/Invidious audioStreams, `isLikelyPreviewStream` drops teaser
  renditions (≥90s tracks, <90% length by size/bandwidth), duration threaded
  from `resolveTrackInternal`. +7 unit tests.
- **4 glass/tiles** — gradient hairline border (`--glass-stroke`: white .20 →
  black .08, light/pure-black variants) on all glass surfaces via border-box
  background layer (keeps radii, no border-image); TrackCard gains the
  **now-playing state** (accent ring + accent title + Pause icon + toggle
  semantics + dynamic aria) matching `.track-row.playing`.
  *Extras completed:* `--r-outer` → **18px** (Yuma card radius, applied
  consistently to card/stat/taste/mood/drop surfaces); **cover hairline**
  (1dp white @ .14 inset ring on card/suggestion/thumb/player/detail art,
  strengthened under `prefers-contrast: more`); **motion token pass** —
  `--dur-fast` .16→**.12s** (Yuma short effect), new `--dur-med` **.18s**
  (Yuma medium), scattered `.15s/.18s/.2s` effect transitions converted to
  tokens, reveal transforms ride `--spring`.
- **5 decoder/resampler** — full audit + write-up in **`docs/DECODER.md`**:
  graph chain (preamp → 5-band EQ → compressor → loudness tap → leveller →
  master → analyser), context lifecycle (lazy create, resume-on-expectation,
  suspend-when-idle, iOS direct-deck workaround), deck model (web vs direct,
  bit-perfect path), sample-rate policy (hardware rate, time-based value
  curves), leveller spec (−18 dBFS RMS ≈ −14 LUFS, silence guard, fast-up/
  slow-down, track/album clamp), Range-socket healing, N+1 prefetch guards.
- **6 probe** — `tests/smoothness_probe.mjs`: lyrics frame p95/long-tasks,
  skip latency, rapid-skip spinner sightings → `SMOOTHNESS_OK`.

### Tile-state map (audited)
| Surface | click | hover | press | current/playing | other |
|---|---|---|---|---|---|
| TrackCard (home/search grids) | plays (current → toggle) | lift −6px, art zoom, `.card-play` reveal (always on touch) | scale .96/60ms | accent ring + Pause icon (NEW) | right-click menu; Enter/Space; prefetch on hover/focus |
| TrackRow (lists/queue) | plays | bg + actions reveal | scale .96 | `.playing` accent bg/title, num→speaker icon | long-press menu (mobile), actions stop-propagation |
| SuggestionCard (search) | opens detail | lift + play reveal | scale .96 | n/a (mixes) | inline play/save actions |
| MoodGrid tiles | plays hero / navigates query | bar + emoji states | scale .96 | n/a | section tiles-only (task 30) |
| `.card-play` FAB | plays current tile | scale 1.09 | — | swaps to Pause | aria-label flips Play/Pause |

### Decoder/resampler (web-applicable conclusions)
Yuma owns its decoder stack (native FLAC, Kopus Opus, 24-bit PCM packing,
device-rate resampler). On the web the browser IS the decoder; Vinyl
controls: **selection** (opus-first + preview guard + lossless-first tiers),
**graph** (Web Audio preamp → EQ → leveller → master → analyser, suspend when
idle, direct decks on iOS to avoid an extra resample stage + battery drain),
**transitions** (dual decks, equal-power ramps), **prefetch** (N+1 via
`prefetchNext`, `settings.prefetch`). Nothing further to port — the parity
levers are all above.

## 3. Standing gates (unchanged)
tsc → vitest → build → e2e battery → full 3-engine matrix → push → CI →
daily-health dispatch → post-push (MCP stress + Lighthouse) → feature list.
