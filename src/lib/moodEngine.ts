/* ------------------------------------------------------------------------- */
/* Mood engine — "what kind of listening is this person doing at this hour?"   */
/*                                                                             */
/* The previous logic answered a narrower question: which *category* has the   */
/* most plays near this clock time. That produces recommendations that are     */
/* technically time-aware but feel arbitrary, because a play at 7pm does not   */
/* mean "this person wants jazz" — it means "this person wants *unwinding*".  */
/*                                                                             */
/* This module learns the mood instead of the label:                           */
/*                                                                             */
/*   intensity  — how hard the music hits        (sleep .1 … party .95)        */
/*   valence    — how warm/bright it is          (sleep .35 … party .85)       */
/*                                                                             */
/* Every track maps into that 2-D space via its categories, every play carries */
/* the hour it happened in, so the engine can learn:                           */
/*                                                                             */
/*   · the mood of an hour      — a 24-bucket weighted mean, decayed           */
/*   · the mood of a session    — "they've been at it 40 minutes, intensity    */
/*                                is climbing, stay with them"                 */
/*   · the mood of the listener — what they reach for overall                  */
/*                                                                             */
/* and then answer with a *mix* rather than a genre:                            */
/*                                                                             */
/*     18:00, active, history says EDM/Workout → "Workout · EDM mix"           */
/*     23:00, calm,   history says Lo-fi       → "Focus · at night"            */
/*                                                                             */
/* Cold start is honest: before there is any history the mood comes from the   */
/* clock (evening = high intensity, 2am = low) and the tile says so.           */
/*                                                                             */
/* Pure and dependency-free except for the category taxonomy — no network, no  */
/* timers, memoised by the caller on a cheap signature.                        */
/* ------------------------------------------------------------------------- */
import type { Track, HistoryEntry } from './types';
import { CATEGORIES, CATEGORY_BY_ID, categoryEnergy, type CategoryDef } from './categories';
import { categoriesOf } from './timebar';

export interface MoodPoint {
  /** 0..1 — how much the music pushes. */
  intensity: number;
  /** 0..1 — warmth / brightness. */
  valence: number;
}

/** A category's position in mood space, plus the words the UI uses for it. */
export interface CategoryMood extends MoodPoint {
  id: string;
  label: string;
  /** "pumped", "hazy", "smoky" — the mood word, not the genre. */
  word: string;
  hue: number;
}

export function categoryMood(id: string): CategoryMood | null {
  const c = CATEGORY_BY_ID.get(id);
  if (!c) return null;
  return {
    id: c.id,
    label: c.label,
    word: c.mood,
    hue: c.hue,
    intensity: c.intensity,
    valence: c.valence,
  };
}

export const CATEGORY_MOODS: CategoryMood[] = CATEGORIES
  .map((c) => categoryMood(c.id))
  .filter((m): m is CategoryMood => m !== null);

/* ------------------------------- helpers ---------------------------------- */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const HALF_LIFE_DAYS = 30;

/** Mood of a single track: the mean of its categories, energy-weighted. A track
 *  tagged Hip-Hop AND Pop lands between them, which is the honest answer. */
const moodCache = new Map<string, MoodPoint | null>();
export function moodOfTrack(t: Track): MoodPoint | null {
  const key = `${t.id}|${t.title}|${t.artist}`;
  if (moodCache.has(key)) return moodCache.get(key)!;
  const cats = categoriesOf(t);
  let iSum = 0, vSum = 0, wSum = 0;
  for (const id of cats) {
    const m = categoryMood(id);
    if (!m) continue;
    const w = 1 + categoryEnergy(id) * 0.35;
    iSum += m.intensity * w;
    vSum += m.valence * w;
    wSum += w;
  }
  const out = wSum > 0 ? { intensity: clamp01(iSum / wSum), valence: clamp01(vSum / wSum) } : null;
  if (moodCache.size > 6000) moodCache.clear();
  moodCache.set(key, out);
  return out;
}

/** The archetypal mood of an hour with no history: people wake up slow, peak in
 *  the evening, and settle after midnight. Intentionally coarse — it is only
 *  used until the listener has played something. */
export function clockMood(hour: number): MoodPoint {
  const h = ((hour % 24) + 24) % 24;
  // intensity peaks 18:00–20:00, bottoms out 03:00–05:00
  const iByHour = [
    0.18, 0.14, 0.10, 0.08, 0.10, 0.16, 0.28, 0.42, // 0–7
    0.52, 0.58, 0.62, 0.66, 0.68, 0.68, 0.70, 0.73, // 8–15
    0.78, 0.85, 0.90, 0.88, 0.80, 0.66, 0.46, 0.28, // 16–23
  ];
  const vByHour = [
    0.38, 0.34, 0.30, 0.28, 0.30, 0.36, 0.48, 0.58,
    0.66, 0.70, 0.72, 0.72, 0.70, 0.68, 0.66, 0.66,
    0.68, 0.74, 0.80, 0.78, 0.70, 0.60, 0.48, 0.40,
  ];
  return { intensity: iByHour[h], valence: vByHour[h] };
}

/** How active the listener is at an hour, 0..1 — the share of their listening
 *  that happens in this hour relative to their busiest hour of the day. Used to
 *  answer "are they even usually awake for this?". */
export function activityAtHour(history: HistoryEntry[], hour: number, now = Date.now()): number {
  const perHour = new Array(24).fill(0);
  for (const h of history) {
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    perHour[new Date(h.at).getHours()] += (h.skipped ? 0.2 : 1) * decay;
  }
  const h = ((hour % 24) + 24) % 24;
  // Neighbours count a little (a 19:00 habit makes 20:00 plausible), and the
  // result is normalised against the smoothed peak so a single sharp habit
  // still reads as "this is when you listen" instead of ~0.7.
  const smoothAt = (hh: number) => perHour[hh] * 0.7 + perHour[(hh + 23) % 24] * 0.15 + perHour[(hh + 1) % 24] * 0.15;
  let peak = 0;
  for (let i = 0; i < 24; i++) peak = Math.max(peak, smoothAt(i));
  if (peak <= 0) return 0;
  return clamp01(smoothAt(h) / peak);
}

/* ------------------------------ the session -------------------------------- */

/**
 * What the listener is doing *right now*, as opposed to an hour ago. Derived
 * from the tail of the history: the last 45 minutes of plays.
 */
export interface SessionMood {
  /** Mean mood of the current session, null when nothing recent. */
  point: MoodPoint | null;
  /** 0..1 — how much of the session's music we could place in mood space. */
  confidence: number;
  /** Signed change in intensity across the session (-1..1): are they ramping
   *  up or winding down? */
  intensityTrend: number;
  /** Minutes of listening in the current session. */
  minutes: number;
}

export function sessionMood(history: HistoryEntry[], tracks: Record<string, Track>, now = Date.now()): SessionMood {
  const windowMs = 45 * 60000;
  const recent = history
    .filter((h) => now - h.at >= 0 && now - h.at <= windowMs)
    .sort((a, b) => a.at - b.at);
  if (!recent.length) return { point: null, confidence: 0, intensityTrend: 0, minutes: 0 };

  let iSum = 0, vSum = 0, w = 0, placed = 0;
  const series: { t: number; i: number }[] = [];
  for (const h of recent) {
    const track = tracks[h.trackId];
    const m = track ? moodOfTrack(track) : null;
    const ageMin = (now - h.at) / 60000;
    const weight = Math.exp(-ageMin / 30) * (h.skipped ? 0.3 : 1);
    if (!m) continue;
    iSum += m.intensity * weight;
    vSum += m.valence * weight;
    w += weight;
    placed++;
    series.push({ t: h.at, i: m.intensity });
  }
  const first = recent[0].at;
  const lastAt = recent[recent.length - 1].at;
  const minutes = Math.max(0, Math.round((now - first) / 60000));
  let trend = 0;
  if (series.length >= 3) {
    const half = Math.floor(series.length / 2);
    const early = series.slice(0, half).reduce((a, s) => a + s.i, 0) / Math.max(1, half);
    const late = series.slice(half).reduce((a, s) => a + s.i, 0) / Math.max(1, series.length - half);
    trend = Math.max(-1, Math.min(1, (late - early) * 2));
  }
  return {
    point: w > 0 ? { intensity: clamp01(iSum / w), valence: clamp01(vSum / w) } : null,
    confidence: clamp01(w / Math.max(1, recent.length) * (placed / Math.max(1, recent.length))),
    intensityTrend: trend,
    minutes: Math.max(minutes, Math.round((now - lastAt) / 60000)),
  };
}

/* --------------------------- the learned hour mood ------------------------- */

/** Per-hour mood target: the listener's own history for that hour, decayed and
 *  smoothed, blended with the clock prior in proportion to how much evidence
 *  there is. */
export interface HourMood {
  /** The mood this hour should target. */
  target: MoodPoint;
  /** 0..1 — evidence behind the target (0 = pure clock prior). */
  learned: number;
  /** Hours the listener actually listens at, relative to their peak, 0..1. */
  activity: number;
  /** Where the target came from, so the UI can be honest about it. */
  source: 'listening' | 'clock';
  /** The categories that carry this hour's mood, strongest first. */
  lead: string[];
}

const HOUR_WEIGHTS = [0.12, 0.24, 0.28, 0.24, 0.12];

export function hourMood(opts: {
  history: HistoryEntry[];
  tracks: Record<string, Track>;
  hour: number;
  now?: number;
  session?: SessionMood;
}): HourMood {
  const now = opts.now ?? Date.now();
  const hour = ((opts.hour % 24) + 24) % 24;
  const prior = clockMood(hour);

  // 24-bucket weighted mean of mood, split by category so we can name the lead.
  const bucketI = new Array(24).fill(0);
  const bucketV = new Array(24).fill(0);
  const bucketW = new Array(24).fill(0);
  const catAtHour = new Map<string, number[]>();

  for (const h of opts.history) {
    const t = opts.tracks[h.trackId];
    if (!t) continue;
    const m = moodOfTrack(t);
    if (!m) continue;
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    const w = (h.skipped ? 0.2 : 1) * Math.min(1, Math.max(0.25, (h.seconds || 0) / 120)) * decay;
    if (w <= 0) continue;
    const hh = new Date(h.at).getHours();
    bucketI[hh] += m.intensity * w;
    bucketV[hh] += m.valence * w;
    bucketW[hh] += w;
    for (const id of categoriesOf(t)) {
      let arr = catAtHour.get(id);
      if (!arr) { arr = new Array(24).fill(0); catAtHour.set(id, arr); }
      arr[hh] += w;
    }
  }

  const smooth = (arr: number[]) => arr.map((_, h) => {
    let s = 0;
    for (let k = -2; k <= 2; k++) s += arr[(h + k + 24) % 24] * HOUR_WEIGHTS[k + 2];
    return s;
  });
  const sI = smooth(bucketI);
  const sV = smooth(bucketV);
  const sW = smooth(bucketW);

  const evidence = sW[hour];
  // Saturation: 8 plays at an hour is strong, 200 is not twice as certain.
  const learned = clamp01(Math.log1p(evidence) / Math.log1p(8));
  const act = activityAtHour(opts.history, hour, now);

  let target: MoodPoint;
  if (learned > 0.02) {
    target = {
      intensity: clamp01((sI[hour] / sW[hour]) * learned + prior.intensity * (1 - learned)),
      valence: clamp01((sV[hour] / sW[hour]) * learned + prior.valence * (1 - learned)),
    };
  } else {
    target = prior;
  }

  // Session nudges the target while the listener is mid-session: someone 40
  // minutes into a ramp-up should not be handed the wind-down mix.
  const session = opts.session;
  if (session?.point && session.confidence > 0.2) {
    const pull = 0.35 * session.confidence;
    target = {
      intensity: clamp01(target.intensity * (1 - pull) + session.point.intensity * pull + session.intensityTrend * 0.06),
      valence: clamp01(target.valence * (1 - pull) + session.point.valence * pull),
    };
  }

  // The categories carrying this hour, strongest first (smoothed by hour).
  const lead = [...catAtHour.entries()]
    .map(([id, arr]) => ({ id, w: smooth(arr)[hour] }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w)
    .slice(0, 4)
    .map((x) => x.id);

  return {
    target,
    learned,
    activity: act,
    source: learned > 0.15 ? 'listening' : 'clock',
    lead,
  };
}

/* ------------------------- mood distance & the mix ------------------------- */

/** 0..1 — how well a category sets the mood being asked for. 1 = dead on. */
export function moodFit(cat: CategoryDef, target: MoodPoint): number {
  const dI = cat.intensity - target.intensity;
  const dV = cat.valence - target.valence;
  // Intensity is the perceptually louder axis, so it weighs more.
  const dist = Math.sqrt(dI * dI * 1.4 + dV * dV * 0.9) / Math.sqrt(1.4 + 0.9);
  return clamp01(1 - dist);
}

/** Words for a mood point, used when no single category is a good enough name. */
function moodWords(p: MoodPoint): { tone: string; energy: string } {
  const energy = p.intensity >= 0.78 ? 'high energy'
    : p.intensity >= 0.55 ? 'mid-tempo'
      : p.intensity >= 0.32 ? 'laid back'
        : 'low key';
  const tone = p.valence >= 0.72 ? 'bright'
    : p.valence >= 0.55 ? 'warm'
      : p.valence >= 0.4 ? 'mellow'
        : 'dark';
  return { tone, energy };
}

export interface MixSuggestion {
  /** The category the mix is built from. */
  id: string;
  label: string;
  /** What the tile calls it: "Workout · EDM mix", "Focus · at night". */
  mixLabel: string;
  /** One line explaining *why*, for the tile subtitle. */
  why: string;
  /** 0..1 — mood fit x evidence the listener actually does this. */
  score: number;
  /** 0..1 — mood fit alone. */
  fit: number;
  /** Where this pick came from: their own listening, or the clock. */
  source: 'listening' | 'session' | 'clock';
  /** Categories paired into the mix name (usually one, sometimes two). */
  parts: string[];
}

/**
 * The core answer: given an hour, a history and a library, what mix does this
 * listener want, and what should the second and third be?
 *
 * Ordering rules, in priority order:
 *   1. a category that sets the target mood AND is something they actually play
 *      around this hour wins outright;
 *   2. otherwise the closest mood that they play *at all*;
 *   3. otherwise the closest mood they own music in;
 *   4. ties break toward the category with more of their tracks.
 */
export function moodMixes(opts: {
  history: HistoryEntry[];
  tracks: Record<string, Track>;
  owned: Map<string, Track[]>;
  hour: number;
  now?: number;
  limit?: number;
}): { mood: HourMood; mixes: MixSuggestion[] } {
  const now = opts.now ?? Date.now();
  const session = sessionMood(opts.history, opts.tracks, now);
  const mood = hourMood({ history: opts.history, tracks: opts.tracks, hour: opts.hour, now, session });

  // How much each category is used at this hour (their own shape).
  const atHour = new Map<string, number>();
  for (const h of opts.history) {
    const t = opts.tracks[h.trackId];
    if (!t) continue;
    const hh = new Date(h.at).getHours();
    if (Math.abs(((hh - opts.hour + 36) % 24) - 12) > 4) continue; // ±2h window
    const ageDays = Math.max(0, (now - h.at) / 86400000);
    const decay = Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
    for (const id of categoriesOf(t)) atHour.set(id, (atHour.get(id) || 0) + decay);
  }
  const maxAtHour = Math.max(0.0001, ...atHour.values());

  const scored: MixSuggestion[] = [];
  for (const cat of CATEGORIES) {
    const ownedTracks = opts.owned.get(cat.id) || [];
    const fit = moodFit(cat, mood.target);
    const useHere = (atHour.get(cat.id) || 0) / maxAtHour;
    const isLead = mood.lead.includes(cat.id);
    // A category the listener does not own is still a valid *suggestion* (the
    // queue can search for it), but it can never outrank one they own.
    const ownedBonus = ownedTracks.length > 0 ? 1 : 0.62;
    const score = clamp01((fit * 0.62 + useHere * 0.28 + (isLead ? 0.10 : 0)) * ownedBonus);
    if (ownedTracks.length === 0 && mood.learned > 0.3 && score < 0.30) continue;

    const source: MixSuggestion['source'] =
      useHere > 0.25 || isLead ? 'listening'
        : session.point && session.confidence > 0.3 && Math.abs(session.point.intensity - cat.intensity) < 0.2 ? 'session'
          : 'clock';

    scored.push({
      id: cat.id,
      label: cat.label,
      mixLabel: mixName(cat, mood, source),
      why: whyLine(cat, mood, source, ownedTracks.length),
      score,
      fit,
      source,
      parts: [cat.label],
    });
  }

  scored.sort((a, b) => b.score - a.score || (a.label < b.label ? -1 : 1));
  const mixes = scored.slice(0, opts.limit ?? 6);

  // The top mix may be a *pair* ("Workout · EDM mix") when the mood is stronger
  // than any one category name: pair the leader with the best different-energy
  // category that also fits, e.g. Workout (intensity .95) + Electronic (.9).
  if (mixes.length >= 2) {
    const top = mixes[0];
    const a = CATEGORY_BY_ID.get(top.id);
    const b = mixes.slice(1).find((m) => {
      const c = CATEGORY_BY_ID.get(m.id);
      return c && a && Math.abs(c.energy - a.energy) >= 0.08 && m.fit > 0.5;
    });
    if (b) {
      const bc = CATEGORY_BY_ID.get(b.id)!;
      top.parts = [a!.label, bc.label];
      top.mixLabel = pairName(a!, bc, mood);
      top.why = pairWhy(a!, bc, mood);
    }
  }

  return { mood, mixes };
}

/* ------------------------------- naming ----------------------------------- */

/** "Workout · EDM mix" — category word + the mood it sets, in the user's own
 *  words rather than a genre name. */
function mixName(cat: CategoryDef, mood: HourMood, source: MixSuggestion['source']): string {
  const w = moodWords(mood.target);
  if (source === 'clock') return `${cat.label} · ${w.tone} ${w.energy}`;
  if (mood.target.intensity > 0.72) return `${cat.label} · ${cat.mood} mix`;
  if (mood.target.intensity < 0.3) return `${cat.label} · ${cat.mood}`;
  return `${cat.label} · ${cat.mood}`;
}

const SHORT: Record<string, string> = {
  electronic: 'EDM', hiphop: 'rap', rnb: 'soul', classical: 'piano',
  lofi: 'beats', indian: 'desi', romance: 'love',
};

function shortLabel(cat: CategoryDef): string {
  return SHORT[cat.id] || cat.label;
}

function pairName(a: CategoryDef, b: CategoryDef, mood: HourMood): string {
  // Name the mix after the *feeling*, then what it is made of:
  //   "Workout · EDM mix", "Focus · Lo-fi at night", "Unwind · R&B mix"
  const moodOfPair = a.intensity >= 0.8 ? a.label
    : a.mood === 'locked in' || a.id === 'focus' ? 'Focus'
      : mood.target.intensity < 0.32 ? 'Wind down'
        : a.label;
  const made = `${shortLabel(b)}`;
  if (mood.target.intensity < 0.32 && mood.target.valence > 0.5) return `${moodOfPair} · ${made} at night`;
  return `${moodOfPair} · ${made} mix`;
}

function pairWhy(a: CategoryDef, b: CategoryDef, mood: HourMood): string {
  const t = Math.round(mood.target.intensity * 100);
  const base = mood.source === 'listening'
    ? `your ${a.label.toLowerCase()} ${mood.activity >= 0.5 ? `at this hour` : 'habit'} + ${shortLabel(b)} for the ${moodWords(mood.target).tone} feel`
    : `sets a ${moodWords(mood.target).tone} ${moodWords(mood.target).energy} mood`;
  return `${base} · ${t}/100 energy`;
}

/** Why this one — the honest one-liner the tile shows. */
function whyLine(cat: CategoryDef, mood: HourMood, source: MixSuggestion['source'], ownedCount: number): string {
  if (source === 'listening' && mood.activity >= 0.5) {
    return `you play ${cat.label.toLowerCase()} around now`;
  }
  if (source === 'listening') return `your usual ${moodWords(mood.target).tone} ${cat.mood} pick`;
  if (source === 'session') return `follows what you're playing right now`;
  if (!ownedCount) return `new to you · ${moodWords(mood.target).tone} ${moodWords(mood.target).energy}`;
  return `you listen to this at other times`;
}

/* ------------------------------ group moods ------------------------------- */

/**
 * The tiles the grid shows: a small, stable set of *moods* (not 16 genres),
 * each carrying the category pair that sets it. This is what makes the grid
 * read as "workout mix for me in the evening" instead of "16 genres".
 */
export interface MoodTileSuggestion {
  key: string;
  /** "Workout · EDM mix" */
  label: string;
  /** The mood word(s): "pumped", "locked in". */
  moodWord: string;
  emoji: string;
  /** Categories the queue is built from, in order. */
  parts: string[];
  /** 0..1 — mood fit for the current hour. */
  fit: number;
  /** 0..1 — how much they actually do this around now. */
  familiarity: number;
  /** 'listening' = learned from their plays, 'clock' = time-of-day default. */
  source: 'listening' | 'session' | 'clock';
  /** One line for the tile. */
  why: string;
  /** Tracks available across the parts. */
  depth: number;
  /** Card gradient, from the mood group's identity. */
  hue: number;
  hue2: number;
  /** Minutes of listening in this mood over the last 30 days — the "how much"
   *  figure the card shows, computed from real plays, never estimated. */
  minutes: number;
  /** The hour this mood most often happens at, -1 when never played. */
  peakHour: number;
  /** The listener's own track to open this queue with (a real title), or null. */
  opener: { title: string; artist: string } | null;
}

/** Mood groups: a named feeling plus the categories that create it. Deliberately
 *  few and hand-picked — a listener can tell these apart at a glance. */
const MOOD_GROUPS: {
  key: string; name: string; word: string; emoji: string; parts: string[];
  /** Two-stop gradient, from calm to hot — the card's colour identity. */
  hue: number; hue2: number;
}[] = [
  { key: 'pump', name: 'Workout', word: 'pumped', emoji: '💪', parts: ['workout', 'electronic', 'hiphop'], hue: 18, hue2: 350 },
  { key: 'focus', name: 'Focus', word: 'locked in', emoji: '🎧', parts: ['focus', 'lofi', 'classical'], hue: 200, hue2: 172 },
  { key: 'unwind', name: 'Unwind', word: 'easy', emoji: '🌙', parts: ['chill', 'lofi', 'rnb'], hue: 172, hue2: 205 },
  { key: 'feelgood', name: 'Feel-good', word: 'bright', emoji: '✨', parts: ['pop', 'funk', 'indie'], hue: 338, hue2: 40 },
  { key: 'peak', name: 'Party', word: 'peak time', emoji: '🎉', parts: ['party', 'electronic', 'hiphop'], hue: 318, hue2: 268 },
  { key: 'smooth', name: 'Smooth', word: 'smooth', emoji: '💜', parts: ['rnb', 'jazz', 'romance'], hue: 278, hue2: 320 },
  { key: 'loud', name: 'Loud', word: 'loud', emoji: '🎸', parts: ['rock', 'indie'], hue: 8, hue2: 32 },
  { key: 'sleep', name: 'Sleep', word: 'sleepy', emoji: '😴', parts: ['sleep', 'classical', 'ambient'], hue: 238, hue2: 260 },
];

export function moodGroups(opts: {
  history: HistoryEntry[];
  tracks: Record<string, Track>;
  owned: Map<string, Track[]>;
  hour: number;
  now?: number;
}): { mood: HourMood; tiles: MoodTileSuggestion[] } {
  const now = opts.now ?? Date.now();
  const session = sessionMood(opts.history, opts.tracks, now);
  const mood = hourMood({ history: opts.history, tracks: opts.tracks, hour: opts.hour, now, session });

  const raw = MOOD_GROUPS.map((g) => {
    // Group mood = mean of its existing categories (ambient folds onto chill).
    const cats = g.parts
      .map((id) => CATEGORY_BY_ID.get(id) || CATEGORY_BY_ID.get(id === 'ambient' ? 'chill' : id))
      .filter((c): c is CategoryDef => !!c);
    const point: MoodPoint = cats.length
      ? {
        intensity: cats.reduce((a, c) => a + c.intensity, 0) / cats.length,
        valence: cats.reduce((a, c) => a + c.valence, 0) / cats.length,
      }
      : clockMood(opts.hour);
    const fit = clamp01(1 - Math.sqrt((point.intensity - mood.target.intensity) ** 2 * 1.4
      + (point.valence - mood.target.valence) ** 2 * 0.9) / Math.sqrt(2.3));
    const depth = g.parts.reduce((n, id) => n + (opts.owned.get(id)?.length || 0), 0);

    // How much they do this *at this hour*: plays within ±2h, weighted by how
    // close they are. Without the closeness weight a 19:00 habit saturates a
    // 23:00 tile and every mood claims to be "your usual around now".
    let useHere = 0;
    // Real figures for the card: minutes in the last 30 days, the hour this mood
    // actually happens at, and the track they would open it with.
    let seconds30 = 0;
    const byHour = new Array(24).fill(0);
    const trackPlays = new Map<string, number>();
    const partSet = new Set(g.parts);
    for (const h of opts.history) {
      const t = opts.tracks[h.trackId];
      if (!t) continue;
      const cats = categoriesOf(t);
      if (!cats.some((id) => partSet.has(id))) continue;
      const ageDays = Math.max(0, (now - h.at) / 86400000);
      if (ageDays <= 30 && !h.skipped) seconds30 += h.seconds || 0;
      const hh = new Date(h.at).getHours();
      const dist = Math.abs(((hh - opts.hour + 36) % 24) - 12); // 0..12
      byHour[hh] += Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS);
      trackPlays.set(t.id, (trackPlays.get(t.id) || 0) + Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS));
      if (dist > 4) continue;
      const proximity = dist === 0 ? 1 : dist === 1 ? 0.55 : dist === 2 ? 0.25 : 0.12;
      useHere += Math.exp(-ageDays * Math.LN2 / HALF_LIFE_DAYS) * proximity;
    }
    let peak = 0;
    let peakHour = -1;
    for (let h = 0; h < 24; h++) if (byHour[h] > peak) { peak = byHour[h]; peakHour = h; }
    const bestId = [...trackPlays.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const bestTrack = bestId ? opts.tracks[bestId] : undefined;
    const opener = bestTrack ? { title: bestTrack.title, artist: bestTrack.artist } : null;
    // Raw usage here; normalised against the strongest mood group below so the
    // number discriminates between "their evening habit" and "they never do
    // this" instead of pinning every tile at 1.0.
    const familiarityRaw = useHere;
    const source: MoodTileSuggestion['source'] =
      useHere >= 1.5 ? 'listening'
        : session.point && session.confidence > 0.3 && Math.abs(session.point.intensity - point.intensity) < 0.18 ? 'session'
          : 'clock';

    return {
      key: g.key,
      label: groupLabel(g, mood),
      moodWord: g.word,
      emoji: g.emoji,
      hue: g.hue,
      hue2: g.hue2,
      parts: g.parts,
      fit,
      familiarity: 0,          // filled in after normalisation
      source,
      why: '',
      depth,
      minutes: Math.round(seconds30 / 60),
      peakHour,
      opener,
      _raw: familiarityRaw,
    } as MoodTileSuggestion & { _raw: number };
  });

  const maxRaw = Math.max(0.0001, ...raw.map((r) => r._raw));
  const tiles: MoodTileSuggestion[] = raw.map((r) => {
    const familiarity = clamp01(r._raw / maxRaw);
    return {
      key: r.key,
      label: r.label,
      moodWord: r.moodWord,
      emoji: r.emoji,
      parts: r.parts,
      fit: r.fit,
      familiarity,
      source: r.source,
      why: groupWhy(r, mood, r.source, familiarity, r.depth),
      depth: r.depth,
      hue: r.hue,
      hue2: r.hue2,
      minutes: r.minutes,
      peakHour: r.peakHour,
      opener: r.opener,
    };
  });

  // Fit decides what the hour calls for; familiarity decides whether *this*
  // listener is the one who does it. Someone who never touches party music
  // should not get "Party" as their top tile just because it fits the clock.
  tiles.sort((a, b) => {
    const sa = a.fit * 0.58 + a.familiarity * 0.42;
    const sb = b.fit * 0.58 + b.familiarity * 0.42;
    return sb - sa || b.depth - a.depth;
  });
  return { mood, tiles };
}

function groupLabel(g: { name: string; parts: string[]; key: string }, mood: HourMood): string {
  const main = CATEGORY_BY_ID.get(g.parts[1] || g.parts[0]);
  const target = mood.target;
  // "Workout · EDM mix" while the mood is high-energy, "Workout at night" when
  // the same category is being used to wind down.
  if (g.key === 'focus' && target.intensity < 0.35 && target.valence > 0.5) return 'Focus · at night';
  if (g.key === 'pump') return main ? `Workout · ${shortLabel(main)} mix` : 'Workout mix';
  if (g.key === 'peak') return main ? `Party · ${shortLabel(main)} mix` : 'Party';
  if (g.key === 'unwind' && target.intensity < 0.3) return 'Wind down';
  if (g.key === 'sleep') return 'Sleep';
  if (g.key === 'smooth') {
    const own = CATEGORY_BY_ID.get(g.parts[0]);
    return own ? `Smooth · ${shortLabel(own)}` : 'Smooth';
  }
  if (g.key === 'feelgood') return 'Feel-good';
  if (g.key === 'loud') return 'Loud';
  return g.name;
}

function groupWhy(
  _g: { parts: string[] },
  mood: HourMood,
  source: MoodTileSuggestion['source'],
  familiarity: number,
  depth: number,
): string {
  // One line, and it says which of three things is true: they do this now,
  // they do it at other times, or this is the clock's suggestion.
  if (source === 'session' && familiarity < 0.25) return 'next step from what’s playing';
  // "Around now" is only true when the usage sits near the current hour —
  // familiarity is relative to the best tile, so a clock-sourced tile can be
  // the listener's *most* familiar group and still be a 7am habit at 4am.
  if (source !== 'clock' && familiarity >= 0.6) return 'your usual around now';
  if (source !== 'clock' && familiarity >= 0.25) return 'you play this around now too';
  if (source === 'listening') return 'you play this at other times';
  if (!depth) return 'new to you';
  return `${moodWords(mood.target).tone} ${moodWords(mood.target).energy} for this hour`;
}

/** Tracks for a mood tile: every owned track in any of its parts, in order. */
export function tracksForMood(tile: MoodTileSuggestion, owned: Map<string, Track[]>): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const id of tile.parts) {
    for (const t of owned.get(id) || []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}
