/* ------------------------------------------------------------------------- */
/* Time-of-day category bar — the recommender.                                */
/*                                                                            */
/* A strip of category chips (the same categories the app browses by) for the   */
/* part of the day the listener is in.                                         */
/*                                                                            */
/* What it promises, concretely                                               */
/*   1. Every chip has music behind it. A category is only offered when the    */
/*      library can fill a real queue for it — not one track, not a guess.     */
/*   2. Every chip leads to a *queue*, not a single song: library matches     */
/*      first, then chart/album queries, de-duplicated by artist so twenty    */
/*      weeks of one chart cannot flood it.                                   */
/*   3. It learns which categories belong to which hours from the listener's   */
/*      own plays, smoothed across neighbouring hours, decayed over ~a month,  */
/*      and it says so honestly ("still learning", "picking your routine back  */
/*      up") instead of pretending.                                           */
/*   4. Reactions stick: playing or hiding a chip nudges that category for     */
/*      that time of day, and an undo puts it back exactly as it was.         */
/*                                                                            */
/* Cost: arithmetic over arrays the app already holds (cached hour shape,      */
/* cached per-track categories, memoised result). No network, no timers.      */
/* ------------------------------------------------------------------------- */
import type { Track, HistoryEntry } from './types';
import type { TasteProfile } from './taste';
import {
  CATEGORIES, CATEGORY_BY_ID, categoryEnergy, categoryLabel, categoryQuery,
  isChartish, toCategoryId, trackCategories, type CategoryDef,
} from './categories';

export interface CategoryChip {
  id: string;
  label: string;
  hue: number;
  /** 0..1 — how strongly this category fits this listener at this hour. */
  score: number;
  /** True once the pick is influenced by real listening rather than the clock. */
  personal: boolean;
  /** True when this hour's taste is still thin, so the chip may be a guess. */
  exploring: boolean;
  /** Tracks in the library that can be played for it straight away. */
  depth: number;
  /** Seed search queries used to fill the queue (charts/albums, then the genre). */
  seeds: string[];
}

/* ------------------------------- day-parts -------------------------------- */

/** Day-parts. Five buckets, not four: 4–9 am "early" behaves nothing like
 *  9–12 "morning", and 22:00–04:00 is one long late-night stretch. */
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

/** Cold-start sets, one per day-part, ordered by how well the category's energy
 *  suits the hour. Only used until the listener has played something. */
const BAR_FALLBACK: Record<BarSlot, string[]> = {
  early: ['lofi', 'chill', 'focus', 'jazz', 'classical'],
  morning: ['pop', 'indie', 'chill', 'lofi', 'hiphop'],
  afternoon: ['pop', 'hiphop', 'electronic', 'indie', 'rock'],
  evening: ['rnb', 'indie', 'jazz', 'pop', 'chill'],
  night: ['lofi', 'chill', 'rnb', 'jazz', 'sleep'],
};

export function chipLabel(id: string): string {
  return categoryLabel(id);
}

/** Search query a chip should open on its own (used by the "see all" path). */
export function chipQuery(id: string): string {
  return categoryQuery(id);
}

/* --------------------------- hour-of-day shape ---------------------------- */

/**
 * The listener's own "what belongs at this hour" profile.
 *
 * Every play contributes once per category of the track into a 24-bucket
 * histogram, decayed by age. The histogram is smoothed circularly so a play at
 * 21:05 informs 22:00 and a night owl's 02:00 informs 23:00.
 *
 * Tracks the namer could not place inherit the categories of the plays around
 * them (same hour, nearest in time), so a library of unknown artists still
 * builds a shape instead of going empty.
 */
export interface HourShape {
  /** category id → 24 smoothed weights */
  byGenre: Map<string, number[]>;
  /** track id → 24 smoothed weights: *when* each song is actually played, so a
   *  category queue can lead with the songs that belong to this hour. Only
   *  tracks with history appear; unknown tracks score 0. */
  byTrack: Map<string, number[]>;
  /** total evidence per hour, decayed */
  evidence: number[];
  /** weighted average category energy per hour, 0..1 (-1 = no evidence) */
  energy: number[];
  /** how many plays actually landed in the shape */
  plays: number;
}

const HALF_LIFE_DAYS = 30;
const SMOOTH_RADIUS = 2;
const SMOOTH_WEIGHTS = [0.12, 0.24, 0.28, 0.24, 0.12];

/** Categories for a track, cached: this is called for every play, and the
 *  naming pass is string work over a keyword list. */
const catCache = new Map<string, string[]>();
export function categoriesOf(t: Track): string[] {
  // Keyed on the fields that decide the answer, so a corrected title re-tags.
  const key = `${t.id}|${t.title}|${t.artist}|${t.album || ''}`;
  const hit = catCache.get(key);
  if (hit) return hit;
  const out = trackCategories(t);
  if (catCache.size > 6000) catCache.clear();
  catCache.set(key, out);
  return out;
}

export function buildHourShape(history: HistoryEntry[], tracks: Record<string, Track>, now = Date.now()): HourShape {
  const byGenre = new Map<string, number[]>();
  const byTrack = new Map<string, number[]>();
  const evidence = new Array(24).fill(0);
  const energySum = new Array(24).fill(0);
  const energyWeight = new Array(24).fill(0);
  let plays = 0;

  // Pass 1: placed plays.
  const placed: { hour: number; cats: string[]; weight: number }[] = [];
  for (const h of history) {
    const t = tracks[h.trackId];
    if (!t) continue;
    const hour = new Date(h.at).getHours();
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    // A skip is weak negative evidence of "this belongs now" — but still
    // evidence about *where* the listener listens, so it counts lighter.
    const weight = (h.skipped ? 0.15 : 1) * Math.min(1, Math.max(0.25, (h.seconds || 0) / 120)) * decay;
    if (weight <= 0) continue;
    plays++;
    evidence[hour] += weight;
    let tArr = byTrack.get(t.id);
    if (!tArr) { tArr = new Array(24).fill(0); byTrack.set(t.id, tArr); }
    tArr[hour] += weight;
    const cats = categoriesOf(t);
    if (!h.skipped && cats.length) {
      let eSum = 0;
      for (const id of cats) eSum += categoryEnergy(id);
      energySum[hour] += (eSum / cats.length) * weight;
      energyWeight[hour] += weight;
    }
    if (cats.length) placed.push({ hour, cats, weight });
  }

  // Pass 2: tracks the namer could not place borrow the hour they were played
  // in. Bounded to that hour so an unknown-heavy library cannot invent a shape.
  for (const h of history) {
    const t = tracks[h.trackId];
    if (!t || categoriesOf(t).length) continue;
    const hour = new Date(h.at).getHours();
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    const weight = (h.skipped ? 0.2 : 0.6) * Math.min(1, Math.max(0.25, (h.seconds || 0) / 120)) * decay;
    if (weight <= 0) continue;
    const sameHour = placed.filter((p) => p.hour === hour);
    const source = sameHour.length ? sameHour : placed.filter((p) => Math.abs(p.hour - hour) <= 1);
    if (!source.length) continue;
    evidence[hour] += weight;
    const share = weight / source.length;
    for (const p of source) {
      const id = p.cats[0];
      let arr = byGenre.get(id);
      if (!arr) { arr = new Array(24).fill(0); byGenre.set(id, arr); }
      arr[hour] += share * p.weight * 0.5;
    }
  }

  for (const p of placed) {
    p.cats.forEach((id, i) => {
      let arr = byGenre.get(id);
      if (!arr) { arr = new Array(24).fill(0); byGenre.set(id, arr); }
      arr[p.hour] += p.weight * (i === 0 ? 1 : 0.45);
    });
  }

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
  for (const [id, arr] of byTrack) byTrack.set(id, smooth(arr));
  const sEnergySum = smooth(energySum);
  const sEnergyWeight = smooth(energyWeight);
  const energy = sEnergySum.map((v, h) => (sEnergyWeight[h] > 0.0001 ? v / sEnergyWeight[h] : -1));
  return { byGenre, byTrack, evidence: smooth(evidence), energy, plays };
}

/** The hour shape only changes when history does, not when the clock ticks —
 *  cache it on a cheap signature so the hourly re-score is arithmetic. */
let shapeCache: { key: string; shape: HourShape } | null = null;

export function hourShapeCached(history: HistoryEntry[], tracks: Record<string, Track>, now: number): HourShape {
  const newest = history.reduce((a, h) => Math.max(a, h.at), 0);
  const key = `${history.length}|${newest}|${Object.keys(tracks).length}`;
  if (shapeCache && shapeCache.key === key) return shapeCache.shape;
  const shape = buildHourShape(history, tracks, now);
  shapeCache = { key, shape };
  return shape;
}

/** 0..1 — how strongly this track belongs to `hour`, from the listener's own
 *  history. 0 when the track was never played; 1 at its personal peak hour.
 *  Smoothing is already baked into the shape, so a 9pm song still scores ~0.7
 *  at 10pm rather than falling off a cliff. */
export function trackHourFit(shape: HourShape | null | undefined, trackId: string, hour: number): number {
  const arr = shape?.byTrack.get(trackId);
  if (!arr) return 0;
  let peak = 0;
  for (let h = 0; h < 24; h++) if (arr[h] > peak) peak = arr[h];
  if (peak <= 0) return 0;
  return arr[((hour % 24) + 24) % 24] / peak;
}

/** Pick the best offset (-2..+2 h) for the current hour, so a routine that
 *  actually happens at 08:00 still serves someone opening the app at 06:30. */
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

/* ------------------------- feedback (reactions) --------------------------- */

/**
 * Small, bounded per-(category, day-part) reaction store.
 *
 * Playing a chip is a strong positive signal; hiding one is negative. Keyed by
 * day-part, not hour, because reactions are sparse and an hour bucket would
 * never see enough of them to mean anything. Bounded so it cannot grow forever.
 */
export interface GenreReactions {
  /** category id → slot → score in about -3..+3 */
  byGenreSlot: Record<string, Partial<Record<BarSlot, number>>>;
}

const REACTION_CAP = 3;

export function decayedReaction(store: GenreReactions | undefined, genre: string, slot: BarSlot): number {
  const entry = store?.byGenreSlot?.[genre]?.[slot];
  if (!entry) return 0;
  const v = typeof entry === 'number' ? entry : 0;
  return Math.max(-REACTION_CAP, Math.min(REACTION_CAP, v));
}

export function applyReaction(store: GenreReactions, genre: string, slot: BarSlot, delta: number): GenreReactions {
  const next: GenreReactions = { byGenreSlot: { ...(store?.byGenreSlot || {}) } };
  const perSlot = { ...(next.byGenreSlot[genre] || {}) };
  const current = typeof perSlot[slot] === 'number' ? perSlot[slot]! : 0;
  perSlot[slot] = Math.max(-REACTION_CAP, Math.min(REACTION_CAP, current + delta));
  next.byGenreSlot[genre] = perSlot;
  const keys = Object.keys(next.byGenreSlot);
  if (keys.length > 60) {
    for (const k of keys.slice(0, keys.length - 60)) delete next.byGenreSlot[k];
  }
  return next;
}

/* --------------------------------- scoring -------------------------------- */

export interface SuggestInput {
  profile: TasteProfile;
  /** Playable pool (library tracks) — what a chip can actually play. */
  pool?: Track[];
  /** Ids the listener genuinely engaged with. When given, ONLY these count as
   *  owned — the merged store also holds the feed's catalogue cache, and a
   *  cached chart track the listener never chose must not count as theirs. */
  engaged?: Set<string>;
  /** Raw history, for the hour-of-day shape and recency. */
  history?: HistoryEntry[];
  /** Reaction store from previous sessions. */
  reactions?: GenreReactions;
  /** Day-parts this listener has already taught the bar. */
  learned?: BarSlot[];
  now?: number;
  limit?: number;
}

export interface SuggestResult {
  slot: BarSlot;
  label: string;
  hint: string;
  chips: CategoryChip[];
  personal: boolean;
  exploring: boolean;
  needsRefresher: boolean;
  confidence: number;
  hourOffset: number;
  /** True while the bar is running on the cold-start set (nothing played yet). */
  coldStart: boolean;
}

/** How many library tracks a category needs before it can fill a queue on its
 *  own. Below this the chip is still offered (if the library has *any*) but it
 *  always carries seed queries so it can top the queue up from search. */
export const FILL_TARGET = 6;

export function scoreGenres(input: SuggestInput): SuggestResult {
  const now = input.now ?? Date.now();
  const hour = new Date(now).getHours();
  const slot = barSlotOf(hour);
  const limit = input.limit ?? 6;
  const pool = input.pool || [];

  // --- 1. Which categories can this listener actually play right now?
  const owned = new Map<string, Track[]>();
  const engaged = input.engaged;
  for (const t of pool) {
    if (!t || t.id.startsWith('idb:')) continue; // a missing local file cannot be played back
    if (engaged && !engaged.has(t.id)) continue; // catalogue cache is not ownership
    for (const id of categoriesOf(t)) {
      const list = owned.get(id);
      if (list) list.push(t); else owned.set(id, [t]);
    }
  }

  // --- 2. The listener's own hour shape.
  const shape = input.history?.length
    ? hourShapeCached(input.history, trackMap(pool), now)
    : null;
  const hourOffset = shape ? bestHourOffset(shape.evidence, hour) : 0;
  const readHour = (hour + hourOffset + 24) % 24;

  const hourCat: Record<string, number> = {};
  if (shape) for (const [id, arr] of shape.byGenre) hourCat[id] = arr[readHour] || 0;
  else {
    const slotAffinity = input.profile.slotGenreAffinity?.[slotToProfileSlot(slot)] || {};
    for (const [id, v] of Object.entries(slotAffinity)) {
      const cat = categoryForLegacy(id);
      if (cat) hourCat[cat] = (hourCat[cat] || 0) + v;
    }
  }
  const hourTotal = Object.values(hourCat).reduce<number>((a, b) => a + Math.max(0, b), 0);
  const hourEvidence = shape ? shape.evidence[readHour] || 0 : Math.min(1, hourTotal);
  const hourEnergy = shape ? shape.energy[readHour] : -1;

  // --- 3. Lifetime taste, mapped onto categories.
  const lifetime = new Map<string, number>();
  for (const g of input.profile.genres || []) {
    const cat = categoryForLegacy(g.key);
    if (cat) lifetime.set(cat, (lifetime.get(cat) || 0) + Math.max(0, g.score));
  }
  const lifeTotal = [...lifetime.values()].reduce<number>((a, b) => a + b, 0);

  // --- 4. Recency: what has this listener just heard?
  const recentCats = new Map<string, number>();
  if (input.history?.length) {
    const windowMs = 3 * 3600_000;
    const byId = trackMap(pool);
    for (const h of input.history) {
      const age = now - h.at;
      if (age < 0 || age > windowMs) continue;
      const t = byId[h.trackId];
      if (!t) continue;
      const freshness = 1 - age / windowMs;
      for (const id of categoriesOf(t)) recentCats.set(id, Math.max(recentCats.get(id) || 0, freshness));
    }
  }

  // --- 5. Honesty about how well this hour is known.
  const confidence = Math.min(0.97, Math.log1p(hourEvidence) / Math.log1p(6));
  const peakEvidence = shape ? Math.max(0, ...shape.evidence) : 0;
  const thinHour = peakEvidence > 0 && hourEvidence < peakEvidence * 0.28;
  const wasLearned = (input.learned || []).includes(slot);
  const unknownHour = confidence < 0.35 || thinHour;
  const exploring = unknownHour && !wasLearned;
  const needsRefresher = unknownHour && wasLearned;
  const coldStart = !shape || shape.plays === 0;

  const clockWeight = 0.62 * confidence;
  const lifeWeight = 0.62 - clockWeight + 0.10;
  const depthWeight = 0.10;
  const reactionWeight = 0.16;

  // --- 6. Score every category that has music behind it.
  //
  // The rule that stops "generic": a category with no music behind it is never
  // offered while the listener owns *anything*. The fallback set is only for a
  // library that is genuinely empty, and there the chip opens a search.
  const ownsAnything = owned.size > 0;
  const chips: CategoryChip[] = [];
  // A bar of one chip is not a choice. Owned categories always come first; when
  // the library only covers a few of them, the row is filled out with the
  // categories that best suit this hour (clearly marked, and they lead to a
  // search rather than pretending to be the listener's own).
  const bestFit = [...CATEGORIES].sort((a, b) => fitOf(b, hourEnergy, slot) - fitOf(a, hourEnergy, slot));
  const eligible = CATEGORIES.filter((c) => (owned.get(c.id) || []).length > 0);
  for (const c of bestFit) {
    if (eligible.length >= 3) break;
    if (!eligible.includes(c)) eligible.push(c);
  }
  for (const cat of eligible) {
    const tracks = owned.get(cat.id) || [];
    const depth = tracks.length;
    if (!depth && ownsAnything && chips.length >= 3) continue;

    const hourScore = hourTotal > 0 ? Math.max(0, hourCat[cat.id] || 0) / hourTotal : 0;
    const lifeScore = lifeTotal > 0 ? Math.max(0, lifetime.get(cat.id) || 0) / lifeTotal : 0;
    const depthScore = Math.min(1, depth / FILL_TARGET);
    const reaction = decayedReaction(input.reactions, cat.id, slot) / REACTION_CAP;

    let score = clockWeight * hourScore + lifeWeight * lifeScore + depthWeight * depthScore + reactionWeight * reaction;

    // Recency damping: don't hand someone the same thing they were just in.
    const recent = recentCats.get(cat.id) || 0;
    if (recent > 0) score *= 1 - 0.5 * recent;

    // Bounded exploration: a category the listener owns but has not played today
    // is lifted in proportion to how well its energy fits this hour. The cap
    // keeps familiarity in charge — discovery can reach the bar, never dominate.
    if (!exploring && recent === 0 && depthScore > 0 && hourEnergy >= 0) {
      const fit = 1 - Math.min(1, Math.abs(cat.energy - hourEnergy));
      score += 0.20 * depthScore * fit * (1 - confidence * 0.4);
    }
    // Cold start with an empty library: order by how well the category suits
    // the hour, not by luck.
    if (!ownsAnything) {
      const target = hourEnergy >= 0 ? hourEnergy : fallbackEnergy(slot);
      const fit = 1 - Math.min(1, Math.abs(cat.energy - target));
      score += 0.5 * fit + (BAR_FALLBACK[slot].includes(cat.id) ? 0.35 : 0);
    }

    chips.push({
      id: cat.id,
      label: cat.label,
      hue: cat.hue,
      score: Math.max(0, Math.min(1, score)),
      personal: hourScore > 0 || lifeScore > 0,
      exploring,
      depth,
      seeds: chipSeeds(cat, tracks),
    });
  }

  chips.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  let chosen = chips.slice(0, limit);
  if (!chosen.length) {
    // Nothing at all (empty library): cold-start labels with no depth.
    chosen = BAR_FALLBACK[slot].slice(0, limit).map((id) => {
      const def = CATEGORY_BY_ID.get(id)!;
      return {
        id, label: def.label, hue: hueOf(id), score: 0, personal: false,
        exploring: false, depth: 0, seeds: [def.query],
      };
    });
  }

  return {
    slot,
    label: BAR_SLOT_LABEL[slot],
    hint: hourOffset === 0 ? BAR_SLOT_HINT[slot] : `${BAR_SLOT_HINT[slot]} · like ${fmtHour(readHour)}`,
    chips: chosen,
    personal: chosen.some((c) => c.personal),
    exploring,
    needsRefresher,
    confidence,
    hourOffset,
    coldStart,
  };
}

/** Seed queries for a chip: up to three chart/album searches built from the
 *  listener's own tracks in that category, then the genre query. Chartish
 *  tracks come first because they return a whole queue, not one song. */
export function chipSeeds(cat: CategoryDef, tracks: Track[]): string[] {
  const out: string[] = [];
  const add = (q: string) => {
    const k = q.toLowerCase();
    if (q && !out.some((x) => x.toLowerCase() === k)) out.push(q);
  };
  const chartish = tracks.filter(isChartish).slice(0, 2);
  const others = tracks.filter((t) => !isChartish(t)).slice(0, 2);
  for (const t of [...chartish, ...others]) {
    if (out.length >= 3) break;
    add(`${t.title} ${t.artist}`.trim());
  }
  add(cat.query);
  return out.slice(0, 4);
}

function hueOf(id: string): number {
  return CATEGORY_BY_ID.get(id)?.hue ?? 260;
}

/** How well a category suits an hour: energy distance, plus a small bias toward
 *  the set this day-part usually reaches for. */
function fitOf(cat: CategoryDef, hourEnergy: number, slot: BarSlot): number {
  const target = hourEnergy >= 0 ? hourEnergy : fallbackEnergy(slot);
  return (1 - Math.min(1, Math.abs(cat.energy - target))) + (BAR_FALLBACK[slot].includes(cat.id) ? 0.15 : 0);
}

function fallbackEnergy(slot: BarSlot): number {
  return { early: 0.25, morning: 0.55, afternoon: 0.7, evening: 0.5, night: 0.2 }[slot];
}

/** Legacy genre ids (the old 34-name taxonomy) folded onto the 16 categories. */
function categoryForLegacy(id: string): string | null {
  return toCategoryId(id);
}

function trackMap(pool: Track[]): Record<string, Track> {
  const out: Record<string, Track> = {};
  for (const t of pool) out[t.id] = t;
  return out;
}

function slotToProfileSlot(s: BarSlot) {
  if (s === 'early' || s === 'morning') return 'morning' as const;
  if (s === 'afternoon') return 'afternoon' as const;
  if (s === 'evening') return 'evening' as const;
  return 'night' as const;
}

export function fmtHour(h: number): string {
  const suffix = h < 12 ? 'am' : 'pm';
  const base = h % 12 === 0 ? 12 : h % 12;
  return `${base}${suffix}`;
}

/** The day-parts that count as learned, given a result. */
export function nextLearned(prev: BarSlot[] | undefined, result: Pick<SuggestResult, 'slot' | 'exploring'>): BarSlot[] {
  const list = prev ? [...prev] : [];
  if (!result.exploring && !list.includes(result.slot)) list.push(result.slot);
  return list.slice(-5);
}

/* ------------------------- the "which, when" view ------------------------- */

export interface CategoryWhenRow {
  id: string;
  label: string;
  hue: number;
  depth: number;
  /** 24 decayed weights — the listener's own shape for this category. */
  byHour: number[];
  /** Hour of day (0–23) where this category peaks, -1 if never played. */
  peakHour: number;
  /** Share of all plays that landed in the peak day-part, 0..1. */
  share: number;
  /** Day-parts it actually shows up in, strongest first. */
  slots: BarSlot[];
}

/**
 * The answer to "which of my categories fall into which time of day" — a table
 * of every category the listener owns music in, with its own 24-hour shape.
 * Pure, and built from the same cached shape the bar uses, so the two can never
 * disagree.
 */
export function categoryWhen(opts: {
  pool: Track[];
  history: HistoryEntry[];
  now?: number;
  engaged?: Set<string>;
}): CategoryWhenRow[] {
  const now = opts.now ?? Date.now();
  const pool = opts.pool || [];
  const owned = new Map<string, number>();
  for (const t of pool) {
    if (opts.engaged && !opts.engaged.has(t.id)) continue;
    for (const id of categoriesOf(t)) owned.set(id, (owned.get(id) || 0) + 1);
  }
  const shape = opts.history?.length ? hourShapeCached(opts.history, trackMap(pool), now) : null;
  const totalByCat = new Map<string, number>();

  const rows: CategoryWhenRow[] = [];
  for (const cat of CATEGORIES) {
    const depth = owned.get(cat.id) || 0;
    if (!depth) continue;
    const byHour = shape?.byGenre.get(cat.id) || new Array(24).fill(0);
    const sum = byHour.reduce((a, b) => a + b, 0);
    totalByCat.set(cat.id, sum);
    let peakHour = -1;
    if (sum > 0) {
      let best = -1;
      for (let h = 0; h < 24; h++) if (byHour[h] > best) { best = byHour[h]; peakHour = h; }
    }
    // Aggregate into day-parts, strongest first.
    const slotTotals = new Map<BarSlot, number>();
    for (let h = 0; h < 24; h++) {
      const s = barSlotOf(h);
      slotTotals.set(s, (slotTotals.get(s) || 0) + byHour[h]);
    }
    const slots = [...slotTotals.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => s);
    rows.push({
      id: cat.id,
      label: cat.label,
      hue: hueOf(cat.id),
      depth,
      byHour,
      peakHour,
      share: sum > 0 && slotTotals.size ? Math.max(...slotTotals.values()) / sum : 0,
      slots,
    });
  }
  rows.sort((a, b) => (totalByCat.get(b.id) || 0) - (totalByCat.get(a.id) || 0) || b.depth - a.depth);
  return rows;
}

/* ------------------------- mood grid ordering ----------------------------- */

export interface MoodOrderRow {
  id: string;
  /** Library tracks that can play for it right now. */
  depth: number;
  /** 0..1 — this category's share of the hour's strongest signal: 1 = the
   *  thing you listen to most around now, 0 = no evidence at this hour.
   *  Relative to the hour's leader, not to the category's own peak, so a
   *  secondary tag cannot tie with the category the tracks actually are. */
  nowFit: number;
  /** Its personal peak hour, -1 when never played. */
  peakHour: number;
  /** False = the listener owns nothing in it; it sorts after the owned ones. */
  owned: boolean;
}

/**
 * The display order for the Moods & genres grid: every category, owned ones
 * first, ordered by how much they belong to `hour` in the listener's own
 * shape (then by depth). Unowned categories keep the curated order and always
 * sort last — the grid never pretends a stranger is a favourite.
 */
export function moodOrder(opts: { pool: Track[]; history: HistoryEntry[]; hour?: number; now?: number; engaged?: Set<string> }): MoodOrderRow[] {
  const now = opts.now ?? Date.now();
  const hour = ((opts.hour ?? new Date(now).getHours()) % 24 + 24) % 24;
  const ownedMap = new Map<string, number>();
  for (const t of opts.pool) {
    if (!t || t.id.startsWith('idb:')) continue;
    if (opts.engaged && !opts.engaged.has(t.id)) continue;
    for (const id of categoriesOf(t)) ownedMap.set(id, (ownedMap.get(id) || 0) + 1);
  }
  const shape = opts.history?.length ? hourShapeCached(opts.history, trackMap(opts.pool), now) : null;

  // The hour's absolute leader sets the scale — a category that only ever
  // rides along as a track's SECOND tag can never tie with the real thing.
  let maxAtHour = 0;
  if (shape) for (const [, arr] of shape.byGenre) if ((arr[hour] || 0) > maxAtHour) maxAtHour = arr[hour];

  const rows: MoodOrderRow[] = CATEGORIES.map((cat) => {
    const depth = ownedMap.get(cat.id) || 0;
    const arr = shape?.byGenre.get(cat.id);
    let peak = 0;
    let peakHour = -1;
    if (arr) for (let h = 0; h < 24; h++) if (arr[h] > peak) { peak = arr[h]; peakHour = h; }
    const nowFit = arr && maxAtHour > 0 ? (arr[hour] || 0) / maxAtHour : 0;
    return { id: cat.id, depth, nowFit, peakHour, owned: depth > 0 };
  });

  const curated = new Map(CATEGORIES.map((c, i) => [c.id, i]));
  const labelOf = (id: string) => CATEGORIES.find((c) => c.id === id)?.label || id;
  rows.sort((a, b) => {
    if (a.owned !== b.owned) return a.owned ? -1 : 1;
    if (!a.owned) return (curated.get(a.id) ?? 0) - (curated.get(b.id) ?? 0);
    return b.nowFit - a.nowFit || b.depth - a.depth || labelOf(a.id).localeCompare(labelOf(b.id));
  });
  return rows;
}

/* ------------------------------- memoisation ------------------------------ */

let memoKey = '';
let memoValue: SuggestResult | null = null;

export function suggestGenres(input: SuggestInput): SuggestResult {
  const now = input.now ?? Date.now();
  const hour = new Date(now).getHours();
  const hist = input.history || [];
  const pool = input.pool || [];
  const key = [
    hour,
    hist.length,
    hist[0] ? `${hist[0].trackId}@${hist[0].at}` : '',
    Math.floor((now - (hist[0]?.at || 0)) / 600_000),
    (input.profile.genres || []).slice(0, 6).map((g) => `${g.key}:${Math.round(g.score)}`).join(','),
    JSON.stringify(input.reactions?.byGenreSlot || {}),
    (input.learned || []).join(','),
    pool.length,
    pool[0]?.id || '',
    input.limit || 0,
  ].join('|');
  if (memoValue && memoKey === key) return memoValue;
  memoKey = key;
  memoValue = scoreGenres(input);
  return memoValue;
}

export const _internal = { buildHourShape, decayedReaction, applyReaction, bestHourOffset, chipSeeds, hueOf };
