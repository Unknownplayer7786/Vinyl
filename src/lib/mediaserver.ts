import type { MediaServerConfig, Track } from './types';

export interface ServerPlaylistSummary {
  id: string;
  name: string;
  trackCount: number;
  cover?: string;
}

export interface ServerStatus {
  ok: boolean;
  serverName: string;
  version: string;
  error?: string;
}

/* ------------------------------------------------------------------ */
/* Pure RFC 1321 MD5 for Subsonic / Navidrome token authentication    */
/* (`t = md5(password + salt)`), works in any browser over HTTP/HTTPS */
/* ------------------------------------------------------------------ */
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);

export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = (((bytes.length + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, bitLen >>> 0, true);
  view.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < padLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true);

    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0, g = 0;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const temp = D;
      D = C;
      C = B;
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const rot = ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0;
      B = (B + rot) >>> 0;
      A = temp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return Array.from(out).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeServerBase(rawUrl: string): string {
  let u = (rawUrl || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  u = u.replace(/\/+$/, '');
  u = u.replace(/\/rest$/i, '');
  return u;
}

function makeSalt(): string {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}

function subsonicParams(cfg: MediaServerConfig, extra: Record<string, string> = {}): URLSearchParams {
  const salt = makeSalt();
  const token = md5Hex((cfg.password || '') + salt);
  return new URLSearchParams({
    u: (cfg.username || '').trim(),
    t: token,
    s: salt,
    v: '1.16.1',
    c: 'Vinyl',
    f: 'json',
    ...extra,
  });
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Jellyfin session cache (API Key or Username/Password auth)         */
/* ------------------------------------------------------------------ */
interface JellyfinSession {
  key: string;
  token: string;
  userId: string;
}
let jfCache: JellyfinSession | null = null;

function jfAuthHeader(token?: string): string {
  const base = 'MediaBrowser Client="Vinyl", Device="Web", DeviceId="vinyl-web-client", Version="1.0.0"';
  return token ? `${base}, Token="${token}"` : base;
}

async function getJellyfinSession(cfg: MediaServerConfig): Promise<{ base: string; token: string; userId: string }> {
  const base = normalizeServerBase(cfg.url);
  if (!base) throw new Error('Enter your Jellyfin server URL');
  const cacheKey = `${base}|${cfg.username}|${cfg.apiKey}|${cfg.password}`;
  if (jfCache && jfCache.key === cacheKey) {
    return { base, token: jfCache.token, userId: jfCache.userId };
  }

  if (cfg.apiKey.trim()) {
    const token = cfg.apiKey.trim();
    const res = await fetchWithTimeout(`${base}/Users`, {
      headers: { 'X-Emby-Token': token, 'X-Emby-Authorization': jfAuthHeader(token), Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Jellyfin API key rejected (HTTP ${res.status})`);
    const users = await res.json();
    const matched = Array.isArray(users)
      ? (cfg.username.trim()
          ? users.find((u: any) => String(u?.Name || '').toLowerCase() === cfg.username.trim().toLowerCase()) || users[0]
          : users[0])
      : null;
    const userId = String(matched?.Id || '');
    if (!userId) throw new Error('No Jellyfin user found on server');
    jfCache = { key: cacheKey, token, userId };
    return { base, token, userId };
  }

  if (!cfg.username.trim()) throw new Error('Enter your Jellyfin username or API key');
  const res = await fetchWithTimeout(`${base}/Users/AuthenticateByName`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Emby-Authorization': jfAuthHeader(),
      Accept: 'application/json',
    },
    body: JSON.stringify({ Username: cfg.username.trim(), Pw: cfg.password || '' }),
  });
  if (!res.ok) throw new Error(`Jellyfin login failed (HTTP ${res.status})`);
  const data = await res.json();
  const token = String(data?.AccessToken || '');
  const userId = String(data?.User?.Id || '');
  if (!token || !userId) throw new Error('Jellyfin authentication response incomplete');
  jfCache = { key: cacheKey, token, userId };
  return { base, token, userId };
}

/* ------------------------------------------------------------------ */
/* Track & Playlist Mappers                                           */
/* ------------------------------------------------------------------ */
export function mapSubsonicSong(item: any, cfg: MediaServerConfig, lowData = false): Track | null {
  const base = normalizeServerBase(cfg.url);
  const id = String(item?.id ?? '').trim();
  const title = String(item?.title ?? '').trim();
  if (!base || !id || !title) return null;
  const suffix = String(item?.suffix || '').toLowerCase();
  const mime = String(item?.contentType || (suffix === 'flac' ? 'audio/flac' : suffix === 'ogg' || suffix === 'opus' ? 'audio/ogg' : 'audio/mpeg'));
  const streamQs = subsonicParams(cfg, { id, maxBitRate: lowData ? '128' : '0' });
  const coverId = String(item?.coverArt || item?.albumId || id);
  const coverQs = subsonicParams(cfg, { id: coverId, size: '480' });
  return {
    id: `subsonic:${id}`,
    serverId: id,
    title,
    artist: String(item?.artist || 'Unknown Artist'),
    album: item?.album ? String(item.album) : undefined,
    duration: Math.max(0, Math.round(Number(item?.duration) || 0)),
    thumbnail: item?.coverArt ? `${base}/rest/getCoverArt.view?${coverQs.toString()}` : undefined,
    source: 'subsonic',
    url: `${base}/rest/stream.view?${streamQs.toString()}`,
    mime: lowData ? 'audio/mpeg' : mime,
  };
}

export function mapJellyfinItem(item: any, base: string, token: string, userId: string, lowData = false): Track | null {
  const id = String(item?.Id || '').trim();
  const title = String(item?.Name || '').trim();
  if (!id || !title) return null;
  const artists = Array.isArray(item?.Artists) && item.Artists.length
    ? item.Artists.join(', ')
    : String(item?.AlbumArtist || 'Unknown Artist');
  const ticks = Number(item?.RunTimeTicks) || 0;
  const duration = ticks > 0 ? Math.round(ticks / 10_000_000) : 0;
  const container = String(item?.Container || item?.MediaSources?.[0]?.Container || '').toLowerCase();
  const mime = lowData
    ? 'audio/mpeg'
    : container === 'flac' ? 'audio/flac' : container === 'ogg' || container === 'opus' ? 'audio/ogg' : container === 'm4a' || container === 'aac' ? 'audio/mp4' : 'audio/mpeg';
  const qs = new URLSearchParams({
    UserId: userId,
    DeviceId: 'vinyl-web-client',
    api_key: token,
    Container: lowData ? 'mp3,aac,ogg,opus' : 'flac,wav,alac,mp3,aac,m4a,ogg,opus',
    TranscodingContainer: 'mp3',
    TranscodingProtocol: 'http',
    AudioCodec: 'mp3',
    MaxStreamingBitrate: lowData ? '128000' : '999999999',
  });
  const hasImage = Boolean(item?.ImageTags?.Primary || item?.AlbumPrimaryImageTag);
  const imgItemId = item?.ImageTags?.Primary ? id : (item?.AlbumId || id);
  return {
    id: `jellyfin:${id}`,
    serverId: id,
    title,
    artist: artists,
    album: item?.Album ? String(item.Album) : undefined,
    duration,
    thumbnail: hasImage ? `${base}/Items/${encodeURIComponent(imgItemId)}/Images/Primary?maxWidth=480&quality=90&api_key=${encodeURIComponent(token)}` : undefined,
    source: 'jellyfin',
    url: `${base}/Audio/${encodeURIComponent(id)}/universal?${qs.toString()}`,
    mime,
  };
}

/* ------------------------------------------------------------------ */
/* Public Unified Media Server Operations                             */
/* ------------------------------------------------------------------ */
export function isMediaServerConfigured(cfg: MediaServerConfig): boolean {
  if (!cfg.enabled || !cfg.url.trim()) return false;
  if (cfg.type === 'subsonic') return Boolean(cfg.username.trim());
  return Boolean(cfg.apiKey.trim() || cfg.username.trim());
}

export async function testMediaServer(cfg: MediaServerConfig): Promise<ServerStatus> {
  const base = normalizeServerBase(cfg.url);
  if (!base) return { ok: false, serverName: '', version: '', error: 'Enter your server URL first' };
  try {
    if (cfg.type === 'subsonic') {
      if (!cfg.username.trim()) return { ok: false, serverName: '', version: '', error: 'Username is required for Subsonic / Navidrome' };
      const qs = subsonicParams(cfg);
      const res = await fetchWithTimeout(`${base}/rest/ping.view?${qs.toString()}`);
      if (!res.ok) return { ok: false, serverName: '', version: '', error: `HTTP ${res.status} from ${base}` };
      const json = await res.json();
      const sr = json?.['subsonic-response'];
      if (!sr || sr.status !== 'ok') {
        return { ok: false, serverName: '', version: '', error: sr?.error?.message || 'Authentication failed' };
      }
      return {
        ok: true,
        serverName: String(sr.type || 'Subsonic / Navidrome'),
        version: String(sr.serverVersion || sr.version || ''),
      };
    } else {
      const session = await getJellyfinSession(cfg);
      const res = await fetchWithTimeout(`${session.base}/System/Info/Public`, { headers: { Accept: 'application/json' } });
      const info = res.ok ? await res.json() : {};
      return {
        ok: true,
        serverName: String(info?.ServerName || 'Jellyfin'),
        version: String(info?.Version || ''),
      };
    }
  } catch (e: any) {
    const msg = e?.name === 'AbortError'
      ? 'Connection timed out — check server URL and CORS/HTTPS'
      : (e?.message || 'Could not reach media server (check URL & CORS)');
    return { ok: false, serverName: '', version: '', error: msg };
  }
}

export async function fetchMediaServerOverview(cfg: MediaServerConfig, lowData = false): Promise<{ tracks: Track[]; playlists: ServerPlaylistSummary[] }> {
  const base = normalizeServerBase(cfg.url);
  if (!base) return { tracks: [], playlists: [] };

  if (cfg.type === 'subsonic') {
    const [searchRes, randRes, plRes] = await Promise.allSettled([
      fetchWithTimeout(`${base}/rest/search3.view?${subsonicParams(cfg, { query: '', songCount: '50', albumCount: '0', artistCount: '0' }).toString()}`).then((r) => r.json()),
      fetchWithTimeout(`${base}/rest/getRandomSongs.view?${subsonicParams(cfg, { size: '40' }).toString()}`).then((r) => r.json()),
      fetchWithTimeout(`${base}/rest/getPlaylists.view?${subsonicParams(cfg).toString()}`).then((r) => r.json()),
    ]);

    const rawSongs: any[] = [];
    if (searchRes.status === 'fulfilled') {
      const s = searchRes.value?.['subsonic-response']?.searchResult3?.song;
      if (Array.isArray(s)) rawSongs.push(...s);
    }
    if (!rawSongs.length && randRes.status === 'fulfilled') {
      const s = randRes.value?.['subsonic-response']?.randomSongs?.song;
      if (Array.isArray(s)) rawSongs.push(...s);
    }
    const tracks = rawSongs.map((it) => mapSubsonicSong(it, cfg, lowData)).filter((t): t is Track => !!t);
    const seen = new Set<string>();
    const uniqueTracks = tracks.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));

    const playlists: ServerPlaylistSummary[] = [];
    if (plRes.status === 'fulfilled') {
      const list = plRes.value?.['subsonic-response']?.playlists?.playlist;
      if (Array.isArray(list)) {
        for (const p of list) {
          if (!p?.id || !p?.name) continue;
          const coverQs = p.coverArt ? subsonicParams(cfg, { id: String(p.coverArt), size: '300' }) : null;
          playlists.push({
            id: String(p.id),
            name: String(p.name),
            trackCount: Number(p.songCount) || 0,
            cover: coverQs ? `${base}/rest/getCoverArt.view?${coverQs.toString()}` : undefined,
          });
        }
      }
    }
    return { tracks: uniqueTracks, playlists };
  }

  // Jellyfin
  const { token, userId } = await getJellyfinSession(cfg);
  const headers = { 'X-Emby-Token': token, 'X-Emby-Authorization': jfAuthHeader(token), Accept: 'application/json' };
  const [tracksRes, plRes] = await Promise.allSettled([
    fetchWithTimeout(`${base}/Users/${encodeURIComponent(userId)}/Items?IncludeItemTypes=Audio&Recursive=true&SortBy=DateCreated,SortName&SortOrder=Descending&Limit=50&Fields=MediaSources`, { headers }).then((r) => r.json()),
    fetchWithTimeout(`${base}/Users/${encodeURIComponent(userId)}/Items?IncludeItemTypes=Playlist&Recursive=true&Limit=30`, { headers }).then((r) => r.json()),
  ]);

  const tracks: Track[] = [];
  if (tracksRes.status === 'fulfilled' && Array.isArray(tracksRes.value?.Items)) {
    for (const it of tracksRes.value.Items) {
      const t = mapJellyfinItem(it, base, token, userId, lowData);
      if (t) tracks.push(t);
    }
  }

  const playlists: ServerPlaylistSummary[] = [];
  if (plRes.status === 'fulfilled' && Array.isArray(plRes.value?.Items)) {
    for (const p of plRes.value.Items) {
      if (!p?.Id || !p?.Name) continue;
      playlists.push({
        id: String(p.Id),
        name: String(p.Name),
        trackCount: Number(p.ChildCount) || 0,
        cover: p.ImageTags?.Primary ? `${base}/Items/${encodeURIComponent(String(p.Id))}/Images/Primary?maxWidth=300&api_key=${encodeURIComponent(token)}` : undefined,
      });
    }
  }
  return { tracks, playlists };
}

export async function fetchMediaServerPlaylistTracks(cfg: MediaServerConfig, playlistId: string, lowData = false): Promise<Track[]> {
  const base = normalizeServerBase(cfg.url);
  if (!base || !playlistId) return [];
  if (cfg.type === 'subsonic') {
    const res = await fetchWithTimeout(`${base}/rest/getPlaylist.view?${subsonicParams(cfg, { id: playlistId }).toString()}`);
    if (!res.ok) return [];
    const json = await res.json();
    const entries = json?.['subsonic-response']?.playlist?.entry;
    if (!Array.isArray(entries)) return [];
    return entries.map((it: any) => mapSubsonicSong(it, cfg, lowData)).filter((t: Track | null): t is Track => !!t);
  }
  const { token, userId } = await getJellyfinSession(cfg);
  const headers = { 'X-Emby-Token': token, 'X-Emby-Authorization': jfAuthHeader(token), Accept: 'application/json' };
  const res = await fetchWithTimeout(`${base}/Playlists/${encodeURIComponent(playlistId)}/Items?UserId=${encodeURIComponent(userId)}&Fields=MediaSources`, { headers });
  if (!res.ok) return [];
  const json = await res.json();
  const items = Array.isArray(json?.Items) ? json.Items : [];
  return items.map((it: any) => mapJellyfinItem(it, base, token, userId, lowData)).filter((t: Track | null): t is Track => !!t);
}

export async function searchMediaServer(cfg: MediaServerConfig, query: string, limit = 30, lowData = false): Promise<Track[]> {
  const base = normalizeServerBase(cfg.url);
  if (!base || !isMediaServerConfigured(cfg)) return [];
  const q = query.trim();
  if (!q) return (await fetchMediaServerOverview(cfg, lowData)).tracks.slice(0, limit);

  if (cfg.type === 'subsonic') {
    const qs = subsonicParams(cfg, { query: q, songCount: String(limit), albumCount: '0', artistCount: '0' });
    const res = await fetchWithTimeout(`${base}/rest/search3.view?${qs.toString()}`);
    if (!res.ok) return [];
    const json = await res.json();
    const songs = json?.['subsonic-response']?.searchResult3?.song;
    if (!Array.isArray(songs)) return [];
    return songs.map((it: any) => mapSubsonicSong(it, cfg, lowData)).filter((t: Track | null): t is Track => !!t);
  }

  const { token, userId } = await getJellyfinSession(cfg);
  const headers = { 'X-Emby-Token': token, 'X-Emby-Authorization': jfAuthHeader(token), Accept: 'application/json' };
  const qs = new URLSearchParams({
    IncludeItemTypes: 'Audio',
    Recursive: 'true',
    SearchTerm: q,
    Limit: String(limit),
    Fields: 'MediaSources',
  });
  const res = await fetchWithTimeout(`${base}/Users/${encodeURIComponent(userId)}/Items?${qs.toString()}`, { headers });
  if (!res.ok) return [];
  const json = await res.json();
  const items = Array.isArray(json?.Items) ? json.Items : [];
  return items.map((it: any) => mapJellyfinItem(it, base, token, userId, lowData)).filter((t: Track | null): t is Track => !!t);
}

export async function resolveMediaServerStream(track: Track, cfg: MediaServerConfig, lowData = false): Promise<{ url: string; mime: string; codec: string; corsSafe: boolean }> {
  const base = normalizeServerBase(cfg.url);
  const rawId = track.serverId || track.id.replace(/^(subsonic|jellyfin):/, '');
  if (!base || !rawId) {
    return { url: track.url || '', mime: track.mime || 'audio/mpeg', codec: track.source, corsSafe: false };
  }
  if (track.source === 'subsonic') {
    const qs = subsonicParams(cfg, { id: rawId, maxBitRate: lowData ? '128' : '0' });
    const isFlac = !lowData && /flac/i.test(track.mime || '');
    return {
      url: `${base}/rest/stream.view?${qs.toString()}`,
      mime: lowData ? 'audio/mpeg' : (track.mime || 'audio/mpeg'),
      codec: isFlac ? 'Subsonic · FLAC' : (lowData ? 'Subsonic · 128kbps' : 'Subsonic · Direct'),
      // Self-hosted LAN/NAS servers may or may not set ACAO for github.io;
      // direct <audio> works universally regardless of server CORS headers!
      corsSafe: false,
    };
  }
  const { token, userId } = await getJellyfinSession(cfg);
  const qs = new URLSearchParams({
    UserId: userId,
    DeviceId: 'vinyl-web-client',
    api_key: token,
    Container: lowData ? 'mp3,aac,ogg,opus' : 'flac,wav,alac,mp3,aac,m4a,ogg,opus',
    TranscodingContainer: 'mp3',
    TranscodingProtocol: 'http',
    AudioCodec: 'mp3',
    MaxStreamingBitrate: lowData ? '128000' : '999999999',
  });
  const isFlac = !lowData && /flac/i.test(track.mime || '');
  return {
    url: `${base}/Audio/${encodeURIComponent(rawId)}/universal?${qs.toString()}`,
    mime: lowData ? 'audio/mpeg' : (track.mime || 'audio/mpeg'),
    codec: isFlac ? 'Jellyfin · FLAC' : (lowData ? 'Jellyfin · 128kbps' : 'Jellyfin · Direct'),
    corsSafe: false,
  };
}
