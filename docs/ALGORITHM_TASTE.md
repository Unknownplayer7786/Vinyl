# ALGORITHM_TASTE — Spotify's taste mapping, torn apart and audited in Vinyl

> Part of the systematic algorithm tear-apart (with `ALGORITHM_FLOW.md` —
> queue continuation, `ALGORITHM_MIXING.md` — transitions, and
> `ALGORITHM_PLAYLISTS.md` — playlist sequencing).

## 1. How Spotify maps taste

| # | Component | What it does |
|---|-----------|--------------|
| T1 | **Long-term taste vector** | Every play/skip/save/like feeds a decaying profile: recent listens count more (half-life decay), completion ratio matters (≥85% full listens boost hard), and the profile is split per artist / genre / track. |
| T2 | **Skip partition** | Skips are NOT "plays with weight 0" — they are a separate, informative partition. A <30s skip is worth double negative; `skips > plays` on an artist is a strong aversion signal. |
| T3 | **Session context offset (CoSeRNN)** | Taste is never only global: a context vector built from the *current session* (recent consumption, time-of-day, device) offsets the long-term vector. Monday-morning-you ≠ Friday-night-you. |
| T4 | **Circadian slot affinity** | Time-of-day genre affinity (morning coffee vs late-night bass) is learned from when you actually play things. |
| T5 | **Novelty / discovery balance** | A controlled novelty term: known-artist match ≠ the only signal; unseen artists get a discovery-scaled chance (Spotify's exploration budget). |
| T6 | **Playlist co-occurrence** | Taste is also collaborative: what lands in your playlists/other people's similar playlists refines track affinity (covered in ALGORITHM_FLOW as CF). |

## 2. Audit: what Vinyl already has (evidence-backed)

| Spotify | Vinyl | Evidence |
|---------|-------|----------|
| T1 long-term decay | `buildTasteProfile` — `tasteHalfLifeDays` exponential decay, completion curve (`completed ≥ 0.85 → ×1.32`), per artist/genre/track ScoredItems | `src/lib/taste.ts` L272+; vitest taste cases |
| T2 skip partition | skips tracked as their own counter; `skips > plays && skips ≥ 2 → −2.6` in `scoreTrackForTaste`; `HistoryEntry.skipped` separate from `seconds` | `taste.ts` L616+ |
| T3 session context | **rebuilt as the Flow Engine**: `sessionOf` (20-min split) + `flowTotal`'s context anchor drive continuation; `recentIds` repeat-cooldown feeds every ranking | `src/lib/flow.ts`; `tests/flow.test.ts` |
| T4 circadian slot | `slotGenreAffinity` (morning/afternoon/evening/night) + `slotBias` in scoring; the 16 time-of-day mood buckets (`categoriesOf`) | `taste.ts`, `src/lib/timebar.ts` |
| T5 novelty | `profile.novelty` × `discoveryIntensity` for unknown artists; duration sanity (<45s / >720s penalties) | `taste.ts` L646+ |
| T6 co-occurrence | Flow Engine transitions (sessions) + playlist membership signal via `TasteInput.playlists` | `flow.learnTransitions` |

**Verdict: taste mapping is ALIGNED — no rebuild needed.** The one genuine
gap Spotify has that we don't is a *server-side* user-user collaborative
model (millions of listeners); that is structurally impossible client-side
and is honestly replaced by T6-local (own sessions + own playlists).

## 3. What was rebuilt in this pass

- **Nothing in `taste.ts`** — it already implements T1/T2/T4/T5 with the
  right shapes, and its test surface is green (part of 624/624).
- **T3 lives in the Flow Engine** (new): the session model was missing as a
  first-class concept before; it now anchors queue continuation, ranking,
  and cooldowns (`docs/ALGORITHM_FLOW.md`).

## 4. Standing rules this audit confirmed

- Taste **ranks but never connects** (Flow admission gate) — a favourite is
  not automatically "the same kind" as the current seed.
- Explicit content is a **hard gate** at every layer, never a score term.
- Skips remain a partition, never inverted into weak plays.
