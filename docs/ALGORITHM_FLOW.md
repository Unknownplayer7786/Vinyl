# ALGORITHM_FLOW — Spotify's playlist algorithm, torn apart and rebuilt in Vinyl

> Standing directive (task 38): *"tear apart the Spotify playlist algorithm and
> integrate it — the continuous playlist mix must be the best."*
> This document is the tear-apart, the honest mapping, and the implementation
> record. YumaPlayer was again used for concepts only (GPLv3 — no code copied).

## 1. How Spotify actually sequences a mix

Modern Spotify is a **multi-stage pipeline**, not one algorithm:

```
 candidate retrieval      →   ranking            →   re-ranking         →  surface
 (1000s of tracks)           (ensemble score)       (diversity/flow)      (Autoplay,
                                                                          playlist tail, …)
```

**The signals that feed it:**

| # | Signal | What it is | Source |
|---|--------|-----------|--------|
| S1 | **Collaborative filtering** | Two songs are similar if users put them in the same playlists / same sessions. Trained on ~**700 M user playlists** (selected for "passion and care"). Item-item co-occurrence beats user-user for music. | Platform-wide behaviour logs |
| S2 | **Content-based audio** | CNN/encoder embeddings over raw audio: tempo, key, loudness, timbre, structure — plus NLP tags (mood, genre, activity, context). | Audio files + metadata |
| S3 | **Session sequence model** | **CoSeRNN** (Spotify Research, 2021): sessions are split at **20 min of inactivity**; a context-dependent embedding is built per session from recent consumption + time-of-day + device; fused with a long-term taste vector. Predicts what fits *right now*, not globally. | Listening history |
| S4 | **Skip signal** | A stream counts at **30 s**; skipping before that is worth double negative. Skips and plays are modelled as *separate* partitions (a skip is informative, not just "not a play"). | Implicit feedback |
| S5 | **Ranker ensemble** | Multiple expert rankers (taste similarity, freshness, trending, contextual fit) combined with **contextual reweighting** — the weights change with context. | Cloud model |
| S6 | **Re-ranker** | Reorders the flat top-N into a *list*: diversity, artist spacing, flow continuity — the difference between a set of good tracks and a good *mix*. | Post-model heuristics + model |
| S7 | **Smart Shuffle ratio** | For playlists > 15 tracks, Spotify inserts **1 recommendation for every 3 tracks** — a fixed exploration cadence. | Product rule |
| S8 | **Autoplay** | When a playlist/queue ends, S1–S6 generate the continuation *in the same taste space* — session extension, not a new session. | Product surface |

## 2. Honest mapping: what a client-only app can integrate

Vinyl has no server, no training cluster, no audio-file pipeline. What it DOES
have: a full local play history, a genre taxonomy with curated energy, 16 mood
buckets, an existing taste profile, and deterministic code we can test.
The mapping (implemented in `src/lib/flow.ts` + `src/lib/continueQueue.ts`):

| Spotify | Vinyl implementation | Fidelity |
|---------|---------------------|----------|
| S1 collaborative filtering | **Item-item transitions learned from THIS listener's own history** (`learnTransitions`): adjacent plays inside a 20-min session form edges; early-skip targets weigh 0.1. Their 700 M playlists ≈ our own sessions — the same math, private scale. | Exact structure, local scale |
| S2 content audio features | **Genre-weighted vectors** (`genreSim`, cosine over `trackGenres`) + **curated genre energy** (`GENRES.energy` → `energyOf`) + **mood Jaccard** (`moodSim` over the 16 buckets). Metadata-derived, zero network. | Proxies (documented gap: no raw-audio analysis yet — Web Audio extraction is the declared phase 2) |
| S3 CoSeRNN session model | `sessionOf` (20-min split, exact rule from the paper) + `buildFlowContext`: the active session anchors flow; recency = the session's tail; the **live seeds** (what you just queued) are the strongest context. | Rule-exact, simplified embedding (no RNN — deterministic weighted vectors) |
| S4 skip signal | `isEarlySkip` (duration-scaled 30 s rule) → poisons the transition edge (×0.1) **and** damps the candidate's CF score (`skipRate` × 0.6). The taste profile already consumes `skipped` separately. | Rule-exact |
| S5 ranker ensemble | `flowTotal`: 0.30 legacy connection + 0.25 content flow + 0.20 CF + 0.20 taste + 0.05 novelty — **but** inside a class hierarchy (below). Fixed weights, documented, tunable. | Structural |
| S6 re-ranker | `rerankBatch`: artist-streak cap (never 3 in a row), repeat cooldown (session tracks sink; relax only when the pool is exhausted), energy trajectory (±0.3 soft), **exploration slot every 3rd pick**. | Structural |
| S7 Smart Shuffle | Exploration slot at positions 2, 5, … (1-in-3): the wildcard rides the **taste-strong half** of the pool — discovery without leaving the vibe. Active only with enough history to taste. | Exact ratio |
| S8 Autoplay | `ensureMoodTail` in the controller: whenever the upcoming queue runs thin (single-song start, add, play-next), the Flow Engine tops up the tail — the queue never dies, and the tail lives in the same taste space. | Same product behavior |

### The class hierarchy (our answer to "same kind first")

The standing product contract — *same artist is the strongest "same kind",
then album, then shared mood* — is preserved as **connection classes**:

```
class 3  base ≥ 6   same artist
class 2  base ≥ 4   same album
class 1  base ≥ 1   shared mood bucket
class 0.5           connected ONLY by flow / learned transition / taste
class ∞             dropped — zero connection = noise (no padding)
```

The ensemble orders candidates **within** a class (0.09 × ensemble can never
cross a class gap of 0.41), the re-ranker then enforces flow rules across the
whole list, and the exploration slot may cross classes for discoveries.
Result: the contract holds, the mix is intelligent, v1's "no noise padding"
rule survives.

## 3. What we deliberately did NOT copy

- **Server-side model training** — impossible client-side; we use the exact
  structures (co-occurrence, sessions, ensembles) at local scale.
- **Raw-audio CNN embeddings** — phase 2 (Web Audio analysis on first play,
  cached per track); genre-energy is the honest v1 proxy.
- **Any YumaPlayer code** — GPLv3; concepts only, as always.
- **Dark patterns** — no engagement bait: the cooldown and completion rules
  reward *finishing* tracks, exactly like the skip signal should.

## 4. Verification

- `tests/flow.test.ts` — 21 cases: session split at 20 min, transition
  learning, skip poisoning (edge + rate), content features (cosine, energy,
  Jaccard), CF log-scale + damping, re-ranker rules (streak/cooldown/
  exploration/trajectory), ensemble behaviours (transition-only candidates,
  poison ordering, cooldown sinking, determinism, explicit hard-gate,
  genre-twin admission).
- `tests/queue_continue.test.ts` — the original 11 contract tests pass
  **unchanged** (same ranks, same no-noise rule, same controller wiring).
- Full battery + matrix + CI green on the shipped build (see commit log).

## 5. Tuning knobs

| Knob | Where | Default |
|------|-------|---------|
| Class weights (legacy connection) | `continueQueue.moodContinuation` bucket edges 6/4/1 | contract-fixed |
| Ensemble weights | `flow.flowTotal` | .30 / .25 / .20 / .20 / .05 |
| Session gap | `flow.SESSION_GAP_MS` | 20 min (CoSeRNN) |
| Skip poison | `flow.learnTransitions` | edge ×0.1, CF rate ×0.6 |
| Artist streak | `flow.rerankBatch` | 2 consecutive batch picks |
| Exploration cadence | `flow.pickIndex` | every 3rd (Smart Shuffle) |
| Energy band | `flow.energyBonus` | ±0.3 soft |
| Taste activation | `continueQueue.tasteScorer` | history ≥ 4 |
