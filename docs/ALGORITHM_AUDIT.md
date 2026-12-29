# ALGORITHM_AUDIT — every Vinyl algorithm, torn apart against Spotify and rebuilt

> Standing directive: *"tear apart the whole taste mapping, queue, playlist —
> everything, all algorithms systematically — and rebuild them in our app."*
> Companion documents: `ALGORITHM_FLOW.md` (queue continuation deep-dive),
> `TASK35_YUMA_PARITY.md` (Yuma parity), `FEATURE_MAP.md` (feature rows).
> Research basis: Spotify Engineering ("Algotorial" playlists), Spotify
> Research (CoSeRNN 2021, fast/slow interest model 2025), RecSys 2018
> (Million Playlist / APC), Discover Weekly retrospectives, DJ mixing
> literature (equal-power curves, bass swap, phrase alignment).
> YumaPlayer: concepts only (GPLv3, no code copied).

## 0. The Spotify system in one picture

```
 signals ──► candidate retrieval ──► ranking (ensemble) ──► re-ranking ──► surface
  │             (1000s)                (contextual             (flow,         │
  ├ content: audio CNN, NLP tags         weights)              diversity,     │
  ├ collaborative: playlist/session                                  exploration) │
  │   co-occurrence (700M playlists)                                 │          │
  ├ behavioural: plays, saves, skips<30s, repeats                    ▼          │
  └ context: time, device, session        taste profile ◄──── feedback loop ◄───┘
```

Three time scales of intent (Spotify Research 2025): **~1 week fresh ·
~1 month drift · ~6 months stable**. A stream counts at 30 s; earlier skips
cost double.

## 1. Inventory & rebuild ledger

| # | Algorithm (Vinyl) | Spotify equivalent | Was | Rebuilt now | Status |
|---|-------------------|--------------------|-----|-------------|--------|
| A1 | **Taste mapping** `lib/taste.ts` | Taste Profile (fast/slow, completion, skip partition, slots) | single 21 d half-life decay | **three-scale decay blend** (fast HL/3 ≈ 7 d · med HL · slow ×8 ≈ 6 mo, weights .25/.30/.45), monotonic, normalised at age 0 | ✅ rebuilt |
| A2 | **Queue continuation** `lib/continueQueue.ts` + `lib/flow.ts` | Autoplay / session extension (CoSeRNN + CF + re-ranker) | flat artist>album>mood sort | **Flow Engine**: connection classes → ensemble (content flow · learned transitions · taste · novelty) → re-rank (streak cap, cooldown penalty, energy trajectory, 1-in-3 exploration) | ✅ rebuilt (`ALGORITHM_FLOW.md`) |
| A3 | **Playlist / mix generation** `lib/recommend.ts` (diversifyMixTracks) | Algotorial: editors pool → algorithm **selects AND orders for flow** | artist/source caps + anti-clump interleave, but **taste-ranked / banded-random order** | **selection unchanged; final order = `sequenceForFlow`** — greedy walk over the ensemble, hard anti-clump (canonical artist, Topic/vevo variants unified), swap-based `defragmentArtists` fixup, taste-hook opener | ✅ rebuilt |
| A4 | **Crossfade / mixing** `player/audio.ts` + `lib/fadeCurve.ts` | Crossfade 0–12 s; Automix pair mix-points; DJ-Mix equal-power | webaudio decks ramped **linearly** (−3 dB mid-fade on long fades); direct decks already sin/cos | **equal-power sin/cos value curves on BOTH deck paths** (`equalPowerCurve`, power = 1 at every sample, unit-tested), 60 ms skip ramp kept, −14 LUFS leveller kept | ✅ rebuilt |
| A5 | **Mood / context** `moodEngine.ts`, `timebar.ts` | Contextual signals (time of day, activity) | 16 time buckets + learned hour-shape | audited — already Spotify-grade for a local app; flows into A1 (slot affinity) and A2 (mood class) | ✅ intact |
| A6 | **Skip / completion signal** | <30 s skip = double negative; completion = strongest positive | `HistoryEntry.skipped/completed`, completion curve (≥85 % ×1.32, early-skip −1.1) | audited — matches the published rules; now ALSO poisons A2 transitions (edge ×0.1, CF rate ×0.6) | ✅ intact + amplified |
| A7 | **Radio** `lib/radio.ts` | seed-based station (CF + audio) | search-based relatedness to a seed | audited: honest local approximation (no platform CF available client-side); benefits from A2's transition graph when history exists | ⚠️ scoped gap |
| A8 | **Charts / trending** `charts.ts`, `feed.ts` | editorial + trending surfaces | external chart feeds | audited: correct role (editorial ≠ personal) — no change needed | ✅ intact |
| A9 | **Search ranking** `api.ts` | relevance + personalisation | relevance-first | audited; personalisation enters via A1 in suggestions, not raw search (matches Spotify's search/personal split) | ✅ intact |
| A10 | **AutoEQ** `autoeq.ts` | (no public equivalent — Spotify has no per-genre EQ) | genre-keyed EQ presets | already beyond Spotify; untouched | ✅ intact |
| A11 | **Lyrics** `lib/lyrics.ts` | Musixmatch-backed synced lyrics | task-35: TTML walk, rAF smooth, multi-source | already shipped; untouched | ✅ intact |
| A12 | **Home / For You ranking** `recommend.ts`, `feed.ts` | Thompson-sampling bandit + stickiness RL | deterministic ensemble + banded shuffle | selection diversity kept (banded shuffle, artist caps, usedAcrossMixes); ordering now A3's flow walk | ⚠️ bandit = phase 2 |

## 2. The rebuilds in detail

### A1 — Taste mapping: three-scale interest decay
Spotify's production framework separates **stable interest (~6 months),
medium drift (~1 month), fresh intent (~1 week)**. Vinyl's profile now
weights every listen with `0.25·fast + 0.30·med + 0.45·slow` where
`fast = HL/3`, `med = HL` (the user's `tasteHalfLifeDays` knob keeps its
meaning), `slow = HL×8`. Properties (tested): normalised at age 0,
strictly monotonic in age (no blend inversions), a listen from today beats
the same listen from six months ago. Everything downstream (suggestions,
slot affinity, A2's taste term, A3's hook) inherits this automatically.

### A3 — Playlist sequencing: "an order that flows together"
Spotify Engineering, verbatim: *"We then apply an order to the tracks in a
way that flows together, creating an enjoyable listening session."*
Vinyl's mixes previously ended at taste-descending (or banded-random)
order. Now `diversifyMixTracks` finishes with `sequenceForFlow`:
1. **Hook** — open with the taste-strongest track (the personal anchor);
2. **Greedy walk** — append whichever remaining track maximises
   `flowTotal(prev, cand)` (content flow + learned transitions + taste);
3. **Hard anti-clump** — never the same *canonical* artist twice in a row
   while any alternative exists ("The Weeknd - Topic" ≡ "The Weeknd");
4. **`defragmentArtists`** — bidirectional swap fixup for any adjacency
   the pool structurally forced (validated against all four affected edges).
Selection (artist caps, source caps, usedAcrossMixes, banded-shuffle
variety) is untouched — only the hearing order changed.

### A4 — Mixing: true equal-power on every path
For uncorrelated music a linear fade drops **−3 dB at the midpoint**
(both tracks at 0.5 amplitude → combined power 0.5). Spotify's own
crossfade was linear for years; their DJ-Mix engine moved to equal-power.
Vinyl's webaudio decks still used `linearRampToValueAtTime` — fixed:
`equalPowerCurve` schedules sin (fade-in) / cos (fade-out, scaled by the
current gain) via `setValueCurveAtTime`, guaranteeing `sin²+cos² = 1` at
every sample (unit-tested across 64 samples). Direct decks already ran
sin/cos; the 60 ms skip ramp and the −14 LUFS leveller stay.

## 3. Honest gaps (client-only, phase 2)

| Gap | Why not now | Path |
|-----|-------------|------|
| Platform-scale collaborative filtering | no server, no other listeners | local transition graph (done) is the honest substitute |
| Raw-audio CNN embeddings (Echo Nest class) | needs offline analysis pipeline | Web Audio feature extraction on first play (energy/BPM/timbre), cached per track |
| NLP over blogs/playlist titles | needs a crawler | genre taxonomy + playlist-title keywords already approximate it |
| Pair-adaptive Automix mix points (Spotify's per-pair recipe: overlap start, bars, BPM lock) | needs beat grids / onset detection | phase 2: onset-based fade placement on top of A4 |
| Bass swap (pro-DJ low-end handover) | EQ is master-chain, not per-deck | phase 2: per-deck low shelf automation during the fade |
| Thompson-sampling Home bandit | needs long-horizon A/B infra | deterministic ensemble today; bandit weights = later |
| Beat-matched tempo lock | playbackRate warping risks artifacts | deliberately out (quality bar > feature count) |

## 4. Verification

- `tests/taste_model.test.ts` — fast/slow freshness, monotonic decay,
  equal-power math (endpoints, constant power, scale), sequencing
  (anti-clump, determinism, membership, taste hook).
- `tests/flow.test.ts` — 21 Flow Engine cases (sessions, CF, skip poison,
  re-rank rules).
- `tests/queue_continue.test.ts` — original 11 contract tests, unchanged.
- `tests/openmusic-server.test.ts` — mix diversification contract
  (caps, ≥7 artists, **zero back-to-back same-artist**).
- Full suite: **626/626**, tsc clean; e2e battery + matrix via CI.
