# Decoder & resampler — how audio actually gets to the speakers

Batch 5 of the task-35 Yuma parity plan. YumaPlayer (GPLv3, studied for
concepts only) owns its whole decoder stack: native FLAC (`flaccore`),
24-bit packed PCM, Kopus Opus decode, and its own resampler to the device
rate. On the web **the browser is the decoder** — Vinyl instead owns the
four levers where a web app can genuinely win: *selection*, *graph*,
*transitions*, and *prefetch*. This document is the audit of exactly what
happens on each of those paths (`src/player/audio.ts`, `src/lib/api.ts`,
`src/lib/fadeCurve.ts`, `src/player/controller.ts`).

## 1. Who does what

| Stage | Yuma (native) | Vinyl (web) |
|---|---|---|
| Decode | own FLAC/Opus decoders | browser: `HTMLMediaElement` + `canPlayType` gating (flac / webm+opus / mp4+aac / ogg) |
| Resample to device rate | own resampler | browser (we never force `AudioContext.sampleRate`; the context is created at the hardware rate) |
| Format choice | quality tiers | **ours**: `codecRank` = flac 4 > opus/webm 3 > aac 2 > other 1, plus `isLikelyPreviewStream` (reject < 90 % of expected duration, ≥ 90 s tracks) — `tests/stream_format.test.ts` |
| Gain/EQ/levelling | own DSP | **ours**: Web Audio graph (below) |
| Transitions | dual-deck atomic swap | **ours**: dual decks + equal-power value curves |
| Prefetch | N+1 | **ours**: `prefetchNext()` with inflight/buffering guards |

## 2. The graph (WebAudio path)

```
webDeck.source ──▶ deck.gain ─┐
webDeck.source ──▶ deck.gain ─┤ (2 decks, gains start at 0)
                              ▼
                           preamp (GainNode)
                              ▼
        EQ: lowshelf 60 → peaking 230 → 910 → 3600 → highshelf 14000
            (5 biquads, Q 1, gains from EQ_PRESETS / AutoEQ catalog)
                              ▼
                    DynamicsCompressor (safety ceiling)
                              ▼
              loudnessTap (Analyser, fft 1024)  ←── meter taps HERE,
                              ▼                    before leveller/master
                     leveller (GainNode, ±6 dB)
                              ▼
                       master (GainNode, user volume)
                              ▼
             analyser (fft 256) → ctx.destination
```

Integrity rules:
- the chain is built **once**, lazily, on first WebAudio deck use; every
  stage stays connected for the context's lifetime (no per-track rewiring,
  so a track change can never leave a stage bypassed);
- `applyEq()` / `applyNormalize()` / `applyVolume()` re-assert state after
  any rebuild, so user settings survive a context recreation;
- deck→preamp connections are made for **both** web decks at build time;
  a deck that is silent simply sits at gain 0.

## 3. AudioContext lifecycle

- **Lazy create** — no context exists until a track actually needs the
  graph (EQ on, normalise on, or a web-deck track on a CORS-safe source).
  Opening the app costs zero audio resources.
- **Resume on gesture/expectation** — a `statechange` listener resumes the
  context whenever playback is expected (`expectPlaying`) and the state is
  `suspended`/`interrupted` (iOS interruption, tab freeze, autoplay policy).
- **Suspend when idle** — `suspendIdleCtx()` parks the context while a
  *direct* deck is playing bit-perfect: if no EQ/normalise is active and no
  web deck needs DSP, the graph is pure overhead (and on battery).
- **iOS quirk handled** — `createMediaElementSource` on iOS mutes the
  element when the context is closed/backgrounded (the classic "music dies
  until Control Center" bug). iOS therefore prefers `directDecks` whenever
  EQ/Normalise are off, and never closes a live context underneath a
  playing element.

## 4. The deck model

| | webDecks (×2) | directDecks (×2) |
|---|---|---|
| Path | `MediaElementSource → graph → destination` | element → hardware (no graph) |
| DSP | EQ + leveller + user volume apply | bit-perfect when DSP is off |
| Used when | EQ/Normalise desired, CORS-safe | DSP bypassed, iOS, non-CORS (`corsSafe=false` → element volume) |
| Context | required | none (suspends the idle context instead) |

Crossfade and manual-skip ramps act on **deck gains** (`setValueCurveAtTime`
with the 48-point equal-power curves from `fadeCurve.ts`), so handover is
sample-accurate and gapless regardless of which deck type is active.

## 5. Sample-rate handling

- The context is constructed **without** a `sampleRate` option → it runs at
  the device rate; the browser's resampler sits between the decoded stream
  and the graph. We do not double-resample, and we do not fight the OS.
- Value curves (`equalPowerCurve`) are defined in *time*, not frames —
  `setValueCurveAtTime(curve, now, rampSec)` makes them correct at any
  context rate (44.1 k, 48 k, 96 k).
- The **direct deck** is the bit-perfect escape hatch: element → output
  with no WebAudio processing stage of ours in the path (the browser's own
  decode→device conversion remains — that is the platform floor).
- Loudness metering reads time-domain RMS from the tap; nothing in the
  metering path assumes a sample rate (FFT size in frames, thresholds in
  dBFS).

## 6. Loudness leveller (≈ −14 LUFS)

Ported concept from LastWave's LoudnessStage:

- 120 ms meter loop while `normalize` is on; RMS → dBFS → glide gain
  toward **−18 dBFS RMS ≈ −14 LUFS**, `setTargetAtTime(…, 0.3)` for click-
  free moves.
- **Silence guard** (`rms < 1e-4` → hold): never boost a quiet intro or
  noise floor up to target — the drop would slam in.
- **Fast up, slow down** (0.12 / 0.05 per tick): raises quiet tracks
  quickly, ducks loud ones gently.
- **Clamps:** target ∈ [−12, +6] dB (matches LastWave's
  `MAX_MEASURED_BOOST_DB`); `track` mode re-clamps to ≤ 0 dB at every track
  start so a new song never begins louder than unity, `album` mode keeps
  the gain across consecutive tracks sharing an album key.

## 7. Resilience around the stream

- **Range-socket healing** — on a stall with a known position
  (`resumeAt > 0.4 s`), one attempt re-opens an HTTP 206 Range request at
  the resume offset and seeks back; failure emits `stalled-stream` for the
  UI instead of silently freezing.
- **N+1 prefetch** — `controller.prefetchNext()` resolves the *next*
  queue track's stream URL ahead of time, but never when that track is
  already in the inflight resolve set, and never while the current track
  is still buffering (a slow link must not be robbed of bandwidth by its
  own prefetch). Honours `settings.prefetch`.

## 8. Where the levers are tested

| Lever | Spec |
|---|---|
| Codec rank + preview guard | `tests/stream_format.test.ts` (codecRank order, preview duration math, missing-metadata → pass) |
| Equal-power curves | `tests/flow_engine.test.ts` (fadeCurve endpoints/midpoint, monotone swap) |
| Lyrics/TTML clocks | `tests/lyrics-sync.test.ts` |
| End-to-end playback tiers | `tests/full_audit.mjs` (4-tier fallback), `tests/regression_e2e.mjs` |
| Feel (skips, spinner, ramps) | `tests/smoothness_probe.mjs`, `tests/deep_stress.mjs` |

**Bottom line:** the browser owns decode and resample; Vinyl owns choosing
the best stream (lossless-first, opus-first for YT, preview-reject),
building a single unbroken graph, sample-accurate equal-power handovers,
honest loudness levelling, and prefetching the next track — the four places
a web player is actually allowed to outperform a native one.
