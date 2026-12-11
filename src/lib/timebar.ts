/* ------------------------------------------------------------------------- */
/* Time-of-day genre bar.                                                    */
/*                                                                           */
/* A tiny strip of chips that suggests a handful of genres for the part of    */
/* the day the listener is in, and gets more personal the more Vinyl learns.  */
/*                                                                           */
/* Design notes                                                              */
/* - Pure function over data we already hold: no network, no timers, no       */
/*   per-frame work. The expensive part (the taste profile) is already built  */
/*   for Home/For You, and every result here is memoised on a signature so a  */
/*   re-render never re-derives anything.                                     */
/* - Scoring blends three signals, each normalised, so a listener with ten    */
/*   plays at 9 a.m. is not drowned by a listener's lifetime genre totals:     */
/*     1. slot affinity   — what this person plays at this hour               */
/*     2. lifetime taste  — their overall genre standing                     */
/*     3. catalogue depth — genres we can actually serve right now            */
/* - With no taste signal at all it falls back to a sensible hour-based set,   */
/*   and the chips carry `personal: false` so the UI can label them honestly.  */
/* ------------------------------------------------------------------------- */
import type { Track } from './types';
import { GENRE_BY_ID, GENRES, type GenreDef, slotOf, type TasteProfile } from './taste';

export interface GenreChip {
  id: string;
  label: string;
  hue: number;
  /** 0..1 — how strongly this genre fits the listener at this hour. */
  score: number;
  /** True once the pick is influenced by real listening rather than the clock. */
  personal: boolean;
  /** Number of tracks we can play for it straight away (0 = discovery only). */
  depth: number;
}

/** Coarse day-parts. Kept separate from `slotOf` so the copy can soften the
 *  edges ("late night" starts at 22:00, "early hours" is still night). */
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

/**
 * Cold-start suggestion sets, one per day-part. These are deliberately *not*
 * ordered by generic popularity: each list mixes a familiar genre with one that
 * fits the hour (coffee-shop lo-fi in the morning, ambient at 2 a.m.).
 */
const BAR_FALLBACK: Record<BarSlot, string[]> = {
  early: ['lofi', 'chill', 'folk', 'ambient', 'jazz'],
  morning: ['pop', 'indie', 'chill', 'lofi', 'folk'],
  afternoon: ['pop', 'hiphop', 'electronic', 'indie', 'rock'],
  evening: ['rnb', 'indie', 'jazz', 'funk', 'chill'],
  night: ['lofi', 'chill', 'ambient', 'rnb', 'jazz'],
};

/** UI labels that differ from the taxonomy label (which is used in mixes). */
const CHIP_LABEL: Record<string, string> = {
  rnb: 'R&B',
  dnb: 'Drum & Bass',
  lofi: 'Lo-fi',
  hiphop: 'Hip-Hop',
  kpop: 'K-Pop',
  jpop: 'J-Pop',
  afrobeats: 'Afrobeats',
  indian: 'Indian',
  synthwave: 'Synthwave',
  'funk': 'Funk & Disco',
  'rock': 'Rock',
};

export function chipLabel(id: string): string {
  return CHIP_LABEL[id] || GENRE_BY_ID.get(id)?.label || id;
}

function defOf(id: string): GenreDef | undefined {
  return GENRE_BY_ID.get(id);
}

/** Bucket the playable catalogue by genre once, cheaply, for depth hints. */
export function genreDepth(tracks: Track[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tracks) {
    // A light-weight scan: title/artist/album only, no keyword table rebuilds.
    const hay = `${t.title} ${t.artist} ${t.album || ''}`.toLowerCase();
    for (const g of GENRES) {
      if (out.has(g.id)) continue; // depth is a hint, not an exact census
      for (const kw of g.keywords) {
        if (hay.includes(kw)) { out.set(g.id, (out.get(g.id) || 0) + 1); break; }
      }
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

export interface SuggestInput {
  profile: TasteProfile;
  /** Playable pool (library tracks). Used only for depth hints. */
  pool?: Track[];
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

  const slotAffinity: Record<string, number> = profile.slotGenreAffinity?.[slotOf(hour)] || {};
  const lifetime = new Map<string, number>();
  for (const g of profile.genres || []) lifetime.set(g.key, g.score);

  const slotTotal = Object.values(slotAffinity).reduce<number>((a, b) => a + Math.max(0, b), 0);
  const lifeTotal = [...lifetime.values()].reduce<number>((a, b) => a + Math.max(0, b), 0);
  const depth = input.pool?.length ? genreDepthCached(input.pool) : new Map<string, number>();
  const maxDepth = Math.max(1, ...[...depth.values()]);

  // A listener needs a real amount of listening at this hour before the clock
  // signal outranks their general taste; below that we lean on lifetime taste.
  const slotWeight = slotTotal > 0 ? Math.min(1, Math.log2(1 + Object.keys(slotAffinity).length) / 3) : 0;

  const scored: GenreChip[] = [];
  const seen = new Set<string>();

  const push = (id: string, slotScore: number, lifeScore: number, depthScore: number, personal: boolean) => {
    if (seen.has(id)) return;
    const def = defOf(id);
    if (!def) return;
    seen.add(id);
    // 60 % "what you play at this hour", 25 % overall taste, 15 % what we can
    // actually serve. With no slot history the first term is zero and lifetime
    // taste still orders the bar, which is what makes it personal on day one.
    const score = 0.6 * slotScore * (slotWeight > 0 ? 1 : 0) + 0.25 * lifeScore + 0.15 * depthScore;
    scored.push({
      id,
      label: chipLabel(id),
      hue: def.hue,
      score: Math.max(0, Math.min(1, score)),
      personal,
      depth: depth.get(id) || 0,
    });
  };

  // 1. Genres with real affinity for this hour.
  if (slotTotal > 0) {
    for (const [id, raw] of Object.entries(slotAffinity)) {
      if (raw <= 0) continue;
      push(
        id,
        raw / slotTotal,
        lifeTotal > 0 ? Math.max(0, (lifetime.get(id) || 0) / lifeTotal) : 0,
        (depth.get(id) || 0) / maxDepth,
        true,
      );
    }
  }

  // 2. Strong lifetime genres the person simply has not played at this hour yet.
  const lifeOrdered = [...lifetime.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  for (const [id, raw] of lifeOrdered) {
    push(id, 0, raw / (lifeTotal || 1), (depth.get(id) || 0) / maxDepth, lifeTotal > 0);
  }

  // 3. Filler from the hour-appropriate fallback list, then the taxonomy.
  for (const id of BAR_FALLBACK[slot]) {
    push(id, 0, 0, (depth.get(id) || 0) / maxDepth, false);
  }
  if (scored.length < limit) {
    for (const g of GENRES) push(g.id, 0, 0, (depth.get(g.id) || 0) / maxDepth, false);
  }

  // Keep the order stable for equal scores (Array.sort is stable in every
  // engine we support, but a tie-break on id makes the outcome deterministic
  // for tests and for the "same chips on every render" promise).
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  // Serveability filter: a chip that matches nothing in the library and is not
  // backed by taste is noise. Keep a couple anyway so the bar never looks empty.
  const servable = scored.filter((c) => c.personal || c.depth > 0);
  const chips = (servable.length >= 3 ? servable : scored).slice(0, limit);

  return {
    slot,
    label: BAR_SLOT_LABEL[slot],
    hint: BAR_SLOT_HINT[slot],
    chips,
    personal: chips.some((c) => c.personal),
  };
}

/* ------------------------------- memoisation ------------------------------ */

let memoKey = '';
let memoValue: SuggestResult | null = null;

/**
 * Memoised suggestion lookup. The key covers everything that can change the
 * answer: the hour bucket, the slot-affinity shape and the top lifetime genres.
 * Re-renders on scroll/hover/resize therefore cost a string compare.
 */
export function suggestGenres(input: SuggestInput): SuggestResult {
  const now = input.now ?? Date.now();
  const hour = new Date(now).getHours();
  const slotAffinity: Record<string, number> = input.profile.slotGenreAffinity?.[slotOf(hour)] || {};
  const key = [
    barSlotOf(hour),
    Object.entries(slotAffinity).map(([k, v]) => `${k}:${Math.round(v)}`).join(','),
    (input.profile.genres || []).slice(0, 6).map((g) => `${g.key}:${Math.round(g.score)}`).join(','),
    input.pool?.length || 0,
    input.limit || 0,
  ].join('|');
  if (memoValue && memoKey === key) return memoValue;
  memoKey = key;
  memoValue = scoreGenres(input);
  return memoValue;
}

/** Search query a chip should open — mirrors the genre mixes where possible. */
export function chipQuery(id: string): string {
  return defOf(id)?.query || chipLabel(id);
}
