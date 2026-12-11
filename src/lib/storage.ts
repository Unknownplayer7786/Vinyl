import { get, set, del, keys, createStore, type UseStore } from 'idb-keyval';
import type { BackupData, Settings, Track, Playlist, HistoryEntry, PlayStat } from './types';
import { DEFAULT_SETTINGS } from './defaults';

const LS_PREFIX = 'vinyl:';

// Lazy IndexedDB store with transparent in-memory fallback for Firefox Private
// Browsing, strict Safari WebViews, and storage-restricted environments.
let _idbStore: UseStore | null = null;
let _idbBroken = false;
const memoryFiles = new Map<string, Blob>();

function getIdbStore(): UseStore | null {
  if (_idbBroken) return null;
  if (_idbStore) return _idbStore;
  try {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      _idbBroken = true;
      return null;
    }
    _idbStore = createStore('vinyl-files', 'files');
    return _idbStore;
  } catch {
    _idbBroken = true;
    return null;
  }
}

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (parsed === null || parsed === undefined) return fallback;
    if (Array.isArray(fallback) && !Array.isArray(parsed)) return fallback;
    if (typeof fallback === 'object' && fallback !== null && !Array.isArray(fallback)) {
      if (typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    }
    if (typeof fallback === 'number' && (typeof parsed !== 'number' || !isFinite(parsed))) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(value)); } catch { /* quota / private mode */ }
}

export function removeLS(key: string): void {
  try { localStorage.removeItem(LS_PREFIX + key); } catch { /* ignore */ }
}

/**
 * Settings written by an older build can predate newer keys (autoMiniPlayer,
 * perfMode, mixRefreshMinutes…). Values that are not the same primitive type as
 * the current default are dropped rather than trusted, so a missing key can
 * never silently disable a feature (e.g. the auto mini-player).
 */
export function sanitizeSettings(saved: Partial<Settings> | null | undefined): Settings {
  const raw: Record<string, any> = saved && typeof saved === 'object' ? saved : {};
  const merged: Record<string, any> = { ...DEFAULT_SETTINGS };
  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    const got = raw[key];
    if (Array.isArray(def)) {
      // Arrays of strings/objects are shape-checked and refined further below.
      if (Array.isArray(got)) merged[key] = got;
      continue;
    }
    if (def !== null && typeof def === 'object') {
      if (got !== null && typeof got === 'object' && !Array.isArray(got)) merged[key] = got;
      continue;
    }
    if (typeof got === typeof def) merged[key] = got;
  }
  return merged as Settings;
}

export function loadSettings(): Settings {
  const saved = sanitizeSettings(loadJSON<Partial<Settings>>('settings', {}));
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    losslessInstances: Array.isArray(saved.losslessInstances) && saved.losslessInstances.length > 0
      ? saved.losslessInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : DEFAULT_SETTINGS.losslessInstances,
    saavnInstances: Array.isArray(saved.saavnInstances) && saved.saavnInstances.length > 0
      ? saved.saavnInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : DEFAULT_SETTINGS.saavnInstances,
    pipedInstances: Array.isArray(saved.pipedInstances) && saved.pipedInstances.length > 0
      ? saved.pipedInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : DEFAULT_SETTINGS.pipedInstances,
    invidiousInstances: Array.isArray(saved.invidiousInstances) && saved.invidiousInstances.length > 0
      ? saved.invidiousInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : DEFAULT_SETTINGS.invidiousInstances,
    eq: {
      ...DEFAULT_SETTINGS.eq,
      ...(saved.eq && typeof saved.eq === 'object' ? saved.eq : {}),
      bands: Array.isArray(saved.eq?.bands) && saved.eq!.bands.length === DEFAULT_SETTINGS.eq.bands.length
        ? saved.eq!.bands.map((g: number) => (typeof g === 'number' && isFinite(g) ? g : 0))
        : DEFAULT_SETTINGS.eq.bands,
      preamp: typeof saved.eq?.preamp === 'number' && isFinite(saved.eq.preamp)
        ? saved.eq.preamp
        : DEFAULT_SETTINGS.eq.preamp,
    },
    mediaServer: {
      ...DEFAULT_SETTINGS.mediaServer,
      ...(saved.mediaServer && typeof saved.mediaServer === 'object' ? saved.mediaServer : {}),
    },
  };
}

export function saveSettings(s: Settings): void {
  // Always persist a complete snapshot so a newer key (autoMiniPlayer, perfMode,
  // mixRefreshMinutes) can never be missing from storage on the next boot.
  saveJSON('settings', sanitizeSettings(s));
}

// ---------- IndexedDB blobs with in-memory fallback ----------
export async function putFile(id: string, blob: Blob): Promise<void> {
  // A re-imported file must not keep serving the old bytes from the URL cache.
  revokeFileUrl(id);
  const store = getIdbStore();
  if (store) {
    try {
      await set(id, blob, store);
      memoryFiles.delete(id);
      return;
    } catch {
      _idbBroken = true;
    }
  }
  memoryFiles.set(id, blob);
}

export async function getFile(id: string): Promise<Blob | undefined> {
  if (memoryFiles.has(id)) return memoryFiles.get(id);
  const store = getIdbStore();
  if (!store) return undefined;
  try {
    return await get(id, store);
  } catch {
    _idbBroken = true;
    return memoryFiles.get(id);
  }
}

export async function deleteFile(id: string): Promise<void> {
  revokeFileUrl(id);
  memoryFiles.delete(id);
  const store = getIdbStore();
  if (!store) return;
  try {
    await del(id, store);
  } catch {
    _idbBroken = true;
  }
}

export async function listFileIds(): Promise<string[]> {
  const memIds = Array.from(memoryFiles.keys());
  const store = getIdbStore();
  if (!store) return memIds;
  try {
    const idbIds = (await keys(store)) as string[];
    return Array.from(new Set([...idbIds, ...memIds]));
  } catch {
    _idbBroken = true;
    return memIds;
  }
}

/**
 * Cached blob URLs for local files.
 *
 * This used to mint a brand-new `blob:` URL on *every* call — and the player
 * calls it on every play, and the resolver on every track change — so playing
 * downloaded music for an hour leaked one full copy of each file per play and
 * the tab was eventually killed by the browser. One URL per file id, revoked
 * when the file is deleted or the library is cleared.
 */
const fileUrls = new Map<string, string>();

export async function fileUrl(id: string): Promise<string | null> {
  const cached = fileUrls.get(id);
  if (cached) return cached;
  const blob = await getFile(id);
  if (!blob) return null;
  try {
    const url = URL.createObjectURL(blob);
    fileUrls.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/** Drop the cached URL for one file (called when it is deleted or replaced). */
export function revokeFileUrl(id: string): void {
  const url = fileUrls.get(id);
  if (!url) return;
  fileUrls.delete(id);
  try { URL.revokeObjectURL(url); } catch { /* ignore */ }
}

export async function clearFiles(): Promise<void> {
  for (const url of fileUrls.values()) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  fileUrls.clear();
  memoryFiles.clear();
  const ids = await listFileIds();
  await Promise.all(ids.map((id) => deleteFile(id)));
}

export async function storageEstimate(): Promise<{ usage: number; quota: number }> {
  try {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0 };
    }
  } catch { /* ignore */ }
  return { usage: 0, quota: 0 };
}

// ---------- Backup ----------
export function buildBackup(data: Omit<BackupData, 'app' | 'version' | 'exportedAt'>): BackupData {
  return { app: 'vinyl', version: 1, exportedAt: Date.now(), ...data };
}

export function downloadBackup(data: BackupData): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vinyl-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function parseBackup(text: string): BackupData {
  const d = JSON.parse(text);
  if (!d || typeof d !== 'object' || d.app !== 'vinyl' || !Array.isArray(d.tracks)) {
    throw new Error('Not a Vinyl backup file');
  }
  return {
    ...d,
    tracks: d.tracks.filter((t: any) => t && typeof t.id === 'string' && typeof t.title === 'string'),
    playlists: Array.isArray(d.playlists)
      ? d.playlists
          .filter((p: any) => p && typeof p.id === 'string')
          .map((p: any) => ({ ...p, name: String(p.name || 'Playlist'), trackIds: Array.isArray(p.trackIds) ? p.trackIds.filter((x: any) => typeof x === 'string') : [] }))
      : [],
    liked: Array.isArray(d.liked) ? d.liked.filter((x: any) => typeof x === 'string') : [],
    history: Array.isArray(d.history) ? d.history.filter((h: any) => h && typeof h.trackId === 'string') : [],
    stats: d.stats && typeof d.stats === 'object' && !Array.isArray(d.stats) ? d.stats : {},
  } as BackupData;
}

export type { Track, Playlist, HistoryEntry, PlayStat };
