import type { Track } from './types';
import { decodeHtml } from './saavn';

const AUDIUS_BOOTSTRAP = 'https://api.audius.co';
const JAMENDO_BASE = 'https://api.jamendo.com/v3.0';
const BUILTIN_JAMENDO_CLIENT_IDS = ['7d0b6f06', '2c9a11b9'];

let cachedAudiusHosts: string[] = [];
let audiusHostsAt = 0;

async function fetchJsonWithTimeout(url: string, timeoutMs = 6500): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function getAudiusHosts(): Promise<string[]> {
  if (cachedAudiusHosts.length && Date.now() - audiusHostsAt < 10 * 60 * 1000) {
    return cachedAudiusHosts;
  }
  try {
    const data = await fetchJsonWithTimeout(AUDIUS_BOOTSTRAP, 4500);
    const list = Array.isArray(data?.data)
      ? data.data.filter((u: any) => typeof u === 'string' && /^https:\/\//i.test(u)).map((u: string) => u.replace(/\/+$/, ''))
      : [];
    const merged = Array.from(new Set([AUDIUS_BOOTSTRAP, ...list.slice(0, 4)]));
    cachedAudiusHosts = merged;
    audiusHostsAt = Date.now();
    return merged;
  } catch {
    return [AUDIUS_BOOTSTRAP];
  }
}

function resolveAudiusArtwork(artObj: any): string | undefined {
  if (!artObj || typeof artObj !== 'object') return undefined;
  const raw = String(artObj['480x480'] || artObj['1000x1000'] || artObj['150x150'] || '').trim();
  if (!raw) return undefined;
  const m = raw.match(/^https?:\/\/[^/]+(\/content\/.+)$/);
  if (!m) return raw;
  const contentPath = m[1];
  const mirrors: string[] = Array.isArray(artObj.mirrors) ? artObj.mirrors.filter((x: any) => typeof x === 'string') : [];
  const fastMirror = mirrors.find((u) => /monophonic\.digital|figment\.io|altego\.net/i.test(u));
  if (fastMirror) return `${fastMirror.replace(/\/+$/, '')}${contentPath}`;
  return `https://creatornode2.audius.co${contentPath}`;
}

export function mapAudiusTrack(item: any, host = AUDIUS_BOOTSTRAP): Track | null {
  if (!item || item.is_delete || item.is_streamable === false) return null;
  const id = String(item.id || '').trim();
  const title = decodeHtml(String(item.title || '').trim());
  if (!id || !title) return null;
  const artist = decodeHtml(String(item.user?.name || item.user?.handle || 'Audius Artist').trim());
  const artObj = item.artwork || item.user?.profile_picture || {};
  const thumbnail = resolveAudiusArtwork(artObj);
  const duration = Math.max(0, Math.round(Number(item.duration) || 0));
  const cleanHost = host.replace(/\/+$/, '');
  return {
    id: `audius:${id}`,
    serverId: id,
    title,
    artist,
    album: item.genre ? `Audius · ${item.genre}` : 'Audius',
    duration,
    thumbnail,
    source: 'audius',
    url: `${cleanHost}/v1/tracks/${encodeURIComponent(id)}/stream?app_name=Vinyl`,
    mime: 'audio/mpeg',
  };
}

export async function audiusTrending(limit = 20, genre?: string): Promise<Track[]> {
  const hosts = await getAudiusHosts();
  for (const host of hosts) {
    try {
      const qs = new URLSearchParams({ app_name: 'Vinyl', limit: String(limit) });
      if (genre) qs.set('genre', genre);
      const data = await fetchJsonWithTimeout(`${host}/v1/tracks/trending?${qs.toString()}`);
      const items = Array.isArray(data?.data) ? data.data : [];
      const tracks = items.map((it: any) => mapAudiusTrack(it, host)).filter((t: Track | null): t is Track => !!t);
      if (tracks.length) return tracks.slice(0, limit);
    } catch { /* try next discovery node */ }
  }
  return [];
}

export async function audiusSearch(query: string, limit = 24): Promise<Track[]> {
  const q = query.trim();
  if (!q) return audiusTrending(limit);
  const hosts = await getAudiusHosts();
  for (const host of hosts) {
    try {
      const qs = new URLSearchParams({ query: q, app_name: 'Vinyl', limit: String(limit) });
      const data = await fetchJsonWithTimeout(`${host}/v1/tracks/search?${qs.toString()}`);
      const items = Array.isArray(data?.data) ? data.data : [];
      const tracks = items.map((it: any) => mapAudiusTrack(it, host)).filter((t: Track | null): t is Track => !!t);
      return tracks.slice(0, limit);
    } catch { /* try next discovery node */ }
  }
  return [];
}

export async function resolveAudiusStreamUrl(track: Track): Promise<string> {
  const rawId = track.serverId || (track.id.startsWith('audius:') ? track.id.slice(7) : '');
  if (!rawId) return track.url || '';
  const hosts = await getAudiusHosts();
  const host = hosts[0] || AUDIUS_BOOTSTRAP;
  return `${host.replace(/\/+$/, '')}/v1/tracks/${encodeURIComponent(rawId)}/stream?app_name=Vinyl`;
}

function getJamendoClientIds(customClientId?: string): string[] {
  const custom = (customClientId || '').trim();
  return Array.from(new Set([custom, ...BUILTIN_JAMENDO_CLIENT_IDS].filter(Boolean)));
}

export function mapJamendoTrack(item: any): Track | null {
  if (!item) return null;
  const id = String(item.id || '').trim();
  const title = decodeHtml(String(item.name || '').trim());
  const rawAudio = String(item.audio || item.audiodownload || '').trim();
  if (!id || !title || !/^https?:\/\//i.test(rawAudio)) return null;
  const audio = rawAudio.replace(/^http:\/\//i, 'https://');
  const artist = decodeHtml(String(item.artist_name || 'Jamendo Artist').trim());
  const album = decodeHtml(String(item.album_name || 'Jamendo').trim());
  const rawImg = String(item.album_image || item.image || '').trim();
  const thumbnail = rawImg ? rawImg.replace(/^http:\/\//i, 'https://') : undefined;
  const duration = Math.max(0, Math.round(Number(item.duration) || 0));
  return {
    id: `jamendo:${id}`,
    serverId: id,
    title,
    artist,
    album: album || 'Jamendo',
    duration,
    thumbnail,
    source: 'jamendo',
    url: audio,
    mime: 'audio/mpeg',
  };
}

export async function jamendoTrending(limit = 20, customClientId?: string, lowData = false): Promise<Track[]> {
  const audioformat = lowData ? 'mp31' : 'mp32';
  for (const cid of getJamendoClientIds(customClientId)) {
    try {
      const qs = new URLSearchParams({
        client_id: cid,
        format: 'json',
        limit: String(limit),
        order: 'popularity_week',
        audioformat,
      });
      const data = await fetchJsonWithTimeout(`${JAMENDO_BASE}/tracks/?${qs.toString()}`);
      if (data?.headers?.status && data.headers.status !== 'success') continue;
      const items = Array.isArray(data?.results) ? data.results : [];
      const tracks = items.map(mapJamendoTrack).filter((t: Track | null): t is Track => !!t);
      if (tracks.length) return tracks.slice(0, limit);
    } catch { /* try next client id */ }
  }
  return [];
}

export async function jamendoSearch(query: string, limit = 24, customClientId?: string, lowData = false): Promise<Track[]> {
  const q = query.trim();
  if (!q) return jamendoTrending(limit, customClientId, lowData);
  const audioformat = lowData ? 'mp31' : 'mp32';
  for (const cid of getJamendoClientIds(customClientId)) {
    try {
      const qs = new URLSearchParams({
        client_id: cid,
        format: 'json',
        limit: String(limit),
        namesearch: q,
        order: 'relevance',
        audioformat,
      });
      let data = await fetchJsonWithTimeout(`${JAMENDO_BASE}/tracks/?${qs.toString()}`);
      if (data?.headers?.status && data.headers.status !== 'success') continue;
      let items = Array.isArray(data?.results) ? data.results : [];
      if (!items.length) {
        const qs2 = new URLSearchParams({
          client_id: cid,
          format: 'json',
          limit: String(limit),
          search: q,
          audioformat,
        });
        data = await fetchJsonWithTimeout(`${JAMENDO_BASE}/tracks/?${qs2.toString()}`);
        items = Array.isArray(data?.results) ? data.results : [];
      }
      return items.map(mapJamendoTrack).filter((t: Track | null): t is Track => !!t).slice(0, limit);
    } catch { /* try next client id */ }
  }
  return [];
}

export async function resolveJamendoStreamUrl(track: Track, customClientId?: string, lowData = false): Promise<string> {
  const rawId = track.serverId || (track.id.startsWith('jamendo:') ? track.id.slice(8) : '');
  if (!rawId) return track.url || '';
  const audioformat = lowData ? 'mp31' : 'mp32';
  for (const cid of getJamendoClientIds(customClientId)) {
    try {
      const qs = new URLSearchParams({
        client_id: cid,
        format: 'json',
        id: rawId,
        audioformat,
      });
      const data = await fetchJsonWithTimeout(`${JAMENDO_BASE}/tracks/?${qs.toString()}`, 4500);
      const item = data?.results?.[0];
      const mapped = mapJamendoTrack(item);
      if (mapped?.url) return mapped.url;
    } catch { /* fallback to stored url */ }
  }
  return track.url || '';
}

export async function fetchOpenCreatorRadar(opts: { audius: boolean; jamendo: boolean; jamendoClientId?: string; lowData?: boolean }): Promise<Track[]> {
  const jobs: Promise<Track[]>[] = [];
  if (opts.audius) jobs.push(audiusTrending(10));
  if (opts.jamendo) jobs.push(jamendoTrending(10, opts.jamendoClientId, opts.lowData));
  if (!jobs.length) return [];
  const settled = await Promise.allSettled(jobs);
  const pools = settled.map((s) => (s.status === 'fulfilled' ? s.value : [])).filter((p) => p.length > 0);
  // Interleave Audius & Jamendo so both open ecosystems shine side by side
  const out: Track[] = [];
  const maxLen = Math.max(0, ...pools.map((p) => p.length));
  for (let i = 0; i < maxLen; i++) {
    for (const p of pools) {
      if (p[i]) out.push(p[i]);
    }
  }
  return out.slice(0, 18);
}
