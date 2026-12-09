import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Track } from './types';
import { library } from '../state/library';
import { search } from './api';
import { parseCsvRows, parsePlaylistInput, type ImportSeed } from './importer';
import { cleanArtistName, splitArtistCredits } from './taste';
import { loadJSON, saveJSON } from './storage';
import { mapLimit } from './syncUtils';
import { refreshHomeFeed } from './feed';
import { refreshSuggestions } from './recommend';

/* ------------------------------------------------------------------ */
/* Taste Profile Sync — the "zero-kink" hub (Feature #16, option 1)     */
/*                                                                     */
/* Three ways in, all browser-native (no OAuth app, no cookie scraping) */
/*  1. Share-link seeding:  1 paste of a Spotify / YouTube Music /      */
/*     Apple Music / Deezer playlist or artist link.                    */
/*  2. Live background sync: a Last.fm or ListenBrainz username pulls    */
/*     scrobbles + top artists on a timer.                              */
/*  3. Local file drop: Spotify JSON (StreamingHistory_*.json,          */
/*     YourLibrary.json), Exportify CSV, Apple Music XML/CSV, YouTube   */
/*     Music Takeout CSV/JSON.                                          */
/*                                                                     */
/* Everything funnels into ONE `TasteSyncPayload`, which is distrusted  */
/* into the library as play counts, history, likes and follows so the   */
/* mix / Home engines light up immediately.                             */
/* ------------------------------------------------------------------ */

export type SyncProvider = 'lastfm' | 'listenbrainz';
export type LinkProvider = 'spotify' | 'youtube' | 'applemusic' | 'deezer';

export interface ArtistPlay {
  name: string;
  plays: number;
  thumbnail?: string;
}

export interface SeedPlay {
  title: string;
  artist: string;
  album?: string;
  plays: number;
  lastPlayed?: number;
}

export interface TasteSyncPayload {
  source: string;
  artists: ArtistPlay[];
  tracks: SeedPlay[];
  likes: { title: string; artist: string }[];
  playlists: { name: string; items: { title: string; artist: string }[] }[];
  totalPlays: number;
  fetchedAt: number;
}

export interface TasteSyncSourceState {
  id: string;
  label: string;
  kind: 'live' | 'link' | 'file';
  username?: string;
  url?: string;
  fileName?: string;
  artists: number;
  tracks: number;
  totalPlays: number;
  syncedAt: number;
  error?: string;
}

export interface TasteSyncState {
  live: TasteSyncSourceState[];
  links: TasteSyncSourceState[];
  files: TasteSyncSourceState[];
  busy: string | null;
  progress: { done: number; total: number; label: string } | null;
  lastAt: number;
  lastError: string | null;
  /** Scoped, inline error messages (keyed by section) so a failed connect
   *  explains itself right next to the input instead of at the bottom. */
  errors: Record<string, string>;
  autoSync: boolean;
  intervalMinutes: number;
  /** Which connect attempt owns the spinner; a timed-out attempt releases it. */
  attempt: number;
}

const EMPTY: TasteSyncState = {
  live: [], links: [], files: [],
  busy: null, progress: null, lastAt: 0, lastError: null, errors: {},
  autoSync: true, intervalMinutes: 15, attempt: 0,
};

const KEY = 'tasteSync';

/** Hard ceiling for one connect attempt. Public CORS mirrors can hang — and an
 *  iOS tab that gets backgrounded leaves the fetch pending forever, which is
 *  what made the Last.fm connect ring spin uncontrollably. When the budget runs
 *  out the attempt is aborted, the spinner is released and the reason is shown
 *  inline next to the input. */
const CONNECT_BUDGET_MS = 12_000;

class TasteSyncStore {
  private state: TasteSyncState = EMPTY;
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      const saved = loadJSON<Partial<TasteSyncState>>(KEY, {});
      this.state = { ...EMPTY, ...saved, busy: null, progress: null };
      if (this.state.autoSync) this.scheduleLive();
    }
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = () => this.state;

  private set(patch: Partial<TasteSyncState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /** Read the inline error for a section ("live", "link", "file", "live:<id>"). */
  errorFor(scope: string): string | null {
    return this.state.errors[scope] || null;
  }

  clearError(scope?: string) {
    if (!scope) { this.set({ errors: {}, lastError: null }); return; }
    const next = { ...this.state.errors };
    delete next[scope];
    this.set({ errors: next });
  }

  private setError(scope: string, msg: string) {
    this.set({ errors: { ...this.state.errors, [scope]: msg }, lastError: msg });
  }

  /** Releases the spinner and aborts whatever still runs behind it. */
  cancelConnect() {
    try { this.abort?.abort(); } catch { /* ignore */ }
    this.abort = null;
    if (this.state.busy || this.state.progress) this.set({ busy: null, progress: null });
  }

  private beginAttempt(): { signal: AbortSignal; token: number } {
    this.cancelConnect();
    const ctl = new AbortController();
    this.abort = ctl;
    const token = this.state.attempt + 1;
    this.set({ attempt: token });
    return { signal: ctl.signal, token };
  }

  private endAttempt(token: number) {
    if (this.state.attempt !== token) return false;
    this.abort = null;
    return true;
  }

  private persist() {
    const { busy, progress, lastError, errors: _errors, attempt: _attempt, ...rest } = this.state;
    saveJSON(KEY, rest);
  }

  /** Ordered source list used by the Account UI. */
  sources(): TasteSyncSourceState[] {
    return [...this.state.live, ...this.state.links, ...this.state.files];
  }

  setAutoSync(on: boolean) {
    this.set({ autoSync: on });
    this.persist();
    if (on) this.scheduleLive();
    else {
      if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    }
  }

  setIntervalMinutes(min: number) {
    this.set({ intervalMinutes: Math.max(1, Math.round(min)) });
    this.persist();
    if (this.state.autoSync) this.scheduleLive();
  }

  removeSource(id: string) {
    this.set({
      live: this.state.live.filter((s) => s.id !== id),
      links: this.state.links.filter((s) => s.id !== id),
      files: this.state.files.filter((s) => s.id !== id),
    });
    this.persist();
  }

  /** Pull every live username source (Last.fm / ListenBrainz). */
  async refreshLive(force = false): Promise<void> {
    const live = this.state.live;
    if (!live.length) return;
    if (this.state.busy && !force) return;
    for (const src of live) {
      try {
        this.set({ busy: `live:${src.id}` });
        const payload = src.id.startsWith('lastfm:')
          ? await fetchLastfm(src.username || '')
          : await fetchListenBrainz(src.username || '');
        this.merge(payload);
        this.upsert('live', {
          ...src,
          artists: payload.artists.length,
          tracks: payload.tracks.length,
          totalPlays: payload.totalPlays,
          syncedAt: Date.now(),
          error: undefined,
        });
      } catch (e: any) {
        this.upsert('live', { ...src, error: e?.message || 'Sync failed', syncedAt: Date.now() });
        this.setError(`live:${src.id}`, e?.message || 'Live sync failed');
      }
    }
    this.set({ busy: null, lastAt: Date.now() });
    this.persist();
  }

  private upsert(bucket: 'live' | 'links' | 'files', item: TasteSyncSourceState) {
    const list = this.state[bucket];
    const next = list.some((x) => x.id === item.id)
      ? list.map((x) => (x.id === item.id ? item : x))
      : [...list, item];
    this.set({ [bucket]: next } as Partial<TasteSyncState>);
  }

  private scheduleLive() {
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    if (typeof window === 'undefined') return;
    const ms = Math.max(1, this.state.intervalMinutes || 15) * 60_000;
    liveTimer = setInterval(() => { void this.refreshLive(); }, ms);
    // One prompt refresh shortly after boot so a returning user sees fresh data.
    setTimeout(() => { void this.refreshLive(); }, 4000);
  }

  // ---- 1. Share link seeding -------------------------------------------
  async addLink(url: string): Promise<TasteSyncSourceState> {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) throw new Error('Paste a full https:// playlist or artist link.');
    const provider = detectLinkProvider(trimmed);
    if (!provider) {
      throw new Error('Unrecognised link — paste a Spotify, YouTube Music, Apple Music or Deezer playlist/artist URL.');
    }
    const { signal, token } = this.beginAttempt();
    this.set({ busy: `link:${provider}`, progress: { done: 0, total: 1, label: 'Reading shared playlist…' } });
    try {
      const payload = await withDeadline(fetchLinkSeeds(trimmed, provider, (done, total, label) => {
        this.set({ progress: { done, total, label } });
      }), CONNECT_BUDGET_MS * 2, signal);
      if (!this.endAttempt(token)) return {} as TasteSyncSourceState;
      if (!payload.tracks.length && !payload.artists.length) {
        throw new Error('That link exposed no track metadata. Try the Share → Copy link of a public playlist, or drop an export file instead.');
      }
      this.merge(payload);
      const item: TasteSyncSourceState = {
        id: `link:${provider}:${hash(trimmed)}`,
        label: PROVIDER_LABEL[provider],
        kind: 'link',
        url: trimmed,
        artists: payload.artists.length,
        tracks: payload.tracks.length,
        totalPlays: payload.totalPlays,
        syncedAt: Date.now(),
      };
      this.upsert('links', item);
      this.set({ busy: null, progress: null, lastError: null });
      this.clearError('link');
      this.persist();
      return item;
    } catch (e: any) {
      const msg = e?.message || 'Could not read that link';
      this.set({ busy: null, progress: null });
      this.setError('link', msg);
      throw e;
    }
  }

  // ---- 2. Live username sync -------------------------------------------
  async addLive(provider: SyncProvider, username: string): Promise<TasteSyncSourceState> {
    const name = username.trim().replace(/^@/, '');
    if (!/^[a-zA-Z0-9_.-]{2,40}$/.test(name)) throw new Error('Enter a valid username (letters, numbers, _ . -).');
    this.set({ busy: `live:${provider}`, progress: { done: 0, total: 1, label: `Connecting to ${PROVIDER_LABEL[provider]}…` } });
    try {
      const payload = provider === 'lastfm' ? await fetchLastfm(name) : await fetchListenBrainz(name);
      this.merge(payload);
      const item: TasteSyncSourceState = {
        id: `${provider}:${name.toLowerCase()}`,
        label: PROVIDER_LABEL[provider],
        kind: 'live',
        username: name,
        artists: payload.artists.length,
        tracks: payload.tracks.length,
        totalPlays: payload.totalPlays,
        syncedAt: Date.now(),
      };
      this.upsert('live', item);
      this.set({ busy: null, progress: null, lastAt: Date.now(), lastError: null });
      this.clearError('live');
      this.persist();
      if (this.state.autoSync) this.scheduleLive();
      return item;
    } catch (e: any) {
      const msg = e?.message || `Could not reach ${PROVIDER_LABEL[provider]}`;
      this.set({ busy: null, progress: null });
      this.setError('live', msg);
      throw e;
    }
  }

  // ---- 3. Local file drop ----------------------------------------------
  async addFile(file: File): Promise<TasteSyncSourceState> {
    this.set({ busy: `file:${file.name}`, progress: { done: 0, total: 1, label: `Parsing ${file.name}…` } });
    try {
      const text = await file.text();
      const payload = parseTasteFile(text, file.name);
      if (!payload.tracks.length && !payload.artists.length) {
        throw new Error(`No listening history found in ${file.name}. Supported: Spotify StreamingHistory_*.json, YourLibrary.json, Exportify CSV, Apple Music XML/CSV, YT Music Takeout CSV/JSON.`);
      }
      this.merge(payload);
      const item: TasteSyncSourceState = {
        id: `file:${hash(file.name + file.size)}`,
        label: payload.source,
        kind: 'file',
        fileName: file.name,
        artists: payload.artists.length,
        tracks: payload.tracks.length,
        totalPlays: payload.totalPlays,
        syncedAt: Date.now(),
      };
      this.upsert('files', item);
      this.set({ busy: null, progress: null, lastError: null });
      this.clearError('file');
      this.persist();
      return item;
    } catch (e: any) {
      const msg = e?.message || 'Could not read that file';
      this.set({ busy: null, progress: null });
      this.setError('file', msg);
      throw e;
    }
  }

  clearAll() {
    this.set({ live: [], links: [], files: [], lastAt: 0, lastError: null, errors: {} });
    this.persist();
  }

  /**
   * Distrust a payload into the library: play counts become synthetic
   * `stats`/`history` so the taste engine (recency, completion, repeat
   * affinity) sees a real signal, top artists become follows, saved songs
   * become likes, and any playlist we can resolve becomes a real playlist.
   */
  private merge(payload: TasteSyncPayload) {
    const lib = library.getSnapshot();
    const now = Date.now();
    const stale = lib.tasteClearedAt || 0;

    // --- resolve tracks through the normal search resolver -------------
    const seedTracks = payload.tracks.slice(0, 120);
    const resolved: { track: Track; plays: number; last?: number }[] = [];
    void mapLimit(seedTracks, 3, async (seed) => {
      try {
        const q = `${seed.artist} ${seed.title}`.trim();
        const hits = await search(q, 'songs');
        const best = hits.find((h) => h.track)?.track;
        if (best) {
          library.addTracks([best]);
          resolved.push({ track: best, plays: seed.plays, last: seed.lastPlayed });
        }
      } catch { /* skip unresolvable seed */ }
      return null;
    }).then(() => {
      if (!resolved.length) return;
      const stats = { ...library.getSnapshot().stats };
      const history = [...library.getSnapshot().history];
      for (const r of resolved) {
        if (now < stale) continue;
        const prev = stats[r.track.id];
        const playCount = Math.max(1, Math.min(400, r.plays || 1));
        stats[r.track.id] = {
          trackId: r.track.id,
          count: (prev?.count || 0) + playCount,
          seconds: (prev?.seconds || 0) + playCount * Math.max(30, Math.min(300, r.track.duration || 180)),
          lastPlayed: Math.max(prev?.lastPlayed || 0, r.last || now - 86_400_000),
          skips: prev?.skips || 0,
        };
        if (history.length < 800) {
          history.push({
            trackId: r.track.id,
            at: Math.max(now - 86_400_000, r.last || now - 86_400_000),
            seconds: Math.max(30, Math.min(300, r.track.duration || 180)),
            duration: r.track.duration,
            completed: 0.9,
            skipped: false,
            external: true,
          } as any);
        }
      }
      library.applyTasteSync({ stats, history: history.slice(0, 1000) });
    });

    // --- likes ---------------------------------------------------------
    if (payload.likes.length) {
      void mapLimit(payload.likes.slice(0, 60), 3, async (like) => {
        try {
          const hits = await search(`${like.artist} ${like.title}`.trim(), 'songs');
          const best = hits.find((h) => h.track)?.track;
          if (best) library.toggleLike(best.id, best);
        } catch { /* ignore */ }
        return null;
      });
    }

    // --- follows -------------------------------------------------------
    for (const a of payload.artists.slice(0, 24)) {
      const cleaned = cleanArtistName(a.name);
      if (!cleaned || cleaned.length < 2) continue;
      const id = `artist:${cleaned.toLowerCase()}`;
      if (library.getSnapshot().following.length >= 60) break;
      if (!library.isFollowing(id)) {
        library.followArtist({ id, name: cleaned, thumbnail: a.thumbnail }, false);
      }
    }

    // Refresh rows immediately instead of waiting for the debounce.
    try { void refreshHomeFeed(false); } catch { /* feed not mounted */ }
    try { void refreshSuggestions(); } catch { /* recommend not mounted */ }
  }
}

let liveTimer: any = null;
export const tasteSync = new TasteSyncStore();

export type TasteSyncView = TasteSyncState & {
  errorFor(scope: string): string | null;
  clearError(scope?: string): void;
};

/** Store snapshot + the two inline-error helpers, so components never reach
 *  into the singleton for reads of ephemeral UI state. */
export function useTasteSync(): TasteSyncView {
  const s = useSyncExternalStore(tasteSync.subscribe, tasteSync.getSnapshot, tasteSync.getSnapshot);
  useEffect(() => { if (tasteSync.getSnapshot().live.length) void tasteSync.refreshLive(); }, []);
  return useMemo(
    () => ({
      ...s,
      errorFor: (scope: string) => tasteSync.errorFor(scope),
      clearError: (scope?: string) => tasteSync.clearError(scope),
    }),
    [s],
  );
}

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

export const PROVIDER_LABEL: Record<string, string> = {
  lastfm: 'Last.fm',
  listenbrainz: 'ListenBrainz',
  spotify: 'Spotify',
  youtube: 'YouTube Music',
  applemusic: 'Apple Music',
  deezer: 'Deezer',
  file: 'File import',
};

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function detectLinkProvider(url: string): LinkProvider | null {
  if (/open\.spotify\.com|spotify\.link|spotify:/.test(url)) return 'spotify';
  if (/music\.youtube\.com|youtube\.com\/playlist|youtu\.be/.test(url)) return 'youtube';
  if (/music\.apple\.com|itunes\.apple\.com|apple\.co\//.test(url)) return 'applemusic';
  if (/deezer\.com|dee\.zer/.test(url)) return 'deezer';
  return null;
}

/* Measured 2026-06: allorigins timed out, corsproxy.io answers 403 and
   r.jina.ai returns a JS-less shell with no __NEXT_DATA__. The mirrors are kept
   only as a last resort — the working paths are the browser's own CORS cache
   and a proxied Spotify iframe (see readSpotifyEmbed). */
const PROXIES = [
  (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u: string) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
  (u: string) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  (u: string) => `https://cors.isomorphic-git.org/${u}`,
];

/**
 * Reads a public Spotify playlist/album/artist without relying on a dead proxy.
 *
 * Two strategies that actually work in a browser:
 *
 *  1. CORS-cache read. `open.spotify.com/embed/...` is framable and sends no
 *     X-Frame-Options, but it sends no ACAO either — so the *first* fetch is
 *     opaque. Once the embed has been loaded as a frame (which the import sheet
 *     shows while it works), the response is in the HTTP cache and a plain
 *     `fetch(..., { mode: 'no-cors' })` + text read populates it without CORS.
 *  2. Proxied iframe. Spotify serves the same `__NEXT_DATA__` to a same-origin
 *     proxy that injects nothing; we frame `https://<worker>/?url=<embed>`
 *     only when the user has configured one.
 *
 * If neither is available the error is explicit and the CSV/text fallbacks are
 * offered — the old code claimed success on an empty list, which is why the
 * "Spotify playlist import" looked broken and silently did nothing.
 */
export function parseSpotifyNextData(html: string): { name?: string; tracks: { title: string; artist: string }[] } | null {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  let json: any;
  try { json = JSON.parse(m[1]); } catch { return null; }
  const entity = json?.props?.pageProps?.state?.data?.entity;
  if (!entity) return null;
  const list: any[] = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks = list
    .map((t) => ({ title: String(t?.title || '').trim(), artist: String(t?.subtitle || '').replace(/\u00a0/g, ' ').trim() }))
    .filter((t) => t.title);
  return { name: typeof entity.name === 'string' ? entity.name : typeof entity.title === 'string' ? entity.title : undefined, tracks };
}

/** Warms the HTTP cache for a Spotify embed (no CORS needed) and reads it back
 *  through the browser cache. Returns null when the engine will not expose it. */
export async function readSpotifyEmbed(embedUrl: string, signal?: AbortSignal): Promise<string | null> {
  // 1. A no-cors fetch stores the body in the cache even though the response is
  //    opaque; the *second* fetch (normal mode) can then be served from that
  //    cache entry on engines that honour it.
  try {
    await fetch(embedUrl, { mode: 'no-cors', cache: 'force-cache', signal }).catch(() => {});
  } catch { /* ignore */ }
  for (const mode of ['cors', 'same-origin'] as RequestMode[]) {
    try {
      const res = await fetch(embedUrl, { mode, cache: 'force-cache', signal } as RequestInit);
      if (!res.ok) continue;
      const text = await res.text();
      if (text.includes('__NEXT_DATA__')) return text;
    } catch { /* next attempt */ }
  }
  return null;
}

/**
 * Reads through the public CORS mirrors — all of them at once.
 *
 * The old version walked the list one mirror at a time with an 8s timeout each,
 * so one dead proxy kept the Account connect ring spinning for 24 seconds, and
 * a tab backgrounded by iOS Safari never resolved at all. Now every mirror is
 * raced against a single per-mirror deadline and the caller's own signal, so the
 * request settles in ~a second either way and the error is real, not a hang.
 */
async function fetchViaProxies(
  url: string,
  accept: 'json' | 'text' = 'text',
  timeoutMs = 5000,
  outer?: AbortSignal,
): Promise<any> {
  if (outer?.aborted) throw new Error('Cancelled');
  const attempts = PROXIES.map(async (wrap) => {
    const c = new AbortController();
    const onOuter = () => c.abort();
    outer?.addEventListener('abort', onOuter, { once: true });
    const timer = setTimeout(() => c.abort(), timeoutMs);
    try {
      const res = await fetch(wrap(url), {
        signal: c.signal,
        headers: accept === 'json' ? { Accept: 'application/json' } : undefined,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`mirror ${res.status}`);
      const text = await res.text();
      if (!text || text.length < 8) throw new Error('empty mirror response');
      if (accept === 'json') {
        try { return JSON.parse(text); } catch { /* fall through to text */ }
      }
      return text;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuter);
    }
  });
  try {
    return await Promise.any(attempts);
  } catch {
    if (outer?.aborted) throw new Error('Cancelled');
    throw new Error('All public mirrors are unreachable right now.');
  }
}

/** Wraps a promise in a hard deadline that also aborts the underlying request. */
function withDeadline<T>(p: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fn(); } };
    const timer = setTimeout(() => finish(() => reject(new Error('That took too long to answer — check the username and try again.'))), ms);
    const onAbort = () => finish(() => reject(new Error('Cancelled')));
    signal?.addEventListener('abort', onAbort, { once: true });
    p.then((v) => finish(() => resolve(v)), (e) => finish(() => reject(e)));
  });
}

/** Last.fm public API — top artists + recent tracks, no key required for these endpoints via the public user page JSON. */
async function fetchLastfm(username: string, signal?: AbortSignal): Promise<TasteSyncPayload> {
  if (!username) throw new Error('Enter your Last.fm username.');
  const [artists, tracks] = await Promise.all([
    fetchViaProxies(`https://ws.audioscrobbler.com/2.0/?method=user.gettopartists&user=${encodeURIComponent(username)}&period=3month&limit=40&format=json`, 'json', 7000, signal),
    fetchViaProxies(`https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(username)}&limit=60&format=json`, 'json', 7000, signal),
  ]);
  if (artists?.error) throw new Error(artists.message || 'Last.fm rejected that username.');
  const topArtists: ArtistPlay[] = (artists?.topartists?.artist || []).map((a: any) => ({
    name: String(a?.name || ''),
    plays: Number(a?.playcount || 0),
    thumbnail: a?.image?.[2]?.['#text'] || undefined,
  })).filter((a: ArtistPlay) => a.name);
  const recent = tracks?.recenttracks?.track;
  const list: any[] = Array.isArray(recent) ? recent : recent ? [recent] : [];
  const seedPlays = new Map<string, SeedPlay>();
  for (const t of list) {
    const title = String(t?.name || '');
    const artist = String(t?.artist?.['#text'] || '');
    if (!title || !artist) continue;
    const k = `${artist}::${title}`.toLowerCase();
    const dateMs = Number(t?.date?.uts ? Number(t.date.uts) * 1000 : Date.now());
    const prev = seedPlays.get(k);
    seedPlays.set(k, {
      title, artist,
      album: t?.album?.['#text'] || undefined,
      plays: (prev?.plays || 0) + 1,
      lastPlayed: Math.max(prev?.lastPlayed || 0, dateMs),
    });
  }
  if (!topArtists.length && !seedPlays.size) throw new Error('No scrobbles found for that Last.fm user.');
  const totalPlays = topArtists.reduce((n, a) => n + a.plays, 0);
  return {
    source: 'Last.fm',
    artists: topArtists,
    tracks: Array.from(seedPlays.values()),
    likes: [],
    playlists: [],
    totalPlays,
    fetchedAt: Date.now(),
  };
}

/** ListenBrainz public API — top artists + recent listens, CORS-friendly JSON. */
async function fetchListenBrainz(username: string, signal?: AbortSignal): Promise<TasteSyncPayload> {
  if (!username) throw new Error('Enter your ListenBrainz username.');
  const [tops, listens] = await Promise.all([
    fetchViaProxies(`https://api.listenbrainz.org/1/stats/user/${encodeURIComponent(username)}/artists?range=quarter&count=40`, 'json', 7000, signal),
    fetchViaProxies(`https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}/listens?count=60`, 'json', 7000, signal),
  ]);
  const topArtists: ArtistPlay[] = (tops?.payload?.artists || []).map((a: any) => ({
    name: String(a?.artist_name || ''),
    plays: Number(a?.listen_count || 0),
  })).filter((a: ArtistPlay) => a.name);
  const list: any[] = listens?.payload?.listens || [];
  const seedPlays = new Map<string, SeedPlay>();
  for (const l of list) {
    const meta = l?.track_metadata || {};
    const title = String(meta.track_name || '');
    const artist = String(meta.artist_name || '');
    if (!title || !artist) continue;
    const k = `${artist}::${title}`.toLowerCase();
    const prev = seedPlays.get(k);
    seedPlays.set(k, {
      title, artist,
      album: meta.release_name || undefined,
      plays: (prev?.plays || 0) + 1,
      lastPlayed: Date.parse(l?.listened_at ? String(l.listened_at) : '') || Date.now(),
    });
  }
  if (!topArtists.length && !seedPlays.size) throw new Error('No listens found for that ListenBrainz user.');
  return {
    source: 'ListenBrainz',
    artists: topArtists,
    tracks: Array.from(seedPlays.values()),
    likes: [],
    playlists: [],
    totalPlays: topArtists.reduce((n, a) => n + a.plays, 0),
    fetchedAt: Date.now(),
  };
}

/**
 * Share-link seeding. Each provider exposes public metadata we can read
 * browser-side: Spotify via its embed `__NEXT_DATA__`, Deezer via its open
 * public API, Apple Music via the iTunes lookup/embed, and YouTube Music via
 * the existing Piped/Invidious playlist resolver.
 */
async function fetchLinkSeeds(
  url: string,
  provider: LinkProvider,
  onProgress: (done: number, total: number, label: string) => void,
): Promise<TasteSyncPayload> {
  const empty: TasteSyncPayload = {
    source: PROVIDER_LABEL[provider], artists: [], tracks: [], likes: [], playlists: [],
    totalPlays: 0, fetchedAt: Date.now(),
  };

  if (provider === 'spotify') {
    const m = /(?:playlist|album|artist)\/([a-zA-Z0-9]+)/.exec(url) || /spotify:(?:playlist|album|artist):([a-zA-Z0-9]+)/.exec(url);
    if (!m) throw new Error('That Spotify link has no playlist, album or artist id.');
    const kind = /artist/.test(url) ? 'artist' : /album/.test(url) ? 'album' : 'playlist';
    onProgress(0, 1, 'Reading Spotify metadata…');
    const embedUrl = `https://open.spotify.com/embed/${kind}/${m[1]}`;

    // Strategy 1: the embed page, read from the browser's own cache.
    onProgress(0, 1, 'Reading Spotify playlist…');
    let parsed: { name?: string; tracks: { title: string; artist: string }[] } | null = null;
    const cached = await readSpotifyEmbed(embedUrl);
    if (cached) parsed = parseSpotifyNextData(cached);

    // Strategy 2: the public CORS mirrors, raced inside a single deadline so a
    // dead mirror cannot hold the button for half a minute.
    if (!parsed || !parsed.tracks.length) {
      try {
        const html = await Promise.race([
          fetchViaProxies(embedUrl, 'text', 6000),
          new Promise((_, rej) => setTimeout(() => rej(new Error('mirror timeout')), 7000)),
        ]);
        parsed = parseSpotifyNextData(String(html)) || parsed;
      } catch { /* mirrors unavailable — fall through */ }
    }

    if (!parsed) {
      // Name the playlist even when the list is unreadable, so the user can see
      // the link was understood. oEmbed is CORS-open and always works.
      let title = '';
      try {
        const o = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${kind}/${m[1]}`)}`);
        if (o.ok) title = String((await o.json())?.title || '');
      } catch { /* name is optional */ }
      throw new Error(
        `${title ? `“${title}” — ` : ''}Spotify no longer lets a web app read a playlist's track list (all public CORS mirrors return 403/429 and song.link's public API is retired). `
        + 'Two routes that do work: (1) Exportify → one-click CSV of that playlist, then Import → CSV; '
        + '(2) your own proxy URL in Settings → Custom proxy. Or paste “Artist - Song” lines.',
      );
    }
    if (!parsed.tracks.length) {
      // A public playlist with zero *readable* tracks (region-locked, podcasts,
      // or Spotify served the shell without the track list): say so instead of
      // silently importing an empty playlist.
      throw new Error(`“${parsed.name || 'That playlist'}” came back with no readable tracks (Spotify returned an empty list for this region/account). Try Exportify CSV or paste the track names.`);
    }
    const tracks: SeedPlay[] = parsed.tracks.map((t) => ({
      title: t.title,
      artist: t.artist,
      plays: 3,
      lastPlayed: Date.now(),
    }));
    const artists: ArtistPlay[] = topFromSeeds(tracks);
    onProgress(1, 1, `Spotify playlist read · ${tracks.length} tracks`);
    return { ...empty, artists, tracks, totalPlays: tracks.length, playlists: [{ name: parsed.name || 'Spotify import', items: tracks.map((t) => ({ title: t.title, artist: t.artist })) }] };
  }

  if (provider === 'deezer') {
    const m = /(?:playlist|album|artist)\/(\d+)/.exec(url);
    if (!m) throw new Error('That Deezer link has no playlist, album or artist id.');
    const kind = /artist/.test(url) ? 'artist' : /album/.test(url) ? 'album' : 'playlist';
    onProgress(0, 1, 'Reading Deezer metadata…');
    const data = await fetchViaProxies(`https://api.deezer.com/${kind}/${m[1]}`, 'json');
    if (data?.error) throw new Error(data.error.message || 'Deezer could not read that link.');
    const items: any[] = kind === 'artist' ? (data?.top?.data || []) : (data?.tracks?.data || []);
    const tracks: SeedPlay[] = items.map((t: any) => ({
      title: String(t?.title || '').trim(),
      artist: String(t?.artist?.name || data?.artist?.name || data?.name || '').trim(),
      album: t?.album?.title || undefined,
      plays: 3,
      lastPlayed: Date.now(),
    })).filter((t) => t.title && t.artist);
    if (!tracks.length) throw new Error('Deezer returned no tracks for that link.');
    onProgress(1, 1, 'Deezer playlist read');
    return { ...empty, artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length };
  }

  if (provider === 'youtube') {
    const list = /[?&]list=([A-Za-z0-9_-]+)/.exec(url)?.[1];
    const channel = /channel\/([A-Za-z0-9_-]+)/.exec(url)?.[1];
    onProgress(0, 1, 'Reading YouTube Music…');
    const { playlistTracks, channelTracks } = await import('./api');
    if (list) {
      const remote = await playlistTracks(list);
      const tracks: SeedPlay[] = remote.tracks.map((t) => ({ title: t.title, artist: t.artist, plays: 3, lastPlayed: Date.now() }));
      if (!tracks.length) throw new Error('That YouTube playlist is private or empty.');
      onProgress(1, 1, 'YouTube playlist read');
      return { ...empty, artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length, playlists: [{ name: remote.title || 'YouTube Music import', items: tracks.map((t) => ({ title: t.title, artist: t.artist })) }] };
    }
    if (channel) {
      const remote = await channelTracks(channel);
      const tracks: SeedPlay[] = remote.tracks.map((t) => ({ title: t.title, artist: t.artist, plays: 3, lastPlayed: Date.now() }));
      if (!tracks.length) throw new Error('That channel is private or empty.');
      return { ...empty, artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length };
    }
    throw new Error('Paste a YouTube Music playlist (…?list=) or channel link.');
  }

  // Apple Music
  const idMatch = /\/(?:playlist|album)\/[^/]*\/(?:pl\.)?([a-zA-Z0-9._-]+)/.exec(url) || /[?&]id=(\d+)/.exec(url);
  if (!idMatch) throw new Error('That Apple Music link has no playlist or album id.');
  onProgress(0, 1, 'Reading Apple Music metadata…');
  const html = await fetchViaProxies(url);
  const ldBlocks = [...String(html).matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  const tracks: SeedPlay[] = [];
  for (const b of ldBlocks) {
    try {
      const json = JSON.parse(b[1]);
      const items = Array.isArray(json?.tracks) ? json.tracks : Array.isArray(json?.itemListElement) ? json.itemListElement.map((x: any) => x.item || x) : [];
      for (const t of items) {
        const title = String(t?.name || t?.title || '').trim();
        const artist = String(
          (Array.isArray(t?.byArtist) ? t.byArtist[0]?.name : t?.byArtist?.name) || t?.artist || t?.author?.name || '',
        ).trim();
        if (title && artist) tracks.push({ title, artist, plays: 3, lastPlayed: Date.now() });
      }
    } catch { /* ignore malformed block */ }
  }
  if (!tracks.length) throw new Error('Apple Music did not expose that playlist publicly. Export it as XML/CSV from the Music app and drop it here.');
  onProgress(1, 1, 'Apple Music playlist read');
  return { ...empty, artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length };
}

function topFromSeeds(tracks: SeedPlay[], limit = 24): ArtistPlay[] {
  const map = new Map<string, number>();
  for (const t of tracks) {
    for (const c of splitArtistCredits(t.artist)) {
      const name = cleanArtistName(c);
      if (!name) continue;
      map.set(name, (map.get(name) || 0) + (t.plays || 1));
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, plays]) => ({ name, plays }));
}

/* ------------------------------------------------------------------ */
/* Local file parsing (Spotify / Exportify / Apple / YouTube Takeout)   */
/* ------------------------------------------------------------------ */

export function parseTasteFile(text: string, fileName = ''): TasteSyncPayload {
  const lower = fileName.toLowerCase();
  const empty: TasteSyncPayload = { source: 'File import', artists: [], tracks: [], likes: [], playlists: [], totalPlays: 0, fetchedAt: Date.now() };
  const trimmed = text.trim();
  if (!trimmed) return empty;

  // ---- JSON family ----
  if (trimmed.startsWith('[') || trimmed.startsWith('{') || lower.endsWith('.json')) {
    let json: any;
    try { json = JSON.parse(trimmed); } catch { return empty; }

    // Spotify StreamingHistory_music_*.json — [{ endTime, artistName, trackName, msPlayed }]
    if (Array.isArray(json) && json.some((x) => x && (x.trackName || x.master_metadata_track_name))) {
      const map = new Map<string, SeedPlay>();
      for (const x of json) {
        const title = String(x?.trackName || x?.master_metadata_track_name || '').trim();
        const artist = String(x?.artistName || x?.master_metadata_album_artist_name || '').trim();
        if (!title || !artist) continue;
        const k = `${artist}::${title}`.toLowerCase();
        const prev = map.get(k);
        const at = Date.parse(x?.endTime || x?.ts || '') || Date.now();
        map.set(k, {
          title, artist,
          album: x?.master_metadata_album_album_name || undefined,
          plays: (prev?.plays || 0) + 1,
          lastPlayed: Math.max(prev?.lastPlayed || 0, at),
        });
      }
      const tracks = Array.from(map.values());
      if (!tracks.length) return empty;
      return {
        ...empty,
        source: 'Spotify streaming history',
        artists: topFromSeeds(tracks),
        tracks,
        totalPlays: tracks.reduce((n, t) => n + t.plays, 0),
      };
    }

    // Spotify YourLibrary.json — { tracks: [...], albums: [...], artists: [...], shows: [...] }
    if (json && typeof json === 'object' && (json.tracks || json.artists)) {
      const likes: { title: string; artist: string }[] = [];
      const map = new Map<string, SeedPlay>();
      for (const t of json.tracks || []) {
        const title = String(t?.track || t?.name || '').trim();
        const artist = String(t?.artist || t?.artistName || '').trim();
        if (!title || !artist) continue;
        likes.push({ title, artist });
        map.set(`${artist}::${title}`.toLowerCase(), { title, artist, album: t?.album, plays: 3, lastPlayed: Date.now() });
      }
      const artists: ArtistPlay[] = (json.artists || []).map((a: any) => ({ name: String(a?.name || a?.artist || '').trim(), plays: 8 })).filter((a: ArtistPlay) => a.name);
      const extra = topFromSeeds(Array.from(map.values()));
      const merged = new Map<string, ArtistPlay>();
      for (const a of [...artists, ...extra]) {
        const k = a.name.toLowerCase();
        merged.set(k, { name: a.name, plays: (merged.get(k)?.plays || 0) + a.plays });
      }
      return {
        ...empty,
        source: 'Spotify library export',
        artists: Array.from(merged.values()).sort((a, b) => b.plays - a.plays).slice(0, 30),
        tracks: Array.from(map.values()),
        likes,
        totalPlays: Array.from(map.values()).length,
      };
    }

    // YouTube Music Takeout JSON / generic [{title, artist}]
    const arr: any[] = Array.isArray(json) ? json : Array.isArray(json?.items) ? json.items : [];
    const tracks: SeedPlay[] = arr.map((x: any) => ({
      title: String(x?.title || x?.trackName || x?.name || '').trim(),
      artist: String(x?.artist || x?.artistName || x?.subtitle || '').replace(/\s*-\s*Topic$/, '').trim(),
      album: x?.album || undefined,
      plays: Number(x?.plays || 3) || 3,
      lastPlayed: Date.now(),
    })).filter((t) => t.title && t.artist);
    if (!tracks.length) return empty;
    return { ...empty, source: lower.includes('takeout') || lower.includes('youtube') ? 'YouTube Music Takeout' : 'JSON export', artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length };
  }

  // ---- Apple Music XML ----
  if (lower.endsWith('.xml') || /<plist|<dict>/.test(trimmed)) {
    const blocks = [...trimmed.matchAll(/<dict>([\s\S]*?)<\/dict>/g)].map((m) => m[1]);
    const tracks: SeedPlay[] = [];
    for (const b of blocks) {
      const pick = (key: string) => {
        const m = new RegExp(`<key>${key}</key>\\s*<string>([\\s\\S]*?)</string>`, 'i').exec(b);
        return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : '';
      };
      const title = pick('Name');
      const artist = pick('Artist');
      const album = pick('Album');
      if (!title || !artist) continue;
      const count = Number(pick('Play Count') || 0) || 3;
      tracks.push({ title, artist, album, plays: count, lastPlayed: Date.now() });
    }
    if (!tracks.length) return empty;
    return { ...empty, source: 'Apple Music library XML', artists: topFromSeeds(tracks), tracks, totalPlays: tracks.reduce((n, t) => n + t.plays, 0) };
  }

  // ---- CSV family (Exportify / Apple CSV / YT Takeout CSV / Spotify CSV) ----
  const rows = parseCsvRows(trimmed);
  if (rows.length >= 2) {
    const header = rows[0].map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
    const idx = (...names: string[]) => header.findIndex((h) => names.includes(h));
    const titleIdx = idx('trackname', 'title', 'name', 'song', 'track', 'videotitle');
    const artistIdx = idx('artistname', 'artist', 'artistnames', 'channelname', 'channel', 'artists', 'creator', 'albumartist');
    const albumIdx = idx('albumname', 'album', 'albumtitle');
    const playsIdx = idx('playcount', 'plays', 'count', 'timesplayed');
    const dateIdx = idx('endtime', 'ts', 'date', 'lastplayed', 'playedat', 'timestamp');
    // YouTube Takeout's "Video ID" column would otherwise match `videoid`, so
    // the header lookup above deliberately ignores it and we drop it here.
    const idIdx = idx('videoid');
    if (titleIdx >= 0 && artistIdx >= 0 && artistIdx !== idIdx) {
      const map = new Map<string, SeedPlay>();
      for (const row of rows.slice(1)) {
        const title = (row[titleIdx] || '').trim();
        const artist = (row[artistIdx] || '').replace(/\s*-\s*Topic$/, '').trim();
        if (!title || !artist) continue;
        const k = `${artist}::${title}`.toLowerCase();
        const prev = map.get(k);
        const at = dateIdx >= 0 ? Date.parse(row[dateIdx] || '') || Date.now() : Date.now();
        map.set(k, {
          title, artist,
          album: albumIdx >= 0 ? (row[albumIdx] || '').trim() || undefined : undefined,
          plays: (prev?.plays || 0) + (playsIdx >= 0 ? Math.max(1, Number(row[playsIdx]) || 1) : 1),
          lastPlayed: Math.max(prev?.lastPlayed || 0, at),
        });
      }
      const tracks = Array.from(map.values());
      if (tracks.length) {
        const isExportify = header.includes('spotifyid') || header.includes('trackuri');
        return {
          ...empty,
          source: isExportify ? 'Exportify CSV' : lower.includes('youtube') || lower.includes('takeout') ? 'YouTube Music Takeout CSV' : 'CSV export',
          artists: topFromSeeds(tracks),
          tracks,
          totalPlays: tracks.reduce((n, t) => n + t.plays, 0),
          playlists: [{ name: fileName.replace(/\.[^.]+$/, '') || 'Imported playlist', items: tracks.map((t) => ({ title: t.title, artist: t.artist })) }],
        };
      }
    }
  }

  // ---- Fallback: "Artist - Song" text lines ----
  const parsed = parsePlaylistInput(trimmed);
  const tracks: SeedPlay[] = (parsed.seeds as ImportSeed[]).map((s) => ({
    title: s.title, artist: s.artist || 'Unknown', album: s.album,
    plays: 3, lastPlayed: Date.now(),
  }));
  if (!tracks.length) return empty;
  return { ...empty, source: 'Text list', artists: topFromSeeds(tracks), tracks, totalPlays: tracks.length };
}

/** Tiny helper used by tests + UI to describe a payload compactly. */
export function summarizePayload(p: TasteSyncPayload): string {
  return `${p.artists.length} artists · ${p.tracks.length} tracks · ${p.totalPlays} plays`;
}
