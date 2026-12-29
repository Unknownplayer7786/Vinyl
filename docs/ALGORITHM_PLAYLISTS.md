# ALGORITHM_PLAYLISTS — Spotify's playlist algorithms, torn apart and rebuilt

> Part of the systematic algorithm tear-apart (see `ALGORITHM_FLOW.md`,
> `ALGORITHM_TASTE.md`, `ALGORITHM_MIXING.md`).

## 1. How Spotify treats playlists

| # | Component | What it does |
|---|-----------|--------------|
| P1 | **Playlist as training data** | ~700 M user playlists teach the models that "these songs go together" (co-occurrence CF — see ALGORITHM_FLOW §S1). Playlists are Spotify's richest taste signal, not just containers. |
| P2 | **Automatic Playlist Continuation (APC)** | RecSys'18 challenge format: given part of a playlist, rank follow-ups with composed collaborative filters — track-track, artist-track, album-track, title-word — combined by weighted sum, then heuristics. |
| P3 | **Smart Shuffle** | For playlists **> 15 tracks**, shuffle inserts **1 personalisation pick per 3 playlist tracks**, drawn from the listener's taste space and interleaved so discovery happens *inside* the set. |
| P4 | **Enhance / radio** | Seed-based generation *around* a playlist: same taste space, editor-free. |
| P5 | **Editorial + algorithmic blend** | Playlist surfaces mix human curation (order, narrative) with ML re-ranks; the order a human made is respected, never silently rewritten. |

## 2. Audit + rebuild

| Spotify | Vinyl before | Vinyl now |
|---------|--------------|-----------|
| P1 co-occurrence | none | **REBUILT** in the Flow Engine: item-item transitions from this listener's own sessions (20-min gap, skip poisoning) — `flow.learnTransitions` |
| P2 APC (continuation past the end) | `moodContinuation` v1: flat artist > album > mood sort | **REBUILT**: connection classes + ensemble (flow/CF/taste/novelty) + re-rank pass — `continueQueue` Flow edition; the queue tail *is* our playlist continuation |
| P3 Smart Shuffle | shuffle = pure permutation (`makeShuffleOrder`); playlists played exactly as ordered | **REBUILT**: `src/lib/smartShuffle.ts` — with shuffle ON, playlists ≥ 16 tracks get `floor(n/3)` (cap 12) taste picks **appended behind**; the shuffle order scatters them through the session. Explicit gate, artist diversity among picks, taste-signal required (0 = never picked), pure/deterministic |
| P4 seed-based generation | `extendAutomix` (related tracks on queue end) + mood tail | kept — complements the Flow tail |
| P5 human order respected | queue protocol: prioritised adds land right after current, FIFO cursor, append-behind top-ups (task-30 contract) | **kept untouched** — Smart Shuffle only changes the INITIAL queue of a fresh shuffle-start, never mid-session order; all protocol tests green (queue_continue 11/11, queue_priority) |

## 3. Smart Shuffle details (the rebuild)

```
playTracks(tracks) with shuffle ON and tracks.length ≥ 16
  → smartShufflePicks(playlist, library, taste)
       want = min(12, floor(n / 3))          // Spotify's 1-in-3 ratio
       pool = library − playlist             // no duplicates
       score = scoreTrackForTaste(...)        // 0-signal tracks never picked
       sort by score (stable hash ties)
       artist streak cap = 2 among picks
       explicit = hard gate
  → addToQueue(picks, 'append')              // BEHIND everything (protocol)
  → existing shuffle order covers the whole queue → picks scatter 1-in-3
```

- Small playlists (≤15) stay pure — matches Spotify's threshold exactly.
- Taste-less listeners (no history) get no picks — honest degradation.
- Unit-tested in `tests/smart_shuffle.test.ts` (7 cases).

## 4. Verification

- vitest **624/624** (flow21 + queue_continue 11 + smart_shuffle 7 included)
- tsc clean; core e2e/regression/features suites run green against the
  rebuilt build (see commit log).
