import { useSyncExternalStore } from 'react';
import type { Track } from './types';
import { library } from '../state/library';
import { account } from '../state/account';
import { musicCharts, search, relatedTracks, channelTracks } from './api';
import { fetchOpenCreatorRadar } from './openmusic';
import { diversifyMixTracks } from './recommend';
import {
  buildTasteProfile, GENRE_BY_ID, splitArtistCredits, hasTasteSignal,
  frequentArtists, tasteSignature,
  type TasteProfile, type FrequentArtistInfo,
} from './taste';
import { mapLimit } from './syncUtils';

/* ------------------------------------------------------------------ */
/* Home feed                                                           */
/*                                                                     */
/* Two sources, no placeholders:                                       */
/*  · Trending — live regional music charts (real songs, real artwork)  */
/*  · For-you rows — rebuilt from the taste profile whenever the        */
/*    library changes, including right after a cloud pull, so a signed  */
/*    in device immediately shows the taste synced from other devices.  */
/* ------------------------------------------------------------------ */

export interface HomeRow {
  id: string;
  title: string;
  subtitle: string;
  tracks: Track[];
  hue: number;
}

/** A Spotify-style "more like <artist>" spotlight built around one artist the
 *  user actually listens to: circular avatar, recommended songs, a radio mix,
 *  and the artist's albums — still albums are real search results, never cache. */
export interface ArtistSpotlight {
  key: string;
  name: string;
  avatar?: string;
  channelId?: string;
  followed: boolean;
  plays: number;
  hue: number;
  songs: Track[];
  radio: Track[];
  albums: { id: string; title: string; thumbnail?: string; year?: string }[];
}

export interface HomeFeedState {
  trending: Track[];
  trendingLoading: boolean;
  trendingError: string | null;
  creatorRadar: Track[];
  creatorLoading: boolean;
  rows: HomeRow[];
  rowsLoading: boolean;
  spotlights: ArtistSpotlight[];
  spotlightsLoading: boolean;
  personalized: boolean;
  confidence: number;
  topArtist: string;
  topGenre: string;
  country: string;
  login: string;
  updatedAt: number;
}

let state: HomeFeedState = {
  trending: [], trendingLoading: true, trendingError: null,
  creatorRadar: [], creatorLoading: false,
  rows: [], rowsLoading: true, spotlights: [], spotlightsLoading: true, personalized: false, confidence: 0,
  topArtist: '', topGenre: '', country: '', login: '', updatedAt: 0,
};

const listeners = new Set<() => void>();
function set(patch: Partial<HomeFeedState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
export function subscribeHomeFeed(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }
export function getHomeFeed(): HomeFeedState { return state; }

let signature = '';
let debounce: any = null;
let building: Promise<void> | null = null;
let started = false;
/** A change that arrived mid-build must not be dropped on the floor. */
let dirty = false;
let queuedForce = false;
/** Charts are a live feed, not a per-keystroke query. */
const TRENDING_TTL = 5 * 60 * 1000;

/** Cheap change-detector: taste inputs + cloud pull marker + region. */
function currentSignature(): string {
  const lib = library.getSnapshot();
  const acc = account.getSnapshot();
  const top = Object.values(lib.stats)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 6)
    .map((s) => `${s.trackId}:${Math.round(s.seconds / 60)}`)
    .join(',');
  return [
    lib.settings.country,
    lib.settings.personalization ? 'p1' : 'p0',
    lib.settings.hideExplicit ? 'e1' : 'e0',
    lib.settings.audiusEnabled ? 'a1' : 'a0',
    lib.settings.jamendoEnabled ? 'j1' : 'j0',
    acc.login,
    acc.lastPullAt,
    lib.liked.length,
    lib.history.length,
    lib.following.length,
    lib.playlists.length,
    lib.searchHistory.length,
    top,
  ].join('|');
}

/** Hue for an artist spotlight so the avatar ring + mix tint stay stable. */
function hueForKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 360;
  return h;
}

let creatorUpdatedAt = 0;

async function loadCreatorRadar(force: boolean) {
  const lib = library.getSnapshot();
  if (!lib.settings.audiusEnabled && !lib.settings.jamendoEnabled) {
    set({ creatorRadar: [], creatorLoading: false });
    return;
  }
  if (!force && state.creatorRadar.length && Date.now() - creatorUpdatedAt < TRENDING_TTL) {
    set({ creatorLoading: false });
    return;
  }
  set({ creatorLoading: true });
  try {
    const tracks = await fetchOpenCreatorRadar({
      audius: lib.settings.audiusEnabled,
      jamendo: lib.settings.jamendoEnabled,
      jamendoClientId: lib.settings.jamendoClientId,
      lowData: lib.settings.lowDataMode,
    });
    if (tracks.length) {
      library.addTracks(tracks);
      creatorUpdatedAt = Date.now();
    }
    set({ creatorRadar: tracks, creatorLoading: false });
  } catch {
    set({ creatorLoading: false });
  }
}

async function loadTrending(country: string, force: boolean) {
  // Rebuilding the personal rows must not re-download the charts every time:
  // that turned each cloud sync into a fresh burst of upstream searches.
  if (!force && state.trending.length && state.country === country && Date.now() - state.updatedAt < TRENDING_TTL) {
    set({ trendingLoading: false, trendingError: null, country });
    return;
  }
  set({ trendingLoading: true, trendingError: null, country });
  try {
    const tracks = await musicCharts(country, force);
    if (!tracks.length) {
      set({ trending: [], trendingLoading: false, trendingError: 'No charts could be reached right now.' });
      return;
    }
    library.addTracks(tracks);
    set({ trending: tracks, trendingLoading: false, trendingError: null, updatedAt: Date.now() });
  } catch (e: any) {
    set({ trendingLoading: false, trendingError: e?.message || 'Trending is unavailable right now.' });
  }
}

function rowFromTracks(id: string, title: string, subtitle: string, tracks: Track[], profile: TasteProfile, hue: number, maxPerArtist = 2): HomeRow | null {
  const lib = library.getSnapshot();
  const clean = tracks.filter((t) => !(lib.settings.hideExplicit && t.explicit));
  if (clean.length < 4) return null;
  const ranked = diversifyMixTracks(clean, profile, lib, {
    limit: 14,
    maxPerArtist,
    noveltyBias: 1.2,
  });
  if (ranked.length < 4) return null;
  library.addTracks(ranked);
  return { id, title, subtitle, tracks: ranked, hue };
}

/**
 * Builds the Spotify-style frequent-artist spotlights: songs around the artist
 * (via related-track radio + targeted search), plus genuine album results.
 * Returns early — and shows nothing — until enough real taste exists.
 */
async function loadSpotlights(profile: TasteProfile, artists: FrequentArtistInfo[]): Promise<ArtistSpotlight[]> {
  if (!artists.length) return [];
  const lib = library.getSnapshot();
  const out: ArtistSpotlight[] = [];
  await mapLimit(artists.slice(0, 3), 2, async (a) => {
    try {
      const seed = a.tracks.find((t) => t.videoId);
      const tasks: Promise<Track[]>[] = [
        search(`${a.name} songs`, 'songs').then((r) => r.map((x) => x.track!).filter(Boolean)),
      ];
      if (seed?.videoId) tasks.push(relatedTracks(seed.videoId, `${a.name} radio`).catch(() => []));
      if (a.channelId) {
        tasks.push(channelTracks(a.channelId).then((c) => c.tracks).catch(() => []));
      }
      const settled = await Promise.allSettled(tasks);
      const pool: Track[] = [];
      for (const r of settled) if (r.status === 'fulfilled') pool.push(...r.value);
      const dedupe = Array.from(new Map(pool.map((t) => [t.id, t])).values())
        .filter((t) => !(lib.settings.hideExplicit && t.explicit));
      if (!dedupe.length) return;
      // Songs must genuinely belong to (or be sonically rooted in) the artist.
      const own = dedupe.filter((t) => splitArtistCredits(t.artist).some((c) => c.toLowerCase() === a.key));
      const rest = dedupe.filter((t) => !own.includes(t));
      const songs = diversifyMixTracks([...own, ...rest], profile, lib, { limit: 10, maxPerArtist: 3, noveltyBias: 1.5 });
      if (songs.length < 4) return;
      library.addTracks(songs);
      const radio = diversifyMixTracks(
        [...rest, ...own].slice().sort(() => 0), profile, lib, { limit: 14, maxPerArtist: 2, noveltyBias: 1.1 },
      );
      let albums: ArtistSpotlight['albums'] = [];
      try {
        const res = await search(`${a.name} album`, 'albums');
        albums = res
          .filter((r) => r.kind === 'album')
          .slice(0, 8)
          .map((r) => ({ id: r.id, title: r.title, thumbnail: r.thumbnail }));
      } catch { /* albums are a bonus, never a blocker */ }
      out.push({
        key: a.key,
        name: a.name,
        avatar: a.thumbnail || songs[0]?.thumbnail,
        channelId: a.channelId,
        followed: a.followed,
        plays: a.plays,
        hue: hueForKey(a.key),
        songs,
        radio,
        albums,
      });
    } catch { /* an artist section that cannot be built simply is not shown */ }
  });
  // Preserve the taste ranking rather than completion order.
  const order = artists.map((a) => a.key);
  out.sort((x, y) => order.indexOf(x.key) - order.indexOf(y.key));
  return out;
}

async function loadPersonalRows() {
  const lib = library.getSnapshot();
  if (!lib.settings.personalization) {
    set({ rows: [], spotlights: [], personalized: false, confidence: 0, rowsLoading: false, spotlightsLoading: false });
    return;
  }
  // Cold start gate: nothing personalized (no mixes, no playlists, no artist
  // sections) until the app has sensed real taste from the user.
  const hasTaste = hasTasteSignal(lib);
  if (!hasTaste) {
    set({
      rows: [], spotlights: [], personalized: false, confidence: 0,
      rowsLoading: false, spotlightsLoading: false, topArtist: '', topGenre: '',
    });
    return;
  }
  set({ rowsLoading: true, spotlightsLoading: true });
  const profile = buildTasteProfile(lib);
  const artists = profile.artists.slice(0, 2);
  const genre = profile.genres[0] ? GENRE_BY_ID.get(profile.genres[0].key) : undefined;
  const allLocal = Object.values(lib.tracks);
  const freq = frequentArtists(lib, profile, 4);
  const jobs: { id: string; title: string; subtitle: string; queries: string[]; seedVideoId?: string; maxPerArtist: number; hue: number }[] = [];

  for (const a of artists) {
    const seedTrack = allLocal.find((t) => t.videoId && t.artist.toLowerCase().includes(a.key));
    jobs.push({
      id: `artist:${a.key}`,
      title: `Because you play ${a.label}`,
      subtitle: `${a.label} & kindred artists around that sound`,
      queries: [`${a.label} songs`, genre ? genre.query : `${a.label} similar artists`],
      seedVideoId: seedTrack?.videoId,
      maxPerArtist: 4,
      hue: 265,
    });
  }
  if (genre) {
    jobs.push({
      id: `genre:${genre.id}`,
      title: `${genre.label} for you`,
      subtitle: `Fresh ${genre.label.toLowerCase()} across artists picked for your taste`,
      queries: [genre.query, `${genre.label} essentials`],
      maxPerArtist: 2,
      hue: genre.hue,
    });
  }
  if (artists.length || genre) {
    const dailyQueries = [
      ...artists.map((a) => a.label),
      ...(genre ? [genre.query] : ['popular music']),
    ];
    const seedTrack = allLocal.find((t) => t.videoId && artists[0] && t.artist.toLowerCase().includes(artists[0].key));
    jobs.push({
      id: 'daily',
      title: 'Your daily mix',
      subtitle: 'A multi-artist blend of everything your listening says you love',
      queries: dailyQueries.slice(0, 3),
      seedVideoId: seedTrack?.videoId,
      maxPerArtist: 2,
      hue: 190,
    });
  }

  const built: HomeRow[] = [];
  const [, spotlights] = await Promise.all([
    mapLimit(jobs, 2, async (job) => {
      try {
        const tasks: Promise<Track[]>[] = [
          ...job.queries.slice(0, 3).map((q) => search(q, 'songs').then((res) => res.map((x) => x.track!).filter(Boolean))),
        ];
        if (job.seedVideoId) {
          tasks.push(relatedTracks(job.seedVideoId, job.queries[0] || '').catch(() => []));
        }
        const settled = await Promise.allSettled(tasks);
        const pool: Track[] = [];
        for (const r of settled) {
          if (r.status === 'fulfilled') pool.push(...r.value);
        }
        const dedupe = Array.from(new Map(pool.map((t) => [t.id, t])).values());
        const row = rowFromTracks(job.id, job.title, job.subtitle, dedupe, profile, job.hue, job.maxPerArtist);
        if (row) built.push(row);
      } catch { /* a row that cannot be built is simply not shown */ }
    }),
    loadSpotlights(profile, freq).catch(() => [] as ArtistSpotlight[]),
  ]);

  // Keep a stable, meaningful order: daily mix, then artists, then genre.
  const order = ['daily', ...jobs.filter((j) => j.id.startsWith('artist:')).map((j) => j.id), ...jobs.filter((j) => j.id.startsWith('genre:')).map((j) => j.id)];
  built.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  set({
    rows: built, rowsLoading: false, personalized: built.length > 0,
    spotlights: spotlights || [], spotlightsLoading: false,
    confidence: profile.confidence,
    topArtist: artists[0]?.label || '', topGenre: genre?.label || '',
  });
}

async function build(force: boolean): Promise<void> {
  if (building) { queuedForce = queuedForce || force; dirty = true; return building; }
  building = (async () => {
    const lib = library.getSnapshot();
    const acc = account.getSnapshot();
    set({ login: acc.login });
    await Promise.all([loadTrending(lib.settings.country, force), loadCreatorRadar(force), loadPersonalRows()]);
  })();
  try { await building; } finally {
    building = null;
    if (dirty) {
      dirty = false;
      const f = queuedForce;
      queuedForce = false;
      signature = currentSignature();
      await build(f);
    }
  }
}

/** Rebuild if the taste inputs, region or cloud snapshot changed. */
function maybeRebuild(force = false) {
  const next = currentSignature();
  if (!force && next === signature) return;
  signature = next;
  if (building) { dirty = true; queuedForce = queuedForce || force; return; }
  void build(force);
}

function schedule() {
  clearTimeout(debounce);
  const ms = Math.min(12000, Math.max(400, (library.getSnapshot().settings.mixRefreshMinutes || 1) * 1000));
  debounce = setTimeout(() => maybeRebuild(false), ms);
}

/** Wire the feed to library + account changes. Idempotent. */
export function initHomeFeed(): () => void {
  if (started) return () => { /* lives for the app lifetime */ };
  started = true;
  const unLib = library.subscribe(schedule);
  const unAcc = account.subscribe(schedule);
  signature = currentSignature();
  // The first build reaches charts, radar and personal-row hosts — on a phone
  // that fetch storm used to start before the first paint and initialization
  // paid for it in seconds. The shell paints immediately (skeletons up), the
  // rows fill in once the main thread goes idle (4s timeout so a busy tab
  // still gets its feed).
  const kick = () => { void build(false); };
  let cancelKick: () => void;
  if (typeof window.requestIdleCallback === 'function') {
    const h = window.requestIdleCallback(kick, { timeout: 4000 });
    cancelKick = () => window.cancelIdleCallback(h);
  } else {
    const h = window.setTimeout(kick, 2500);
    cancelKick = () => window.clearTimeout(h);
  }
  return () => { unLib(); unAcc(); clearTimeout(debounce); cancelKick(); started = false; };
}

/** Manual refresh (also used right after a cloud connect/pull). */
export function refreshHomeFeed(force = true) {
  signature = currentSignature();
  return build(force);
}

/** True once the user has real taste — Home hides every mix/playlist until then. */
export function homeHasTaste(): boolean {
  const lib = library.getSnapshot();
  return lib.settings.personalization && hasTasteSignal(lib);
}

/** Recomputes the current taste fingerprint (used by the live mix watcher). */
export function homeTasteSignature(): string {
  return tasteSignature(library.getSnapshot());
}

export function useHomeFeed(): HomeFeedState {
  return useSyncExternalStore(subscribeHomeFeed, getHomeFeed, getHomeFeed);
}
