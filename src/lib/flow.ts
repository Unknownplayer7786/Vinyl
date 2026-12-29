import type { Track, HistoryEntry, PlayStat } from './types';
import { GENRE_BY_ID, trackGenres, normalizeText } from './taste';
import { splitArtistCredits } from './saavn';
import { categoriesOf } from './timebar';

/** Canonical artist key from a raw name — "The Weeknd - Topic" ≡ "The Weeknd". */
export function canonKey(name: string): string {
  const primary = splitArtistCredits(name || '')[0];
  return primary || normalizeText(name || '') || 'unknown';
}

/** Canonical artist key for a track. */
export function canonArtist(t: Track): string {
  return canonKey(t.artist || '');
}

/**
 * Flow Engine — the sequencing brain behind queue continuation.
 *
 * A client-honest adaptation of Spotify's recommendation pipeline
 * (full tear-apart in docs/ALGORITHM_FLOW.md):
 *
 *   Spotify                              Vinyl (this module)
 *   ------------------------------------ ------------------------------------
 *   candidate retrieval (1000s)         local library minus the queue
 *   content-based audio embeddings      genre-weighted vectors + curated
 *                                       genre energy (GENRES.energy) + the
 *                                       16 mood buckets — metadata-derived,
 *                                       zero network, zero model weights
 *   collaborative filtering on          item-item transitions learned from
 *   700M user playlists                 THIS listener's own play sessions
 *                                       (session gap = 20 min, Spotify's
 *                                       CoSeRNN definition)
 *   session-level sequence model        recency-weighted session context:
 *   (CoSeRNN context offset)            exponential decay over the recent
 *                                       plays + the live seed(s)
 *   skip < 30s = double negative        early-skip rate penalises both the
 *                                       track and its learned transitions
 *   ranker ensemble + contextual        weighted ensemble in `flowTotal`
 *   reweighting
 *   re-ranker (diversity / flow)        `rerankBatch` — artist-streak cap,
 *                                       repeat cooldown, energy trajectory,
 *                                       exploration slot (1-in-3, the
 *                                       Smart Shuffle ratio)
 *
 * Everything here is pure and deterministic for a given input (wall-clock
 * only enters through an explicit `now`), so the queue it builds is fully
 * unit-testable without a deck.
 */

/** Session boundary — Spotify's CoSeRNN paper splits sessions at 20 min of inactivity. */
export const SESSION_GAP_MS = 20 * 60 * 1000;

/** An early skip costs double (Spotify's 30-second stream rule, scaled to duration). */
export function isEarlySkip(e: HistoryEntry): boolean {
  if (!e.skipped) return false;
  if (e.duration && e.duration > 0) return e.seconds / e.duration < 0.5;
  return e.seconds < 30;
}

export interface Transitions {
  /** from-track id → (to-track id → learned weight). */
  fwd: Map<string, Map<string, number>>;
  /** per-track early-skip ratio in [0,1] — the negative taste signal. */
  skipRate: Map<string, number>;
}

/**
 * Learn the item-item transition graph + skip rates from play history.
 * Pairs are formed only inside a session (≤20 min gap); an early-skipped
 * target contributes 0.1 instead of 1 — the skip poisons the transition
 * exactly the way a <30s skip does in Spotify's ranker.
 */
export function learnTransitions(history: HistoryEntry[]): Transitions {
  const fwd = new Map<string, Map<string, number>>();
  const skips = new Map<string, { early: number; total: number }>();
  if (history.length < 2) {
    for (const e of history) {
      const s = skips.get(e.trackId) || { early: 0, total: 0 };
      s.total += 1;
      if (isEarlySkip(e)) s.early += 1;
      skips.set(e.trackId, s);
    }
    return { fwd, skipRate: skipRates(skips) };
  }
  const sorted = [...history].sort((a, b) => a.at - b.at);
  let prev: HistoryEntry | null = null;
  for (const e of sorted) {
    const s = skips.get(e.trackId) || { early: 0, total: 0 };
    s.total += 1;
    if (isEarlySkip(e)) s.early += 1;
    skips.set(e.trackId, s);
    if (prev && e.at - prev.at <= SESSION_GAP_MS && prev.trackId !== e.trackId) {
      // Only the LAST listen of a track seeds transitions (no double count
      // when a track is looped inside one session).
      const w = isEarlySkip(e) ? 0.1 : 1;
      let row = fwd.get(prev.trackId);
      if (!row) { row = new Map(); fwd.set(prev.trackId, row); }
      row.set(e.trackId, (row.get(e.trackId) || 0) + w);
    }
    prev = e;
  }
  return { fwd, skipRate: skipRates(skips) };
}

function skipRates(skips: Map<string, { early: number; total: number }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, s] of skips) out.set(id, s.total ? s.early / s.total : 0);
  return out;
}

/** The active session: trailing history run with ≤20 min gaps (oldest first). */
export function sessionOf(history: HistoryEntry[]): HistoryEntry[] {
  if (!history.length) return [];
  const sorted = [...history].sort((a, b) => a.at - b.at);
  const out: HistoryEntry[] = [sorted[sorted.length - 1]];
  for (let i = sorted.length - 2; i >= 0; i--) {
    if (sorted[i + 1].at - sorted[i].at > SESSION_GAP_MS) break;
    out.unshift(sorted[i]);
  }
  return out;
}

/** Recency weight for context building — exponential decay, half-life 4 tracks. */
export function sessionWeight(indexFromEnd: number): number {
  return Math.pow(0.5, indexFromEnd / 4);
}

/** Content feature: genre-weighted energy of a track (curated GENRES.energy). Null when no genre hint matches. */
export function energyOf(t: Track): number | null {
  let e = 0;
  let w = 0;
  for (const g of trackGenres(t)) {
    const def = GENRE_BY_ID.get(g.id);
    if (!def) continue;
    e += def.energy * g.weight;
    w += g.weight;
  }
  return w > 0 ? e / w : null;
}

/** Content similarity: cosine over the genre-weight vectors (0..1). */
export function genreSim(a: Track, b: Track): number {
  const va = trackGenres(a);
  const vb = trackGenres(b);
  if (!va.length || !vb.length) return 0;
  const bMap = new Map(vb.map((g) => [g.id, g.weight]));
  let dot = 0;
  let na = 0;
  for (const g of va) {
    na += g.weight * g.weight;
    const bw = bMap.get(g.id);
    if (bw) dot += g.weight * bw;
  }
  let nb = 0;
  for (const g of vb) nb += g.weight * g.weight;
  if (dot <= 0 || na <= 0 || nb <= 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Mood overlap: Jaccard over the 16 time-of-day buckets (0..1). */
export function moodSim(a: Track, b: Track): number {
  const ca = categoriesOf(a);
  const cb = categoriesOf(b);
  if (!ca.length || !cb.length) return 0;
  const setB = new Set(cb);
  let shared = 0;
  for (const c of ca) if (setB.has(c)) shared += 1;
  return shared / (ca.length + cb.length - shared);
}

/** Energy proximity: 1 when identical, falls off linearly over a 0.4 span. */
export function energyProx(a: Track, b: Track): number {
  const ea = energyOf(a);
  const eb = energyOf(b);
  if (ea === null || eb === null) return 0;
  return Math.max(0, 1 - Math.abs(ea - eb) / 0.4);
}

/**
 * The collaborative signal: how often `to` follows `from` in this listener's
 * sessions, damped by the target's skip rate. Log-scaled so one strong habit
 * doesn't drown the rest of the ensemble.
 */
export function cfScore(tr: Transitions, fromId: string | undefined, toId: string, fallbackFrom?: string): number {
  let raw = 0;
  if (fromId) raw = Math.max(raw, tr.fwd.get(fromId)?.get(toId) || 0);
  if (fallbackFrom) raw = Math.max(raw, tr.fwd.get(fallbackFrom)?.get(toId) || 0);
  if (raw <= 0) return 0;
  const skip = tr.skipRate.get(toId) || 0;
  return (Math.log1p(raw) / Math.log1p(4)) * (1 - 0.6 * skip);
}

/* ------------------------------------------------------------------ */
/* Ensemble                                                            */
/* ------------------------------------------------------------------ */

/** Legacy connection score (artist > album > shared mood) — unchanged from v1. */
export function baseConnection(seed: Track, candidate: Track): number {
  if (candidate.id === seed.id) return 0;
  let score = 0;
  if (candidate.artist && candidate.artist === seed.artist) score += 6;
  if (candidate.album && seed.album && candidate.album === seed.album) score += 4;
  const seedCats = categoriesOf(seed);
  if (seedCats.length) {
    const candCats = new Set(categoriesOf(candidate));
    for (const c of seedCats) if (candCats.has(c)) score += 2;
  }
  return score;
}

export interface FlowContext {
  /** learned transitions + skip rates (empty maps when no history) */
  transitions: Transitions;
  /** id of the track actually playing / last played — for CF lookups */
  previousId?: string;
  /** the previous track object — the strongest flow anchor when known */
  previous?: Track;
  /** recency-weighted recent session ids (newest last) for context sim */
  sessionIds: string[];
  /** taste score in [0,1] for the candidate (0 when no profile) */
  taste: (t: Track) => number;
  /** ids played recently — repeat cooldown pool */
  recentIds: Set<string>;
}

/**
 * Ensemble total for one (seed → candidate) pair. Weights are fixed and
 * documented in docs/ALGORITHM_FLOW.md; the legacy base stays dominant so
 * a single-song start still continues with its own kind first.
 */
export function flowTotal(seed: Track, candidate: Track, ctx: FlowContext): number {
  const base = Math.min(1, baseConnection(seed, candidate) / 12);

  // Flow: content similarity to the seed, anchored harder on the real previous track.
  let flow = 0.55 * genreSim(seed, candidate) + 0.25 * moodSim(seed, candidate) + 0.20 * energyProx(seed, candidate);
  if (ctx.previous) {
    const prevSim =
      0.55 * genreSim(ctx.previous, candidate) +
      0.25 * moodSim(ctx.previous, candidate) +
      0.20 * energyProx(ctx.previous, candidate);
    flow = Math.max(flow, prevSim);
  }

  const cf = cfScore(ctx.transitions, ctx.previousId, candidate.id, seed.id);
  const taste = ctx.taste(candidate);

  // Novelty: gently prefer tracks the listener hasn't just consumed.
  const recent = ctx.recentIds.has(candidate.id) ? 0 : 1;

  return 0.30 * base + 0.25 * flow + 0.20 * cf + 0.20 * taste + 0.05 * recent;
}

/* ------------------------------------------------------------------ */
/* Re-rank pass                                                        */
/* ------------------------------------------------------------------ */

export interface RerankInput {
  /** candidates with ensemble totals, strongest first (already sorted) */
  ranked: { track: Track; score: number }[];
  /** how many followers we need */
  limit: number;
  /** seeds whose artist counts toward the streak window */
  seedArtists: string[];
  /** recent play ids for the repeat cooldown */
  recentIds: Set<string>;
  /** taste scorer for the exploration slot (absent = exploration off) */
  taste?: (t: Track) => number;
}

/**
 * Spotify-style re-ranker: turns a flat ranking into a LIST with flow rules.
 *  · artist streak — never 3+ of the same artist in a row (batch only;
 *    user-chosen seeds don't count against it);
 *  · repeat cooldown — tracks played in the recent window drop out unless
 *    the pool would otherwise be empty;
 *  · energy trajectory — soft preference for keeping within ±0.3 of the
 *    previous pick's energy when both are known;
 *  · exploration slot — every 3rd pick (Smart Shuffle's 1-in-3 ratio)
 *    chooses from the taste-strong half instead of the flow-strong head,
 *    so the mix keeps discovering without leaving the vibe.
 * Deterministic: ties fall back to input order (already hash-stable).
 */
export function rerankBatch(input: RerankInput): Track[] {
  const { ranked, limit, seedArtists, recentIds, taste } = input;
  const out: Track[] = [];
  const used = new Set<string>();
  // Canon keys throughout — "X" and "X - Topic" must count as one artist.
  let prevArtist: string | null = seedArtists.length ? canonKey(seedArtists[seedArtists.length - 1]) : null;
  let artistRun = seedArtists.length ? 1 : 0;
  let prevEnergy: number | null = null;

  const pool = ranked.filter((r) => !used.has(r.track.id));
  while (out.length < limit) {
    const idx = pickIndex(pool, out.length, { recentIds, taste, prevEnergy, prevArtist, artistRun, seedArtists });
    if (idx < 0) break;
    const chosen = pool.splice(idx, 1)[0];
    out.push(chosen.track);
    used.add(chosen.track.id);
    const e = energyOf(chosen.track);
    if (e !== null) prevEnergy = e;
    const chosenArtist = canonArtist(chosen.track);
    if (chosenArtist === prevArtist) artistRun += 1;
    else { prevArtist = chosenArtist; artistRun = 1; }
  }
  return out;
}

interface PickCtx {
  recentIds: Set<string>;
  taste?: (t: Track) => number;
  prevEnergy: number | null;
  prevArtist: string | null;
  artistRun: number;
  seedArtists: string[];
}

function pickIndex(pool: { track: Track; score: number }[], position: number, ctx: PickCtx): number {
  if (!pool.length) return -1;
  const streakBlocked = ctx.artistRun >= 2;

  // Repeat cooldown is a PENALTY, not a hard filter: a same-artist mate you
  // heard earlier still fills the tail when it is the strongest kind-match
  // (a class-3 pick sinks only WITHIN its class), while dull re-plays sink
  // below every fresh alternative. Penalty .15 > the max within-class
  // ensemble spread (.09 + energy ≈ .12), so classes never cross.
  const eligible: { i: number; r: { track: Track; score: number }; adj: number }[] = [];
  for (let i = 0; i < pool.length; i++) {
    const r = pool[i];
    if (streakBlocked && r.track.artist && canonArtist(r.track) === ctx.prevArtist) continue;
    const recentPenalty = ctx.recentIds.has(r.track.id) ? 0.15 : 0;
    eligible.push({ i, r, adj: r.score + energyBonus(r.track, ctx.prevEnergy) - recentPenalty });
  }
  const source = eligible.length ? eligible : pool.map((r, i) => ({ i, r, adj: r.score }));

  // Exploration slot: every 3rd pick (positions 2, 5, …) rides the taste half.
  const explore = ctx.taste && position % 3 === 2;
  if (explore) {
    const withTaste = source
      .map((e) => ({ ...e, t: ctx.taste!(e.r.track) }))
      .sort((a, b) => b.t - a.t || b.adj - a.adj);
    const half = Math.max(1, Math.ceil(withTaste.length / 2));
    const wildcards = withTaste.slice(0, half).filter((e) => e.t > 0);
    if (wildcards.length) {
      // Taste decides the wildcard; ensemble score only breaks taste ties.
      const best = wildcards.reduce((a, b) => (b.t > a.t || (b.t === a.t && b.adj > a.adj) ? b : a));
      return best.i;
    }
  }
  const best = source.reduce((a, b) => (b.adj > a.adj ? b : a));
  return best.i;
}

/** Soft energy bonus: keep the trajectory smooth without hard-failing odd picks. */
function energyBonus(t: Track, prevEnergy: number | null): number {
  if (prevEnergy === null) return 0;
  const e = energyOf(t);
  if (e === null) return 0;
  const gap = Math.abs(e - prevEnergy);
  if (gap <= 0.3) return 0.02;
  return -0.03 * Math.min(1, (gap - 0.3) / 0.4);
}

/* ------------------------------------------------------------------ */
/* Context builder                                                     */
/* ------------------------------------------------------------------ */

export interface FlowSignals {
  history?: HistoryEntry[];
  stats?: Record<string, PlayStat>;
  /** recent ids for cooldown (derived from history when absent) */
  recentIds?: Set<string>;
}

/**
 * Sequence a finished selection into a LIST that flows — Spotify's
 * algotorial step ("apply an order to the tracks in a way that flows
 * together, creating an enjoyable listening session", Spotify Engineering).
 *
 * Greedy nearest-neighbour over `flowTotal`: open with the taste-strongest
 * track (the hook), then repeatedly append whichever remaining track flows
 * best from the one before it, with a hard anti-clump (never the same
 * artist twice in a row when any alternative exists) and a light taste
 * nudge so the path stays personal. Deterministic: ties fall to input
 * order. Selection (which tracks are in the pool) is untouched — this only
 * decides the order the listener hears them.
 */
export function sequenceForFlow(pool: Track[], ctx: FlowContext): Track[] {
  if (pool.length <= 2) return pool.slice();
  const remaining = pool.slice();
  const out: Track[] = [];

  // Hook: the most personal track first (ties → input order).
  let startIdx = 0;
  let best = -Infinity;
  for (let i = 0; i < remaining.length; i++) {
    const t = ctx.taste(remaining[i]);
    if (t > best) { best = t; startIdx = i; }
  }
  if (best <= 0) startIdx = 0; // no taste signal → keep the caller's order
  out.push(...remaining.splice(startIdx, 1));

  while (remaining.length) {
    const prev = out[out.length - 1];
    const prevKey = canonArtist(prev);
    // Anti-clump is a HARD skip (canonical — Topic/vevo variants count as
    // the same artist): never follow the same artist while any alternative
    // exists; only if every remainder shares it do we allow the pick.
    let idx = -1;
    let score = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i];
      if (canonArtist(c) === prevKey && remaining.length > 1) continue;
      const s = flowTotal(prev, c, ctx) + 0.1 * ctx.taste(c);
      if (s > score) { score = s; idx = i; }
    }
    if (idx < 0) idx = 0; // structurally forced (all remainder = prev artist)
    out.push(...remaining.splice(idx, 1));
  }
  return defragmentArtists(out);
}

/**
 * Swap-cleanup: if any two neighbours still share an artist (only possible
 * when the pool forced the pick), swap the duplicate with ANY other track
 * whose two edges the swap would clear on both sides. Deterministic —
 * left-to-right scan, first valid partner — and O(n²) per fix (n is a mix,
 * not a catalogue). Repeats until clean or structurally impossible.
 */
function defragmentArtists(list: Track[]): Track[] {
  const a = list.map(canonArtist);
  const canSwap = (i: number, j: number): boolean => {
    if (i === j) return false;
    const vi = a[i];
    const vj = a[j];
    if (vi === vj) return false;
    // i receives vj
    if (i > 0 && i - 1 !== j && a[i - 1] === vj) return false;
    if (i + 1 < a.length && i + 1 !== j && a[i + 1] === vj) return false;
    // j receives vi
    if (j > 0 && j - 1 !== i && a[j - 1] === vi) return false;
    if (j + 1 < a.length && j + 1 !== i && a[j + 1] === vi) return false;
    return true;
  };
  for (let guard = 0; guard < list.length; guard++) {
    let fixed = true;
    for (let i = 1; i < list.length; i++) {
      if (a[i] !== a[i - 1]) continue;
      fixed = false;
      const pairR = i;
      const pairL = i - 1;
      // Two passes: solutions that never touch index 0 first (position 0
      // is the HOOK — the taste-strongest opener), then solutions that may
      // move it. Either slot of the duplicate pair can move — some layouts
      // (e.g. [R, L, L]) are only cleanable by shifting the LEFT twin.
      let done = false;
      for (const allowHook of [false, true]) {
        for (const move of [pairR, pairL]) {
          if (!allowHook && move === 0) continue;
          for (let j = allowHook ? 0 : 1; j < list.length; j++) {
            if (j === move || !canSwap(move, j)) continue;
            const t = list[move]; list[move] = list[j]; list[j] = t;
            const k = a[move]; a[move] = a[j]; a[j] = k;
            done = true;
            break;
          }
          if (done) break;
        }
        if (done) break;
      }
      break; // rescan from the start after any attempt on this pair
    }
    if (fixed) break; // no adjacency left
  }
  return list;
}

/** Build the shared context from history once per batch. */
export function buildFlowContext(
  signals: FlowSignals,
  taste: (t: Track) => number,
  previous?: Track,
): FlowContext {
  const history = signals.history || [];
  const transitions = learnTransitions(history);
  const session = sessionOf(history);
  const sessionIds = session.map((e) => e.trackId);
  const recentIds = signals.recentIds || new Set(sessionIds.slice(-12));
  return { transitions, previousId: previous?.id, previous, sessionIds, taste, recentIds };
}
