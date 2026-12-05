import { useSyncExternalStore } from 'react';
import type { Track } from './types';
import { library } from '../state/library';
import { account } from '../state/account';
import { musicCharts, search } from './api';
import { buildTasteProfile, rankTracks, GENRE_BY_ID, type TasteProfile } from './taste';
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

export interface HomeFeedState {
  trending: Track[];
  trendingLoading: boolean;
  trendingError: string | null;
  rows: HomeRow[];
  rowsLoading: boolean;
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
  rows: [], rowsLoading: false, personalized: false, confidence: 0,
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
    acc.login,
    acc.lastPullAt,
    lib.liked.length,
    lib.history.length,
    top,
  ].join('|');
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

function rowFromTracks(id: string, title: string, subtitle: string, tracks: Track[], profile: TasteProfile, hue: number): HomeRow | null {
  const lib = library.getSnapshot();
  const clean = tracks.filter((t) => !(lib.settings.hideExplicit && t.explicit));
  if (clean.length < 4) return null;
  const ranked = rankTracks(clean, profile, {
    recentIds: new Set(lib.history.slice(0, 40).map((h) => h.trackId)),
    discovery: lib.settings.discoveryIntensity,
    hideExplicit: lib.settings.hideExplicit,
    knownArtists: new Set(Object.values(lib.tracks).map((t) => t.artist.toLowerCase())),
    noveltyBias: 1.15,
  }).slice(0, 12);
  if (ranked.length < 4) return null;
  library.addTracks(ranked);
  return { id, title, subtitle, tracks: ranked, hue };
}

async function loadPersonalRows() {
  const lib = library.getSnapshot();
  if (!lib.settings.personalization) { set({ rows: [], personalized: false, confidence: 0, rowsLoading: false }); return; }
  const hasTaste = lib.history.length > 0 || lib.liked.length > 0;
  if (!hasTaste) {
    set({ rows: [], personalized: false, confidence: 0, rowsLoading: false, topArtist: '', topGenre: '' });
    return;
  }
  set({ rowsLoading: true });
  const profile = buildTasteProfile(lib);
  const artists = profile.artists.slice(0, 2);
  const genre = profile.genres[0] ? GENRE_BY_ID.get(profile.genres[0].key) : undefined;
  const jobs: { id: string; title: string; subtitle: string; queries: string[]; hue: number }[] = [];

  for (const a of artists) {
    jobs.push({
      id: `artist:${a.key}`,
      title: `Because you play ${a.label}`,
      subtitle: `More of the ${a.label} sound you keep coming back to`,
      queries: [`${a.label} songs`, `${a.label} best songs`],
      hue: 265,
    });
  }
  if (genre) {
    jobs.push({
      id: `genre:${genre.id}`,
      title: `${genre.label} for you`,
      subtitle: `Fresh ${genre.label.toLowerCase()} picked against your taste profile`,
      queries: [genre.query, `${genre.label} new songs`],
      hue: genre.hue,
    });
  }
  if (artists.length || genre) {
    jobs.push({
      id: 'daily',
      title: 'Your daily mix',
      subtitle: 'A blend of everything your listening says you love',
      queries: [
        artists[0] ? `${artists[0].label} mix` : genre!.query,
        genre ? genre.query : `${artists[1]?.label || artists[0].label} playlist`,
      ],
      hue: 190,
    });
  }

  const built: HomeRow[] = [];
  await mapLimit(jobs, 2, async (job) => {
    try {
      const settled = await Promise.allSettled(job.queries.slice(0, 2).map((q) => search(q, 'songs')));
      const pool: Track[] = [];
      for (const r of settled) {
        if (r.status !== 'fulfilled') continue;
        for (const item of r.value) if (item.track) pool.push(item.track);
      }
      const dedupe = Array.from(new Map(pool.map((t) => [t.id, t])).values());
      const row = rowFromTracks(job.id, job.title, job.subtitle, dedupe, profile, job.hue);
      if (row) built.push(row);
    } catch { /* a row that cannot be built is simply not shown */ }
  });

  // Keep a stable, meaningful order: daily mix, then artists, then genre.
  const order = ['daily', ...jobs.filter((j) => j.id.startsWith('artist:')).map((j) => j.id), ...jobs.filter((j) => j.id.startsWith('genre:')).map((j) => j.id)];
  built.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  set({
    rows: built, rowsLoading: false, personalized: built.length > 0,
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
    await Promise.all([loadTrending(lib.settings.country, force), loadPersonalRows()]);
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
  debounce = setTimeout(() => maybeRebuild(false), 700);
}

/** Wire the feed to library + account changes. Idempotent. */
export function initHomeFeed(): () => void {
  if (started) return () => { /* lives for the app lifetime */ };
  started = true;
  const unLib = library.subscribe(schedule);
  const unAcc = account.subscribe(schedule);
  signature = currentSignature();
  void build(false);
  return () => { unLib(); unAcc(); clearTimeout(debounce); started = false; };
}

/** Manual refresh (also used right after a cloud connect/pull). */
export function refreshHomeFeed(force = true) {
  signature = currentSignature();
  return build(force);
}

export function useHomeFeed(): HomeFeedState {
  return useSyncExternalStore(subscribeHomeFeed, getHomeFeed, getHomeFeed);
}
