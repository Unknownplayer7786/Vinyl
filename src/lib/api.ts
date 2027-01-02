import type { SearchFilter, SearchResult, Track } from './types';
import { cleanTitle, guessArtist } from './format';
import { chartQueriesFor, isChartSong, isCatalogSong, interleaveTracks } from './charts';
import { DEFAULT_SAAVN_INSTANCES, buildSaavnQuery, canPlayMime, decodeHtml, matchSaavnSong } from './saavn';
import {
  ARCHIVE_BASE,
  DEFAULT_LOSSLESS_INSTANCES,
  GDSTUDIO_BASE,
  INSTABLE_BASE,
  commonsSearchUrl,
  gdSearchUrl,
  instableSearchUrl,
  buildLosslessQuery,
  formatLosslessLabel,
  isLosslessCorsSafe,
  losslessQueryVariants,
  matchLosslessCandidates,
  probeAudioUrl,
  searchArchiveOrgFlac,
  searchGdStudioFlac,
  searchInstableFlac,
  searchWikimediaFlac,
} from './lossless';
import { oEmbedUrlFor } from './linkParse';
import { networkMonitor } from './network';
import { streamSession, retryAfterMs, ttlForUrl } from './streamSession';

export interface ApiContext {
  preferLossless: boolean;
  adaptiveQuality: boolean;
  losslessQuality: 'lossless' | 'hires';
  lowDataMode: boolean;
  losslessInstances: string[];
  saavnInstances: string[];
  pipedInstances: string[];
  invidiousInstances: string[];
  customProxy: string;
  country: string;
  safeSearch: boolean;
}

let ctx: ApiContext = {
  preferLossless: true,
  adaptiveQuality: true,
  losslessQuality: 'lossless',
  lowDataMode: false,
  losslessInstances: [...DEFAULT_LOSSLESS_INSTANCES],
  saavnInstances: [...DEFAULT_SAAVN_INSTANCES],
  pipedInstances: ['https://api.piped.private.coffee', 'https://pipedapi.ducks.party'],
  invidiousInstances: ['https://inv.nadeko.net', 'https://yewtu.be', 'https://invidious.nerdvpn.de', 'https://invidious.darkness.services'],
  customProxy: '',
  country: 'IN',
  safeSearch: false,
};

export function setApiContext(c: Partial<ApiContext>) { ctx = { ...ctx, ...c }; }
export function getApiContext(): ApiContext { return ctx; }

const cache = new Map<string, { at: number; data: any }>();
const CACHE_TTL = 5 * 60 * 1000;

function proxied(url: string): string {
  if (!ctx.customProxy) return url;
  if (ctx.customProxy.includes('{url}')) return ctx.customProxy.replace('{url}', encodeURIComponent(url));
  return ctx.customProxy + encodeURIComponent(url);
}

async function fetchJSON(url: string, timeout = 4800, parentSignal?: AbortSignal): Promise<any> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) throw new Error('Aborted');
    parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  const t = setTimeout(() => controller.abort(), timeout);
  const t0 = Date.now();
  try {
    const res = await fetch(proxied(url), { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) {
      // 429 / 503 mean "slow down", not "broken": the sourcing session tracks
      // them separately so a rate-limited provider is given room instead of
      // being skipped for the whole cooldown.
      const err = new Error(`HTTP ${res.status}`) as Error & { status?: number; retryAfter?: number };
      err.status = res.status;
      if (res.status === 429 || res.status === 503) err.retryAfter = retryAfterMs(res.headers.get('retry-after'));
      throw err;
    }
    const text = await res.text();
    let parsed: any;
    try { parsed = JSON.parse(text); } catch { throw new Error('Invalid JSON'); }
    networkMonitor.noteLatency(Date.now() - t0);
    return parsed;
  } finally {
    clearTimeout(t);
    if (parentSignal) parentSignal.removeEventListener('abort', onAbort);
  }
}

async function cached<T>(key: string, fn: () => Promise<T>, fresh = false): Promise<T> {
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_TTL) return hit.data as T;
  const data = await fn();
  // Empty results are usually a transient upstream flap (see the search races
  // below), not a truthful "nothing exists": caching [] for the full TTL
  // turned a seconds-long Piped/Saavn hiccup into minutes of "No results"
  // for the same query. Only cache non-empty data.
  if (!(Array.isArray(data) && data.length === 0)) cache.set(key, { at: Date.now(), data });
  return data;
}

/* Instance health: public hosts fail often and some are not CORS-enabled at
   all. Retrying every dead host on every call wasted seconds and filled the
   console. Two consecutive failures park a host for ten minutes; a success
   clears it immediately. If everything is parked we still try, so a recovering
   network is never locked out. */
const COOLDOWN_MS = 10 * 60 * 1000;
const instanceHealth = new Map<string, { fails: number; until: number }>();

function available(base: string): boolean {
  const h = instanceHealth.get(base);
  return !h || h.until <= Date.now();
}
function noteFailure(base: string) {
  const h = instanceHealth.get(base) || { fails: 0, until: 0 };
  h.fails += 1;
  if (h.fails >= 2) h.until = Date.now() + COOLDOWN_MS;
  instanceHealth.set(base, h);
}
function noteSuccess(base: string) { instanceHealth.delete(base); }

/**
 * Classify a thrown sourcing error into the stream session, so a 429 is never
 * confused with a dead host. `source` is the tier host (Yuma's per-source
 * bucket). Returns the health key so the legacy cooldown bookkeeping still
 * behaves exactly as before for genuine failures.
 */
function classifySourceError(source: string, e: unknown): 'ratelimited' | 'failed' {
  const err = e as { status?: number; retryAfter?: number; message?: string } | null;
  const isAbort = /abort/i.test(String(err?.message || ''));
  if (err?.status === 429 || err?.status === 503) {
    streamSession.reportRateLimited(source, err.retryAfter);
    return 'ratelimited';
  }
  if (!isAbort) streamSession.reportFailure(source);
  return 'failed';
}

/** True when the source should be skipped outright (circuit-broken / backing off). */
function sourceUsable(source: string): boolean {
  return streamSession.canTry(source);
}
export function resetInstanceHealth() { instanceHealth.clear(); }

async function tryInstances<T>(
  bases: string[],
  path: (base: string) => string,
  parse: (data: any, base: string) => T,
  opts?: { timeout?: number; hedgeMs?: number; healthPrefix?: string },
): Promise<T> {
  const clean = bases.filter(Boolean).map((b) => b.replace(/\/$/, ''));
  if (!clean.length) throw new Error('No instances configured');
  const prefix = opts?.healthPrefix || '';
  const keyOf = (b: string) => (prefix ? `${prefix}:${b}` : b);
  const ready = clean.filter((b) => available(keyOf(b)));
  const pool = ready.length ? ready : clean;
  const timeout = opts?.timeout ?? 4500;
  const hedgeMs = opts?.hedgeMs ?? 420;

  if (pool.length === 1) {
    const base = pool[0];
    try {
      const data = await fetchJSON(path(base), timeout);
      const parsed = parse(data, base);
      noteSuccess(keyOf(base));
      return parsed;
    } catch (e) {
      noteFailure(keyOf(base));
      throw e;
    }
  }

  const groupAbort = new AbortController();
  const timers: ReturnType<typeof setTimeout>[] = [];
  try {
    const attempts = pool.map(
      (base, idx) =>
        new Promise<T>((resolve, reject) => {
          const run = async () => {
            if (groupAbort.signal.aborted) { reject(new Error('Aborted')); return; }
            try {
              const data = await fetchJSON(path(base), timeout, groupAbort.signal);
              const parsed = parse(data, base);
              noteSuccess(keyOf(base));
              groupAbort.abort();
              resolve(parsed);
            } catch (e) {
              if (!groupAbort.signal.aborted) noteFailure(keyOf(base));
              reject(e);
            }
          };
          if (idx === 0) void run();
          else timers.push(setTimeout(run, idx * hedgeMs));
        }),
    );
    return await Promise.any(attempts);
  } catch (e: any) {
    throw e?.errors?.[0] || e || new Error('No instances available');
  } finally {
    timers.forEach(clearTimeout);
    groupAbort.abort();
  }
}

function videoIdFromUrl(url: string): string {
  const m = url.match(/[?&]v=([\w-]{6,})/) || url.match(/\/watch\/([\w-]{6,})/) || url.match(/^([\w-]{11})$/);
  return m ? m[1] : '';
}
function listIdFromUrl(url: string): string {
  const m = url.match(/[?&]list=([\w-]+)/);
  return m ? m[1] : url.replace(/^\//, '');
}
function channelIdFromUrl(url: string): string {
  const m = url.match(/\/channel\/([\w-]+)/);
  return m ? m[1] : url.replace(/^\//, '');
}

function thumb(t: any): string | undefined {
  if (!t) return undefined;
  if (typeof t === 'string') return t;
  if (Array.isArray(t)) return t[t.length - 1]?.url || t[0]?.url;
  return t.url;
}

/**
 * Instance thumbnail proxies die often. For YouTube videos the canonical
 * i.ytimg.com URL is always available, so prefer it — artwork then never
 * depends on a third-party proxy being alive.
 */
export function ytThumb(videoId: string, quality: 'hq' | 'mq' | 'maxres' = 'hq'): string {
  return `https://i.ytimg.com/vi/${videoId}/${quality === 'maxres' ? 'maxresdefault' : quality === 'mq' ? 'mqdefault' : 'hqdefault'}.jpg`;
}

export function pipedItemToResult(item: any, kindHint?: SearchResult['kind']): SearchResult | null {
  if (!item) return null;
  const url: string = item.url || '';
  const type: string = item.type || '';
  const title: string = item.title || item.name || 'Untitled';
  const uploader: string = item.uploaderName || item.uploader || item.author || '';
  const thumbnail = thumb(item.thumbnail);
  if (kindHint === 'album' || type === 'playlist' || url.includes('/playlist')) {
    const id = listIdFromUrl(url);
    if (!id) return null;
    return { kind: 'album', id, title, subtitle: uploader || 'Album', thumbnail };
  }
  if (kindHint === 'artist' || type === 'channel' || url.includes('/channel')) {
    const id = channelIdFromUrl(url);
    if (!id) return null;
    return { kind: 'artist', id, title, subtitle: 'Artist', thumbnail: thumb(item.thumbnail) };
  }
  if (kindHint === 'playlist') {
    const id = listIdFromUrl(url);
    if (!id) return null;
    return { kind: 'playlist', id, title, subtitle: uploader || 'Playlist', thumbnail };
  }
  const id = videoIdFromUrl(url);
  if (!id) return null;
  const { title: t, artist } = guessArtist(title, uploader);
  const track: Track = {
    id: `yt:${id}`,
    title: t || cleanTitle(title),
    artist,
    duration: item.duration > 0 ? item.duration : 0,
    thumbnail: ytThumb(id),
    source: 'youtube',
    videoId: id,
    channelId: item.uploaderUrl ? channelIdFromUrl(item.uploaderUrl) : undefined,
    explicit: /explicit/i.test(title),
  };
  return {
    kind: kindHint === 'video' ? 'video' : 'song',
    id,
    title: track.title,
    subtitle: artist,
    thumbnail: track.thumbnail,
    duration: track.duration,
    track,
  };
}

function invidiousItemToResult(item: any): SearchResult | null {
  const id = item.videoId;
  if (!id) return null;
  const { title, artist } = guessArtist(item.title || '', item.author || '');
  const track: Track = {
    id: `yt:${id}`, title, artist,
    duration: item.lengthSeconds || 0,
    thumbnail: ytThumb(id),
    source: 'youtube', videoId: id,
  };
  return { kind: 'song', id, title, subtitle: artist, thumbnail: track.thumbnail, duration: track.duration, track };
}

const FILTER_MAP: Record<SearchFilter, string> = {
  songs: 'music_songs',
  videos: 'videos',
  albums: 'music_albums',
  artists: 'music_artists',
  playlists: 'music_playlists',
};

/** One JioSaavn item → a playable Track (shared by the song-search rescue and
 *  the album/playlist collection loader). null when the item can't stream. */
function saavnItemToTrack(it: any): Track | null {
  if (!it || typeof it !== 'object') return null;
  const id = String(it.id || '').trim();
  const title = decodeHtml(String(it.name || it.title || '').trim());
  if (!id || !title) return null;
  const primary = Array.isArray(it?.artists?.primary)
    ? it.artists.primary.map((a: any) => decodeHtml(String(a?.name || '').trim())).filter(Boolean).join(', ')
    : decodeHtml(String(it.primaryArtists || it.singers || 'Unknown Artist').trim());
  const imgs = Array.isArray(it.image) ? it.image : [];
  const art = String(imgs[imgs.length - 1]?.url || imgs[imgs.length - 1]?.link || '').replace(/^http:\/\//i, 'https://') || undefined;
  const dls = Array.isArray(it.downloadUrl) ? it.downloadUrl : [];
  const bestDl = dls[dls.length - 1]?.url || dls[dls.length - 1]?.link || '';
  const dur = Math.max(0, Math.round(Number(it.duration) || 0));
  if (!bestDl) return null;
  return {
    id: `saavn:${id}`,
    title,
    artist: primary || 'Unknown Artist',
    album: it.album?.name ? decodeHtml(String(it.album.name)) : undefined,
    duration: dur,
    thumbnail: art,
    source: 'saavn',
    url: String(bestDl).replace(/^http:\/\//i, 'https://'),
    mime: 'audio/mp4',
  };
}

function saavnSongItemToResult(it: any): SearchResult | null {
  const track = saavnItemToTrack(it);
  if (!track) return null;
  return {
    kind: 'song',
    id: track.id,
    title: track.title,
    subtitle: track.artist,
    thumbnail: track.thumbnail,
    duration: track.duration,
    track,
  };
}

async function saavnSongSearchFallback(query: string): Promise<SearchResult[]> {
  if (!ctx.saavnInstances.length) return [];
  try {
    return await tryInstances(
      ctx.saavnInstances,
      (b) => `${b}/api/search/songs?query=${encodeURIComponent(query)}&limit=18`,
      (data) => {
        const items = data?.data?.results || data?.results || (Array.isArray(data?.data) ? data.data : []);
        const out: SearchResult[] = [];
        for (const it of items) {
          const r = saavnSongItemToResult(it);
          if (r) out.push(r);
        }
        if (!out.length) throw new Error('empty saavn search');
        return out;
      },
      { timeout: 4000, hedgeMs: 350, healthPrefix: 'saavn' },
    );
  } catch {
    return [];
  }
}

/** Typed rescue for the album/artist/playlist filters. Piped's music_* filters
 *  have started returning empty items arrays upstream (and Invidious search is
 *  disabled on several instances), which left those tabs with NOTHING while
 *  songs kept working — full_audit's five "no results" failures. JioSaavn's
 *  proxy serves every type, so the tier order holds: Piped first, Saavn as
 *  the always-there floor. */
async function saavnTypedSearchFallback(query: string, filter: 'albums' | 'artists' | 'playlists'): Promise<SearchResult[]> {
  if (!ctx.saavnInstances.length) return [];
  try {
    return await tryInstances(
      ctx.saavnInstances,
      (b) => `${b}/api/search/${filter}?query=${encodeURIComponent(query)}&limit=18`,
      (data) => {
        const items = data?.data?.results || data?.results || (Array.isArray(data?.data) ? data.data : []);
        const out: SearchResult[] = [];
        for (const it of items) {
          if (!it || typeof it !== 'object') continue;
          const id = String(it.id || '').trim();
          const title = decodeHtml(String(it.name || it.title || '').trim());
          if (!id || !title) continue;
          const imgs = Array.isArray(it.image) ? it.image : [];
          const thumb = String(imgs[imgs.length - 1]?.url || imgs[imgs.length - 1]?.link || '').replace(/^http:\/\//i, 'https://') || undefined;
          if (filter === 'artists') {
            out.push({ kind: 'artist', id, title, subtitle: decodeHtml(String(it.role || 'Artist')), thumbnail: thumb });
          } else if (filter === 'albums') {
            const artists = Array.isArray(it.artists?.primary)
              ? it.artists.primary.map((a: any) => decodeHtml(String(a?.name || '').trim())).filter(Boolean).join(', ')
              : decodeHtml(String(it.primaryArtists || '').trim());
            const bits = [it.year, artists].filter(Boolean).map(String);
            out.push({ kind: 'album', id, title, subtitle: bits.join(' · ') || 'Album', thumbnail: thumb });
          } else {
            const count = Number(it.songCount) || 0;
            out.push({ kind: 'playlist', id, title, subtitle: count ? `${count} songs` : 'Playlist', thumbnail: thumb });
          }
        }
        if (!out.length) throw new Error('empty saavn typed search');
        return out;
      },
      { timeout: 4200, hedgeMs: 450, healthPrefix: 'saavn' },
    );
  } catch {
    return [];
  }
}

/** Resolve an album/playlist id to its tracks through the Saavn proxy — the
 *  floor under playlistTracks when Piped and Invidious can't serve the id
 *  (both are degraded upstream right now, which broke every album page).
 *  `metaOnly` returns the collection's NAME/AUTHOR even when its songs list
 *  is empty, so fillEmptyCollection can search the title instead of showing
 *  a tracklist with nothing in it. */
async function saavnCollectionTracks(id: string, metaOnly = false): Promise<{ title: string; author: string; thumbnail?: string; tracks: Track[] } | null> {
  if (!ctx.saavnInstances.length) return null;
  for (const shape of ['albums', 'playlists']) {
    try {
      return await tryInstances(
        ctx.saavnInstances,
        (b) => `${b}/api/${shape}?id=${encodeURIComponent(id)}`,
        (data) => {
          const d = data?.data;
          if (!d || !d.name) throw new Error('no collection data');
          const songs = (Array.isArray(d.songs) ? d.songs : []).map(saavnItemToTrack).filter((t: Track | null): t is Track => !!t);
          if (!songs.length && !metaOnly) throw new Error('empty collection');
          const imgs = Array.isArray(d.image) ? d.image : [];
          const thumb = String(imgs[imgs.length - 1]?.url || imgs[imgs.length - 1]?.link || '').replace(/^http:\/\//i, 'https://') || undefined;
          const author = Array.isArray(d.artists?.primary)
            ? d.artists.primary.map((a: any) => decodeHtml(String(a?.name || '').trim())).filter(Boolean).join(', ')
            : decodeHtml(String(d.primaryArtists || '').trim()) || 'Unknown Artist';
          return { title: decodeHtml(String(d.name || 'Collection')), author, thumbnail: thumb, tracks: songs };
        },
        { timeout: 4200, hedgeMs: 450, healthPrefix: 'saavn' },
      );
    } catch { /* try the other collection shape */ }
  }
  return null;
}

export async function search(query: string, filter: SearchFilter = 'songs'): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  return cached(`search:${filter}:${query}`, async () => {
    const kindHint: SearchResult['kind'] = filter === 'songs' ? 'song' : filter === 'videos' ? 'video' : filter === 'albums' ? 'album' : filter === 'artists' ? 'artist' : 'playlist';
    const pipedSearch = async (): Promise<SearchResult[]> => tryInstances(
      ctx.pipedInstances,
      (b) => `${b}/search?q=${encodeURIComponent(query)}&filter=${FILTER_MAP[filter]}`,
      (data) => (data.items || []).map((i: any) => pipedItemToResult(i, kindHint)).filter(Boolean) as SearchResult[],
      { timeout: 4200, hedgeMs: 550 },
    );
    const nonEmpty = (p: Promise<SearchResult[]>) =>
      p.then((r) => (r.length ? r : Promise.reject(new Error('empty'))));

    const raceOnce = async (parts: Promise<SearchResult[]>[]): Promise<SearchResult[]> => {
      try {
        return await Promise.any(parts.map((p) => nonEmpty(p)));
      } catch {
        return [];
      }
    };
    const withRetry = async (make: () => Promise<SearchResult[]>): Promise<SearchResult[]> => {
      const first = await make();
      if (first.length) return first;
      // Both floors flapped empty at once (Piped music filters return empty
      // items for seconds at a time — verified live). One retry after a
      // short beat rescues most of these instead of showing "No results".
      await new Promise((r) => setTimeout(r, 700));
      return make();
    };

    if (filter === 'albums' || filter === 'artists' || filter === 'playlists') {
      // Typed tabs race Piped against the Saavn proxy and take the FIRST
      // non-empty answer: Piped's music_* filters flap upstream (empty items
      // arrays for seconds at a time — verified live), while Saavn always
      // serves all three types, so the tabs render in ~1-2s either way.
      return withRetry(() => raceOnce([pipedSearch(), saavnTypedSearchFallback(query, filter)]));
    }

    if (filter === 'songs') {
      // Songs race the same way: during outages Piped HANGS for its full
      // 4.2s timeout instead of failing fast, which blew fixed search
      // budgets while Saavn answered in ~1s (live-verified). First non-empty
      // wins; if both come back empty, Invidious is the last ditch below.
      const raced = await withRetry(() => raceOnce([pipedSearch(), saavnSongSearchFallback(query)]));
      if (raced.length) return raced;
    } else {
      try {
        const res = await pipedSearch();
        if (res.length) return res;
      } catch { /* fall through */ }
    }

    try {
      const inv = await tryInstances(
        invidiousDirectPool(),
        (b) => `${b}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        (data) => (Array.isArray(data) ? data : []).map(invidiousItemToResult).filter(Boolean) as SearchResult[],
        { timeout: 3600, hedgeMs: 450 },
      );
      if (inv.length || filter !== 'songs') return inv;
    } catch {
      if (filter !== 'songs') throw new Error('Search unavailable');
    }

    // Songs already raced both floors above; nothing left to try.
    return [];
  });
}

export async function suggestions(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  try {
    return await cached(`sugg:${query}`, () => tryInstances(ctx.pipedInstances,
      (b) => `${b}/suggestions?query=${encodeURIComponent(query)}`,
      (data) => Array.isArray(data) ? data : (data.suggestions || [])));
  } catch { return []; }
}

export async function trending(): Promise<SearchResult[]> {
  return cached(`trending:${ctx.country}`, async () => {
    try {
      return await tryInstances(ctx.pipedInstances,
        (b) => `${b}/trending?region=${encodeURIComponent(ctx.country)}`,
        (data) => (Array.isArray(data) ? data : []).map((i: any) => pipedItemToResult(i, 'song')).filter(Boolean) as SearchResult[]);
    } catch {
      return await tryInstances(invidiousDirectPool(),
        (b) => `${b}/api/v1/trending?type=Music&region=${encodeURIComponent(ctx.country)}`,
        (data) => (Array.isArray(data) ? data : []).map(invidiousItemToResult).filter(Boolean) as SearchResult[]);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Real music charts                                                   */
/*                                                                     */
/* Piped's /trending returns general YouTube videos (vlogs, news),     */
/* which is useless for a music player. YouTube Music's `music_songs`  */
/* search *is* a live popularity chart, so we build the trending feed  */
/* from region-aware chart queries and merge them.                     */
/* ------------------------------------------------------------------ */

export async function musicCharts(country: string, force = false): Promise<Track[]> {
  const region = (country || 'IN').toUpperCase();
  return cached(`charts:${region}`, async () => {
    const queries = chartQueriesFor(region);
    // Songs only, by construction: the JioSaavn catalog tier can only return
    // real songs (it has no vlogs/news/shorts to leak), and the YouTube Music
    // tier is gated by isChartSong's junk filters. For India the catalog tier
    // leads — it is also the tier that never depends on Piped's health.
    const [ytSettled, saavnSettled] = await Promise.all([
      Promise.allSettled(queries.map((q) => search(q, 'songs'))),
      Promise.allSettled(queries.map((q) => saavnSongSearchFallback(q))),
    ]);
    const ytLists: Track[][] = [];
    for (const r of ytSettled) {
      if (r.status !== 'fulfilled') continue;
      const tracks = r.value.map((x) => x.track).filter((t): t is Track => !!t && isChartSong(t));
      if (tracks.length) ytLists.push(tracks);
    }
    const saavnLists: Track[][] = [];
    for (const r of saavnSettled) {
      if (r.status !== 'fulfilled') continue;
      const tracks = r.value.map((x) => x.track).filter((t): t is Track => !!t && isCatalogSong(t));
      if (tracks.length) saavnLists.push(tracks);
    }
    const ordered = region === 'IN' ? [...saavnLists, ...ytLists] : [...ytLists, ...saavnLists];
    const merged = interleaveTracks(ordered).slice(0, 30);
    if (merged.length >= 6) return merged;
    // Last resort: the region's general trending feed — but only rows with a
    // known song-like duration AND a clean title/artist pass (duration-unknown
    // rows are exactly where live streams and clips hide).
    try {
      const general = await trending();
      const fallback = general.map((x) => x.track).filter((t): t is Track => !!t && t.duration > 0 && isChartSong(t));
      return interleaveTracks([merged, fallback]).slice(0, 30);
    } catch {
      return merged;
    }
  }, force);
}

/** "Album – Random Access Memories" → "Random Access Memories" */
function cleanCollectionTitle(name: string): string {
  return (name || '').replace(/^\s*(album|single|ep)\s*[–—-]\s*/i, '').trim();
}

/**
 * YouTube Music album ids (OLAK5uy_…) resolve to a name but an empty
 * relatedStreams list on Piped, which used to leave album pages blank.
 * When that happens, rebuild the tracklist from a songs search on the
 * collection title + author.
 */
async function fillEmptyCollection(title: string, author: string, tracks: Track[]): Promise<Track[]> {
  if (tracks.length) return tracks;
  const name = cleanCollectionTitle(title);
  if (!name) return tracks;
  try {
    const res = await search(`${name} ${author}`.trim(), 'songs');
    return res.map((r) => r.track).filter((t): t is Track => !!t);
  } catch { return tracks; }
}

export async function playlistTracks(playlistId: string, fresh = false): Promise<{ title: string; author: string; thumbnail?: string; tracks: Track[] }> {
  return cached(`pl:${playlistId}`, async () => {
    const resolveUpstreams = async (): Promise<{ title: string; author: string; thumbnail?: string; tracks: Track[]; ok: boolean }> => {
      try {
        const r = await tryInstances(ctx.pipedInstances,
          (b) => `${b}/playlists/${playlistId}`,
          (data) => {
            const tracks = (data.relatedStreams || []).map((i: any) => pipedItemToResult(i, 'song')?.track).filter(Boolean) as Track[];
            return { title: data.name || 'Playlist', author: data.uploader || '', thumbnail: thumb(data.thumbnailUrl || data.thumbnail), tracks };
          });
        return { ...r, ok: true };
      } catch {
        try {
          const r = await tryInstances(invidiousDirectPool(),
            (b) => `${b}/api/v1/playlists/${playlistId}`,
            (data) => {
              const tracks = (data.videos || []).map((i: any) => invidiousItemToResult(i)?.track).filter(Boolean) as Track[];
              return { title: data.title || 'Playlist', author: data.author || '', thumbnail: thumb(data.playlistThumbnail), tracks };
            });
          return { ...r, ok: true };
        } catch {
          return { title: '', author: '', tracks: [], ok: false };
        }
      }
    };
    // ORDER MATTERS: a SUCCESSFUL upstream answer (even trackless) keeps its
    // TITLE and goes straight to fillEmptyCollection — that title-search is
    // what renders fixture albums inside the 420ms route sweep, and a real
    // flapping-empty Piped answers the same way. The Saavn floors run ONLY
    // when both YouTube-backed upstreams THREW (Piped 400s on Saavn ids,
    // Invidious is403-ing search) — first its own tracklist, then at least
    // its metadata, then one flap-bridge retry, so an album opened from
    // search never renders an empty page.
    const first = await resolveUpstreams();
    let out: { title: string; author: string; thumbnail?: string; tracks: Track[] } = {
      title: first.title, author: first.author, thumbnail: first.thumbnail, tracks: first.tracks,
    };
    if (!first.ok) {
      const rescued = await saavnCollectionTracks(playlistId);
      if (rescued) out = rescued;
      if (!out.tracks.length) {
        const meta = await saavnCollectionTracks(playlistId, true);
        if (meta) out = { ...meta, tracks: [] };
        else out = await resolveUpstreams();
      }
    }
    out.tracks = await fillEmptyCollection(out.title, out.author, out.tracks);
    if (!out.thumbnail && out.tracks[0]?.videoId) out.thumbnail = ytThumb(out.tracks[0].videoId);
    return out;
  }, fresh);
}

export async function channelTracks(channelId: string, fresh = false, nameHint?: string): Promise<{ name: string; avatar?: string; description?: string; tracks: Track[] }> {
  return cached(`ch:${channelId}`, async () => {
    let out: { name: string; avatar?: string; description?: string; tracks: Track[] } | null = null;
    try {
      out = await tryInstances(ctx.pipedInstances,
        (b) => `${b}/channels/${channelId}`,
        (data) => {
          const tracks = (data.relatedStreams || []).map((i: any) => pipedItemToResult(i, 'song')?.track).filter(Boolean) as Track[];
          return { name: data.name || nameHint || 'Artist', avatar: thumb(data.avatarUrl), description: data.description, tracks };
        });
    } catch { out = null; }
    // Channel endpoints are the flakiest part of the public API. Fall back to
    // a songs search on the artist's *name* — never on the opaque channel id,
    // which would return unrelated tracks under a wrong artist name.
    if ((!out || !out.tracks.length) && nameHint) {
      try {
        const res = await search(nameHint, 'songs');
        const tracks = res.map((r) => r.track).filter((t): t is Track => !!t);
        if (tracks.length) return { name: nameHint, avatar: out?.avatar, description: out?.description, tracks };
      } catch { /* keep whatever we have */ }
    }
    if (out) return out;
    throw new Error('Artist unavailable');
  }, fresh);
}

export interface ResolvedStream {
  url: string;
  mime: string;
  bitrate: number;
  itag?: number;
  source: string;
  label?: string;
  corsSafe?: boolean;
  tier?: 'lossless' | 'saavn' | 'piped';
}

export function losslessEnabled(): boolean {
  // Custom addon instances are optional extras: the built-in sources
  // (GDStudio/NetEase, Internet Archive, Wikimedia, Instable/Qobuz) are
  // always in the pool, so an empty custom list never disables FLAC.
  return Boolean(ctx.preferLossless && !ctx.lowDataMode && canPlayMime('audio/flac'));
}

const mirroredBase = new Map<string, string>();

/**
 * The recording that actually streamed for a track, keyed by track id.
 *
 * Proving a URL costs a round trip, so the result is worth remembering: the
 * second play of a song goes straight to the candidate that worked instead of
 * re-ranking the catalogue and probing four dead ids again. Only ever holds
 * real playable winners — a miss is never cached here.
 */
const verifiedCandidate = new Map<string, string>();
const VERIFIED_MAX = 400;
function rememberVerified(trackId: string, id: string): void {
  if (!trackId || !id) return;
  verifiedCandidate.delete(trackId);
  verifiedCandidate.set(trackId, id);
  if (verifiedCandidate.size > VERIFIED_MAX) {
    const oldest = verifiedCandidate.keys().next().value;
    if (oldest) verifiedCandidate.delete(oldest);
  }
}
const warmedMirrors = new Map<string, number>();
/** The lossless instance that answered most recently — tried first next time. */
let bestLosslessBase: string | null = null;

/** One tiny ranged GET per mirror warms the TLS/TCP path used by the real stream. */
async function warmMirror(url: string): Promise<void> {
  if (typeof window === 'undefined' || !url) return;
  const now = Date.now();
  const last = warmedMirrors.get(url) || 0;
  if (now - last < 4 * 60_000) return;
  warmedMirrors.set(url, now);
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 2500);
  try {
    await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-1023' }, signal: c.signal, cache: 'force-cache' });
  } catch { /* warming is best-effort */ } finally { clearTimeout(timer); }
}

async function probeLosslessMirrors(track: Track): Promise<void> {
  const known = mirroredBase.get(track.id);
  if (known) { void warmMirror(known); return; }
  // Warm every mirror, not just the first: monochrome.st serves audio from a
  // different origin than its API, so warming only the first instance left the
  // FLAC byte-stream cold and the first play stalled for ~1s.
  for (const raw of ctx.losslessInstances.filter(Boolean)) {
    const base = raw.replace(/\/$/, '');
    void warmMirror(base);
    if (/monochrome\.st$/i.test(base)) void warmMirror(`${base}/`);
  }
}

function rememberMirror(trackId: string, url: string) {
  const m = /^(https?:\/\/[^/]+)/i.exec(url);
  if (m && trackId) mirroredBase.set(trackId, m[1]);
}

export async function resolveLosslessStream(track: Track): Promise<ResolvedStream | null> {
  if (!losslessEnabled()) return null;
  const q = buildLosslessQuery(track);
  if (!q) return null;
  const qTier = ctx.losslessQuality === 'hires' ? 'hires' : 'lossless';
  const key = `lossless:${q}:${track.duration || 0}:${qTier}:${ctx.customProxy ? 'p' : 'd'}`;
  // Expiry-aware cache: a signed URL that is about to expire is not reused, and
  // a song the catalogue confirmed it does not have is not re-queried for half
  // an hour (the playlist-swipe case that used to re-race every dead tier).
  const hit = streamSession.recall<ResolvedStream>(key);
  if (hit) return hit;
  if (streamSession.isKnownMiss(`lossless:${q}`)) return null;

  const bases = ctx.losslessInstances.filter(Boolean).map((b) => b.replace(/\/$/, ''));
  // No custom addons is NOT a miss: resolveLosslessVerified still searches
  // the built-in sources (GDStudio/Archive/Wikimedia/Instable) with an
  // empty addon pool.
  // A mirror is only skipped when it is *broken*, never because a song was not
  // in it — the definitive-miss branch below used to park the one working mirror
  // for ten minutes because of a single unavailable song, which is how a
  // listener ended up on JioSaavn for the rest of the session.
  const ready = bases.filter((b) => available(`lossless:${b}`) && sourceUsable(`lossless:${b}`));
  // Every addon mirror may be parked (public gateways come and go) — the
  // built-in Internet Archive source still has somewhere to look, so an empty
  // addon pool is not a dead tier.
  const pool = ready;
  const best = bestLosslessBase;
  if (best && pool.includes(best)) pool.sort((a, b) => (a === best ? -1 : b === best ? 1 : 0));
  pool.sort((a, b) => streamSession.weight(`lossless:${b}`) - streamSession.weight(`lossless:${a}`));

  const found = await resolveLosslessVerified(track, q, qTier, pool);
  if (found?.url) {
    rememberMirror(track.id, found.url);
    void warmMirror(found.url);
    const host = /^(https?:\/\/[^/]+)/i.exec(found.url)?.[1];
    if (host) bestLosslessBase = /monochrome\.st$/i.test(host) ? host : (mirroredBase.get(track.id) || host);
    // With every addon mirror parked the winner came from the built-in
    // Archive source — credit the host that actually answered.
    streamSession.reportSuccess(`lossless:${pool[0] || host || 'archive.org'}`);
    streamSession.clearMiss(`lossless:${q}`);
    streamSession.remember(key, found, ttlForUrl(found.url));
  }
  return found;
}

/**
 * Resolve a FLAC *and prove it plays*, instead of trusting the catalogue.
 *
 * Why this exists (measured, not guessed):
 *   • `/stream/:id` answers with a URL string even when the file behind it is
 *     gone. `tracks.monochrome.st` returned 401 for every Indian-pop request and
 *     the old code happily handed that URL to the deck, cached it as a FLAC hit,
 *     and only then fell back — so "FLAC enabled" looked broken while the user
 *     got JioSaavn.
 *   • The catalogue is *full* of alternate recordings of the same song. In
 *     probing, "Strobe" had 18 matches and every one pointed at the 401 host;
 *     "Excuses" had 19 and the first was a real `.126.net` FLAC. Picking the
 *     search's #1 was leaving most of the catalogue unplayed.
 *   • One round trip per candidate is too slow serially, so candidates are
 *     probed four at a time and the first real FLAC wins; the losers are
 *     cancelled by the shared AbortController.
 * The verified winner is remembered per track, so this cost is paid once.
 */
async function resolveLosslessVerified(
  track: Track,
  q: string,
  qTier: 'lossless' | 'hires',
  pool: string[],
): Promise<ResolvedStream | null> {
  const groupAbort = new AbortController();
  const deadline = Date.now() + 5200;
  // Search is the cheap half (one request per variant per catalogue view); the
  // probe below is the half worth a deadline.
  const SEARCH_BUDGET_MS = 1800;
  const GATHER_WALL_MS = 850;
  const remaining = () => deadline - Date.now();

  // 1. The catalogue search — every mirror in parallel, both catalogue views
  //    (`/search` and `/c/search` return different freshness), and every query
  //    variant, merged by id. All of this is one parallel round of cheap
  //    requests; the expensive part is proving the stream, done below.
  const catalogues = pool.flatMap((b) => [b, `${b}/c`]);
  const queries = losslessQueryVariants(track);
  // Gather, don't await: one stalled mirror must not hold the whole play while
  // the healthy one has already answered. Results land in `shelves` as they
  // arrive and the gather stops at a wall clock, keeping whatever is in hand.
  const shelves: { base: string; items: any[] }[] = [];
  // Outcome accounting (audit F-04): a wall-clock abandon or a transport
  // error is NOT proof the song is absent — only a gather where every query
  // completed successfully with no match earns a 30-minute catalogue miss.
  let okRuns = 0;
  let errRuns = 0;
  let pendingRuns = 0;
  // Built-in FLAC sources: start on the same clock as the addon catalogue
  // searches but fail differently (public, session-free, no mirror gateway).
  // archive.org is a reliable direct CORS pull; GDStudio/NetEase and
  // Wikimedia Commons answer directly too, but their edges drop the ACAO
  // header under burst load, so their fetches ride the user's proxy whenever
  // one is configured; Instable (Qobuz) sends no CORS headers of its own and
  // only answers through that proxy, failing fast (harmlessly) without one.
  // Whatever lands first joins `shelves` before candidate ordering; slow
  // shelves never hold the probe queue hostage.
  const proxiedFetch: typeof fetch = (input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input?.url;
    return fetch(proxied(String(url)), init);
  };
  const archiveRun = searchArchiveOrgFlac(track, fetch, 4600).catch(() => [] as any[]);
  const gdRun = searchGdStudioFlac(track, proxiedFetch, 4600).catch(() => [] as any[]);
  const commonsRun = searchWikimediaFlac(track, proxiedFetch, 4200).catch(() => [] as any[]);
  const instableRun = searchInstableFlac(track, proxiedFetch, 4600, qTier).catch(() => [] as any[]);
  const runs = catalogues.flatMap((base) => queries.map(async (qq: string) => {
    pendingRuns += 1;
    try {
      const data = await fetchJSON(`${base}/search?q=${encodeURIComponent(qq)}&quality=${qTier}`, SEARCH_BUDGET_MS);
      noteSuccess(`lossless:${base.replace(/\/c$/, '')}`);
      okRuns += 1;
      const items = Array.isArray(data?.tracks) ? data.tracks : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      if (items.length) shelves.push({ base, items });
    } catch { errRuns += 1; /* a slow or dead variant costs nothing — others are in flight */ }
    finally { pendingRuns -= 1; }
  }));
  // Built-in shelves join `shelves` the moment they land (handlers attached
  // before any await, so landing order is preserved). GDStudio/NetEase is
  // promoted ahead of archive.org at snapshot time because it carries the
  // full commercial catalogue, whereas archive.org's strength is deep
  // public-domain/odd-release coverage.
  void gdRun.then((items) => { if (Array.isArray(items) && items.length) shelves.push({ base: GDSTUDIO_BASE, items }); });
  void archiveRun.then((items) => { if (Array.isArray(items) && items.length) shelves.push({ base: 'https://archive.org', items }); });
  void commonsRun.then((items) => { if (Array.isArray(items) && items.length) shelves.push({ base: 'https://commons.wikimedia.org', items }); });
  void instableRun.then((items) => { if (Array.isArray(items) && items.length) shelves.push({ base: INSTABLE_BASE, items }); });
  await Promise.race([
    Promise.allSettled(runs),
    new Promise((r) => setTimeout(r, GATHER_WALL_MS)),
  ]);
  // Collect the built-in shelves with whatever budget is left after reserving
  // room for the stream probes (the part that actually proves playback).
  // GDStudio/NetEase is promoted ahead of archive.org because it carries the
  // full commercial catalogue, whereas archive.org's strength is deep
  // public-domain/odd-release coverage. The probe reserve is 1.2s (a Range
  // first-bytes check is one fast request, probed four at a time) so the
  // two-step GDStudio search→url shelf has room to land inside the deadline.
  const collectUntil = Math.max(350, remaining() - 1200);
  // Probe as soon as the GDStudio shelf lands — do NOT wait for the
  // secondary shelves: a healthy two-step GDStudio answer otherwise sits
  // idle behind archive.org's full window and loses the race to the
  // playback tier's FLAC budget (measured live: ~1.6s of dead collect time,
  // the winner landing just after the tier had fallen back to JioSaavn).
  // Secondaries landing inside the same window still join the snapshot;
  // slower ones simply miss this run.
  await Promise.race([
    gdRun,
    new Promise((r) => setTimeout(r, collectUntil)),
  ]);
  const BUILTIN_ORDER = [GDSTUDIO_BASE, 'https://archive.org', 'https://commons.wikimedia.org', INSTABLE_BASE];
  const builtinSet = new Set(BUILTIN_ORDER);
  const searches = [
    ...shelves.filter((s) => !builtinSet.has(s.base)),
    ...BUILTIN_ORDER.flatMap((b) => shelves.filter((s) => s.base === b)),
  ];
  const catalogueDefinitive = pendingRuns === 0 && errRuns === 0 && okRuns === runs.length;

  type Cand = { id: string; base: string; directUrl?: string };
  const seen = new Set<string>();
  const primary: Cand[] = [];
  const fallback: Cand[] = [];
  for (const { base, items } of searches) {
    const apiBase = base.replace(/\/c$/, '');
    const matches = matchLosslessCandidates(track, items);
    for (const m of matches) {
      // The same recording is listed under both catalogue views; keep the first.
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      (m.directUrl ? primary : fallback).push({ id: m.id, base: apiBase, directUrl: m.directUrl });
    }
  }
  // A known-good recording gets first refusal — a second play should not re-probe
  // four ids to rediscover what it already proved.
  const known = verifiedCandidate.get(track.id);
  const ordered = [...primary, ...fallback].sort((a, b) => (a.id === known ? -1 : b.id === known ? 1 : 0));

  // 2. Probe candidates four at a time until one returns real audio.
  let cursor = 0;
  while (cursor < ordered.length && remaining() > 250 && !groupAbort.signal.aborted) {
    const batch = ordered.slice(cursor, cursor + 4);
    cursor += batch.length;
    const results = await Promise.all(
      batch.map(async (c) => {
        if (remaining() <= 0) return null;
        try {
          let rawUrl = c.directUrl;
          let meta: any = c.directUrl ? { format: 'flac' } : null;
          if (!rawUrl) {
            meta = await fetchJSON(`${c.base}/stream/${encodeURIComponent(c.id)}?quality=${qTier}`, Math.min(2400, Math.max(600, remaining())), groupAbort.signal);
            rawUrl = typeof meta?.url === 'string' ? meta.url.replace(/^http:\/\//i, 'https://') : '';
          }
          if (!rawUrl || meta?.encrypted === true || meta?.manifest === 'dash' || meta?.manifest === 'hls') return null;
          if (meta?.format && !/flac|alac|wav|x-flac/i.test(String(meta.format))) return null;
          // Probe the exact URL that will be played (the proxy rewrote it),
          // not the raw upstream (audit F-01).
          const finalUrl = proxied(rawUrl);
          const corsReadable = isLosslessCorsSafe(finalUrl, c.base, ctx.customProxy);
          if (corsReadable) {
            // The verification that was missing: this is where a 401 / 404 /
            // JSON error body is caught instead of being cached as a success.
            const kind = await probeAudioUrl(finalUrl, Math.min(4200, Math.max(700, remaining())), fetch);
            if (kind === 'flac' || kind === 'mp4' || kind === 'ogg' || kind === 'wav') {
              return { cand: c, rawUrl: finalUrl, meta, kind, probed: true };
            }
            return null;
          }
          // Non-CORS URL: fetch can never read it, but a cross-origin <audio>
          // deck can still play it. Rejecting here would kill playable FLAC
          // (e.g. NetEase CDN) before the deck ever sees it. Accept on the
          // catalogue's format metadata; the deck's error event is the
          // validation path, and the label never claims byte-verified depth.
          const fmt = String(meta?.format || (c.directUrl ? 'flac' : ''));
          if (!/flac|alac|wav|x-flac/i.test(fmt)) return null;
          return { cand: c, rawUrl: finalUrl, meta, kind: /wav/i.test(fmt) ? 'wav' : 'flac', probed: false };
        } catch {
          return null;
        }
      }),
    );
    const winner = results.find(Boolean) as { cand: Cand; rawUrl: string; meta: any; kind: string; probed: boolean } | undefined;
    if (winner) {
      groupAbort.abort();
      const finalUrl = winner.rawUrl;
      rememberVerified(track.id, winner.cand.id);
      const good = winner.kind === 'flac';
      const mime = good ? 'audio/flac' : winner.kind === 'mp4' ? 'audio/mp4' : winner.kind === 'wav' ? 'audio/wav' : 'audio/ogg';
      return {
        url: finalUrl,
        mime,
        bitrate: Number(winner.meta?.bitrate) || (qTier === 'hires' ? 2304000 : 1050000),
        source: good ? 'FLAC' : 'Hi-quality',
        // Byte-probed results may advertise measured depth; a catalogue-only
        // accept (non-CORS deck path) keeps the claim generic (audit F-13).
        label: good ? (winner.probed ? formatLosslessLabel(winner.meta) : 'FLAC · Lossless') : 'Hi-quality · lossless unavailable',
        corsSafe: isLosslessCorsSafe(finalUrl, winner.cand.base, ctx.customProxy),
        tier: 'lossless',
      } satisfies ResolvedStream;
    }
    if (remaining() <= 250) break;
  }

  // 3. Nothing playable. A catalogue miss may only be cached when EVERY
  //    search completed successfully and returned no match (audit F-04):
  //    a timeout, CORS failure or outage is a transient error, not absence,
  //    and candidates whose stream probes failed are a provider problem —
  //    neither earns the 30-minute definitive-miss TTL.
  if (catalogueDefinitive && ordered.length === 0) {
    streamSession.noteMiss(`lossless:${q}`);
  }
  return null;
}

/**
 * Direct ad-free audio extraction is enabled by default whenever Lossless FLAC,
 * JioSaavn, Piped, Invidious, or a custom CORS proxy is configured, with the
 * YouTube IFrame player serving as the automatic fallback.
 */
export function directStreamsEnabled(): boolean {
  return Boolean(
    losslessEnabled() ||
    ctx.customProxy.trim() ||
    ctx.saavnInstances.length > 0 ||
    ctx.pipedInstances.length > 0 ||
    ctx.invidiousInstances.length > 0
  );
}

export async function resolveSaavnStream(track: Track, forceCompact = false): Promise<ResolvedStream | null> {
  if (!ctx.saavnInstances.length) return null;
  const nativeAac = canPlayMime('audio/mp4; codecs="mp4a.40.2"');
  const preferCompact = ctx.lowDataMode || forceCompact || !nativeAac;
  const q = buildSaavnQuery(track);
  if (!q) return null;
  const key = `saavn:${q}:${track.duration || 0}:${preferCompact ? 'compact' : 'hi'}`;
  const hit = streamSession.recall<ResolvedStream>(key);
  if (hit) return hit;
  // A confirmed catalogue miss is remembered, so a queue of unavailable songs
  // does not re-query every mirror on every skip.
  if (streamSession.isKnownMiss(`saavn:${q}`)) return null;

  const bases = ctx.saavnInstances.filter(Boolean).map((b) => b.replace(/\/$/, ''));
  const ready = bases.filter((b) => available(`saavn:${b}`) && sourceUsable(`saavn:${b}`));
  if (!ready.length) return null;
  const pool = ready;
  const groupAbort = new AbortController();
  const timers: ReturnType<typeof setTimeout>[] = [];
  let found: ResolvedStream | null = null;

  try {
    found = await Promise.any(
      pool.map(
        (base) =>
          new Promise<ResolvedStream>((resolve, reject) => {
            const run = async () => {
              if (groupAbort.signal.aborted) { reject(new Error('Aborted')); return; }
              try {
                const data = await fetchJSON(`${base}/api/search/songs?query=${encodeURIComponent(q)}&limit=8`, 2600, groupAbort.signal);
                noteSuccess(`saavn:${base}`);
                const items = data?.data?.results || data?.results || (Array.isArray(data?.data) ? data.data : []);
                const matched = matchSaavnSong(track, items, preferCompact);
                if (!matched) throw new Error('No Saavn match');
                groupAbort.abort();
                streamSession.reportSuccess(`saavn:${base}`);
                streamSession.clearMiss(`saavn:${q}`);
                streamSession.remember(key, matched, ttlForUrl(matched.url));
                resolve(matched);
              } catch (e: any) {
                const definitiveMiss = /No Saavn match/.test(String(e?.message || ''));
                if (!groupAbort.signal.aborted && !definitiveMiss) {
                  noteFailure(`saavn:${base}`);
                  classifySourceError(`saavn:${base}`, e);
                }
                if (definitiveMiss && !groupAbort.signal.aborted) streamSession.noteMiss(`saavn:${q}`);
                reject(e);
              }
            };
            // Race JioSaavn mirrors as well: the stagger added a full 350ms to
            // every fallback on a cold first instance.
            void run();
          }),
      ),
    );
  } catch {
    found = null;
  } finally {
    timers.forEach(clearTimeout);
    groupAbort.abort();
  }

  return found;
}

/**
 * Codec preference for direct adaptive streams — the same ordering Yuma's
 * PlaybackFormatSelector uses (opus > AAC > other), with lossless first to
 * match Vinyl's standing tier rule. `audio/webm` without a codec string is
 * treated as Opus because YouTube's WebM audio adaptive format always is.
 */
export function codecRank(mime: string): number {
  const m = (mime || '').toLowerCase();
  if (!m) return 0;
  if (m.includes('flac')) return 4;
  if (m.includes('opus') || m.startsWith('audio/webm')) return 3;
  if (m.includes('mp4a') || m.includes('aac') || m.startsWith('audio/mp4')) return 2;
  if (m.startsWith('audio/')) return 1;
  return 0;
}

/**
 * Rejects teaser/preview renditions the way Yuma does: when we know the real
 * track length (>= 90s), a stream whose size/bandwidth implies less than 90%
 * of that length is a preview, not the song. Streams without size metadata
 * pass (a whole-track googlevideo URL is the norm on this tier).
 */
export function isLikelyPreviewStream(stream: { contentLength?: number | string; bitrate?: number | string }, expectedDurationSec: number): boolean {
  if (!(expectedDurationSec >= 90)) return false;
  const bytes = Number(stream.contentLength) || 0;
  const bps = Number(stream.bitrate) || 0;
  if (bytes <= 0 || bps <= 0) return false;
  const estSec = (bytes * 8) / bps;
  return estSec > 0 && estSec < expectedDurationSec * 0.9;
}

// Invidious bases that do not answer browser CORS directly (403/no ACAO):
// usable only through a user-configured proxy (fetchJSON -> proxied()).
// Direct attempts just fail noisily in the console and waste hedged
// requests, so pools skip them unless a proxy is set (probed 2026-12).
const INV_NO_CORS = new Set(['https://inv.nadeko.net', 'https://yewtu.be', 'https://invidious.nerdvpn.de', 'https://yt.chocolatemoo53.com']);

/** Invidious bases usable for a direct browser fetch right now. */
function invidiousDirectPool(): string[] {
  const list = ctx.invidiousInstances;
  return ctx.customProxy ? list : list.filter((b) => !INV_NO_CORS.has(b.replace(/\/$/, '')));
}

export async function resolveStream(videoId: string, durationSec = 0): Promise<ResolvedStream | null> {
  if (!videoId) return null;
  const key = `stream:${videoId}:${ctx.lowDataMode ? 'low' : 'hi'}`;
  const hit = streamSession.recall<ResolvedStream>(key);
  if (hit) return hit;
  const timeout = ctx.customProxy ? 4000 : 1800;
  const nonCorsInvidious = INV_NO_CORS;
  const attempts: Promise<ResolvedStream>[] = [];
  const rankOf = (a: any) => codecRank(String(a.mimeType || a.type || ''));
  const sortByMode = (a: any, b: any) => {
    const ba = Number(a.bitrate) || 0;
    const bb = Number(b.bitrate) || 0;
    if (ctx.lowDataMode) {
      const prox = Math.abs(ba - 64000) - Math.abs(bb - 64000);
      if (prox) return prox;
    }
    // Opus (and FLAC, if a mirror ever serves it) before AAC at equal class,
    // then the existing bitrate ordering inside each class.
    const rank = rankOf(b) - rankOf(a);
    if (rank) return rank;
    return bb - ba;
  };
  const notPreview = (a: any) => !isLikelyPreviewStream(a, durationSec);
  for (const rawBase of ctx.pipedInstances) {
    const base = rawBase.replace(/\/$/, '');
    if (!base || (!ctx.customProxy && (!available(`stream:${base}`) || !sourceUsable(`stream:${base}`)))) continue;
    attempts.push((async () => {
      let data: any;
      try {
        data = await fetchJSON(`${base}/streams/${videoId}`, timeout);
        noteSuccess(`stream:${base}`);
        streamSession.reportSuccess(`stream:${base}`);
      } catch (e) {
        noteFailure(`stream:${base}`);
        classifySourceError(`stream:${base}`, e);
        throw e;
      }
      const aud = (data.audioStreams || []).filter((a: any) => a.url && canPlayMime(a.mimeType || 'audio/mp4') && notPreview(a));
      if (!aud.length) throw new Error('no audio');
      aud.sort(sortByMode);
      const best = aud[0];
      return { url: best.url, mime: best.mimeType || 'audio/mp4', bitrate: best.bitrate || 0, itag: best.itag, source: 'piped', tier: 'piped' } as ResolvedStream;
    })());
  }
  for (const rawBase of ctx.invidiousInstances) {
    const base = rawBase.replace(/\/$/, '');
    if (!base) continue;
    if (!ctx.customProxy && (nonCorsInvidious.has(base) || !available(`stream:${base}`))) continue;
    attempts.push((async () => {
      let data: any;
      try {
        data = await fetchJSON(`${base}/api/v1/videos/${videoId}?local=true`, timeout);
        noteSuccess(`stream:${base}`);
      } catch (e) {
        noteFailure(`stream:${base}`);
        throw e;
      }
      const aud = (data.adaptiveFormats || []).filter((a: any) => {
        const mime = (a.type || 'audio/mp4').split(';')[0];
        return (a.type || '').startsWith('audio') && a.url && canPlayMime(mime) && notPreview(a);
      });
      if (!aud.length) throw new Error('no audio');
      aud.sort(sortByMode);
      const best = aud[0];
      return { url: best.url, mime: (best.type || 'audio/mp4').split(';')[0], bitrate: Number(best.bitrate) || 0, itag: best.itag, source: 'invidious', tier: 'piped' } as ResolvedStream;
    })());
  }
  let result: ResolvedStream | null = null;
  if (attempts.length) {
    try { result = await Promise.any(attempts); } catch { result = null; }
  }
  // Only a real answer is cached; a null result is not, so the next tap retries
  // instead of replaying a transient failure for five minutes.
  if (result) streamSession.remember(key, result, ttlForUrl(result.url));
  return result;
}

function withBudget<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (val) => { clearTimeout(t); resolve(val); },
      () => { clearTimeout(t); resolve(fallback); },
    );
  });
}

/**
 * Resolve an ad-free direct audio stream in strict priority order, firing ALL
 * tiers speculatively in parallel at t=0ms so fallback transitions take 0ms
 * extra wait instead of stacking serial timeouts:
 *   Default: Lossless FLAC (auto-bypassed when lowDataMode is ON or when
 *            adaptiveQuality detects low network connectivity; auto-regained
 *            the moment connectivity returns to 'fast')
 *   1st fallback: JioSaavn (320kbps AAC, or compact 96kbps on 2G / lowDataMode)
 *   2nd fallback: Piped / Invidious direct audio stream
 *   3rd fallback: Returns null -> caller falls back to YT Music / YouTube IFrame
 */
interface StartupCalibration {
  calibrated: boolean;
  losslessFast: boolean;
  bestSaavnRtt: number;
  bestLosslessRtt: number;
}

const startupCalib: StartupCalibration = {
  calibrated: false,
  losslessFast: true,
  bestSaavnRtt: 0,
  bestLosslessRtt: 0,
};

const prewarmedStreams = new Map<string, { at: number; promise: Promise<ResolvedStream | null> }>();
// Never outlive the resolved-URL cache (5 min): a prewarm hit older than the
// underlying signed URL would hand the deck a dead link (audit F-05).
const PREWARM_TTL_MS = 5 * 60_000;

/** Config signature: quality / data mode / proxy / tier prefs invalidate prewarms. */
function prewarmConfigKey(): string {
  return [
    ctx.lowDataMode ? 'ld' : 'n',
    ctx.losslessQuality || '',
    ctx.customProxy || '',
    ctx.preferLossless ? 'pl' : '-',
    ctx.adaptiveQuality ? 'aq' : '-',
  ].join('|');
}

function isMobileClient(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod|Android|Mobile/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

/**
 * Runs during the pure-black logo boot screen (~850ms max budget) to measure
 * real RTT against configured JioSaavn, Lossless FLAC, and Piped mirrors,
 * demote dead/slow mirrors immediately, and calibrate the optimal format budget
 * before the user searches or taps their first song.
 */
export async function calibrateStartupNetwork(maxWaitMs = 950): Promise<StartupCalibration> {
  if (startupCalib.calibrated) return startupCalib;

  const probeEndpoint = async (url: string, healthKey: string, timeoutMs: number): Promise<number> => {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), timeoutMs);
    const t0 = Date.now();
    try {
      const res = await fetch(url, { method: 'GET', signal: c.signal, cache: 'no-store' });
      const rtt = Math.max(1, Date.now() - t0);
      if (res.ok || res.status === 400 || res.status === 404) {
        noteSuccess(healthKey);
        networkMonitor.recordProbeSuccess(rtt);
        return rtt;
      }
      noteFailure(healthKey);
      return Infinity;
    } catch {
      noteFailure(healthKey);
      return Infinity;
    } finally {
      clearTimeout(timer);
    }
  };

  const saavnBases = (ctx.saavnInstances || []).filter(Boolean).slice(0, 2).map((b) => b.replace(/\/$/, ''));
  const flacBases = (ctx.losslessInstances || []).filter(Boolean).slice(0, 2).map((b) => b.replace(/\/$/, ''));
  const pipedBases = (ctx.pipedInstances || []).filter(Boolean).slice(0, 2).map((b) => b.replace(/\/$/, ''));
  // The built-in GDStudio/NetEase shelf is calibration-relevant in its own
  // right: when the add-on pool is dead (the Dec-2026 status quo) this is the
  // probe that keeps `losslessFast` honest about the pull source that will
  // actually answer first.
  const gdProbeUrl = `${GDSTUDIO_BASE}/api.php?types=search&source=netease&name=daft&count=1&pages=1`;

  const runProbes = async () => {
    const [saavnRtts, flacRtts, gdRtts] = await Promise.all([
      Promise.all(saavnBases.map((b) => probeEndpoint(`${b}/api/search/songs?query=daft&limit=1`, `saavn:${b}`, maxWaitMs))),
      Promise.all(flacBases.map((b) => probeEndpoint(`${b}/search?q=daft&limit=1`, `lossless:${b}`, maxWaitMs))),
      Promise.all(pipedBases.map((b) => probeEndpoint(`${b}/trending?region=${ctx.country || 'IN'}`, b, maxWaitMs))),
      probeEndpoint(gdProbeUrl, `lossless:${GDSTUDIO_BASE}`, maxWaitMs).then((r) => [r]),
    ]);
    const bestSaavn = Math.min(...(saavnRtts.length ? saavnRtts : [Infinity]));
    const bestFlacPool = Math.min(...(flacRtts.length ? flacRtts : [Infinity]));
    const bestGd = Math.min(...(gdRtts && gdRtts.length ? gdRtts : [Infinity]));
    const bestFlac = Math.min(bestFlacPool, bestGd);
    startupCalib.bestSaavnRtt = Number.isFinite(bestSaavn) ? bestSaavn : 0;
    startupCalib.bestLosslessRtt = Number.isFinite(bestFlac) ? bestFlac : 0;
    // On mobile/iPhone, only hold playback for FLAC if the lossless mirror answered crisply (<680ms)
    startupCalib.losslessFast = Number.isFinite(bestFlac) && bestFlac < (isMobileClient() ? 680 : 1250);
    startupCalib.calibrated = true;
  };

  await withBudget(runProbes(), maxWaitMs, undefined);
  startupCalib.calibrated = true;
  return startupCalib;
}

/**
 * Re-probes every configured mirror and re-arms the ones that are alive again.
 * Called from the background health loop so a parked host (10-minute cooldown)
 * is never skipped while it is actually healthy.
 */
export async function refreshMirrorHealth(): Promise<void> {
  const { recordMirrorHealth, pruneMirrorHealth, setHealthRunning, markHealthChecked } = await import('./network');
  // The whole check is bounded (see the gather timeout below), so the panel can
  // never be left claiming it is "Checking…" after the probes have settled.
  setHealthRunning(true);
  try {
    await runMirrorProbes(recordMirrorHealth, pruneMirrorHealth);
  } finally {
    markHealthChecked();
  }
}

async function runMirrorProbes(
  recordMirrorHealth: (key: string, label: string, rttMs: number, ok: boolean) => void,
  pruneMirrorHealth: (keepKeys: Set<string>) => void,
): Promise<void> {
  // Every configured source gets a row — custom instances included, with no
  // slice caps — plus the built-in pull sources playback actually uses, so
  // the connection panel is a truthful map of where songs can come from.
  // (It used to probe only the first three of each list and never prune:
  // added sources past the cap never appeared, removed ones haunted the
  // panel forever, and no built-in FLAC source was listed at all.)
  interface ProbeJob { label: string; key: string; url: string; headers?: Record<string, string>; routed?: boolean }
  const jobs: ProbeJob[] = [];
  const seenKeys = new Set<string>();
  const add = (label: string, key: string, url: string, extra?: Partial<ProbeJob>) => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    jobs.push({ label, key, url, ...extra });
  };
  for (const raw of ctx.losslessInstances.filter(Boolean)) {
    const base = raw.replace(/\/$/, '');
    add('FLAC', `lossless:${base}`, `${base}/search?q=daft&limit=1`);
  }
  for (const raw of ctx.saavnInstances.filter(Boolean)) {
    const base = raw.replace(/\/$/, '');
    add('JioSaavn', `saavn:${base}`, `${base}/api/search/songs?query=daft&limit=1`);
  }
  for (const raw of ctx.pipedInstances.filter(Boolean)) {
    const base = raw.replace(/\/$/, '');
    add('Piped', `stream:${base}`, `${base}/trending?region=${ctx.country || 'IN'}`);
  }
  for (const raw of (ctx.invidiousInstances || []).filter(Boolean)) {
    const base = raw.replace(/\/$/, '');
    // Probe the capability the resolver actually uses: `videos?local=true`
    // (instance-proxied audio). `trending` is DB-backed on some instances and
    // reports healthy-capable hosts as down.
    add('Invidious', `stream:${base}`, `${base}/api/v1/videos/aqz-KE-bpKQ?local=true`);
  }
  // Built-in sources need no configuration, but they are very much part of
  // the pool — FLAC paydirt lives here now that the public Monochrome/hifi
  // instances are gone. GDStudio/Wikimedia/Instable route exactly like the
  // resolver fetches them (user proxy when configured).
  add('FLAC · NetEase', `lossless:${GDSTUDIO_BASE}`, gdSearchUrl('daft', 1), { routed: true });
  add('FLAC · Archive', 'lossless:https://archive.org', `${ARCHIVE_BASE}/advancedsearch.php?q=daft&fl%5B%5D=identifier&rows=1&page=1&output=json`);
  add('FLAC · Wikimedia', 'lossless:https://commons.wikimedia.org', commonsSearchUrl('daft', 1), { routed: true });
  add('FLAC · Qobuz', `lossless:${INSTABLE_BASE}`, instableSearchUrl('daft'), {
    routed: true,
    headers: { Accept: 'application/json', Authorization: 'Bearer instable-public' },
  });
  add('Audius', 'audius:https://api.audius.co', 'https://api.audius.co/v1/tracks/search?query=daft&app_name=Vinyl&limit=1');

  // Removed sources leave the panel immediately — even on a slow link, where
  // probing itself is skipped below.
  pruneMirrorHealth(new Set(jobs.map((j) => j.key)));

  // On a slow (2G-class) link the whole point of the tier is to stop touching
  // FLAC infrastructure — background mirror pings would burn metered bytes
  // for zero playback benefit. The next tick after recovery re-probes.
  if (networkMonitor.getSnapshot().tier === 'slow') return;
  const probe = async (job: ProbeJob) => {
    // Re-check per probe: a tick that started on a fast link but is still
    // launching jobs when the link drops to slow must not fire the rest.
    if (networkMonitor.getSnapshot().tier === 'slow') return;
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), 3000);
    const t0 = Date.now();
    try {
      const res = await fetch(job.routed ? proxied(job.url) : job.url, { method: 'GET', signal: c.signal, cache: 'no-store', headers: job.headers });
      const rtt = Math.max(1, Date.now() - t0);
      if (res.ok || res.status === 400 || res.status === 404) {
        noteSuccess(job.key);
        recordMirrorHealth(job.key, job.label, rtt, true);
        return;
      }
      noteFailure(job.key);
      recordMirrorHealth(job.key, job.label, rtt, false);
    } catch {
      noteFailure(job.key);
      recordMirrorHealth(job.key, job.label, 0, false);
    } finally {
      clearTimeout(timer);
    }
  };
  // A mirror that never answers must not hold the whole check (and the
  // "Checking…" label) open: each probe is already aborted at 3 s, this is the
  // belt-and-braces deadline for the whole batch.
  await Promise.race([
    Promise.all(jobs.map(probe)),
    new Promise<void>((resolve) => setTimeout(resolve, 6000)),
  ]);
}

/**
 * Pre-resolves direct stream URLs for top search results in the background so
 * tapping a song after searching on iPhone or Desktop starts playing in ~0ms.
 */
export function prewarmTrackStream(track: Track): Promise<ResolvedStream | null> {
  if (!track?.id || track.source === 'local') return Promise.resolve(null);
  const now = Date.now();
  // The key carries the resolver configuration, so flipping quality, low-data
  // mode, proxy or lossless prefs can never reuse a stale prewarm (F-05).
  const key = `${track.id}::${prewarmConfigKey()}`;
  const existing = prewarmedStreams.get(key);
  if (existing && now - existing.at < PREWARM_TTL_MS) return existing.promise;
  // Prune stale entries so map stays tiny
  if (prewarmedStreams.size > 48) {
    for (const [k, v] of prewarmedStreams) {
      if (now - v.at >= PREWARM_TTL_MS) prewarmedStreams.delete(k);
    }
  }
  const p = resolveDirectAudioInternal(track).catch(() => null);
  prewarmedStreams.set(key, { at: now, promise: p });
  return p;
}

/**
 * Roll the network dice the moment the user expresses intent (hover, focus,
 * queue render) instead of waiting for the click. Results are cached for
 * PREWARM_TTL_MS, so the click itself resolves in ~0 ms.
 */
export function kickStreamResolution(track: Track): void {
  if (!track || track.source === 'local' || track.source === 'subsonic' || track.source === 'jellyfin') return;
  void prewarmTrackStream(track).catch(() => null);
}

export function prewarmSearchTracks(tracks: Track[], count = 3): void {
  const slice = tracks.filter((t) => t && t.source !== 'local').slice(0, count);
  for (const t of slice) {
    void prewarmTrackStream(t);
  }
}

async function resolveDirectAudioInternal(
  track: Track,
  videoIdOverride?: string,
  opts?: { skipLossless?: boolean; skipSaavn?: boolean; skipPiped?: boolean },
): Promise<ResolvedStream | null> {
  const net = networkMonitor.getSnapshot();
  const mobile = isMobileClient();
  // "Quality first": on a healthy link we always try FLAC first and we would
  // rather spend a couple of hundred extra milliseconds there than silently
  // hand a FLAC-available song to JioSaavn. Only a genuinely degraded link
  // (slow tier, or repeated FLAC stalls recorded by the network monitor) skips
  // the lossless probe.
  const flacStalling = net.tier === 'slow' || (net.flacStalls || 0) >= 2;
  const adaptiveBypassLossless = Boolean(ctx.adaptiveQuality && flacStalling);
  const forceCompactSaavn = Boolean(ctx.adaptiveQuality && net.tier === 'slow');
  const wantLossless = !opts?.skipLossless && losslessEnabled() && !adaptiveBypassLossless;
  // Adaptive OFF = "FLAC only unless the song is missing from the lossless
  // catalogue". A buffer dip must never be the reason we drop to JioSaavn.
  const strictLossless = losslessEnabled() && !ctx.adaptiveQuality;

  const vid = videoIdOverride || track.videoId || '';
  // Launch all eligible tiers concurrently at t=0ms so a cold tier never serializes.
  const losslessP = wantLossless ? resolveLosslessStream(track) : Promise.resolve(null);
  // Warm FLAC mirror sockets in parallel with the first catalogue hit so the
  // audio fetch starts on an already-open connection (first-play buffering).
  if (wantLossless) void probeLosslessMirrors(track);
  const saavnP = opts?.skipSaavn ? Promise.resolve(null) : resolveSaavnStream(track, forceCompactSaavn);
  const ytStreamP = vid && !opts?.skipPiped ? resolveStream(vid, Math.round(track.duration || 0)) : Promise.resolve(null);
  // Never leave an unhandled rejection behind when we return from an earlier tier.
  losslessP.catch(() => null);
  saavnP.catch(() => null);
  ytStreamP.catch(() => null);

  if (wantLossless) {
    // One deadline for the whole FLAC attempt. The old code waited the short
    // budget and then *another* 4.2s in strict mode, so a cold mirror meant up
    // to ~6s of spinner before the song started — the "FLAC mode is slow"
    // complaint. The deadline is measured from the moment the probe started.
    const t0 = Date.now();
    // The FLAC tier now *proves* the URL plays before returning it, which costs
    // one extra round trip per candidate. The window has to cover that or the
    // verification is cancelled mid-flight and the song falls to JioSaavn for no
    // reason — the exact failure this change exists to fix.
    let shortBudgetMs = mobile
      ? (startupCalib.calibrated && !startupCalib.losslessFast ? 1500 : 2000)
      // 3.6s desktop: the verifying resolver's shelves (search → stream URL →
      // byte probe) need the headroom, or a healthy FLAC answer loses to
      // JioSaavn on budget alone. A true miss costs +800ms over the old 2.8s.
      : (startupCalib.calibrated && !startupCalib.losslessFast ? 2000 : 3600);
    // A merely "moderate" link still gets the chance to play the real FLAC —
    // it just gets a tighter window before JioSaavn takes over. This is the
    // difference between "keep the good stream" and "always demote". The cap
    // must stay ABOVE the verifying resolver's floor (850ms gather + a real
    // byte-probe round trip ≳ 1.2s even on a healthy link): at 1100ms the
    // moderate tier could essentially never win a FLAC stream at all.
    if (ctx.adaptiveQuality && net.tier === 'moderate') {
      shortBudgetMs = Math.min(shortBudgetMs, mobile ? 1600 : 2400);
    }
    // When the track already carries a playable direct stream (e.g. a Saavn
    // CDN MP4 from search results), the FLAC upside is worth a bounded try
    // only — a catalogue miss must not hold an already-playable song behind
    // the full FLAC window. The common search→tap path is unaffected:
    // prewarmed/session-cached FLAC returns inside any budget.
    const hasPlayableDirectUrl = Boolean(
      track.url && /^https?:\/\//i.test(track.url) && !/flac|alac|x-flac/i.test(String((track as any).mime || '')),
    );
    if (hasPlayableDirectUrl) {
      shortBudgetMs = Math.min(shortBudgetMs, mobile ? 1300 : 1800);
    }
    const totalBudgetMs = strictLossless ? (mobile ? 4200 : 5400) : shortBudgetMs;
    let flac = await withBudget(losslessP, shortBudgetMs, null);
    if (!flac && strictLossless && Date.now() - t0 < totalBudgetMs - 500) {
      // The first probe may have raced a cold TLS handshake on every mirror.
      // One immediate retry costs nothing when the catalogue is warm and is the
      // difference between "FLAC started in 900ms" and "fell back to 96kbps".
      flac = await withBudget(resolveLosslessStream(track), Math.min(1200, totalBudgetMs - (Date.now() - t0)), null);
    }
    if (flac) return flac;
    if (strictLossless) {
      const remaining = Math.max(0, totalBudgetMs - (Date.now() - t0));
      const lateFlac = await withBudget(losslessP, remaining, null);
      if (lateFlac) return lateFlac;
    }
  }

  // 1st fallback — JioSaavn. Give it a real budget instead of racing it against
  // the YouTube stream (which used to win simply because Piped answered first).
  if (!opts?.skipSaavn) {
    // When adaptive quality already decided to skip FLAC, JioSaavn *is* the
    // chosen tier: give it a real window instead of quietly falling through to
    // a worse-sounding Piped stream on a slow-but-working mirror.
    const saavnBudget = adaptiveBypassLossless ? (mobile ? 4200 : 5200) : (mobile ? 1900 : 2400);
    const saavn = await withBudget(saavnP, saavnBudget, null);
    if (saavn) {
      const baseLabel = saavn.bitrate ? `JioSaavn ${Math.round(saavn.bitrate / 1000)}kbps` : 'JioSaavn';
      const label = adaptiveBypassLossless && !opts?.skipLossless && losslessEnabled()
        ? `${baseLabel} · Auto Net`
        : undefined;
      return { ...saavn, label: saavn.label || label, corsSafe: true, tier: 'saavn' };
    }
  }

  // 2nd fallback — Piped / Invidious direct audio stream
  const ytStream = await ytStreamP;
  return ytStream ? { ...ytStream, corsSafe: true, tier: 'piped' } : null;
}

/**
 * Forget a *resolved URL* (not the track) after the deck rejected it mid-play.
 *
 * This is the mid-song half of Yuma's `expiresAtMs` idea: when a signed FLAC /
 * JioSaavn URL 403s or its socket dies, the next attempt must not hand the same
 * dead URL straight back out of the cache. A new URL is fetched from the same
 * tier, so playback continues on FLAC instead of being demoted to a worse
 * source for the rest of the song — and on the next play the failure surfaces
 * immediately, which is what lets the controller escalate instead of looping.
 */
export function invalidateStreamUrl(url: string): void {
  if (!url) return;
  streamSession.forgetUrl(url);
}

export async function resolveDirectAudio(
  track: Track,
  videoIdOverride?: string,
  opts?: { skipLossless?: boolean; skipSaavn?: boolean },
): Promise<ResolvedStream | null> {
  // Join any in-flight or fresh prewarmed stream from Search so post-search tap takes 0ms!
  // The map key is `${track.id}::${configKey}` (see prewarmTrackStream) — a bare
  // track.id lookup never matched, so every tap re-ran the full tier race and
  // re-probed candidates the prewarm had already proven.
  if (!videoIdOverride && !opts?.skipLossless && !opts?.skipSaavn && track?.id) {
    const pre = prewarmedStreams.get(`${track.id}::${prewarmConfigKey()}`);
    if (pre && Date.now() - pre.at < PREWARM_TTL_MS) {
      const hit = await pre.promise;
      if (hit) return hit;
    }
  }
  return resolveDirectAudioInternal(track, videoIdOverride, opts);
}

/**
 * Metadata for a pasted YouTube link (Mornye-style link ingestion): Piped
 * `/streams` first, Invidious `videos` second. Null when both miss — the
 * caller then plays the id with an honest placeholder title.
 */
export async function fetchYoutubeMeta(videoId: string): Promise<Track | null> {
  if (!videoId) return null;
  try {
    const data = await tryInstances(ctx.pipedInstances, (b) => `${b}/streams/${encodeURIComponent(videoId)}`, (d) => d);
    if (data && data.title) {
      const { title, artist } = guessArtist(String(data.title || ''), String(data.uploader || data.uploaderName || ''));
      return {
        id: `yt:${videoId}`,
        title: title || 'YouTube',
        artist,
        duration: Number(data.duration) > 0 ? Number(data.duration) : 0,
        thumbnail: ytThumb(videoId),
        source: 'youtube',
        videoId,
      };
    }
  } catch { /* fall through to Invidious */ }
  try {
    const data = await tryInstances(invidiousDirectPool(), (b) => `${b}/api/v1/videos/${encodeURIComponent(videoId)}?local=true`, (d) => d);
    if (data && data.title) {
      const { title, artist } = guessArtist(String(data.title || ''), String(data.author || ''));
      return {
        id: `yt:${videoId}`,
        title,
        artist,
        duration: Number(data.lengthSeconds) || 0,
        thumbnail: ytThumb(videoId),
        source: 'youtube',
        videoId,
      };
    }
  } catch { /* give up */ }
  return null;
}

/** Page title for a pasted Spotify link via oEmbed (CORS-open) → catalog search. */
export async function fetchOembedTitle(href: string): Promise<string | null> {
  const target = oEmbedUrlFor(href);
  if (!target) return null;
  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const j = await res.json();
    const title = typeof j?.title === 'string' ? j.title.trim() : '';
    return title || null;
  } catch {
    return null;
  }
}

export async function relatedTracks(videoId: string, fallbackQuery: string): Promise<Track[]> {
  try {
    const data = await tryInstances(ctx.pipedInstances,
      (b) => `${b}/streams/${videoId}`,
      (d) => d);
    const rel = (data.relatedStreams || []).map((i: any) => pipedItemToResult(i, 'song')?.track).filter(Boolean) as Track[];
    if (rel.length) return rel;
  } catch { /* ignore */ }
  const res = await search(fallbackQuery, 'songs');
  return res.map((r) => r.track!).filter(Boolean);
}

/**
 * Boot-time warm-up. A cold first play used to pay for DNS + TLS + the mirror's
 * own catalogue lookup on every instance at once; one tiny request per mirror
 * while the splash is still on screen removes that from the critical path.
 */
export function warmStreamHosts(): void {
  if (typeof window === 'undefined') return;
  // A `no-cors` GET is enough to warm DNS + TLS + the HTTP/2 connection, and it
  // cannot log a CORS error the way a normal cross-origin fetch would when a
  // mirror omits the header on that endpoint.
  const ping = (url: string) => {
    try { void fetch(url, { mode: 'no-cors', cache: 'no-store' }).catch(() => {}); } catch { /* ignore */ }
  };
  for (const raw of ctx.losslessInstances.filter(Boolean)) ping(raw.replace(/\/$/, ''));
  if (ctx.saavnInstances[0]) {
    const base = ctx.saavnInstances[0].replace(/\/$/, '');
    ping(`${base}/api/search/songs?query=test&limit=1`);
  }
  if (ctx.pipedInstances[0]) ping(`${ctx.pipedInstances[0].replace(/\/$/, '')}/config`);
}

export function clearApiCache() {
  cache.clear();
  prewarmedStreams.clear();
  // Reset the sourcing session too: breakers, 429 backoffs and miss memory all
  // belong to the user's "reset sources" action in Settings.
  streamSession.reset();
  startupCalib.calibrated = false;
  startupCalib.losslessFast = true;
  resetInstanceHealth();
}
