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
gates. Tile-state details (home/search click vs play) verified against batch 2
press-state work.

## 3. Standing gates (unchanged)
tsc → vitest → build → e2e battery → full 3-engine matrix → push → CI →
daily-health dispatch → post-push (MCP stress + Lighthouse) → feature list.
