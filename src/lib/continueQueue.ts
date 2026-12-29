import type { Track, HistoryEntry, PlayStat, Settings, FollowedArtist, Playlist } from './types';
import {
  baseConnection,
  buildFlowContext,
  flowTotal,
  rerankBatch,
  genreSim,
  moodSim,
  type FlowContext,
} from './flow';
import { buildTasteProfile, scoreTrackForTaste, type TasteProfile } from './taste';
import { songFamilyKey, isDerivativeVersion } from './songFamily';

/**
 * Queue continuation — Flow Engine edition (docs/ALGORITHM_FLOW.md).
 *
 * The user directive still holds, one scorer:
 *   · starting a specific single song continues with songs of a similar kind;
 *   · an add/play-next keeps the OLD queue protocol (lands right after the
 *     current song, older order untouched) and whatever follows matches the
 *     mood that add is trying to create.
 *
 * What changed vs v1 (the "continuous mix" upgrade): candidates now fall
 * into connection classes (same artist → same album → shared mood →
 * flow/transition/taste-only) and a Spotify-shaped ensemble ranks them
 * INSIDE each class —
 *   · content flow (genre cosine + mood Jaccard + energy proximity,
 *     anchored on the actually-previous track)
 *   · collaborative transitions learned from this listener's own sessions
 *     (20-min gap, early skips poison the edge)
 *   · taste affinity (existing taste profile)
 *   · novelty (don't just replay the session)
 * — followed by a re-rank pass: artist-streak cap, repeat cooldown, energy
 * trajectory, and a Smart-Shuffle-style exploration slot every 3rd pick
 * that can cross classes to surface taste-strong discoveries.
 *
 * With no history/profile the ensemble collapses to exactly the v1
 * behaviour (same ranks, same "no connection → no padding" rule), so the
 * original contract tests hold unchanged.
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
  /* ---- Flow signals (all optional — absent = legacy v1 behaviour) ---- */
  /** play history: session context + transition learning + cooldowns */
  history?: HistoryEntry[];
  /** play/skip stats (skip rates already live in history; reserved) */
  stats?: Record<string, PlayStat>;
  /** taste-profile inputs — built only when history justifies it */
  liked?: string[];
  searchHistory?: string[];
  following?: FollowedArtist[];
  playlists?: Playlist[];
  settings?: Pick<Settings, 'tasteHalfLifeDays' | 'discoveryIntensity' | 'personalization'> &
    Partial<Pick<Settings, 'tasteMutes'>>;
  /** fixed clock for deterministic tests (slot bias) */
  now?: number;
}

/** Stable 32-bit string hash (djb2) — deterministic tie-breaks, no Math.random. */
function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * How tightly `candidate` connects to `seed`. 0 = not a similar kind
 * (kept for the v1 contract: candidates with NOTHING connecting them are
 * dropped rather than padding with noise).
 * Same artist +6 · same album +4 · +2 per shared mood category.
 */
export function continuationScore(seed: Track, candidate: Track): number {
  return baseConnection(seed, candidate);
}

/** Taste in [0,1] for the ensemble — 0 when history is too thin to profile. */
function tasteScorer(opts: ContinuationOpts): (t: Track) => number {
  const history = opts.history;
  if (!history || history.length < 4 || !opts.settings) return () => 0;
  // The profile resolves every history entry through the track map — the
  // candidate pool IS the local library, so it carries every played id.
  const trackMap: Record<string, Track> = {};
  for (const t of opts.tracks) trackMap[t.id] = t;
  let profile: TasteProfile;
  try {
    profile = buildTasteProfile(
      {
        tracks: trackMap,
        history,
        liked: opts.liked || [],
        stats: opts.stats || {},
        searchHistory: opts.searchHistory || [],
        following: opts.following,
        playlists: opts.playlists,
        settings: opts.settings,
      },
      opts.now ?? Date.now(),
    );
  } catch {
    return () => 0;
  }
  const recentIds = new Set(history.slice(0, 16).map((e) => e.trackId));
  return (t) => {
    const s = scoreTrackForTaste(t, profile, {
      recentIds,
      hideExplicit: opts.hideExplicit,
      discovery: opts.settings?.discoveryIntensity ?? 0.5,
    });
    return s <= 0 ? 0 : Math.min(1, s / 8);
  };
}

/**
 * The followers for a seed set: ensemble-ranked, then re-ranked into a list
 * that FLOWS (streaks capped, cooldowns honoured, an exploration slot every
 * 3rd pick). Ties break on a stable per-seed hash — same input, same queue.
 */
export function moodContinuation(seeds: Track[], opts: ContinuationOpts): Track[] {
  if (!seeds.length || opts.limit <= 0) return [];
  const seedIds = new Set(seeds.map((s) => s.id));
  const seedKey = seeds.map((s) => s.id).join('|');
  // Compositions already playing: their covers/remixes/karaoke/instrumentals
  // can never follow them (the "eleven Blinding Lights" bug — songFamily.ts).
  const seedFamilies = new Set(seeds.map((s) => songFamilyKey(s)));

  // Previous track = last of the active session (the real "what just played").
  const history = opts.history || [];
  const lastEntry = history.length
    ? history.reduce((a, b) => (b.at > a.at ? b : a))
    : undefined;
  const previous = lastEntry ? opts.tracks.find((t) => t.id === lastEntry.trackId) : undefined;

  const taste = tasteScorer(opts);
  const ctx: FlowContext = buildFlowContext({ history, stats: opts.stats }, taste, previous);

  type Cand = { track: Track; score: number; family: string };
  const ranked: Cand[] = [];
  const rankedDeriv: Cand[] = [];
  for (const c of opts.tracks) {
    if (opts.exclude.has(c.id) || seedIds.has(c.id)) continue;
    if (opts.hideExplicit && c.explicit) continue;
    const family = songFamilyKey(c);
    if (seedFamilies.has(family)) continue; // never follow a song with its own versions
    // Hierarchy first (the standing product contract: same artist is the
    // strongest "same kind", then album, then shared mood) — the ensemble
    // then orders WITHIN a class and the connected-only candidates (pure
    // flow / learned transition / taste) form the class below.
    let base = 0;
    let ensemble = 0;
    for (const s of seeds) {
      base = Math.max(base, baseConnection(s, c));
      ensemble = Math.max(ensemble, flowTotal(s, c, ctx));
    }
    const bucket =
      base >= 6 ? 3 : base >= 4 ? 2 : base >= 1 ? 1 : connected(ctx, seeds, c) ? 0.5 : null;
    if (bucket === null) continue;
    // 0.09× keeps the ensemble strictly inside its class (max shift .09 <
    // the smallest class gap .41).
    const entry: Cand = { track: c, score: bucket + 0.09 * ensemble, family };
    if (isDerivativeVersion(c)) rankedDeriv.push(entry);
    else ranked.push(entry);
  }
  const byScore = (a: Cand, b: Cand) =>
    b.score - a.score || hash(seedKey + a.track.id) - hash(seedKey + b.track.id);
  ranked.sort(byScore);
  rankedDeriv.sort(byScore);
  // ONE recording per composition: the highest-ranked cut of each family
  // stays (max score ⇒ max bucket inside a family, so the class ladder is
  // unaffected), every sibling version falls away. Derivatives only ever
  // fill the tail when no clean recording connects at all.
  const onePerFamily = (list: Cand[]): Cand[] => {
    const seen = new Set<string>();
    return list.filter((e) => (seen.has(e.family) ? false : (seen.add(e.family), true)));
  };
  let finalRanked = onePerFamily(ranked);
  if (!finalRanked.length) finalRanked = onePerFamily(rankedDeriv);
  if (!finalRanked.length) return [];

  const explore = opts.settings && history.length >= 4;
  return rerankBatch({
    ranked: finalRanked.map((e) => ({ track: e.track, score: e.score })),
    limit: opts.limit,
    seedArtists: seeds.map((s) => s.artist).filter((a): a is string => !!a),
    recentIds: ctx.recentIds,
    taste: explore ? taste : undefined,
  });
}

/**
 * The v1 contract gate: a candidate must have a REAL reason to exist —
 * shared identity (artist/album/mood), a content-flow hit, a learned
 * transition, or genuine taste affinity. Zero-everything candidates are
 * dropped instead of padding the tail with noise.
 */
function connected(ctx: FlowContext, seeds: Track[], c: Track): boolean {
  // Admission is SEED-driven — the seeds define the context the user is
  // building right now. The previous track (what played before) only ranks
  // inside the pool; letting it ADMIT candidates leaks the old session's
  // vibe into a fresh start and crowds out the actual kind-mates.
  for (const s of seeds) {
    if (baseConnection(s, c) > 0) return true;
    // Content gate only: genre or mood must actually match. Energy
    // proximity is a flow RANKER (it shapes the trajectory) but never an
    // admission ticket — similar energy alone is not "the same kind".
    const content = 0.55 * genreSim(s, c) + 0.25 * moodSim(s, c);
    if (content > 0.05) return true;
    const row = ctx.transitions.fwd.get(s.id);
    if (row && (row.get(c.id) || 0) > 0) return true;
  }
  // NOTE: taste RANKS but never CONNECTS — a track you happen to love is
  // not "the same kind" as the seed. Admitting taste-only candidates would
  // pad thin starts with favourites, eat the top-up budget, and crowd out
  // the real mood-mates (regression: single-start + add → kind-mate lost).
  return false;
}
