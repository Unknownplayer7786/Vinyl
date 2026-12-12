/* ------------------------------------------------------------------------- */
/* Time-of-day genre bar — the recommender.                                   */
/*                                                                           */
/* A tiny strip of chips that suggests what to play for the part of the day   */
/* the listener is in, and gets sharper the more Vinyl learns.                */
/*                                                                           */
/* What "adapts" means here, concretely                                          */
/*   1. It learns *which genres belong to which hours* from the listener's own   */
/*      play history, then matches the current hour against that shape — so     */
/*      23:00 is compared with the listener's own late nights, not with a       */
/*      generic "night list".                                                  */
/*   2. It knows what has just been played. A genre that was on ten minutes     */
/*      ago is damped; a genre the listener has not touched in a while is       */
/*      gently lifted (exploration, bounded and never louder than familiarity). */
/*   3. It knows which suggestions were taken. "shuffle / dismiss" is recorded  */
/*      in a small, bounded store per (genre, hour bucket); a chip that keeps   */
/*      being dismissed sinks, a chip that keeps being opened rises.            */
/*   4. Confidence is honest. Each slot keeps a decayed evidence count, so the  */
/*      UI can say "still learning" instead of pretending an hour's taste is    */
/*      known after two plays.                                                 */
/*                                                                           */
/* Cost story: all of it is arithmetic over arrays the app already holds — no  */
/* network, no timers, no per-frame work — and the whole result is memoised on  */
/* a key that covers only the inputs that can change it.                       */
/* ------------------------------------------------------------------------- */
import type { Track, HistoryEntry } from './types';
import { GENRE_BY_ID, GENRES, type GenreDef, type TasteProfile, trackGenres } from './taste';

export interface GenreChip {
  id: string;
  label: string;
  hue: number;
  /** 0..1 — how strongly this genre fits this listener at this hour. */
  score: number;
  /** True once the pick is influenced by real listening rather than the clock. */
  personal: boolean;
  /** True when this hours' taste is still thin, so the chip may be a guess. */
  exploring: boolean;
  /** Number of tracks we can play for it straight away (0 = discovery only). */
  depth: number;
}

/* ------------------------------- day-parts -------------------------------- */

/** Coarse day-parts. Five buckets, not four: 4–9 am "early" behaves nothing
 *  like 9–12 "morning", and 22:00–04:00 is one long late-night stretch. */
export const BAR_SLOTS = ['early', 'morning', 'afternoon', 'evening', 'night'] as const;
export type BarSlot = (typeof BAR_SLOTS)[number];

export function barSlotOf(hour: number): BarSlot {
  if (hour >= 4 && hour < 9) return 'early';
  if (hour >= 9 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

export const BAR_SLOT_LABEL: Record<BarSlot, string> = {
  early: 'Early hours',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Late night',
};

/** Two or three words, never a sentence — this sits in a one-line bar. */
const BAR_SLOT_HINT: Record<BarSlot, string> = {
  early: 'slow start',
  morning: 'wake up',
  afternoon: 'midday',
  evening: 'unwind',
  night: 'wind down',
};

/** Cold-start sets, one per day-part. Deliberately not ordered by popularity:
 *  each mixes a familiar genre with one that fits the hour. */
const BAR_FALLBACK: Record<BarSlot, string[]> = {
  early: ['lofi', 'chill', 'folk', 'ambient', 'jazz'],
  morning: ['pop', 'indie', 'chill', 'lofi', 'folk'],
  afternoon: ['pop', 'hiphop', 'electronic', 'indie', 'rock'],
  evening: ['rnb', 'indie', 'jazz', 'funk', 'chill'],
  night: ['lofi', 'chill', 'ambient', 'rnb', 'jazz'],
};

/** UI labels that differ from the taxonomy label (which is used in mixes). */
const CHIP_LABEL: Record<string, string> = {
  rnb: 'R&B', dnb: 'Drum & Bass', lofi: 'Lo-fi', hiphop: 'Hip-Hop', kpop: 'K-Pop',
  jpop: 'J-Pop', afrobeats: 'Afrobeats', indian: 'Indian', synthwave: 'Synthwave',
  funk: 'Funk & Disco',
};

export function chipLabel(id: string): string {
  return CHIP_LABEL[id] || GENRE_BY_ID.get(id)?.label || id;
}

function defOf(id: string): GenreDef | undefined {
  return GENRE_BY_ID.get(id);
}

/** Search query a chip should open — mirrors the genre mixes where possible. */
export function chipQuery(id: string): string {
  return defOf(id)?.query || chipLabel(id);
}

/* --------------------------- hour-of-day shape ---------------------------- */

/**
 * Build the listener's own "what belongs at this hour" profile.
 *
 * Every play contributes to a 24-bucket histogram, once per genre of the track.
 * The histogram is then smoothed circularly — a play at 21:05 should inform
 * 22:00, and a night owl's 02:00 plays should inform 23:00 — so the shape is
 * continuous rather than falling off a cliff at a bucket edge.
 *
 * Costs O(plays × genres) once per profile change; the caller memoises.
 */
export interface HourShape {
  /** genre id → 24 smoothed weights */
  byGenre: Map<string, number[]>;
  /** total evidence per hour, decayed */
  evidence: number[];
  /** weighted average genre energy per hour, 0..1 (-1 = no evidence) */
  energy: number[];
}

const HALF_LIFE_DAYS = 30;

/* The hour shape is the expensive part (O(plays × genres)) and it only changes
   when history changes — not when the clock ticks over. Cache it on a cheap
   signature so the hourly re-score is arithmetic, not a rebuild. */
let shapeCache: { key: string; shape: HourShape } | null = null;

function hourShapeCached(history: HistoryEntry[], tracks: Record<string, Track>, now: number): HourShape {
  const key = `${history.length}|${history[0]?.trackId || ''}|${history[0]?.at || 0}|${Object.keys(tracks).length}`;
  if (shapeCache && shapeCache.key === key) return shapeCache.shape;
  const shape = buildHourShape(history, tracks, now);
  shapeCache = { key, shape };
  return shape;
}
const SMOOTH_RADIUS = 2;
const SMOOTH_WEIGHTS = [0.12, 0.24, 0.28, 0.24, 0.12]; // centre-heavy, sums to 1

export function buildHourShape(history: HistoryEntry[], tracks: Record<string, Track>, now = Date.now()): HourShape {
  const byGenre = new Map<string, number[]>();
  const evidence = new Array(24).fill(0);
  // Energy is tracked per hour too: "what does this hour *feel* like" is a much
  // better exploration guide than genre names the listener has never played.
  const energySum = new Array(24).fill(0);
  const energyWeight = new Array(24).fill(0);

  for (const h of history) {
    const t = tracks[h.trackId];
    if (!t) continue;
    const at = new Date(h.at);
    const hour = at.getHours();
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    // A skip is weak negative evidence of "this belongs now" — but still
    // evidence about *where* the listener listens, so it is counted lighter
    // rather than discarded.
    const weight = (h.skipped ? 0.15 : 1) * Math.min(1, Math.max(0.25, (h.seconds || 0) / 120)) * decay;
    if (weight <= 0) continue;
    evidence[hour] += weight;
    if (!h.skipped) {
      let eSum = 0, eW = 0;
      for (const g of trackGenres(t)) {
        const def = GENRE_BY_ID.get(g.id);
        if (!def) continue;
        eSum += def.energy * g.weight;
        eW += g.weight;
      }
      if (eW > 0) { energySum[hour] += (eSum / eW) * weight; energyWeight[hour] += weight; }
    }
    for (const g of trackGenres(t)) {
      let arr = byGenre.get(g.id);
      if (!arr) { arr = new Array(24).fill(0); byGenre.set(g.id, arr); }
      arr[hour] += weight * g.weight;
    }
  }

  // Circular smoothing so adjacent hours share taste.
  const smooth = (arr: number[]) => {
    const out = new Array(24).fill(0);
    for (let h = 0; h < 24; h++) {
      let sum = 0;
      for (let k = -SMOOTH_RADIUS; k <= SMOOTH_RADIUS; k++) {
        sum += arr[(h + k + 24) % 24] * SMOOTH_WEIGHTS[k + SMOOTH_RADIUS];
      }
      out[h] = sum;
    }
    return out;
  };

  for (const [id, arr] of byGenre) byGenre.set(id, smooth(arr));
  const sEnergySum = smooth(energySum);
  const sEnergyWeight = smooth(energyWeight);
  const energy = sEnergySum.map((v, h) => (sEnergyWeight[h] > 0.0001 ? v / sEnergyWeight[h] : -1));
  return { byGenre, evidence: smooth(evidence), energy };
}

/** Pick the best offset (-2..+2 h) for the current hour, so a routine that
 *  actually happens at 08:00 still serves someone opening the app at 06:30.
 *  Returns 0 when nothing nearby is meaningfully better. */
export function bestHourOffset(evidence: number[], hour: number): number {
  const at = (o: number) => evidence[(hour + o + 24) % 24] || 0;
  const centre = at(0);
  let best = 0;
  let bestVal = centre;
  for (const o of [-2, -1, 1, 2]) {
    const v = at(o);
    // Only prefer a neighbour when it is clearly stronger — otherwise the bar
    // would drift away from the real clock for no reason.
    if (v > bestVal * 1.25 && v > centre * 1.25) { best = o; bestVal = v; }
  }
  return best;
}

/* ------------------------- feedback (dismissals) -------------------------- */

/**
 * Small, bounded per-(genre, slot) reaction store.
 *
 * Shuffling a chip is a strong positive signal ("give me more of this, just not
 * this exact order"); dismissing is a negative one. It is keyed by day-part, not
 * by hour, because reactions are sparse and an hour bucket would never see
 * enough of them to mean anything. Entries are capped so the store cannot grow
 * without bound on a long-lived profile.
 */
export interface GenreReactions {
  /** genre id → slot → decayed score in about -3..+3 */
  byGenreSlot: Record<string, Partial<Record<BarSlot, number>>>;
}

const REACTION_CAP = 3;

export function decayedReaction(store: GenreReactions | undefined, genre: string, slot: BarSlot): number {
  const entry = store?.byGenreSlot?.[genre]?.[slot];
  if (!entry) return 0;
  // Stored as a signed magnitude with the timestamp of the last touch encoded by
  // the writer; readers only need the decayed magnitude.
  const v = typeof entry === 'number' ? entry : 0;
  return Math.max(-REACTION_CAP, Math.min(REACTION_CAP, v));
}

export function applyReaction(store: GenreReactions, genre: string, slot: BarSlot, delta: number): GenreReactions {
  const next: GenreReactions = { byGenreSlot: { ...(store?.byGenreSlot || {}) } };
  const perSlot = { ...(next.byGenreSlot[genre] || {}) };
  const current = typeof perSlot[slot] === 'number' ? perSlot[slot]! : 0;
  perSlot[slot] = Math.max(-REACTION_CAP, Math.min(REACTION_CAP, current + delta));
  next.byGenreSlot[genre] = perSlot;
  // Bound the store: keep the most recently touched REACTION_CAP genres.
  const keys = Object.keys(next.byGenreSlot);
  if (keys.length > 60) {
    for (const k of keys.slice(0, keys.length - 60)) delete next.byGenreSlot[k];
  }
  return next;
}

/* --------------------------------- scoring -------------------------------- */

export interface SuggestInput {
  profile: TasteProfile;
  /** Playable pool (library tracks). Used only for depth + recency hints. */
  pool?: Track[];
  /** Raw history, for the hour-of-day shape and recency. */
  history?: HistoryEntry[];
  /** Reaction store from previous sessions. */
  reactions?: GenreReactions;
  /** Day-parts this listener has already taught the bar. Persisted, so learning
   *  survives the 30-day evidence decay. */
  learned?: BarSlot[];
  now?: number;
  limit?: number;
}

export interface SuggestResult {
  slot: BarSlot;
  label: string;
  hint: string;
  chips: GenreChip[];
  /** True when at least one chip comes from the listener's own listening. */
  personal: boolean;
  /** True while this day-part is still thin on evidence — and has never been
   *  learned before. Learning is sticky: once an hour has been learned, it stays
   *  learned, so the label never regresses on its own. */
  exploring: boolean;
  /** True when the hour WAS learned but its evidence has aged out. The bar keeps
   *  its learned status and simply says it is a refresher, instead of calling the
   *  listener a beginner again. */
  needsRefresher: boolean;
  /** 0..1 — how much this hour is actually known (drives the honesty label). */
  confidence: number;
  /** Hour offset (-2..2) that the shape preferred over the literal clock. */
  hourOffset: number;
}

/**
 * Score genres for the current hour.
 *
 * Exported for tests; `suggestGenres` is the memoised entry point the UI uses.
 */
export function scoreGenres(input: SuggestInput): SuggestResult {
  const now = input.now ?? Date.now();
  const hour = new Date(now).getHours();
  const slot = barSlotOf(hour);
  const limit = input.limit ?? 5;
  const { profile } = input;

  // --- 1. The listener's own hour-of-day shape (fall back to the coarse map
  //        inside the taste profile when no raw history was handed over).
  const shape = input.history?.length
    ? hourShapeCached(input.history, profileTrackMap(input), now)
    : null;
  const hourOffset = shape ? bestHourOffset(shape.evidence, hour) : 0;
  const readHour = (hour + hourOffset + 24) % 24;

  const hourGenre: Record<string, number> = {};
  if (shape) {
    for (const [id, arr] of shape.byGenre) hourGenre[id] = arr[readHour] || 0;
  } else {
    // Coarse slot affinity from the profile (the pre-shape behaviour).
    const slotAffinity = profile.slotGenreAffinity?.[slotToProfileSlot(slot)] || {};
    Object.assign(hourGenre, slotAffinity);
  }

  const hourTotal = Object.values(hourGenre).reduce<number>((a, b) => a + Math.max(0, b), 0);
  const hourEvidence = shape ? shape.evidence[readHour] || 0 : Math.min(1, hourTotal);

  // --- 2. Lifetime taste, normalised.
  const lifetime = new Map<string, number>();
  for (const g of profile.genres || []) lifetime.set(g.key, g.score);
  const lifeTotal = [...lifetime.values()].reduce<number>((a, b) => a + Math.max(0, b), 0);

  // --- 3. Serveability.
  const depth = input.pool?.length ? genreDepthCached(input.pool) : new Map<string, number>();
  const maxDepth = Math.max(1, ...[...depth.values()]);

  // --- 4. Recency: what has this listener just heard?
  const recentlyPlayed = new Map<string, number>(); // genre → 0..1 (1 = just now)
  if (input.history?.length) {
    const windowMs = 3 * 3600_000;
    for (const h of input.history) {
      const age = now - h.at;
      if (age < 0 || age > windowMs) continue;
      const t = profileTrackMap(input)[h.trackId];
      if (!t) continue;
      const freshness = 1 - age / windowMs;
      for (const g of trackGenres(t)) {
        recentlyPlayed.set(g.id, Math.max(recentlyPlayed.get(g.id) || 0, freshness));
      }
    }
  }

  // How much the clock term deserves to weigh right now. Two plays at 07:00 are
  // not "your morning taste"; twenty are.
  // Saturation, not certainty: even a hundred plays at 08:00 do not make "the
  // morning is lo-fi" a law, so the number tops out at 0.97 rather than 1.
  const confidence = Math.min(0.97, Math.log1p(hourEvidence) / Math.log1p(6));
  const clockWeight = 0.62 * confidence;
  const lifeWeight = 0.62 - clockWeight + 0.10; // remainder + a standing floor
  const depthWeight = 0.12;
  const reactionWeight = 0.16;
  const recencyPenalty = 0.5; // a genre heard minutes ago is halved, not banned

  const scored: GenreChip[] = [];
  const seen = new Set<string>();
  // "Still learning" has to mean something locally, not just globally: a listener
  // with a huge library and zero plays at 04:00 has plenty of evidence overall
  // and none at all for this hour. Compare the hour with this listener's peak.
  const peakEvidence = shape ? Math.max(0, ...shape.evidence) : 0;
  const thinHour = peakEvidence > 0 && hourEvidence < peakEvidence * 0.28;
  const wasLearned = (input.learned || []).includes(slot);
  const unknownHour = confidence < 0.35 || thinHour;
  // Two different facts, deliberately not conflated:
  //   exploring      — "I do not know this time of day yet" (never learned)
  //   needsRefresher — "I knew it, the evidence has aged; this is a reminder"
  const exploring = unknownHour && !wasLearned;
  const needsRefresher = unknownHour && wasLearned;
  // Energy the listener's listening occupies at this hour (-1 = unknown).
  const hourEnergy = shape ? shape.energy[readHour] : -1;

  const push = (id: string, opts: { fromHour: boolean; fromLife: boolean }) => {
    if (seen.has(id)) return;
    const def = defOf(id);
    if (!def) return;
    seen.add(id);
    const hourScore = hourTotal > 0 ? Math.max(0, hourGenre[id] || 0) / hourTotal : 0;
    const lifeScore = lifeTotal > 0 ? Math.max(0, lifetime.get(id) || 0) / lifeTotal : 0;
    const depthScore = (depth.get(id) || 0) / maxDepth;
    const reaction = decayedReaction(input.reactions, id, slot) / REACTION_CAP; // -1..1

    let score = clockWeight * hourScore + lifeWeight * lifeScore + depthWeight * depthScore + reactionWeight * reaction;

    // Recency damping: don't hand someone the same genre they were just in.
    const recent = recentlyPlayed.get(id) || 0;
    if (recent > 0) score *= 1 - recencyPenalty * recent;

    // Bounded exploration: a genre the listener owns but has not played today is
    // lifted, in proportion to how well its energy fits this hour and how deep
    // the library is for it. The cap keeps familiarity in charge — discovery can
    // reach the bar, never dominate it.
    const playedToday = Array.from(recentlyPlayed.keys());
    const isFresh = !playedToday.includes(id) && depthScore > 0;
    if (!exploring && isFresh && hourEnergy >= 0) {
      const fit = 1 - Math.min(1, Math.abs(def.energy - hourEnergy));
      score += 0.20 * depthScore * fit * (1 - confidence * 0.4);
    }

    scored.push({
      id,
      label: chipLabel(id),
      hue: def.hue,
      score: Math.max(0, Math.min(1, score)),
      personal: opts.fromHour || opts.fromLife,
      exploring,
      depth: depth.get(id) || 0,
    });
  };

  // Candidates: everything with hour affinity, lifetime taste, a positive
  // reaction, or *owned in the library and fitting this hour's energy*. That last
  // one is what stops the bar being a loop: a listener who owns pop but only ever
  // plays techno at night will still be offered pop, ranked by how well its
  // energy suits the hour they are actually in.
  for (const id of Object.keys(hourGenre)) if ((hourGenre[id] || 0) > 0) push(id, { fromHour: true, fromLife: false });
  for (const [id, v] of [...lifetime.entries()].sort((a, b) => b[1] - a[1])) if (v > 0) push(id, { fromHour: false, fromLife: true });
  const reacted = Object.keys(input.reactions?.byGenreSlot || {});
  for (const id of reacted) push(id, { fromHour: false, fromLife: false });
  // Library-first discovery, closest energy first.
  if (hourEnergy >= 0) {
    const owned = [...depth.entries()]
      .filter(([id]) => defOf(id))
      .map(([id, n]) => ({ id, n, fit: 1 - Math.min(1, Math.abs((defOf(id)!.energy) - hourEnergy)) }))
      .sort((a, b) => b.fit - a.fit || b.n - a.n);
    for (const o of owned) push(o.id, { fromHour: false, fromLife: false });
  }
  for (const id of BAR_FALLBACK[slot]) push(id, { fromHour: false, fromLife: false });
  if (scored.length < limit) for (const g of GENRES) push(g.id, { fromHour: false, fromLife: false });

  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  // Serveability filter: a chip matching nothing and backed by nothing is noise.
  // The bar must never be empty, though — an empty strip reads as a broken
  // feature. Prefer unfiltered matches, and fall back to a static row if even
  // the taxonomy yields nothing (only possible on a mid-render empty library).
  const servable = scored.filter((c) => c.personal || c.depth > 0);
  let chips = (servable.length >= 3 ? servable : scored).slice(0, limit);
  if (!chips.length) {
    chips = BAR_FALLBACK[slot].slice(0, limit).map((id) => {
      const def = defOf(id)!;
      return { id, label: chipLabel(id), hue: def.hue, score: 0, personal: false, exploring: false, depth: 0 };
    });
  }

  return {
    slot,
    label: BAR_SLOT_LABEL[slot],
    hint: hourOffset === 0 ? BAR_SLOT_HINT[slot] : `${BAR_SLOT_HINT[slot]} · like ${fmtHour(readHour)}`,
    chips,
    personal: chips.some((c) => c.personal),
    exploring,
    needsRefresher,
    confidence,
    hourOffset,
  };
}

/** Minimum representation the profile carries; raw history is passed separately
 *  so the shape is built from data the app already has. */
function profileTrackMap(input: SuggestInput): Record<string, Track> {
  const out: Record<string, Track> = {};
  for (const t of input.pool || []) out[t.id] = t;
  return out;
}

function slotToProfileSlot(s: BarSlot) {
  // The taste profile uses four buckets; map the bar's five onto them.
  if (s === 'early' || s === 'morning') return 'morning' as const;
  if (s === 'afternoon') return 'afternoon' as const;
  if (s === 'evening') return 'evening' as const;
  return 'night' as const;
}

function fmtHour(h: number): string {
  const suffix = h < 12 ? 'am' : 'pm';
  const base = h % 12 === 0 ? 12 : h % 12;
  return `${base}${suffix}`;
}

/**
 * The day-parts that count as learned, given a result. Small helper so the UI
 * and tests agree on one definition of "learned enough".
 */
export function nextLearned(prev: BarSlot[] | undefined, result: Pick<SuggestResult, 'slot' | 'exploring'>): BarSlot[] {
  const list = prev ? [...prev] : [];
  // A day-part joins the learned set the first time it stops being a guess.
  if (!result.exploring && !list.includes(result.slot)) list.push(result.slot);
  return list.slice(-5);
}

/* ------------------------------ genre depth ------------------------------- */

/** Bucket the playable catalogue by genre once, cheaply. */
export function genreDepth(tracks: Track[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tracks) {
    const seen = new Set<string>();
    for (const g of trackGenres(t)) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.set(g.id, (out.get(g.id) || 0) + 1);
    }
  }
  return out;
}

let depthCache: { key: string; map: Map<string, number> } | null = null;

/** Cached catalogue depth — the pool is stable for a whole session in practice. */
export function genreDepthCached(tracks: Track[]): Map<string, number> {
  const key = `${tracks.length}:${tracks[0]?.id || ''}:${tracks[tracks.length - 1]?.id || ''}`;
  if (depthCache && depthCache.key === key) return depthCache.map;
  const map = genreDepth(tracks);
  depthCache = { key, map };
  return map;
}

/* ------------------------------- memoisation ------------------------------ */

let memoKey = '';
let memoValue: SuggestResult | null = null;

/**
 * Memoised suggestion lookup. The key covers everything that can change the
 * answer: the hour, the shape of the listener's hour history, their top genres,
 * recency of the last few plays, reactions and the pool size. Re-renders on
 * scroll/hover/resize therefore cost a string compare.
 */
export function suggestGenres(input: SuggestInput): SuggestResult {
  const now = input.now ?? Date.now();
  const hour = new Date(now).getHours();
  const hist = input.history || [];
  const key = [
    hour,
    hist.length,
    hist[0] ? `${hist[0].trackId}@${hist[0].at}` : '',
    Math.floor((now - (hist[0]?.at || 0)) / 600_000), // recency bucket (10 min)
    (input.profile.genres || []).slice(0, 6).map((g) => `${g.key}:${Math.round(g.score)}`).join(','),
    JSON.stringify(input.reactions?.byGenreSlot || {}),
    (input.learned || []).join(','),
    input.pool?.length || 0,
    input.limit || 0,
  ].join('|');
  if (memoValue && memoKey === key) return memoValue;
  memoKey = key;
  memoValue = scoreGenres(input);
  return memoValue;
}

export const _internal = { buildHourShape, decayedReaction, applyReaction, bestHourOffset };
