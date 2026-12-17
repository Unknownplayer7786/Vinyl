import type { Track } from './types';
import { categoriesOf } from './timebar';

/**
 * Queue continuation — the queue keeps going with the mood being built.
 *
 * User directive (two halves, one scorer):
 *   · starting a specific single song continues with songs of a similar kind;
 *   · adding a song to the queue keeps the OLD protocol (lands right after the
 *     current song, older order untouched) and whatever follows must match the
 *     mood that add is trying to create.
 *
 * Candidates are ranked by how tightly they connect to the seed(s): same
 * artist first (the strongest "same kind"), then same album, then shared mood
 * categories — the 16 time-of-day buckets ARE the mood dimension of this app.
 * Pure and deterministic for a given input, so the queue it builds is
 * unit-testable without an audio deck. The controller decides WHERE the batch
 * lands: always append-only, behind everything already queued.
 */

export interface ContinuationOpts {
  /** candidate pool — usually the whole local library */
  tracks: Track[];
  /** ids already in the queue (plus the seeds) — never repeated */
  exclude: Set<string>;
  /** hard cap on how many followers to return */
  limit: number;
  /** respect the listener's explicit-content setting */
  hideExplicit?: boolean;
}

/** Stable32-bit string hash (djb2) — deterministic tie-breaks, no Math.random. */
function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * How tightly `candidate` connects to `seed`. 0 = not a similar kind
 * (the candidate is skipped entirely rather than padding with noise).
 * Same artist +6 · same album +4 · +2 per shared mood category.
 */
export function continuationScore(seed: Track, candidate: Track): number {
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

/**
 * The followers for a seed set: strongest connection first, ties broken by a
 * stable per-seed hash (same input → same queue; different seeds → variety).
 */
export function moodContinuation(seeds: Track[], opts: ContinuationOpts): Track[] {
  if (!seeds.length || opts.limit <= 0) return [];
  const seedIds = new Set(seeds.map((s) => s.id));
  const seedKey = seeds.map((s) => s.id).join('|');
  const out: { t: Track; score: number }[] = [];
  for (const c of opts.tracks) {
    if (opts.exclude.has(c.id) || seedIds.has(c.id)) continue;
    if (opts.hideExplicit && c.explicit) continue;
    let score = 0;
    for (const s of seeds) {
      const sc = continuationScore(s, c);
      if (sc > score) score = sc;
    }
    if (score > 0) out.push({ t: c, score });
  }
  out.sort((a, b) => b.score - a.score || hash(seedKey + a.t.id) - hash(seedKey + b.t.id));
  return out.slice(0, opts.limit).map((x) => x.t);
}
