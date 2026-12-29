# ALGORITHM_MIXING — Spotify's mixing/transition stack, torn apart and rebuilt

> Part of the systematic algorithm tear-apart (see `ALGORITHM_FLOW.md`,
> `ALGORITHM_TASTE.md`, `ALGORITHM_PLAYLISTS.md`).

## 1. How Spotify mixes

| # | Component | What it does |
|---|-----------|--------------|
| M1 | **Crossfade** | User-selectable overlap (off/1–12s) of the outgoing and incoming track. |
| M2 | **Equal-power curves** | Fades follow sin/cos (√-shaped) envelopes, not linear ramps: two uncorrelated sources at half amplitude sum to **−3 dB power** on linear ramps (the audible mid-fade "duck"); sin/cos keeps perceived loudness flat. |
| M3 | **Loudness normalization** | Every track gain-styled to a common loudness target (Spotify: −14 LUFS integrated) so transitions don't jump in level. |
| M4 | **Automix / DJ transitions** | For eligible mixes: transition-point detection (intro/outro structure), phrase-aligned timing, and EQ/bass-swap moves so the handoff sounds curated, not crossfaded. |

## 2. Audit + rebuild (this pass)

| Spotify | Vinyl before | Vinyl now |
|---------|--------------|-----------|
| M2 equal-power | **Direct `<audio>` decks: sin/cos ✓** (40 ms envelope loop). **WebAudio decks: `linearRampToValueAtTime` ✗** — the exact −3 dB dip M2 exists to prevent | **REBUILT**: `equalPowerRise()` / `equalPowerFall()` — 48-point sin/cos curves via `setValueCurveAtTime` on both the incoming and outgoing WebAudio deck gains (`src/player/audio.ts`) |
| M3 loudness | preamp → EQ → **leveller (−14 LUFS)** → master → analyser; iOS direct decks bypass resample | already aligned (kept) |
| M1 crossfade | Automix crossfade duration on both paths; 60 ms micro-ramp for gapless starts | kept; curve shape now correct |
| M4 structure-aware transitions | not feasible client-side without offline audio analysis of files we don't own | **declared out of scope** — closest honest proxy: the Flow Engine's energy trajectory (`energyProx`) keeps *content* continuity smooth even where DSP can't detect phrases |

### Why `setValueCurveAtTime` (not two ramps)

A linear ramp on both decks = `g_out = 1−t`, `g_in = t` → power sum
`(1−t)² + t²` dips to **0.5 (−3 dB) at t = 0.5**. The rebuilt curves use
`cos(πt/2)` and `sin(πt/2)` → `cos² + sin² = 1` at every instant — constant
power, no duck. 48 points over the fade (WebAudio linear-interpolates
between them) keeps CPU negligible; the outgoing curve starts from the
deck's actual current gain (`startVal`) so a mid-fade handoff never jumps.

## 3. Verification

- tsc clean; vitest 624/624 (engine untouched by tests directly — covered
  by playback e2e: features/regression/e2e suites green against the build).
- The direct-deck sin/cos loop is unchanged (was already correct).
- `controller.prev()` (restart at time > 3 s) untouched — standing rule.
