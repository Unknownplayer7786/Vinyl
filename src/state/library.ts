import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { Track, Playlist, HistoryEntry, PlayStat, Settings, BackupData, FollowedArtist, Drop, SyncState } from '../lib/types';
import { loadJSON, saveJSON, loadSettings, saveSettings, buildBackup } from '../lib/storage';
import { uid } from '../lib/format';
import { setApiContext } from '../lib/api';
import { purgeDemo } from '../lib/purge';

export interface LibraryState {
  tracks: Record<string, Track>;
  playlists: Playlist[];
  liked: string[];
  history: HistoryEntry[];
  stats: Record<string, PlayStat>;
  searchHistory: string[];
  settings: Settings;
  following: FollowedArtist[];
  drops: Drop[];
  sync: SyncState;
  tombstones: Record<string, number>;
  likedAt: Record<string, number>;
  settingsUpdatedAt: number;
  /** Local-only: sessions started before this instant must not resurrect
   *  themselves after the user clears their history or stats. */
  tasteClearedAt: number;
  ready: boolean;
}

export const DEFAULT_SYNC: SyncState = { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} };

type Listener = () => void;

/** Field-wise equality for the parts of a track that are worth a re-render. */
function sameTrack(a: Track, b: Track): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Track>;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

class LibraryStore {
  private state: LibraryState;
  private listeners = new Set<Listener>();
  private saveTimer: any = null;
  /** Slices changed since the last persist — persist() writes only these. */
  private dirtyKeys = new Set<string>();

  constructor() {
    const settings = loadSettings();
    const safePlaylists = loadJSON<Playlist[]>('playlists', [])
      .filter((p): p is Playlist => !!p && typeof p === 'object' && typeof p.id === 'string')
      .map((p) => ({
        ...p,
        name: typeof p.name === 'string' && p.name ? p.name : 'Playlist',
        trackIds: Array.isArray(p.trackIds) ? p.trackIds.filter((id): id is string => typeof id === 'string') : [],
      }));
    const purged = purgeDemo({
      tracks: loadJSON<Record<string, Track>>('tracks', {}),
      playlists: safePlaylists,
      liked: loadJSON<string[]>('liked', []).filter((x): x is string => typeof x === 'string'),
      likedAt: loadJSON<Record<string, number>>('likedAt', {}),
      history: loadJSON<HistoryEntry[]>('history', []).filter((h): h is HistoryEntry => !!h && typeof h.trackId === 'string'),
      stats: loadJSON<Record<string, PlayStat>>('stats', {}),
      tombstones: loadJSON<Record<string, number>>('tombstones', {}),
    });
    this.state = {
      tracks: purged.tracks,
      playlists: purged.playlists,
      liked: purged.liked,
      history: purged.history,
      stats: purged.stats,
      searchHistory: loadJSON<string[]>('searchHistory', []).filter((s): s is string => typeof s === 'string'),
      settings,
      following: loadJSON<FollowedArtist[]>('following', []).filter((f): f is FollowedArtist => !!f && typeof f.id === 'string'),
      drops: loadJSON<Drop[]>('drops', []).filter((d): d is Drop => !!d && typeof d.id === 'string'),
      sync: { ...DEFAULT_SYNC, ...loadJSON<Partial<SyncState>>('sync', {}), running: false },
      tombstones: purged.tombstones,
      likedAt: purged.likedAt,
      settingsUpdatedAt: loadJSON<number>('settingsUpdatedAt', 0),
      tasteClearedAt: 0,
      ready: true,
    };
    if (purged.changed) this.scheduleSave();
    setApiContext({
      preferLossless: settings.preferLossless,
      adaptiveQuality: settings.adaptiveQuality,
      losslessQuality: settings.losslessQuality,
      lowDataMode: settings.lowDataMode,
      losslessInstances: settings.losslessInstances,
      saavnInstances: settings.saavnInstances,
      pipedInstances: settings.pipedInstances,
      invidiousInstances: settings.invidiousInstances,
      customProxy: settings.customProxy,
      country: settings.country,
      safeSearch: settings.safeSearch,
    });
  }

  subscribe = (fn: Listener) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = (): LibraryState => this.state;

  private set(patch: Partial<LibraryState>) {
    for (const k in patch) this.dirtyKeys.add(k);
    if (patch.settings) {
      // Source-list edits must reach the connection-testing window straight
      // away (added sources appear, removed ones are pruned) instead of
      // waiting for the 90 s background loop. Settings arrive here merged
      // (updateSettings / backup import), so compare the four instance lists.
      const sig = (s: Settings) => [s.losslessInstances, s.saavnInstances, s.pipedInstances, s.invidiousInstances]
        .map((l) => (l || []).join('|')).join(';;');
      if (sig(this.state.settings) !== sig(patch.settings)) this.scheduleMirrorRefresh();
    }
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
    this.scheduleSave();
  }

  private mirrorRefreshTimer: any = null;

  /** Debounced connection-panel re-check after a source-list edit. */
  private scheduleMirrorRefresh() {
    if (this.mirrorRefreshTimer) clearTimeout(this.mirrorRefreshTimer);
    this.mirrorRefreshTimer = setTimeout(() => {
      this.mirrorRefreshTimer = null;
      void import('../lib/api').then((m) => m.refreshMirrorHealth()).catch(() => {});
    }, 500);
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persist(), 250);
  }

  persist() {
    // Only the slices that actually changed get serialized: a listen flush
    // (every ~10s of playback) used to JSON-stringify the entire library —
    // tracks, playlists, history, stats — on the main thread. An empty
    // dirty set (the constructor's purge repair) writes everything.
    const s = this.state;
    const dirty = this.dirtyKeys;
    const all = dirty.size === 0;
    const has = (k: string) => all || dirty.has(k);
    if (has('tracks')) saveJSON('tracks', s.tracks);
    if (has('playlists')) saveJSON('playlists', s.playlists);
    if (has('liked')) saveJSON('liked', s.liked);
    if (has('history')) saveJSON('history', s.history.slice(0, 1000));
    if (has('stats')) saveJSON('stats', s.stats);
    if (has('searchHistory')) saveJSON('searchHistory', s.searchHistory.slice(0, 50));
    if (has('following')) saveJSON('following', s.following);
    if (has('drops')) saveJSON('drops', s.drops.slice(0, 400));
    if (has('sync')) saveJSON('sync', { ...s.sync, running: false });
    if (has('tombstones')) saveJSON('tombstones', s.tombstones);
    if (has('likedAt')) saveJSON('likedAt', s.likedAt);
    if (has('settingsUpdatedAt')) saveJSON('settingsUpdatedAt', s.settingsUpdatedAt);
    if (has('settings')) saveSettings(s.settings);
    dirty.clear();
  }

  private tomb(key: string): Record<string, number> { return { ...this.state.tombstones, [key]: Date.now() }; }
  private untomb(key: string): Record<string, number> { const t = { ...this.state.tombstones }; delete t[key]; return t; }

  // ---- tracks ----
  /**
   * Merge tracks into the library. A write that changes nothing must not
   * notify: the home feed re-adds the same chart tracks on every rebuild, and
   * a no-op notification used to wake the cloud pusher, whose completion woke
   * the feed again — an endless sync/search loop that burned the GitHub rate
   * limit within a couple of songs.
   */
  addTracks(tracks: Track[]) {
    if (!tracks.length) return;
    const next = { ...this.state.tracks };
    let tombstones = this.state.tombstones;
    let changed = false;
    for (const t of tracks) {
      const prev = next[t.id];
      const merged: Track = { ...prev, ...t, addedAt: prev?.addedAt || t.addedAt || Date.now() };
      if (!prev || !sameTrack(prev, merged)) { next[t.id] = merged; changed = true; }
      if (tombstones[`track:${t.id}`]) {
        if (tombstones === this.state.tombstones) tombstones = { ...tombstones };
        delete tombstones[`track:${t.id}`];
        changed = true;
      }
    }
    if (!changed) return;
    this.set({ tracks: next, tombstones });
  }
  getTrack(id: string): Track | undefined { return this.state.tracks[id]; }
  getTracks(ids: string[]): Track[] { return ids.map((id) => this.state.tracks[id]).filter(Boolean) as Track[]; }
  removeTrack(id: string) {
    const next = { ...this.state.tracks }; delete next[id];
    const likedAt = { ...this.state.likedAt }; delete likedAt[id];
    this.set({
      tracks: next,
      liked: this.state.liked.filter((x) => x !== id),
      likedAt,
      playlists: this.state.playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((x) => x !== id) })),
      tombstones: this.tomb(`track:${id}`),
    });
  }
  updateTrack(id: string, patch: Partial<Track>) {
    const t = this.state.tracks[id]; if (!t) return;
    this.set({ tracks: { ...this.state.tracks, [id]: { ...t, ...patch } } });
  }

  // ---- likes ----
  isLiked(id: string) { return this.state.liked.includes(id); }
  toggleLike(id: string, track?: Track) {
    if (track && !this.state.tracks[id]) this.addTracks([track]);
    const now = Date.now();
    if (this.state.liked.includes(id)) {
      const likedAt = { ...this.state.likedAt }; delete likedAt[id];
      this.set({ liked: this.state.liked.filter((x) => x !== id), likedAt, tombstones: this.tomb(`like:${id}`) });
    } else {
      this.set({ liked: [id, ...this.state.liked], likedAt: { ...this.state.likedAt, [id]: now }, tombstones: this.untomb(`like:${id}`) });
    }
  }

  // ---- playlists ----
  createPlaylist(name: string, description = '', trackIds: string[] = [], remote?: { remoteId: string; remoteKind: 'playlist' | 'album'; autoSync?: boolean }): Playlist {
    const p: Playlist = {
      id: `playlist:${uid()}`, name, description, trackIds, createdAt: Date.now(), updatedAt: Date.now(),
      remoteId: remote?.remoteId, remoteKind: remote?.remoteKind, autoSync: remote?.autoSync ?? false,
    };
    this.set({ playlists: [p, ...this.state.playlists], tombstones: this.untomb(`playlist:${p.id}`) });
    return p;
  }
  updatePlaylist(id: string, patch: Partial<Playlist>) {
    this.set({ playlists: this.state.playlists.map((p) => p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p) });
  }
  deletePlaylist(id: string) { this.set({ playlists: this.state.playlists.filter((p) => p.id !== id), tombstones: this.tomb(`playlist:${id}`) }); }
  addToPlaylist(id: string, trackIds: string[]) {
    this.set({ playlists: this.state.playlists.map((p) => p.id === id ? { ...p, trackIds: [...p.trackIds, ...trackIds.filter((t) => !p.trackIds.includes(t))], updatedAt: Date.now() } : p) });
  }
  removeFromPlaylist(id: string, trackId: string) {
    this.set({ playlists: this.state.playlists.map((p) => p.id === id ? { ...p, trackIds: p.trackIds.filter((t) => t !== trackId), updatedAt: Date.now() } : p) });
  }
  reorderPlaylist(id: string, from: number, to: number) {
    this.set({ playlists: this.state.playlists.map((p) => {
      if (p.id !== id) return p;
      const ids = p.trackIds.slice();
      const [m] = ids.splice(from, 1);
      ids.splice(to, 0, m);
      return { ...p, trackIds: ids, updatedAt: Date.now() };
    }) });
  }

  // ---- history / stats ----
  recordPlay(track: Track, seconds: number, meta?: { duration?: number; completed?: number }) {
    if (seconds < 3) return;
    if (this.state.settings.sessionPrivate) return; // private session: taste learns nothing
    const entry: HistoryEntry = {
      trackId: track.id, at: Date.now(), seconds,
      duration: meta?.duration, completed: meta?.completed, skipped: false,
    };
    const prev = this.state.stats[track.id];
    const stat: PlayStat = {
      trackId: track.id,
      count: (prev?.count || 0) + 1,
      seconds: (prev?.seconds || 0) + seconds,
      lastPlayed: Date.now(),
      skips: prev?.skips || 0,
    };
    this.set({
      history: [entry, ...this.state.history].slice(0, 1000),
      stats: { ...this.state.stats, [track.id]: stat },
    });
  }
  /**
   * Upsert one listening session. `at` is the session's stable start time and
   * doubles as the history key, so repeated checkpoints of the same play update
   * one entry (and one stat delta) instead of stacking duplicates. This is what
   * lets the taste profile learn from a song while it is still playing, and
   * survive a pause, a tab switch or a closed window.
   */
  recordListen(track: Track, s: { at: number; seconds: number; duration?: number; completed?: number; skipped?: boolean }) {
    if (this.state.settings.sessionPrivate) return;
    if (!s.at || s.seconds < 1) return;
    // The user wiped their listening data while this song was playing: the
    // session that is still running must not immediately put itself back.
    if (s.at < this.state.tasteClearedAt) return;
    const idx = this.state.history.findIndex((h) => h.trackId === track.id && h.at === s.at);
    const prevEntry = idx >= 0 ? this.state.history[idx] : null;
    const skipped = !!s.skipped;
    if (prevEntry && prevEntry.seconds === s.seconds && !!prevEntry.skipped === skipped
      && prevEntry.duration === s.duration && prevEntry.completed === s.completed) return;
    const entry: HistoryEntry = {
      trackId: track.id, at: s.at, seconds: s.seconds,
      duration: s.duration, completed: s.completed, skipped,
    };
    const history = idx >= 0
      ? this.state.history.map((h, i) => (i === idx ? entry : h))
      : [entry, ...this.state.history].slice(0, 1000);
    const prev = this.state.stats[track.id];
    const addSeconds = Math.max(0, s.seconds - (prevEntry?.seconds || 0));
    const newPlay = !prevEntry && !skipped;
    const newSkip = skipped && !prevEntry?.skipped;
    const stat: PlayStat = {
      trackId: track.id,
      count: (prev?.count || 0) + (newPlay ? 1 : 0),
      seconds: (prev?.seconds || 0) + addSeconds,
      lastPlayed: Date.now(),
      skips: (prev?.skips || 0) + (newSkip ? 1 : 0),
    };
    this.set({ history, stats: { ...this.state.stats, [track.id]: stat } });
  }
  recordSkip(track: Track, seconds: number, duration: number) {
    if (this.state.settings.sessionPrivate) return;
    const entry: HistoryEntry = {
      trackId: track.id, at: Date.now(), seconds, duration,
      completed: duration > 0 ? Math.min(1, seconds / duration) : 0, skipped: true,
    };
    const prev = this.state.stats[track.id];
    const stat: PlayStat = {
      trackId: track.id,
      count: prev?.count || 0,
      seconds: (prev?.seconds || 0) + seconds,
      lastPlayed: Date.now(),
      skips: (prev?.skips || 0) + 1,
    };
    this.set({
      history: [entry, ...this.state.history].slice(0, 1000),
      stats: { ...this.state.stats, [track.id]: stat },
    });
  }
  clearHistory() { this.set({ history: [], tasteClearedAt: Date.now() }); }
  clearStats() { this.set({ stats: {}, tasteClearedAt: Date.now() }); }
  resetTaste() { this.set({ history: [], stats: {}, tasteClearedAt: Date.now() }); }

  // ---- following / release radar ----
  isFollowing(id: string) { return this.state.following.some((f) => f.id === id); }
  followArtist(artist: { id: string; name: string; thumbnail?: string }, auto = false) {
    if (this.isFollowing(artist.id)) return;
    const f: FollowedArtist = { id: artist.id, name: artist.name, thumbnail: artist.thumbnail, addedAt: Date.now(), auto };
    this.set({ following: [f, ...this.state.following].slice(0, 60), tombstones: this.untomb(`follow:${artist.id}`) });
  }
  unfollowArtist(id: string) {
    this.set({ following: this.state.following.filter((f) => f.id !== id), tombstones: this.tomb(`follow:${id}`) });
  }
  touchFollowed(id: string) {
    this.set({ following: this.state.following.map((f) => f.id === id ? { ...f, lastSyncAt: Date.now() } : f) });
  }
  addDrops(items: Omit<Drop, 'id' | 'seen'>[]) {
    if (!items.length) return;
    const existing = new Set(this.state.drops.map((d) => `${d.sourceId}:${d.trackId}`));
    const fresh = items.filter((d) => !existing.has(`${d.sourceId}:${d.trackId}`))
      .map((d) => ({ ...d, id: uid('drop:'), seen: false }));
    if (!fresh.length) return;
    this.set({ drops: [...fresh, ...this.state.drops].slice(0, 400) });
  }
  markDropsSeen(ids?: string[]) {
    const setIds = ids ? new Set(ids) : null;
    this.set({ drops: this.state.drops.map((d) => (!setIds || setIds.has(d.id)) ? { ...d, seen: true } : d) });
  }
  clearDrops() { this.set({ drops: [] }); }
  unseenDropCount() { return this.state.drops.filter((d) => !d.seen).length; }

  // ---- sync state ----
  setSync(patch: Partial<SyncState>) { this.set({ sync: { ...this.state.sync, ...patch } }); }
  rememberSeen(sourceKey: string, ids: string[]) {
    const seen = { ...this.state.sync.seen, [sourceKey]: ids.slice(0, 400) };
    this.set({ sync: { ...this.state.sync, seen } });
  }

  /**
   * Bulk-apply externally synced taste (Last.fm, ListenBrainz, Spotify export…):
   * merges play stats + history without touching the user's like/follow lists
   * and without bumping `tasteClearedAt`, so a "clear taste" stays respected.
   */
  applyTasteSync(patch: { stats: Record<string, PlayStat>; history: HistoryEntry[] }) {
    if (!patch) return;
    const stale = this.state.tasteClearedAt || 0;
    const history = (patch.history || []).filter((h) => h && h.at >= stale);
    const stats: Record<string, PlayStat> = { ...this.state.stats };
    for (const [id, s] of Object.entries(patch.stats || {})) {
      if (!s) continue;
      const prev = stats[id];
      stats[id] = {
        trackId: id,
        count: Math.max(prev?.count || 0, s.count || 0),
        seconds: Math.max(prev?.seconds || 0, s.seconds || 0),
        lastPlayed: Math.max(prev?.lastPlayed || 0, s.lastPlayed || 0),
        skips: prev?.skips || 0,
      };
    }
    const seen = new Set(this.state.history.map((h) => `${h.trackId}@${h.at}`));
    const merged = [
      ...history.filter((h) => !seen.has(`${h.trackId}@${h.at}`)),
      ...this.state.history,
    ].slice(0, 1000);
    this.set({ stats, history: merged });
  }

  addSearchHistory(q: string) {
    if (!q.trim()) return;
    const list = [q, ...this.state.searchHistory.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 50);
    this.set({ searchHistory: list });
  }
  clearSearchHistory() { this.set({ searchHistory: [] }); }

  // ---- settings ----
  updateSettings(patch: Partial<Settings>) {
    const settings = {
      ...this.state.settings,
      ...patch,
      eq: { ...this.state.settings.eq, ...(patch.eq || {}) },
      mediaServer: { ...this.state.settings.mediaServer, ...(patch.mediaServer || {}) },
    };
    this.set({ settings, settingsUpdatedAt: Date.now() });
    setApiContext({
      preferLossless: settings.preferLossless,
      adaptiveQuality: settings.adaptiveQuality,
      losslessQuality: settings.losslessQuality,
      lowDataMode: settings.lowDataMode,
      losslessInstances: settings.losslessInstances,
      saavnInstances: settings.saavnInstances,
      pipedInstances: settings.pipedInstances,
      invidiousInstances: settings.invidiousInstances,
      customProxy: settings.customProxy,
      country: settings.country,
      safeSearch: settings.safeSearch,
    });
  }

  // ---- backup ----
  exportBackup(): BackupData {
    return buildBackup({
      settings: this.state.settings,
      tracks: Object.values(this.state.tracks),
      playlists: this.state.playlists,
      liked: this.state.liked,
      history: this.state.history,
      stats: Object.values(this.state.stats),
      searchHistory: this.state.searchHistory,
      following: this.state.following,
      drops: this.state.drops,
      sync: this.state.sync,
      tombstones: this.state.tombstones,
      likedAt: this.state.likedAt,
      settingsUpdatedAt: this.state.settingsUpdatedAt,
    });
  }
  importBackup(data: BackupData) {
    const rawTracks: Record<string, Track> = { ...this.state.tracks };
    for (const t of data.tracks || []) rawTracks[t.id] = t;
    const rawStats: Record<string, PlayStat> = { ...this.state.stats };
    for (const s of data.stats || []) rawStats[s.trackId] = s;
    const purged = purgeDemo({
      tracks: rawTracks,
      playlists: data.playlists || this.state.playlists,
      liked: data.liked || this.state.liked,
      likedAt: data.likedAt || this.state.likedAt,
      history: data.history || this.state.history,
      stats: rawStats,
      tombstones: { ...this.state.tombstones, ...(data.tombstones || {}) },
    });
    this.set({
      tracks: purged.tracks,
      playlists: purged.playlists,
      liked: purged.liked,
      likedAt: purged.likedAt,
      history: purged.history,
      stats: purged.stats,
      searchHistory: data.searchHistory || this.state.searchHistory,
      settings: { ...this.state.settings, ...(data.settings || {}) },
      following: data.following || this.state.following,
      drops: data.drops || this.state.drops,
      sync: { ...DEFAULT_SYNC, ...(data.sync || this.state.sync), running: false },
      tombstones: purged.tombstones,
      settingsUpdatedAt: data.settingsUpdatedAt || this.state.settingsUpdatedAt,
    });
  }
  /** Apply an already-merged cloud snapshot exactly (used by cloud sync). */
  applyCloud(data: BackupData) {
    const rawTracks: Record<string, Track> = {};
    for (const t of data.tracks || []) rawTracks[t.id] = t;
    const rawStats: Record<string, PlayStat> = {};
    for (const s of data.stats || []) rawStats[s.trackId] = s;
    // An older device may still push demo content — strip it and tombstone it.
    const purged = purgeDemo({
      tracks: rawTracks,
      playlists: data.playlists || [],
      liked: data.liked || [],
      likedAt: data.likedAt || {},
      history: data.history || [],
      stats: rawStats,
      tombstones: data.tombstones || {},
    });
    this.set({
      tracks: purged.tracks,
      playlists: purged.playlists,
      liked: purged.liked,
      likedAt: purged.likedAt,
      history: purged.history,
      stats: purged.stats,
      searchHistory: data.searchHistory || [],
      settings: {
        ...this.state.settings,
        ...(data.settings || {}),
        preferLossless: typeof data.settings?.preferLossless === 'boolean' ? data.settings.preferLossless : this.state.settings.preferLossless,
        lowDataMode: typeof data.settings?.lowDataMode === 'boolean' ? data.settings.lowDataMode : this.state.settings.lowDataMode,
        losslessInstances: Array.isArray(data.settings?.losslessInstances) ? data.settings!.losslessInstances : this.state.settings.losslessInstances,
        saavnInstances: Array.isArray(data.settings?.saavnInstances) ? data.settings!.saavnInstances : this.state.settings.saavnInstances,
        mediaServer: { ...this.state.settings.mediaServer, ...(data.settings?.mediaServer || {}) },
      },
      following: data.following || [],
      drops: data.drops || [],
      sync: { ...DEFAULT_SYNC, ...(data.sync || {}), running: false },
      tombstones: purged.tombstones,
      settingsUpdatedAt: data.settingsUpdatedAt || this.state.settingsUpdatedAt,
    });
    setApiContext({
      preferLossless: this.state.settings.preferLossless,
      lowDataMode: this.state.settings.lowDataMode,
      losslessInstances: this.state.settings.losslessInstances,
      saavnInstances: this.state.settings.saavnInstances,
      pipedInstances: this.state.settings.pipedInstances,
      invidiousInstances: this.state.settings.invidiousInstances,
      customProxy: this.state.settings.customProxy,
      country: this.state.settings.country,
      safeSearch: this.state.settings.safeSearch,
    });
  }
  resetAll() {
    const now = Date.now();
    const tombstones = { ...this.state.tombstones };
    for (const id of Object.keys(this.state.tracks)) tombstones[`track:${id}`] = now;
    for (const p of this.state.playlists) tombstones[`playlist:${p.id}`] = now;
    for (const id of this.state.liked) tombstones[`like:${id}`] = now;
    for (const f of this.state.following) tombstones[`follow:${f.id}`] = now;
    this.set({
      tracks: {},
      playlists: [],
      liked: [],
      likedAt: {},
      history: [],
      stats: {},
      searchHistory: [],
      following: [],
      drops: [],
      sync: { ...DEFAULT_SYNC },
      tombstones,
    });
  }
}

export const library = new LibraryStore();

export function useLibrary(): LibraryState {
  return useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot);
}
export function useSettings(): Settings {
  return useLibrarySelector((s) => s.settings);
}

/**
 * Selector subscription (see usePlayerSelector): components that only need
 * one slice — a liked flag, a count, the playlists array — no longer
 * re-render on every library write (history flushes land every ~10s of
 * playback and used to repaint the sidebar and every row).
 */
export function useLibrarySelector<T>(selector: (s: LibraryState) => T): T {
  const selRef = useRef(selector);
  selRef.current = selector;
  const cacheRef = useRef<{ state: LibraryState; value: T } | null>(null);
  const getSnapshot = useCallback((): T => {
    const state = library.getSnapshot();
    const cached = cacheRef.current;
    if (cached && cached.state === state) return cached.value;
    const value = selRef.current(state);
    cacheRef.current = { state, value };
    return value;
  }, []);
  return useSyncExternalStore(library.subscribe, getSnapshot, getSnapshot);
}
