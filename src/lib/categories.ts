/* ------------------------------------------------------------------------- */
/* Categories — the fixed set the app browses by, and the single taxonomy     */
/* used by the "Moods & genres" grid, the time-of-day bar, and the mixes.     */
/*                                                                           */
/* Why a fixed set: the bar used to invent categories from a keyword guess   */
/* over track titles, which meant it could offer a chip for a genre the       */
/* listener owns no music in and — worse — hand back a queue made of a single */
/* track. A category is only offered if it has music behind it, and every     */
/* category knows the search that fills a real queue when the library is     */
/* thin.                                                                     */
/* ------------------------------------------------------------------------- */
import type { Track } from './types';
import { GENRES, inferGenres, type GenreDef } from './taste';

export interface CategoryDef {
  id: string;
  label: string;
  /** The search used to fill a queue when the library is thin. */
  query: string;
  /** Search aliases — the same category under other names, so "Hip-Hop" also
   *  catches rap tracks without needing a second category. */
  aliases: string[];
  /** Emoji for the browse grid (the bar uses the colour dot instead). */
  emoji: string;
  /** Typical energy, 0..1 — used to match a category to an hour. */
  energy: number;
  /** Intensity/valence, 0..1 — drives the *mood* label the grid shows
   *  ("Workout · 140 bpm equivalent" vs "Focus · calm"). */
  intensity: number;
  /** Emotional warmth, 0..1 — with intensity this is the mood map. */
  valence: number;
  /** The word the tile uses for the mood, not the genre. */
  mood: string;
  /** How the queue top-up asks for this mood: '{category}' is swapped for the
   *  category label, so 'workout {category} mix' / 'focus {category}'. */
  mix: string;
  /** Dot colour, in HSL hue degrees. */
  hue: number;
}

/**
 * The canonical order. This *is* the "Moods & genres" grid at the end of Home,
 * and the tags a track falls into. Kept deliberately short: 16 categories a
 * listener can actually tell apart, rather than a 34-name taxonomy where
 * "Chill", "Ambient" and "Lo-fi" are three ways of saying the same thing.
 */
export const CATEGORIES: CategoryDef[] = [
  { id: 'pop', label: 'Pop', query: 'pop hits', aliases: ['pop'], emoji: '✨', hue: 330, energy: 0.65, intensity: 0.6, valence: 0.75, mood: 'bright', mix: '{category} hits' },
  { id: 'hiphop', label: 'Hip-Hop', query: 'hip hop rap', aliases: ['hip hop', 'hip-hop', 'rap', 'trap'], emoji: '🎤', hue: 45, energy: 0.75, intensity: 0.8, valence: 0.55, mood: 'confident', mix: '{category} bangers' },
  { id: 'rnb', label: 'R&B', query: 'r&b soul', aliases: ['r&b', 'rnb', 'soul'], emoji: '💜', hue: 280, energy: 0.45, intensity: 0.45, valence: 0.5, mood: 'smooth', mix: '{category} slow jams' },
  { id: 'rock', label: 'Rock', query: 'rock classics', aliases: ['rock', 'alternative rock', 'grunge', 'hard rock'], emoji: '🎸', hue: 10, energy: 0.8, intensity: 0.85, valence: 0.6, mood: 'loud', mix: '{category} anthems' },
  { id: 'indie', label: 'Indie', query: 'indie alternative', aliases: ['indie', 'alternative', 'bedroom pop'], emoji: '🌿', hue: 160, energy: 0.5, intensity: 0.5, valence: 0.55, mood: 'dreamy', mix: '{category} chill' },
  { id: 'electronic', label: 'Electronic', query: 'electronic edm', aliases: ['electronic', 'edm', 'house', 'techno', 'trance', 'garage'], emoji: '🎛️', hue: 190, energy: 0.85, intensity: 0.9, valence: 0.7, mood: 'driving', mix: '{category} mix' },
  { id: 'jazz', label: 'Jazz', query: 'jazz', aliases: ['jazz', 'bebop', 'swing', 'bossa nova'], emoji: '🎷', hue: 35, energy: 0.4, intensity: 0.4, valence: 0.55, mood: 'smoky', mix: '{category} standards' },
  { id: 'classical', label: 'Classical', query: 'classical music', aliases: ['classical', 'orchestra', 'symphony', 'piano', 'opera'], emoji: '🎻', hue: 260, energy: 0.3, intensity: 0.3, valence: 0.45, mood: 'still', mix: '{category} for focus' },
  { id: 'lofi', label: 'Lo-fi', query: 'lofi beats', aliases: ['lofi', 'lo-fi', 'lo fi', 'chillhop', 'study beats'], emoji: '☕', hue: 200, energy: 0.25, intensity: 0.2, valence: 0.5, mood: 'hazy', mix: '{category} study beats' },
  { id: 'chill', label: 'Chill', query: 'chill relaxing music', aliases: ['chill', 'relax', 'mellow', 'acoustic', 'easy listening'], emoji: '🌙', hue: 175, energy: 0.3, intensity: 0.25, valence: 0.6, mood: 'easy', mix: '{category} unwind' },
  { id: 'focus', label: 'Focus', query: 'focus study music', aliases: ['focus', 'study', 'concentration', 'deep work', 'instrumental'], emoji: '🎧', hue: 205, energy: 0.3, intensity: 0.25, valence: 0.5, mood: 'locked in', mix: '{category} study' },
  { id: 'party', label: 'Party', query: 'party dance hits', aliases: ['party', 'club', 'dance hits', 'anthem'], emoji: '🎉', hue: 320, energy: 0.9, intensity: 0.95, valence: 0.85, mood: 'peak time', mix: '{category} dance' },
  { id: 'workout', label: 'Workout', query: 'workout motivation music', aliases: ['workout', 'gym', 'motivation', 'beast mode'], emoji: '💪', hue: 15, energy: 0.95, intensity: 0.95, valence: 0.8, mood: 'pumped', mix: '{category} {category_short} mix' },
  { id: 'romance', label: 'Romance', query: 'romantic love songs', aliases: ['romantic', 'love songs', 'slow jam'], emoji: '💖', hue: 345, energy: 0.35, intensity: 0.3, valence: 0.7, mood: 'tender', mix: '{category} love songs' },
  { id: 'sleep', label: 'Sleep', query: 'sleep music', aliases: ['sleep', 'lullaby', 'white noise', 'rain sounds'], emoji: '😴', hue: 240, energy: 0.1, intensity: 0.1, valence: 0.35, mood: 'sleepy', mix: '{category} ambience' },
  { id: 'indian', label: 'Indian', query: 'bollywood punjabi hits', aliases: ['bollywood', 'hindi', 'punjabi', 'tamil', 'telugu', 'indian'], emoji: '🪘', hue: 25, energy: 0.6, intensity: 0.65, valence: 0.7, mood: 'vibrant', mix: '{category} hits' },
];

export const CATEGORY_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

/** Old chip labels (from the 34-genre taxonomy) mapped onto the 16 categories,
 *  so nothing the app already shows or stores is orphaned. */
const LEGACY_TO_CATEGORY: Record<string, string> = {
  dnb: 'electronic', dubstep: 'electronic', synthwave: 'electronic', phonk: 'hiphop',
  metal: 'rock', punk: 'rock', grunge: 'rock',
  folk: 'indie', country: 'indie', blues: 'indie',
  ambient: 'chill', reggae: 'chill', funk: 'party', latin: 'party', afrobeats: 'party',
  kpop: 'pop', jpop: 'pop', gaming: 'electronic',
};

export function toCategoryId(genreId: string): string | null {
  if (CATEGORY_BY_ID.has(genreId)) return genreId;
  const mapped = LEGACY_TO_CATEGORY[genreId];
  return mapped && CATEGORY_BY_ID.has(mapped) ? mapped : null;
}

/* --------------------------- track → categories --------------------------- */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9&\-\s]/g, ' ').replace(/\s+/g, ' ').trim();

/* Pocket charts and compilations are how people actually discover a category,
   so they are not noise — but a track called "lofi hip hop radio" is not a
   *song*, and the app already knows how to play around those elsewhere. */
const chartishCache = new Map<string, boolean>();

/** Charts / essentials / guest-picked playlists that make a good instant queue. */
export function isChartish(t: Track): boolean {
  const key = `${t.id}|${t.title}|${t.artist}|${t.album || ''}`;
  const hit = chartishCache.get(key);
  if (hit !== undefined) return hit;
  const text = norm(`${t.title} ${t.album || ''} ${t.artist}`);
  const is = /(top \d+|chart|charts|essentials|greatest|best of|mixtape|playlist|radio|weekly)/.test(text)
    || /(top|best) (\d+ )?(songs|tracks|hits)/.test(text);
  if (chartishCache.size > 6000) chartishCache.clear();
  chartishCache.set(key, is);
  return is;
}

/** One search query per track, built from the strongest in-title signal it has. */
let queryCache = new Map<string, string>();
export function chartQuery(t: Track): string {
  const hit = queryCache.get(t.id);
  if (hit) return hit;
  const text = norm(`${t.title} ${t.album || ''}`);
  const q = text.split(' ').slice(0, 6).join(' ').trim() || norm(t.artist) || t.title;
  if (queryCache.size > 4000) queryCache = new Map();
  queryCache.set(t.id, q);
  return q;
}

/**
 * Which categories a track belongs to.
 *
 * Three passes, in order of confidence:
 *   1. an explicit genre word in the title/album ("Drum & Bass Mix") — trusted;
 *   2. the artist, matched against known names from the genre taxonomy;
 *   3. the title, matched against the same names, at lower confidence.
 * Anything unmatched by name gets a play-history inference from the caller
 * (see `categoryEvidence`), so a library of unknown artists still sorts itself.
 */
export function trackCategories(t: Track): string[] {
  const out: string[] = [];
  const add = (id: string) => { const c = toCategoryId(id); if (c && !out.includes(c)) out.push(c); };

  const titleAlbum = norm(`${t.title} ${t.album || ''}`);
  const artist = norm(t.artist);

  // 1 + 2: genre words, via the shared taxonomy (it carries artist names too).
  for (const g of inferGenres(`${t.title} ${t.artist} ${t.album || ''}`)) add(g.id);

  // 3: broad family words a taxonomy would miss on a title like "Bollywood Night".
  for (const c of CATEGORIES) {
    for (const alias of c.aliases) {
      if (alias.length < 4) continue; // avoid "pop" inside "popcaan"-style false hits
      if (titleAlbum.includes(alias) || artist.includes(alias)) { add(c.id); break; }
    }
  }
  return out;
}

/** The single best label for a track, for display ("Jazz" next to a row). */
export function primaryCategory(t: Track): string | null {
  const list = trackCategories(t);
  return list[0] || null;
}

/** Category labels for UI, with the names people actually use. */
export function categoryLabel(id: string): string {
  return CATEGORY_BY_ID.get(id)?.label || GENRE_BY_ID_LABEL(id);
}

function GENRE_BY_ID_LABEL(id: string): string {
  return GENRES.find((g) => g.id === id)?.label || id;
}

export function categoryQuery(id: string): string {
  return CATEGORY_BY_ID.get(id)?.query || 'music';
}

export function categoryEnergy(id: string): number {
  return CATEGORY_BY_ID.get(id)?.energy ?? 0.5;
}

/** Def shape the bar needs, kept compatible with the old chip payload. */
/** The minimum a chip needs to build a queue. */
export interface CategoryChipLike {
  id: string;
  label: string;
  seeds: string[];
}

export function categoryDef(id: string): CategoryDef | GenreDef | undefined {
  return CATEGORY_BY_ID.get(id) || GENRES.find((g) => g.id === id);
}
