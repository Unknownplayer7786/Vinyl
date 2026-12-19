import { useMemo } from 'react';
import type { Track, HistoryEntry, PlayStat, Settings, FollowedArtist, Playlist } from './types';
import { clamp } from './format';
import { useLibrary, type LibraryState } from '../state/library';

/* ------------------------------------------------------------------ */
/* Genre / mood taxonomy used to infer taste from metadata + queries.  */
/* ------------------------------------------------------------------ */
export interface GenreDef { id: string; label: string; keywords: string[]; energy: number; hue: number; query: string; }

export const GENRES: GenreDef[] = [
  { id: 'pop', label: 'Pop', keywords: ['harry styles', 'ariana grande', 'miley cyrus', 'selena gomez', 'camila cabello', 'post malone', 'justin bieber', 'katy perry', 'lady gaga', 'rihanna', 'beyonce', 'one direction', 'olivia', 'pop', 'taylor swift', 'dua lipa', 'weeknd', 'ariana', 'billie eilish', 'ed sheeran', 'sabrina carpenter', 'olivia rodrigo', 'charli xcx'], energy: 0.65, hue: 330, query: 'pop hits' },
  { id: 'rock', label: 'Rock', keywords: ['grateful dead', 'pink floyd', 'the doors', 'jimi hendrix', 'ac dc', 'guns n roses', 'bon jovi', 'journey', 'pearl jam', 'soundgarden', 'alice in chains', 'the killers', 'franz ferdinand', 'kings of leon', 'oasis', 'blur', 'u2', 'coldplay', 'imagine dragons', 'twenty one pilots', 'rock', 'nirvana', 'queen', 'led zeppelin', 'arctic monkeys', 'foo fighters', 'ac/dc', 'metallica', 'cranberries', 'radiohead', 'linkin park', 'muse'], energy: 0.8, hue: 10, query: 'rock classics' },
  { id: 'indie', label: 'Indie', keywords: ['vampire weekend', 'fleet foxes', 'sufjan', 'the national', 'arcade fire', 'haim', 'boygenius', 'big thief', 'alvvays', 'wolf alice', 'wet leg', 'soccer mommy', 'lorde', 'lana del rey', 'unknown mortal orchestra', 'indie', 'alternative', 'tame impala', 'mac demarco', 'cigarettes after sex', 'beach house', 'mitski', 'phoebe bridgers', 'strokes', 'clairo', 'gorillaz'], energy: 0.5, hue: 160, query: 'indie alternative' },
  { id: 'hiphop', label: 'Hip-Hop', keywords: ['kendrick lamar', 'asap rocky', 'playboi carti', '21 savage', 'lil baby', 'gunna', 'migos', 'cardi b', 'nicki minaj', 'nas', 'jay-z', 'outkast', 'missy elliott', 'lauryn hill', 'doja cat', 'jack harlow', 'post malone', 'drill', 'boom bap', 'hip hop', 'hip-hop', 'rap', 'trap', 'drake', 'kendrick', 'eminem', 'kanye', 'travis scott', 'juice wrld', 'tyler the creator', 'metro boomin', 'future', 'j cole'], energy: 0.75, hue: 45, query: 'hip hop rap' },
  { id: 'rnb', label: 'R&B / Soul', keywords: ['alicia keys', 'erykah badu', 'jill scott', 'h.e.r.', 'summer walker', 'giveon', 'lucky daye', 'snoh aalegra', 'maxwell', 'd angelo', 'boyz ii men', 'tlc', 'destiny s child', 'neo soul', 'quiet storm', 'r&b', 'rnb', 'soul', 'frank ocean', 'sza', 'the weeknd', 'daniel caesar', 'usher', 'brent faiyaz', 'kali uchis', 'steve lacy'], energy: 0.45, hue: 280, query: 'r&b soul' },
  { id: 'electronic', label: 'Electronic', keywords: ['martin garrix', 'marshmello', 'zedd', 'kygo', 'rufus du sol', 'bonobo', 'four tet', 'jamie xx', 'bicep', 'peggy gou', 'charlotte de witte', 'eric prydz', 'swedish house mafia', 'skrillex', 'flume', 'electronic', 'edm', 'house', 'techno', 'daft punk', 'avicii', 'calvin harris', 'deadmau5', 'disclosure', 'fred again', 'odesza', 'flume', 'kaytranada'], energy: 0.85, hue: 190, query: 'electronic edm' },
  { id: 'dnb', label: 'Drum & Bass', keywords: ['drum and bass', 'drum & bass', 'dnb', 'jungle', 'pendulum', 'sub focus', 'chase & status'], energy: 0.95, hue: 140, query: 'drum and bass' },
  { id: 'dubstep', label: 'Dubstep', keywords: ['dubstep', 'skrillex', 'bass music', 'riddim'], energy: 0.95, hue: 120, query: 'dubstep' },
  { id: 'lofi', label: 'Lo-fi', keywords: ['lofi girl', 'chilledcow', 'potsu', 'idealism', 'kupla', 'tomppabeats', 'j dilla', 'madlib', 'sleepless nights', 'lofi', 'lo-fi', 'lo fi', 'chillhop', 'study beats', 'chill beats', 'nujabes', 'jinsang'], energy: 0.25, hue: 200, query: 'lofi beats' },
  { id: 'chill', label: 'Chill', keywords: ['jack johnson', 'sade', 'enya', 'jose gonzalez', 'iron and wine', 'zero 7', 'air', 'morcheeba', 'acoustic chill', 'chill', 'relax', 'calm', 'mellow', 'acoustic', 'unwind', 'khruangbin', 'men i trust'], energy: 0.3, hue: 175, query: 'chill relaxing music' },
  { id: 'ambient', label: 'Ambient', keywords: ['ambient', 'drone', 'meditation', 'soundscape', 'brian eno', 'aphex twin', 'boards of canada'], energy: 0.15, hue: 220, query: 'ambient music' },
  { id: 'sleep', label: 'Sleep', keywords: ['sleep', 'lullaby', 'white noise', 'rain sounds', 'deep sleep'], energy: 0.1, hue: 240, query: 'sleep music' },
  { id: 'jazz', label: 'Jazz', keywords: ['brubeck', 'art blakey', 'monk', 'herbie hancock', 'oscar peterson', 'duke ellington', 'ella fitzgerald', 'nina simone', 'sonny rollins', 'charlie parker', 'dizzy gillespie', 'wes montgomery', 'stan getz', 'antonio carlos jobim', 'norah jones', 'gregory porter', 'kamasi washington', 'snarky puppy', 'smooth jazz', 'big band', 'blue note', 'jazz', 'miles davis', 'coltrane', 'bill evans', 'swing', 'bebop', 'bossa nova', 'chet baker', 'laufey'], energy: 0.4, hue: 35, query: 'jazz' },
  { id: 'classical', label: 'Classical', keywords: ['ravel', 'satie', 'vivaldi', 'handel', 'brahms', 'tchaikovsky', 'rachmaninoff', 'gustav holst', 'philip glass', 'max richter', 'nils frahm', 'yiruma', 'film score', 'soundtrack suite', 'classical', 'mozart', 'beethoven', 'bach', 'chopin', 'orchestra', 'symphony', 'piano sonata', 'ludovico einaudi', 'hans zimmer'], energy: 0.3, hue: 260, query: 'classical music' },
  { id: 'metal', label: 'Metal', keywords: ['metal', 'death metal', 'black metal', 'slipknot', 'iron maiden', 'system of a down', 'deftones', 'tool'], energy: 0.95, hue: 0, query: 'metal' },
  { id: 'punk', label: 'Punk', keywords: ['punk', 'green day', 'blink-182', 'sex pistols', 'ramones', 'paramore'], energy: 0.9, hue: 55, query: 'punk rock' },
  { id: 'country', label: 'Country', keywords: ['country', 'johnny cash', 'luke combs', 'morgan wallen', 'dolly parton', 'zach bryan'], energy: 0.5, hue: 30, query: 'country music' },
  { id: 'folk', label: 'Folk', keywords: ['folk', 'bon iver', 'fleet foxes', 'mumford', 'bob dylan', 'singer songwriter', 'hozier', 'sufjan stevens'], energy: 0.35, hue: 90, query: 'folk music' },
  { id: 'latin', label: 'Latin', keywords: ['latin', 'reggaeton', 'bad bunny', 'salsa', 'bachata', 'cumbia', 'despacito', 'karol g', 'peso pluma'], energy: 0.8, hue: 20, query: 'latin reggaeton' },
  { id: 'afrobeats', label: 'Afrobeats', keywords: ['afrobeats', 'afrobeat', 'burna boy', 'wizkid', 'davido', 'amapiano', 'rema', 'tyla'], energy: 0.75, hue: 70, query: 'afrobeats' },
  { id: 'kpop', label: 'K-Pop', keywords: ['k-pop', 'kpop', 'bts', 'blackpink', 'twice', 'stray kids', 'newjeans', 'aespa', 'seventeen'], energy: 0.8, hue: 300, query: 'k-pop' },
  { id: 'jpop', label: 'J-Pop', keywords: ['j-pop', 'jpop', 'j-rock', 'yoasobi', 'ado', 'kenshi yonezu', 'anime opening', 'fujii kaze'], energy: 0.75, hue: 340, query: 'j-pop' },
  { id: 'indian', label: 'Indian', keywords: ['bollywood', 'hindi', 'punjabi', 'arijit singh', 'diljit', 'ap dhillon', 'tamil', 'telugu', 'indian', 'ar rahman', 'pritam', 'anirudh', 'shreya ghoshal'], energy: 0.6, hue: 25, query: 'bollywood punjabi hits' },
  { id: 'phonk', label: 'Phonk', keywords: ['phonk', 'drift phonk', 'cowbell', 'sigma'], energy: 0.9, hue: 285, query: 'phonk' },
  { id: 'synthwave', label: 'Synthwave', keywords: ['synthwave', 'retrowave', 'outrun', 'vaporwave', 'the midnight', 'kavinsky'], energy: 0.6, hue: 290, query: 'synthwave retrowave' },
  { id: 'funk', label: 'Funk / Disco', keywords: ['funk', 'disco', 'bruno mars', 'earth wind', 'chic', 'groove', 'silk sonic', 'jamiroquai'], energy: 0.8, hue: 50, query: 'funk disco' },
  { id: 'blues', label: 'Blues', keywords: ['blues', 'bb king', 'muddy waters', 'stevie ray vaughan', 'john mayer'], energy: 0.4, hue: 210, query: 'blues' },
  { id: 'reggae', label: 'Reggae', keywords: ['reggae', 'bob marley', 'dancehall', 'ska'], energy: 0.5, hue: 110, query: 'reggae' },
  { id: 'workout', label: 'Workout', keywords: ['workout', 'gym', 'motivation', 'beast mode', 'pump up'], energy: 0.95, hue: 15, query: 'workout motivation music' },
  { id: 'focus', label: 'Focus', keywords: ['hania rani', 'olafur arnalds', 'instrumental study', 'grey noise', 'brown noise', 'focus', 'study', 'concentration', 'deep work', 'productivity'], energy: 0.3, hue: 205, query: 'focus study music' },
  { id: 'party', label: 'Party', keywords: ['party', 'club', 'dance hits', 'anthem'], energy: 0.9, hue: 320, query: 'party dance hits' },
  { id: 'romance', label: 'Romance', keywords: ['romantic', 'love songs', 'valentine', 'slow jam'], energy: 0.35, hue: 345, query: 'romantic love songs' },
  { id: 'gaming', label: 'Gaming', keywords: ['gaming', 'game soundtrack', 'ost', 'video game', 'league of legends', 'minecraft'], energy: 0.6, hue: 130, query: 'gaming music' },
];

export const GENRE_BY_ID = new Map(GENRES.map((g) => [g.id, g]));

export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[\[\(].*?[\]\)]/g, ' ').replace(/[^a-z0-9&\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const COMPOUND_BANDS = new Set([
  'earth, wind & fire',
  'crosby, stills & nash',
  'crosby, stills, nash & young',
  'emerson, lake & palmer',
  'simon & garfunkel',
  'hall & oates',
  'florence + the machine',
  'florence & the machine',
  'mumford & sons',
  'chase & status',
  'above & beyond',
  'angus & julia stone',
  'belle & sebastian',
  'tegan & sara',
  'run the jewels',
  'tyler, the creator',
]);

export function cleanArtistName(raw: string): string {
  return (raw || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s+Official$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits multi-artist strings (e.g. "Gorillaz, De La Soul", "Starboy feat. Daft Punk")
 * into clean individual artist names while preserving compound band names like
 * "Tyler, The Creator" or "Florence + The Machine".
 */
export function splitArtistCredits(raw: string): string[] {
  const cleaned = cleanArtistName(raw);
  if (!cleaned) return [];
  const lower = cleaned.toLowerCase();
  if (COMPOUND_BANDS.has(lower)) return [cleaned];

  // Protect "Tyler, The Creator" before comma splitting
  const guarded = cleaned.replace(/tyler,\s*the\s+creator/gi, 'Tyler__The__Creator');
  const parts = guarded
    .split(/\s*(?:,|;|\bfeat\.?\b|\bft\.?\b|\bwith\b|\bx\b)\s*\.?\s*/i)
    .flatMap((part) => {
      const p = part.replace(/Tyler__The__Creator/g, 'Tyler, The Creator').trim();
      if (!p) return [];
      if (COMPOUND_BANDS.has(p.toLowerCase())) return [p];
      if (/\s+&\s+/.test(p) && !/^the\s+/i.test(p.split(/\s+&\s+/)[1] || '')) {
        return p.split(/\s+&\s+/).map((s) => s.trim()).filter(Boolean);
      }
      return [p];
    })
    .map((p) => p.replace(/^\.+|\.+$/g, '').trim())
    .filter((p) => p.length > 1 && !/^unknown(\s+artist)?$/i.test(p));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  return out.length ? out : [cleaned];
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
export interface ScoredItem {
  key: string;
  label: string;
  score: number;
  raw: number;
  plays: number;
  skips: number;
  seconds: number;
  likes: number;
  lastPlayed: number;
  hue?: number;
}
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
  slotGenreAffinity?: Record<DaySlot, Record<string, number>>;
  slots: number[]; // 24 raw weighted counts
  slotsNormalized: number[];
  peakHour: number;
  currentSlot: DaySlot;
  /** Artists with next-to-no affinity (1 play, or more skips than plays).
   *  They quietly fade out of personalised mixes instead of the profile ever
   *  being wiped on a timer. */
  fadedArtists: { key: string; label: string; score: number }[];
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
  following?: FollowedArtist[];
  playlists?: Playlist[];
  settings: Pick<Settings, 'tasteHalfLifeDays' | 'discoveryIntensity' | 'personalization'> &
    Partial<Pick<Settings, 'tasteMutes'>>;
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

/**
 * True ONLY once the user has genuinely interacted with Vinyl (played/listened
 * to a track, liked a song, followed an artist, curated/imported a playlist, or
 * synced external taste stats). Cold-start trending chart tracks cached in
 * `lib.tracks` NEVER satisfy this predicate.
 */
export function hasTasteSignal(input: {
  history: HistoryEntry[];
  liked: string[];
  stats: Record<string, PlayStat>;
  following?: FollowedArtist[];
  playlists?: Playlist[];
  searchHistory?: string[];
}): boolean {
  if (input.history.some((h) => !h.skipped && (h.seconds || 0) >= 1)) return true;
  if (input.liked.length > 0) return true;
  for (const s of Object.values(input.stats || {})) {
    if ((s.count || 0) > 0 || (s.seconds || 0) >= 5) return true;
  }
  if ((input.following || []).some((f) => !f.auto)) return true;
  if ((input.playlists || []).some((p) => p.trackIds.length > 0 && !(p.tags || []).includes('vinyl-suggestion'))) return true;
  // Search intent: a user who deliberately looked artists/songs up has taste
  // signal even before the first full play lands in history.
  if ((input.searchHistory || []).some((q) => (q || '').trim().length >= 2)) return true;
  return false;
}

/**
 * Fast deterministic fingerprint of all user taste signals + time-of-day slot,
 * allowing personalized mixes on Home & For You to update automatically within
 * seconds whenever the user plays, likes, follows, or syncs new music.
 */
export function tasteSignature(input: {
  history: HistoryEntry[];
  liked: string[];
  stats: Record<string, PlayStat>;
  following?: FollowedArtist[];
  playlists?: Playlist[];
  searchHistory?: string[];
  settings?: { tasteMutes?: string[] };
}, now = Date.now()): string {
  const slot = slotOf(new Date(now).getHours());
  let totalPlays = 0;
  let totalSecBucket = 0;
  for (const s of Object.values(input.stats || {})) {
    totalPlays += s.count || 0;
    totalSecBucket += Math.floor((s.seconds || 0) / 20);
  }
  const latestHistory = input.history[0] ? `${input.history[0].trackId}:${Math.floor((input.history[0].seconds || 0) / 15)}` : '0';
  return [
    slot,
    input.history.length,
    latestHistory,
    input.liked.slice(0, 12).join(','),
    input.liked.length,
    totalPlays,
    totalSecBucket,
    (input.following || []).length,
    (input.playlists || []).length,
    (input.searchHistory || []).slice(0, 4).join(','),
    // Fading/restoring an artist must rebuild the mixes immediately.
    (input.settings?.tasteMutes || []).slice().sort().join(','),
  ].join('|');
}

export function buildTasteProfile(input: TasteInput, now = Date.now()): TasteProfile {
  const halfLife = Math.max(1, input.settings.tasteHalfLifeDays || 21);
  // Spotify's fast/slow interest model (Spotify Research, 2025): listener
  // intent lives on three time scales — roughly a week of fresh intent, a
  // month of medium-term drift, and months of stable interest. One decay
  // constant can't hold all three, so every listen is weighted by a blend:
  //   fast   = halfLife / 3   (fresh intent — the weekend ambient phase)
  //   med    = halfLife       (the user's knob, unchanged semantics)
  //   slow   = halfLife × 8   (stable core taste)
  // λ keeps the curve normalised at age 0 (0.45 + 0.30 + 0.25 = 1) and
  // strictly decreasing with age, so ordering invariants hold while recent
  // evidence lifts and ancient evidence lingers — exactly the "current
  // taste, not all-time taste" behaviour Discover Weekly runs on.
  const fastHL = Math.max(1, halfLife / 3);
  const slowHL = halfLife * 8;
  const decay = (at: number) => {
    const ageDays = Math.max(0, (now - at) / 86400000);
    const fast = Math.exp(-ageDays * Math.LN2 / fastHL);
    const med = Math.exp(-ageDays * Math.LN2 / halfLife);
    const slow = Math.exp(-ageDays * Math.LN2 / slowHL);
    return 0.25 * fast + 0.30 * med + 0.45 * slow;
  };

  const artists = new Map<string, ScoredItem>();
  const genres = new Map<string, ScoredItem>();
  const tracks = new Map<string, ScoredItem>();
  const slotGenreAffinity: Record<DaySlot, Record<string, number>> = {
    morning: {},
    afternoon: {},
    evening: {},
    night: {},
  };
  const slots = new Array(24).fill(0);
  let totalPlays = 0, totalSkips = 0, totalSeconds = 0, completionSum = 0, completionCount = 0;
  let energyWeighted = 0, energyWeight = 0;
  const uniqueArtists = new Set<string>();
  const historySeenTracks = new Map<string, number>();

  const bump = (
    map: Map<string, ScoredItem>,
    key: string,
    label: string,
    weight: number,
    opts: { play?: boolean; skip?: boolean; seconds?: number; hue?: number; playsDelta?: number },
  ) => {
    let it = map.get(key);
    if (!it) {
      it = { key, label, score: 0, raw: 0, plays: 0, skips: 0, seconds: 0, likes: 0, lastPlayed: 0, hue: opts.hue };
      map.set(key, it);
    }
    it.raw += weight;
    if (opts.playsDelta) it.plays += opts.playsDelta;
    else if (opts.play) it.plays++;
    if (opts.skip) it.skips++;
    if (opts.seconds) it.seconds += opts.seconds;
  };

  // 1. Session-by-session listening history (recency + completion ratio + circadian slot)
  for (const h of input.history) {
    const t = input.tracks[h.trackId];
    if (!t) continue;
    const w = decay(h.at);
    const duration = h.duration || t.duration || 0;
    const completed = h.completed ?? (duration > 0 ? clamp(h.seconds / duration, 0, 1) : (h.seconds >= 30 ? 0.9 : 0.5));
    const skipped = !!h.skipped;
    // Non-linear completion curve: full listens (>=85%) get strong Spotify-style boost; early skips (<25%) penalize
    const completionBoost = completed >= 0.85 ? 1.32 : (0.35 + 0.88 * completed);
    const base = skipped ? (completed < 0.25 ? -1.1 : -0.75) : completionBoost;
    const weight = w * base;

    const credits = splitArtistCredits(t.artist);
    credits.forEach((credit, idx) => {
      const aKey = credit.toLowerCase();
      const roleScale = idx === 0 ? 1 : 0.58;
      uniqueArtists.add(aKey);
      bump(artists, aKey, credit, weight * roleScale, {
        play: !skipped && idx === 0,
        skip: skipped && idx === 0,
        seconds: idx === 0 ? h.seconds : Math.round(h.seconds * 0.5),
      });
      const a = artists.get(aKey)!;
      a.lastPlayed = Math.max(a.lastPlayed, h.at);
    });

    bump(tracks, t.id, t.title, weight, { play: !skipped, skip: skipped, seconds: h.seconds });
    const tr = tracks.get(t.id)!;
    tr.lastPlayed = Math.max(tr.lastPlayed, h.at);
    if (!skipped) historySeenTracks.set(t.id, (historySeenTracks.get(t.id) || 0) + 1);

    const hour = new Date(h.at).getHours();
    const hSlot = slotOf(hour);
    const gs = trackGenres(t);
    for (const g of gs) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, weight * g.weight, { hue: def.hue });
      if (!skipped && weight > 0) {
        energyWeighted += weight * g.weight * def.energy;
        energyWeight += weight * g.weight;
        slotGenreAffinity[hSlot][g.id] = (slotGenreAffinity[hSlot][g.id] || 0) + weight * g.weight;
      }
    }
    slots[hour] += skipped ? 0.2 : 1;
    if (skipped) totalSkips++;
    else { totalPlays++; completionSum += completed; completionCount++; }
    totalSeconds += h.seconds;
  }

  // 2. Cumulative PlayStat reinforcement (captures lifetime repeat obsession + synced Spotify/Last.fm/ListenBrainz counts!)
  for (const st of Object.values(input.stats || {})) {
    const t = input.tracks[st.trackId];
    if (!t) continue;
    const historyCount = historySeenTracks.get(t.id) || 0;
    const extraPlays = Math.max(0, (st.count || 0) - historyCount);
    const repeatBoost = (st.count || 0) >= 2 ? 0.38 * Math.log2(1 + st.count) * decay(st.lastPlayed || now) : 0;
    const extraWeight = extraPlays > 0 ? Math.min(6.5, extraPlays * 0.65) * decay(st.lastPlayed || now) : 0;
    const totalStatWeight = repeatBoost + extraWeight;
    if (totalStatWeight <= 0) continue;

    if (extraPlays > 0) {
      totalPlays += extraPlays;
      totalSeconds += Math.max(0, (st.seconds || 0) - (tracks.get(t.id)?.seconds || 0));
    }

    const credits = splitArtistCredits(t.artist);
    credits.forEach((credit, idx) => {
      const aKey = credit.toLowerCase();
      uniqueArtists.add(aKey);
      bump(artists, aKey, credit, totalStatWeight * (idx === 0 ? 1 : 0.55), {
        playsDelta: idx === 0 ? extraPlays : 0,
      });
      const a = artists.get(aKey)!;
      a.lastPlayed = Math.max(a.lastPlayed, st.lastPlayed || 0);
    });
    bump(tracks, t.id, t.title, totalStatWeight, { playsDelta: extraPlays });
    for (const g of trackGenres(t)) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, totalStatWeight * 0.85 * g.weight, { hue: def.hue });
      energyWeighted += totalStatWeight * g.weight * def.energy;
      energyWeight += totalStatWeight * g.weight;
    }
  }

  // 3. Explicit Likes (strong positive affinity)
  for (const id of input.liked) {
    const t = input.tracks[id];
    if (!t) continue;
    const w = 1.45 * decay(t.addedAt || now);
    const credits = splitArtistCredits(t.artist);
    credits.forEach((credit, idx) => {
      const aKey = credit.toLowerCase();
      uniqueArtists.add(aKey);
      bump(artists, aKey, credit, w * (idx === 0 ? 1 : 0.6), {});
      if (idx === 0) artists.get(aKey)!.likes++;
    });
    bump(tracks, t.id, t.title, w * 0.9, {});
    tracks.get(t.id)!.likes++;
    for (const g of trackGenres(t)) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, w * 0.85 * g.weight, { hue: def.hue });
    }
  }

  // 4. Followed Artists (explicit artist endorsement)
  for (const f of input.following || []) {
    const clean = cleanArtistName(f.name);
    if (!clean) continue;
    const aKey = clean.toLowerCase();
    uniqueArtists.add(aKey);
    const w = f.auto ? 0.45 : 1.5;
    bump(artists, aKey, clean, w, {});
  }

  // 5. User-curated / Imported Playlists (excludes auto-generated vinyl-suggestion snapshots)
  for (const pl of input.playlists || []) {
    if ((pl.tags || []).includes('vinyl-suggestion')) continue;
    const perTrackWeight = clamp(0.9 / Math.sqrt(Math.max(1, pl.trackIds.length / 8)), 0.22, 0.9);
    for (const tid of pl.trackIds.slice(0, 120)) {
      const t = input.tracks[tid];
      if (!t) continue;
      const credits = splitArtistCredits(t.artist);
      credits.forEach((credit, idx) => {
        const aKey = credit.toLowerCase();
        uniqueArtists.add(aKey);
        bump(artists, aKey, credit, perTrackWeight * (idx === 0 ? 1 : 0.5), {});
      });
      for (const g of trackGenres(t)) {
        const def = GENRE_BY_ID.get(g.id)!;
        bump(genres, g.id, def.label, perTrackWeight * 0.7 * g.weight, { hue: def.hue });
      }
    }
  }

  // 6. Search queries reveal immediate listening intent
  input.searchHistory.forEach((q, i) => {
    const w = 0.34 / (1 + i * 0.2);
    for (const g of inferGenres(q)) {
      const def = GENRE_BY_ID.get(g.id)!;
      bump(genres, g.id, def.label, w * g.weight, { hue: def.hue });
    }
  });

  const mutedKeys = new Set((input.settings?.tasteMutes || []).map((m) => m.toLowerCase()));
  const normalize = (map: Map<string, ScoredItem>): ScoredItem[] => {
    const arr = Array.from(map.values());
    const max = Math.max(0.0001, ...arr.map((x) => x.raw));
    for (const it of arr) it.score = clamp(it.raw / max, 0, 1);
    return arr.sort((a, b) => b.raw - a.raw);
  };

  const artistList = normalize(artists)
    .filter((x) => x.raw > 0 && !mutedKeys.has(x.key))
    .slice(0, 20);
  const genreList = normalize(genres).filter((x) => x.raw > 0).slice(0, 12);
  const trackList = normalize(tracks).filter((x) => x.raw > 0).slice(0, 24);
  const artistIndex: Record<string, ScoredItem> = {};
  for (const a of artists.values()) if (!mutedKeys.has(a.key)) artistIndex[a.key] = a;
  const genreIndex: Record<string, ScoredItem> = {};
  for (const g of genres.values()) genreIndex[g.key] = g;

  const maxSlot = Math.max(1, ...slots);
  const slotsNormalized = slots.map((s) => s / maxSlot);
  const peakHour = slots.indexOf(Math.max(...slots));
  const energy = energyWeight > 0 ? clamp(energyWeighted / energyWeight, 0, 1) : 0.5;
  const novelty = clamp((uniqueArtists.size / Math.max(1, totalPlays)) * 1.5, 0, 1);
  const completion = completionCount > 0 ? clamp(completionSum / completionCount, 0, 1) : 0.75;
  const followSignal = (input.following || []).filter((f) => !f.auto).length * 2;
  const confidence = clamp((totalPlays + input.liked.length * 2 + followSignal) / 36, 0, 1);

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
  if (artistList[0] && artistList[0].raw > 0 && (artistList[0].plays >= 2 || artistList[0].likes >= 1)) tags.push(`${artistList[0].label} fan`);

  const faded: { key: string; label: string; score: number }[] = Array.from(artists.values())
    .filter((a) => !mutedKeys.has(a.key))
    .map((a) => ({ key: a.key, label: a.label, score: clamp(a.raw / Math.max(0.0001, Math.max(...Array.from(artists.values()).map((x) => x.raw))), 0, 1), plays: a.plays, skips: a.skips }))
    .filter((a) => a.score > 0 && a.score < 0.18 && (a.plays <= 1 || a.skips > a.plays))
    .sort((a, b) => a.score - b.score)
    .slice(0, 8)
    .map(({ key, label, score }) => ({ key, label, score }));

  return {
    fadedArtists: faded,
    generatedAt: now,
    totalPlays, totalSkips, totalSeconds,
    uniqueArtists: uniqueArtists.size,
    artists: artistList, genres: genreList, tracks: trackList,
    artistIndex, genreIndex,
    slotGenreAffinity,
    slots, slotsNormalized, peakHour,
    currentSlot: slotOf(new Date(now).getHours()),
    energy, novelty, completion, confidence,
    tags: tags.slice(0, 6),
  };
}

export interface FrequentArtistInfo {
  key: string;
  name: string;
  channelId?: string;
  thumbnail?: string;
  score: number;
  plays: number;
  likes: number;
  followed: boolean;
  tracks: Track[];
}

/**
 * Returns the user's genuinely frequented/loved/followed artists in priority
 * order, enriched with local tracks, artwork, and channelId.
 */
export function frequentArtists(
  lib: Pick<LibraryState, 'tracks' | 'liked' | 'stats' | 'history' | 'following' | 'playlists'>,
  profile: TasteProfile,
  limit = 6,
): FrequentArtistInfo[] {
  const followByKey = new Map<string, FollowedArtist>();
  for (const f of lib.following || []) {
    followByKey.set(cleanArtistName(f.name).toLowerCase(), f);
  }

  const byKey = new Map<string, Track[]>();
  const thumbByKey = new Map<string, string>();
  const chanByKey = new Map<string, string>();

  for (const t of Object.values(lib.tracks)) {
    for (const credit of splitArtistCredits(t.artist)) {
      const k = credit.toLowerCase();
      const arr = byKey.get(k) || [];
      arr.push(t);
      byKey.set(k, arr);
      if (t.thumbnail && !thumbByKey.has(k)) thumbByKey.set(k, t.thumbnail);
      if (t.channelId && credit.toLowerCase() === splitArtistCredits(t.artist)[0]?.toLowerCase() && !chanByKey.has(k)) {
        chanByKey.set(k, t.channelId);
      }
    }
  }

  const out: FrequentArtistInfo[] = [];
  for (const a of profile.artists) {
    const fol = followByKey.get(a.key);
    const hasEngagement = a.plays >= 1 || a.likes >= 1 || Boolean(fol && !fol.auto) || a.raw >= 0.45;
    if (!hasEngagement) continue;
    const localTracks = byKey.get(a.key) || [];
    out.push({
      key: a.key,
      name: fol?.name || a.label,
      channelId: fol?.id || chanByKey.get(a.key),
      thumbnail: fol?.thumbnail || thumbByKey.get(a.key),
      score: a.score,
      plays: a.plays,
      likes: a.likes,
      followed: Boolean(fol),
      tracks: localTracks,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Checks whether an artist is genuinely frequented, liked, followed, or saved
 * by the user (filtering out untouched background chart cache tracks).
 */
export function isFrequentedArtist(
  artistRaw: string,
  lib: Pick<LibraryState, 'liked' | 'stats' | 'history' | 'following' | 'playlists' | 'tracks'>,
  profile: TasteProfile,
): boolean {
  const credits = splitArtistCredits(artistRaw);
  const followedKeys = new Set((lib.following || []).map((f) => cleanArtistName(f.name).toLowerCase()));
  for (const c of credits) {
    const k = c.toLowerCase();
    if (followedKeys.has(k)) return true;
    const a = profile.artistIndex[k];
    if (a && (a.plays >= 1 || a.likes >= 1 || a.raw >= 0.4)) return true;
  }
  return false;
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
  slotBias?: boolean; // boost tracks matching current time-of-day vibe
}

const BAD_TITLE = /full album|full ep|\b1 hour\b|\b2 hour\b|\b10 hours?\b|compilation|karaoke|instrumental version|nightcore|sped up|slowed|reverb|8d audio|reaction|review|tutorial|lesson/i;

export function scoreTrackForTaste(track: Track, profile: TasteProfile, opts: ScoreOpts = {}): number {
  let score = 0;
  const credits = splitArtistCredits(track.artist);
  let matchedKnown = false;

  credits.forEach((credit, idx) => {
    const k = credit.toLowerCase();
    const a = profile.artistIndex[k];
    const scale = idx === 0 ? 1 : 0.55;
    if (a) {
      matchedKnown = true;
      score += 3.35 * a.score * scale;
      if (a.skips > a.plays && a.skips >= 2) score -= 2.6 * scale;
    }
    if (opts.knownArtists?.has(k)) matchedKnown = true;
  });

  const slotMap = profile.slotGenreAffinity?.[profile.currentSlot];
  for (const g of trackGenres(track)) {
    const gs = profile.genreIndex[g.id];
    if (gs) score += 2.3 * gs.score * g.weight;
    if (opts.slotBias !== false && slotMap?.[g.id]) {
      score += Math.min(0.85, slotMap[g.id] * 0.25) * g.weight;
    }
  }
  if (!matchedKnown) score += 1.55 * profile.novelty * (opts.discovery ?? 0.5) * (opts.noveltyBias ?? 1);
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
    [lib.history, lib.liked, lib.stats, lib.tracks, lib.following, lib.playlists, lib.searchHistory, lib.settings.tasteHalfLifeDays, lib.settings.discoveryIntensity],
  );
}

export function profileFromLibrary(lib: LibraryState): TasteProfile {
  return buildTasteProfile(lib);
}
