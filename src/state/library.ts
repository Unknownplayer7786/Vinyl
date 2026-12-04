import { useSyncExternalStore } from 'react';
import type { Track, Playlist, HistoryEntry, PlayStat, Settings, BackupData, FollowedArtist, Drop, SyncState } from '../lib/types';
import { loadJSON, saveJSON, loadSettings, saveSettings, buildBackup, parseBackup } from '../lib/storage';
import { DEMO_TRACKS, demoPlaylist } from '../lib/demo';
import { uid } from '../lib/format';
import { setApiContext } from '../lib/api';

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
  ready: boolean;
}

export const DEFAULT_SYNC: SyncState = { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} };

type Listener = () => void;

class LibraryStore {
  private state: LibraryState;
  private listeners = new Set<Listener>();
  private saveTimer: any = null;

  constructor() {
    const settings = loadSettings();
    const tracks = loadJSON<Record<string, Track>>('tracks', {});
    for (const t of DEMO_TRACKS) if (!tracks[t.id]) tracks[t.id] = t;
    let playlists = loadJSON<Playlist[]>('playlists', []);
    if (!playlists.some((p) => p.id === 'playlist:demo')) playlists = [demoPlaylist(), ...playlists];
    this.state = {
      tracks,
      playlists,
      liked: loadJSON<string[]>('liked', []),
      history: loadJSON<HistoryEntry[]>('history', []),
      stats: loadJSON<Record<string, PlayStat>>('stats', {}),
      searchHistory: loadJSON<string[]>('searchHistory', []),
      settings,
      following: loadJSON<FollowedArtist[]>('following', []),
      drops: loadJSON<Drop[]>('drops', []),
      sync: { ...DEFAULT_SYNC, ...loadJSON<Partial<SyncState>>('sync', {}), running: false },
      ready: true,
    };
    setApiContext({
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
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
    this.scheduleSave();
  }

  private scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.persist(), 250);
  }

  persist() {
    saveJSON('tracks', this.state.tracks);
    saveJSON('playlists', this.state.playlists);
    saveJSON('liked', this.state.liked);
    saveJSON('history', this.state.history.slice(0, 1000));
    saveJSON('stats', this.state.stats);
    saveJSON('searchHistory', this.state.searchHistory.slice(0, 50));
    saveJSON('following', this.state.following);
    saveJSON('drops', this.state.drops.slice(0, 400));
    saveJSON('sync', { ...this.state.sync, running: false });
    saveSettings(this.state.settings);
  }

  // ---- tracks ----
  addTracks(tracks: Track[]) {
    const next = { ...this.state.tracks };
    for (const t of tracks) next[t.id] = { ...next[t.id], ...t, addedAt: next[t.id]?.addedAt || Date.now() };
    this.set({ tracks: next });
  }
  getTrack(id: string): Track | undefined { return this.state.tracks[id]; }
  getTracks(ids: string[]): Track[] { return ids.map((id) => this.state.tracks[id]).filter(Boolean) as Track[]; }
  removeTrack(id: string) {
    const next = { ...this.state.tracks }; delete next[id];
    this.set({
      tracks: next,
      liked: this.state.liked.filter((x) => x !== id),
      playlists: this.state.playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((x) => x !== id) })),
    });
  }
  updateTrack(id: string, patch: Partial<Track>) {
    const t = this.state.tracks[id]; if (!t) return;
    this.set({ tracks: { ...this.state.tracks, [id]: { ...t, ...patch } } });
  }

  // ---- likes ----
  isLiked(id: string) { return this.state.liked.includes(id); }
  toggleLike(id: string) {
    const liked = this.state.liked.includes(id) ? this.state.liked.filter((x) => x !== id) : [id, ...this.state.liked];
    this.set({ liked });
  }

  // ---- playlists ----
  createPlaylist(name: string, description = '', trackIds: string[] = [], remote?: { remoteId: string; remoteKind: 'playlist' | 'album'; autoSync?: boolean }): Playlist {
    const p: Playlist = {
      id: `playlist:${uid()}`, name, description, trackIds, createdAt: Date.now(), updatedAt: Date.now(),
      remoteId: remote?.remoteId, remoteKind: remote?.remoteKind, autoSync: remote?.autoSync ?? false,
    };
    this.set({ playlists: [p, ...this.state.playlists] });
    return p;
  }
  updatePlaylist(id: string, patch: Partial<Playlist>) {
    this.set({ playlists: this.state.playlists.map((p) => p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p) });
  }
  deletePlaylist(id: string) { this.set({ playlists: this.state.playlists.filter((p) => p.id !== id) }); }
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
  recordSkip(track: Track, seconds: number, duration: number) {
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
  clearHistory() { this.set({ history: [] }); }
  clearStats() { this.set({ stats: {} }); }
  resetTaste() { this.set({ history: [], stats: {} }); }

  // ---- following / release radar ----
  isFollowing(id: string) { return this.state.following.some((f) => f.id === id); }
  followArtist(artist: { id: string; name: string; thumbnail?: string }, auto = false) {
    if (this.isFollowing(artist.id)) return;
    const f: FollowedArtist = { id: artist.id, name: artist.name, thumbnail: artist.thumbnail, addedAt: Date.now(), auto };
    this.set({ following: [f, ...this.state.following].slice(0, 60) });
  }
  unfollowArtist(id: string) {
    this.set({ following: this.state.following.filter((f) => f.id !== id) });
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

  addSearchHistory(q: string) {
    if (!q.trim()) return;
    const list = [q, ...this.state.searchHistory.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 50);
    this.set({ searchHistory: list });
  }
  clearSearchHistory() { this.set({ searchHistory: [] }); }

  // ---- settings ----
  updateSettings(patch: Partial<Settings>) {
    const settings = { ...this.state.settings, ...patch, eq: { ...this.state.settings.eq, ...(patch.eq || {}) } };
    this.set({ settings });
    setApiContext({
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
    });
  }
  importBackup(data: BackupData) {
    const tracks: Record<string, Track> = { ...this.state.tracks };
    for (const t of data.tracks || []) tracks[t.id] = t;
    const stats: Record<string, PlayStat> = { ...this.state.stats };
    for (const s of data.stats || []) stats[s.trackId] = s;
    this.set({
      tracks,
      playlists: data.playlists || this.state.playlists,
      liked: data.liked || this.state.liked,
      history: data.history || this.state.history,
      stats,
      searchHistory: data.searchHistory || this.state.searchHistory,
      settings: { ...this.state.settings, ...(data.settings || {}) },
      following: data.following || this.state.following,
      drops: data.drops || this.state.drops,
      sync: { ...DEFAULT_SYNC, ...(data.sync || this.state.sync), running: false },
    });
  }
  resetAll() {
    const tracks: Record<string, Track> = {};
    for (const t of DEMO_TRACKS) tracks[t.id] = t;
    this.set({
      tracks,
      playlists: [demoPlaylist()],
      liked: [],
      history: [],
      stats: {},
      searchHistory: [],
      following: [],
      drops: [],
      sync: { ...DEFAULT_SYNC },
    });
  }
}

export const library = new LibraryStore();

export function useLibrary(): LibraryState {
  return useSyncExternalStore(library.subscribe, library.getSnapshot, library.getSnapshot);
}
export function useSettings(): Settings {
  return useLibrary().settings;
}
