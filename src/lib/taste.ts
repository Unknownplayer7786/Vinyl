import { useMemo } from 'react';
import type { Track, HistoryEntry, PlayStat, Settings } from './types';
import { clamp } from './format';
import { useLibrary, type LibraryState } from '../state/library';

/* ------------------------------------------------------------------ */
/* Genre / mood taxonomy used to infer taste from metadata + queries.  */
/* ------------------------------------------------------------------ */
export interface GenreDef { id: string; label: string; keywords: string[]; energy: number; hue: number; query: string; }

export const GENRES: GenreDef[] = [
  { id: 'pop', label: 'Pop', keywords: ['pop', 'taylor swift', 'dua lipa', 'weeknd', 'ariana', 'billie eilish', 'ed sheeran'], energy: 0.65, hue: 330, query: 'pop hits' },
  { id: 'rock', label: 'Rock', keywords: ['rock', 'nirvana', 'queen', 'led zeppelin', 'arctic monkeys', 'foo fighters', 'ac/dc', 'metallica'], energy: 0.8, hue: 10, query: 'rock classics' },
  { id: 'indie', label: 'Indie', keywords: ['indie', 'alternative', 'tame impala', 'mac demarco', 'cigarettes after sex', 'beach house'], energy: 0.5, hue: 160, query: 'indie alternative' },
  { id: 'hiphop', label: 'Hip-Hop', keywords: ['hip hop', 'hip-hop', 'rap', 'trap', 'drake', 'kendrick', 'eminem', 'kanye', 'travis scott', 'juice wrld'], energy: 0.75, hue: 45, query: 'hip hop rap' },
  { id: 'rnb', label: 'R&B / Soul', keywords: ['r&b', 'rnb', 'soul', 'frank ocean', 'sza', 'the weeknd', 'daniel caesar', 'usher'], energy: 0.45, hue: 280, query: 'r&b soul' },
  { id: 'electronic', label: 'Electronic', keywords: ['electronic', 'edm', 'house', 'techno', 'daft punk', 'avicii', 'calvin harris', 'deadmau5', 'disclosure'], energy: 0.85, hue: 190, query: 'electronic edm' },
  { id: 'dnb', label: 'Drum & Bass', keywords: ['drum and bass', 'drum & bass', 'dnb', 'jungle', 'pendulum'], energy: 0.95, hue: 140, query: 'drum and bass' },
  { id: 'dubstep', label: 'Dubstep', keywords: ['dubstep', 'skrillex', 'bass music', 'riddim'], energy: 0.95, hue: 120, query: 'dubstep' },
  { id: 'lofi', label: 'Lo-fi', keywords: ['lofi', 'lo-fi', 'lo fi', 'chillhop', 'study beats', 'chill beats'], energy: 0.25, hue: 200, query: 'lofi beats' },
  { id: 'chill', label: 'Chill', keywords: ['chill', 'relax', 'calm', 'mellow', 'acoustic', 'unwind'], energy: 0.3, hue: 175, query: 'chill relaxing music' },
  { id: 'ambient', label: 'Ambient', keywords: ['ambient', 'drone', 'meditation', 'soundscape', 'brian eno'], energy: 0.15, hue: 220, query: 'ambient music' },
  { id: 'sleep', label: 'Sleep', keywords: ['sleep', 'lullaby', 'white noise', 'rain sounds', 'deep sleep'], energy: 0.1, hue: 240, query: 'sleep music' },
  { id: 'jazz', label: 'Jazz', keywords: ['jazz', 'miles davis', 'coltrane', 'bill evans', 'swing', 'bebop', 'bossa nova'], energy: 0.4, hue: 35, query: 'jazz' },
  { id: 'classical', label: 'Classical', keywords: ['classical', 'mozart', 'beethoven', 'bach', 'chopin', 'orchestra', 'symphony', 'piano sonata'], energy: 0.3, hue: 260, query: 'classical music' },
  { id: 'metal', label: 'Metal', keywords: ['metal', 'death metal', 'black metal', 'slipknot', 'iron maiden', 'system of a down'], energy: 0.95, hue: 0, query: 'metal' },
  { id: 'punk', label: 'Punk', keywords: ['punk', 'green day', 'blink-182', 'sex pistols', 'ramones'], energy: 0.9, hue: 55, query: 'punk rock' },
  { id: 'country', label: 'Country', keywords: ['country', 'johnny cash', 'luke combs', 'morgan wallen', 'dolly parton'], energy: 0.5, hue: 30, query: 'country music' },
  { id: 'folk', label: 'Folk', keywords: ['folk', 'bon iver', 'fleet foxes', 'mumford', 'bob dylan', 'singer songwriter'], energy: 0.35, hue: 90, query: 'folk music' },
  { id: 'latin', label: 'Latin', keywords: ['latin', 'reggaeton', 'bad bunny', 'salsa', 'bachata', 'cumbia', 'despacito'], energy: 0.8, hue: 20, query: 'latin reggaeton' },
  { id: 'afrobeats', label: 'Afrobeats', keywords: ['afrobeats', 'afrobeat', 'burna boy', 'wizkid', 'davido', 'amapiano'], energy: 0.75, hue: 70, query: 'afrobeats' },
  { id: 'kpop', label: 'K-Pop', keywords: ['k-pop', 'kpop', 'bts', 'blackpink', 'twice', 'stray kids', 'newjeans'], energy: 0.8, hue: 300, query: 'k-pop' },
  { id: 'jpop', label: 'J-Pop', keywords: ['j-pop', 'jpop', 'j-rock', 'yoasobi', 'ado', 'kenshi yonezu', 'anime opening'], energy: 0.75, hue: 340, query: 'j-pop' },
  { id: 'indian', label: 'Indian', keywords: ['bollywood', 'hindi', 'punjabi', 'arijit singh', 'diljit', 'ap dhillon', 'tamil', 'telugu', 'indian'], energy: 0.6, hue: 25, query: 'bollywood punjabi hits' },
  { id: 'phonk', label: 'Phonk', keywords: ['phonk', 'drift phonk', 'cowbell', 'sigma'], energy: 0.9, hue: 285, query: 'phonk' },
  { id: 'synthwave', label: 'Synthwave', keywords: ['synthwave', 'retrowave', 'outrun', 'vaporwave', 'the midnight'], energy: 0.6, hue: 290, query: 'synthwave retrowave' },
  { id: 'funk', label: 'Funk / Disco', keywords: ['funk', 'disco', 'bruno mars', 'earth wind', 'chic', 'groove'], energy: 0.8, hue: 50, query: 'funk disco' },
  { id: 'blues', label: 'Blues', keywords: ['blues', 'bb king', 'muddy waters', 'stevie ray vaughan'], energy: 0.4, hue: 210, query: 'blues' },
  { id: 'reggae', label: 'Reggae', keywords: ['reggae', 'bob marley', 'dancehall', 'ska'], energy: 0.5, hue: 110, query: 'reggae' },
  { id: 'workout', label: 'Workout', keywords: ['workout', 'gym', 'motivation', 'beast mode', 'pump up'], energy: 0.95, hue: 15, query: 'workout motivation music' },
  { id: 'focus', label: 'Focus', keywords: ['focus', 'study', 'concentration', 'deep work', 'productivity'], energy: 0.3, hue: 205, query: 'focus study music' },
  { id: 'party', label: 'Party', keywords: ['party', 'club', 'dance hits', 'anthem'], energy: 0.9, hue: 320, query: 'party dance hits' },
  { id: 'romance', label: 'Romance', keywords: ['romantic', 'love songs', 'valentine', 'slow jam'], energy: 0.35, hue: 345, query: 'romantic love songs' },
  { id: 'gaming', label: 'Gaming', keywords: ['gaming', 'game soundtrack', 'ost', 'video game', 'league of legends', 'minecraft'], energy: 0.6, hue: 130, query: 'gaming music' },
];

export const GENRE_BY_ID = new Map(GENRES.map((g) => [g.id, g]));

export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[\[\(].*?[\]\)]/g, ' ').replace(/[^a-z0-9&\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Infer genres from a free-text string (title + artist + album, or a search query). */
export function inferGenres(text: string): { id: string; weight: number }[] {
  const norm = normalizeText(text);
  if (!norm) return [];
  const hits: { id: string; weight: number }[] = [];
  for (const g of GENRES) {
    let score = 0;
    for (const kw of g.keywords) {
      if (norm.includes(kw)) score += kw.includes(' ') ? 1.4 : 1;
    }
    if (score > 0) hits.push({ id: g.id, weight: Math.min(1, score / 2) });
  }
  hits.sort((a, b) => b.weight - a.weight);
  return hits.slice(0, 3);
}

export function trackGenres(t: Track): { id: string; weight: number }[] {
  return inferGenres(`${t.title} ${t.artist} ${t.album || ''}`);
}

/* ------------------------------------------------------------------ */
/* Taste profile                                                       */
/* ------------------------------------------------------------------ */
export interface ScoredItem { key: string; label: string; score: number; raw: number; plays: number; skips: number; seconds: number; likes: number; lastPlayed: number; hue?: number; }
export type DaySlot = 'morning' | 'afternoon' | 'evening' | 'night';

export interface TasteProfile {
  generatedAt: number;
  totalPlays: number;
  totalSkips: number;
  totalSeconds: number;
  uniqueArtists: number;
  artists: ScoredItem[];
  genres: ScoredItem[];
  tracks: ScoredItem[];
  artistIndex: Record<string, ScoredItem>;
  genreIndex: Record<string, ScoredItem>;
  slots: number[]; // 24 raw weighted counts
  slotsNormalized: number[];
  peakHour: number;
  currentSlot: DaySlot;
  energy: number; // 0..1
  novelty: number; // 0..1
  completion: number; // 0..1
  confidence: number; // 0..1
  tags: string[];
}

export interface TasteInput {
  tracks: Record<string, Track>;
  history: HistoryEntry[];
  liked: string[];
  stats: Record<string, PlayStat>;
  searchHistory: string[];
  settings: Pick<Settings, 'tasteHalfLifeDays' | 'discoveryIntensity' | 'personalization'>;
}

export function slotOf(hour: number): DaySlot {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

export const SLOT_LABEL: Record<DaySlot, string> = {
  morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Late night',
};

export function buildTasteProfile(input: TasteInput, now = Date.now()): TasteProfile {
  const halfLife = Math.max(1, input.settings.tasteHalfLifeDays || 21);
  const decay = (at: number) => Math.exp(-Math.max(0, (now - at) / 86400000) * Math.LN2 / halfLife);

  const artists = new Map<string, ScoredItem>();
  const genres = new Map<string, ScoredItem>();
  const tracks = new Map<string, ScoredItem>();
  const slots = new Array(24).fill(0);
  let totalPlays = 0, totalSkips = 0, totalSeconds = 0, completionSum = 0, completionCount = 0;
  let energyWeighted = 0, energyWeight = 0;
  const uniqueArtists = new Set<string>();

  const bump = (map: Map<string, ScoredItem>, key: string, label: string, weight: number, opts: { play?: boolean; skip?: boolean; seconds?: number; hue?: number }) => {
    let it = map.get(key);
    if (!it) { it = { key, label, score: 0, raw: 0, plays: 0, skips: 0, seconds: 0, likes: 0, lastPlayed: 0, hue: opts.hue }; map.set(key, it); }
    it.raw += weight;
    if (opts.play) it.plays++;
    if (opts.skip) it.skips++;
    if (opts.seconds) it.seconds += opts.seconds;
  };

  for (const h of input.history) {
    const t = input.tracks[h.trackId];
    if (!t) continue;
    const w = decay(h.at);
    const duration = h.duration || t.duration || 0;
    const completed = h.completed ?? (duration > 0 ? clamp(h.seconds / duration, 0, 1) : (h.seconds >= 30 ? 0.9 : 0.5));
    const skipped = !!h.skipped;
    const base = skipped ? -0.9 : (0.35 + 0.85 * completed);
    const weight = w * base;
    const aKey = t.artist.toLowerCase();
    uniqueArtists.add(aKey);
    bump(artists, aKey, t.artist, weight, { play: !skipped, skip: skipped, seconds: h.seconds });
    bump(tracks, t.id, t.title, weight, { play: !skipped, skip: skipped, seconds: h.seconds });
    const gs = trackGenres(t);
    for (const g of gs) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, weight * g.weight, { hue: def.hue });
      if (!skipped && weight > 0) { energyWeighted += weight * g.weight * def.energy; energyWeight += weight * g.weight; }
    }
    const hour = new Date(h.at).getHours();
    slots[hour] += skipped ? 0.2 : 1;
    if (skipped) totalSkips++; else { totalPlays++; completionSum += completed; completionCount++; }
    totalSeconds += h.seconds;
    const a = artists.get(aKey)!; a.lastPlayed = Math.max(a.lastPlayed, h.at);
    const tr = tracks.get(t.id)!; tr.lastPlayed = Math.max(tr.lastPlayed, h.at);
  }

  // Likes are strong positive signals.
  for (const id of input.liked) {
    const t = input.tracks[id];
    if (!t) continue;
    const w = 1.2 * decay(t.addedAt || now);
    const aKey = t.artist.toLowerCase();
    bump(artists, aKey, t.artist, w, {});
    artists.get(aKey)!.likes++;
    bump(tracks, t.id, t.title, w * 0.8, {});
    tracks.get(t.id)!.likes++;
    for (const g of trackGenres(t)) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, w * 0.8 * g.weight, { hue: def.hue });
    }
  }

  // Search queries reveal intent even without plays.
  input.searchHistory.forEach((q, i) => {
    const w = 0.3 / (1 + i * 0.2);
    for (const g of inferGenres(q)) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, w * g.weight, { hue: def.hue });
    }
  });

  const normalize = (map: Map<string, ScoredItem>): ScoredItem[] => {
    const arr = Array.from(map.values());
    const max = Math.max(0.0001, ...arr.map((x) => x.raw));
    for (const it of arr) it.score = clamp(it.raw / max, 0, 1);
    return arr.sort((a, b) => b.raw - a.raw);
  };

  const artistList = normalize(artists).filter((x) => x.raw > 0).slice(0, 15);
  const genreList = normalize(genres).filter((x) => x.raw > 0).slice(0, 10);
  const trackList = normalize(tracks).filter((x) => x.raw > 0).slice(0, 20);
  const artistIndex: Record<string, ScoredItem> = {};
  for (const a of artists.values()) artistIndex[a.key] = a;
  const genreIndex: Record<string, ScoredItem> = {};
  for (const g of genres.values()) genreIndex[g.key] = g;

  const maxSlot = Math.max(1, ...slots);
  const slotsNormalized = slots.map((s) => s / maxSlot);
  const peakHour = slots.indexOf(Math.max(...slots));
  const energy = energyWeight > 0 ? clamp(energyWeighted / energyWeight, 0, 1) : 0.5;
  const novelty = clamp((uniqueArtists.size / Math.max(1, totalPlays)) * 1.5, 0, 1);
  const completion = completionCount > 0 ? clamp(completionSum / completionCount, 0, 1) : 0.7;
  const confidence = clamp((totalPlays + input.liked.length * 2) / 40, 0, 1);

  const tags: string[] = [];
  if (confidence < 0.15) tags.push('Warming up');
  if (peakHour >= 22 || peakHour < 5) tags.push('Night owl');
  else if (peakHour >= 5 && peakHour < 10) tags.push('Early bird');
  if (energy > 0.72) tags.push('High energy');
  else if (energy < 0.38) tags.push('Chill seeker');
  if (novelty > 0.55) tags.push('Explorer');
  else if (novelty < 0.3 && totalPlays > 8) tags.push('Loyal listener');
  if (completion > 0.85 && totalPlays > 5) tags.push('Completionist');
  if (totalSkips > totalPlays * 0.4 && totalSkips > 3) tags.push('Quick skipper');
  if (genreList[0]) tags.push(`${genreList[0].label} head`);
  if (artistList[0] && artistList[0].raw > 0 && artistList[0].plays >= 3) tags.push(`${artistList[0].label} fan`);

  return {
    generatedAt: now,
    totalPlays, totalSkips, totalSeconds,
    uniqueArtists: uniqueArtists.size,
    artists: artistList, genres: genreList, tracks: trackList,
    artistIndex, genreIndex,
    slots, slotsNormalized, peakHour,
    currentSlot: slotOf(new Date(now).getHours()),
    energy, novelty, completion, confidence,
    tags: tags.slice(0, 6),
  };
}

/* ------------------------------------------------------------------ */
/* Candidate scoring                                                   */
/* ------------------------------------------------------------------ */
export interface ScoreOpts {
  recentIds?: Set<string>;
  discovery?: number; // 0..1
  hideExplicit?: boolean;
  knownArtists?: Set<string>;
  noveltyBias?: number; // extra multiplier for unknown artists
}

const BAD_TITLE = /full album|full ep|\b1 hour\b|\b2 hour\b|\b10 hours?\b|compilation|karaoke|instrumental version|nightcore|sped up|slowed|reverb|8d audio|reaction|review|tutorial|lesson/i;

export function scoreTrackForTaste(track: Track, profile: TasteProfile, opts: ScoreOpts = {}): number {
  let score = 0;
  const a = profile.artistIndex[track.artist.toLowerCase()];
  if (a) score += 3.2 * a.score;
  if (a && a.skips > a.plays && a.skips >= 2) score -= 2.5;
  for (const g of trackGenres(track)) {
    const gs = profile.genreIndex[g.id];
    if (gs) score += 2.2 * gs.score * g.weight;
  }
  const known = opts.knownArtists ? opts.knownArtists.has(track.artist.toLowerCase()) : !!a;
  if (!known) score += 1.5 * profile.novelty * (opts.discovery ?? 0.5) * (opts.noveltyBias ?? 1);
  if (opts.recentIds?.has(track.id)) score -= 5;
  const d = track.duration || 0;
  if (d > 0) {
    if (d < 45) score -= 1.5;
    else if (d > 720) score -= 1.5;
    if (d > 1200) score -= 3;
  }
  if (BAD_TITLE.test(track.title)) score -= 1.6;
  if (opts.hideExplicit && track.explicit) score -= 100;
  return score;
}

export function rankTracks(tracks: Track[], profile: TasteProfile, opts: ScoreOpts = {}): Track[] {
  return tracks
    .map((t) => ({ t, s: scoreTrackForTaste(t, profile, opts) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t);
}

/** 0..100 "taste match" for a set of tracks. */
export function tasteMatch(tracks: Track[], profile: TasteProfile): number {
  if (!tracks.length) return 0;
  const avg = tracks.reduce((s, t) => s + scoreTrackForTaste(t, profile), 0) / tracks.length;
  return Math.round(clamp(52 + avg * 9, 5, 99));
}

/* ------------------------------------------------------------------ */
/* React hook                                                          */
/* ------------------------------------------------------------------ */
export function useTaste(): TasteProfile {
  const lib = useLibrary();
  return useMemo(
    () => buildTasteProfile(lib),
    [lib.history, lib.liked, lib.stats, lib.tracks, lib.searchHistory, lib.settings.tasteHalfLifeDays, lib.settings.discoveryIntensity],
  );
}

export function profileFromLibrary(lib: LibraryState): TasteProfile {
  return buildTasteProfile(lib);
}
