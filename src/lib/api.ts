import type { SearchFilter, SearchResult, Track } from './types';
import { cleanTitle, guessArtist } from './format';
import { chartQueriesFor, isChartSong, interleaveTracks } from './charts';

export interface ApiContext {
  pipedInstances: string[];
  invidiousInstances: string[];
  customProxy: string;
  country: string;
  safeSearch: boolean;
}

let ctx: ApiContext = {
  pipedInstances: ['https://api.piped.private.coffee', 'https://pipedapi.ducks.party'],
  invidiousInstances: ['https://yt.chocolatemoo53.com', 'https://yewtu.be', 'https://invidious.nerdvpn.de'],
  customProxy: '',
  country: 'US',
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

async function fetchJSON(url: string, timeout = 9000): Promise<any> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(proxied(url), { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    try { return JSON.parse(text); } catch { throw new Error('Invalid JSON'); }
  } finally { clearTimeout(t); }
}

async function cached<T>(key: string, fn: () => Promise<T>, fresh = false): Promise<T> {
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_TTL) return hit.data as T;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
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
export function resetInstanceHealth() { instanceHealth.clear(); }

async function tryInstances<T>(bases: string[], path: (base: string) => string, parse: (data: any, base: string) => T): Promise<T> {
  let lastErr: any;
  const clean = bases.filter(Boolean).map((b) => b.replace(/\/$/, ''));
  const ready = clean.filter(available);
  for (const base of ready.length ? ready : clean) {
    try {
      const data = await fetchJSON(path(base));
      const parsed = parse(data, base);
      noteSuccess(base);
      return parsed;
    } catch (e) { lastErr = e; noteFailure(base); }
  }
  throw lastErr || new Error('No instances available');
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

export async function search(query: string, filter: SearchFilter = 'songs'): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  return cached(`search:${filter}:${query}`, async () => {
    const kindHint: SearchResult['kind'] = filter === 'songs' ? 'song' : filter === 'videos' ? 'video' : filter === 'albums' ? 'album' : filter === 'artists' ? 'artist' : 'playlist';
    try {
      return await tryInstances(ctx.pipedInstances,
        (b) => `${b}/search?q=${encodeURIComponent(query)}&filter=${FILTER_MAP[filter]}`,
        (data) => (data.items || []).map((i: any) => pipedItemToResult(i, kindHint)).filter(Boolean) as SearchResult[]);
    } catch {
      // Invidious fallback (videos only)
      return await tryInstances(ctx.invidiousInstances,
        (b) => `${b}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        (data) => (Array.isArray(data) ? data : []).map(invidiousItemToResult).filter(Boolean) as SearchResult[]);
    }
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
      return await tryInstances(ctx.invidiousInstances,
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
  const region = (country || 'US').toUpperCase();
  return cached(`charts:${region}`, async () => {
    const queries = chartQueriesFor(region);
    const settled = await Promise.allSettled(queries.map((q) => search(q, 'songs')));
    const lists: Track[][] = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      const tracks = r.value.map((x) => x.track).filter((t): t is Track => !!t && isChartSong(t));
      if (tracks.length) lists.push(tracks);
    }
    const merged = interleaveTracks(lists).slice(0, 30);
    if (merged.length >= 6) return merged;
    // Last resort: the region's general trending feed, filtered down to music.
    try {
      const general = await trending();
      const fallback = general.map((x) => x.track).filter((t): t is Track => !!t && isChartSong(t));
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
    let out: { title: string; author: string; thumbnail?: string; tracks: Track[] };
    try {
      out = await tryInstances(ctx.pipedInstances,
        (b) => `${b}/playlists/${playlistId}`,
        (data) => {
          const tracks = (data.relatedStreams || []).map((i: any) => pipedItemToResult(i, 'song')?.track).filter(Boolean) as Track[];
          return { title: data.name || 'Playlist', author: data.uploader || '', thumbnail: thumb(data.thumbnailUrl || data.thumbnail), tracks };
        });
    } catch {
      out = await tryInstances(ctx.invidiousInstances,
        (b) => `${b}/api/v1/playlists/${playlistId}`,
        (data) => {
          const tracks = (data.videos || []).map((i: any) => invidiousItemToResult(i)?.track).filter(Boolean) as Track[];
          return { title: data.title || 'Playlist', author: data.author || '', thumbnail: thumb(data.playlistThumbnail), tracks };
        });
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

export interface ResolvedStream { url: string; mime: string; bitrate: number; itag?: number; source: string; }

/**
 * Public Piped/Invidious instances no longer expose usable audio URLs, and
 * the Invidious ones are not CORS-enabled — probing them on every play only
 * added seconds of latency and console errors before falling back to the
 * YouTube player anyway. Direct extraction is therefore opt-in: it runs when
 * the user has configured a proxy or their own instances.
 */
export function directStreamsEnabled(): boolean {
  const defaults = ['https://api.piped.private.coffee', 'https://pipedapi.ducks.party'];
  if (ctx.customProxy.trim()) return true;
  const custom = ctx.pipedInstances.filter((i) => i && !defaults.includes(i.replace(/\/$/, '')));
  return custom.length > 0;
}

export async function resolveStream(videoId: string): Promise<ResolvedStream | null> {
  const key = `stream:${videoId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.data;
  const attempts: Promise<ResolvedStream>[] = [];
  for (const base of ctx.pipedInstances) {
    attempts.push((async () => {
      const data = await fetchJSON(`${base.replace(/\/$/, '')}/streams/${videoId}`, 5000);
      const aud = (data.audioStreams || []).filter((a: any) => a.url);
      if (!aud.length) throw new Error('no audio');
      aud.sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
      const best = aud[0];
      return { url: best.url, mime: best.mimeType || 'audio/mp4', bitrate: best.bitrate || 0, itag: best.itag, source: 'piped' } as ResolvedStream;
    })());
  }
  for (const base of ctx.invidiousInstances) {
    attempts.push((async () => {
      const data = await fetchJSON(`${base.replace(/\/$/, '')}/api/v1/videos/${videoId}?local=true`, 5000);
      const aud = (data.adaptiveFormats || []).filter((a: any) => (a.type || '').startsWith('audio') && a.url);
      if (!aud.length) throw new Error('no audio');
      aud.sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
      const best = aud[0];
      return { url: best.url, mime: (best.type || 'audio/mp4').split(';')[0], bitrate: Number(best.bitrate) || 0, itag: best.itag, source: 'invidious' } as ResolvedStream;
    })());
  }
  let result: ResolvedStream | null = null;
  if (attempts.length) {
    try { result = await Promise.any(attempts); } catch { result = null; }
  }
  cache.set(key, { at: Date.now(), data: result });
  return result;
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

export function clearApiCache() { cache.clear(); resetInstanceHealth(); }
