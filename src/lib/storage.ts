import { get, set, del, keys, createStore, type UseStore } from 'idb-keyval';
import type { BackupData, Settings, Track, Playlist, HistoryEntry, PlayStat } from './types';
import { DEFAULT_SETTINGS } from './defaults';
import { swapDeadSaavnMirror } from './saavn';
import { redactSettings } from './secrets';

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

/**
 * Set when localStorage refused a write (quota, Safari private mode, a locked
 * profile). The app used to swallow this: the UI said "saved", the data was gone
 * on reload. Now the failure is recorded and surfaced once, so the user can act
 * (export a backup) instead of losing a library silently.
 */
let lastSaveError: { key: string; at: number; reason: string } | null = null;
const saveErrorListeners = new Set<(e: { key: string; at: number; reason: string } | null) => void>();

export function onSaveError(fn: (e: { key: string; at: number; reason: string } | null) => void): () => void {
  saveErrorListeners.add(fn);
  return () => saveErrorListeners.delete(fn);
}
export function getSaveError() { return lastSaveError; }
export function clearSaveError() {
  lastSaveError = null;
  saveErrorListeners.forEach((fn) => fn(null));
}

let lastPruneAt = 0;
const PRUNE_COOLDOWN_MS = 30000;

/**
 * Free space when localStorage refuses a write. Two tiers:
 *  A. regenerable caches — dropped outright (they rebuild from network/state);
 *  B. bounded user data — shrunk to a still-generous floor (recent history,
 *     recent stats, unexpired tombstones).
 * Never touches tracks, playlists, likes, follows, settings, account or sync.
 * Returns an estimate of bytes freed. Idempotent: a second pass frees ~0.
 */
export function pruneForQuota(): number {
  let freed = 0;
  const drop = (key: string) => {
    try {
      const raw = localStorage.getItem(LS_PREFIX + key);
      if (raw) { freed += raw.length; localStorage.removeItem(LS_PREFIX + key); }
    } catch { /* ignore */ }
  };
  const shrink = (key: string, limit: (v: any) => any) => {
    try {
      const raw = localStorage.getItem(LS_PREFIX + key);
      if (!raw) return;
      const next = JSON.stringify(limit(JSON.parse(raw)));
      if (next.length < raw.length) { freed += raw.length - next.length; localStorage.setItem(LS_PREFIX + key, next); }
    } catch { /* ignore — tier A already freed what it could */ }
  };
  // Tier A — feed/feature caches that regenerate.
  for (const k of ['suggestions', 'drops', 'searchHistory', 'mini-player-opened', 'mini-player-closed', 'mini-player-resumed', 'mini-player-reinit', 'auto-pip', 'timebar-learned', 'storage-degraded']) drop(k);
  // Tier B — shrink bounded histories, keep the recent half at minimum.
  shrink('history', (h) => (Array.isArray(h) ? h.slice(0, 300) : h));
  shrink('stats', (st) => (Array.isArray(st) ? [...st].sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0)).slice(0, 2000) : st));
  shrink('drops', (d) => (Array.isArray(d) ? d.slice(0, 100) : d));
  return freed;
}

export function saveJSON(key: string, value: unknown): boolean {
  const payload = JSON.stringify(value);
  try {
    localStorage.setItem(LS_PREFIX + key, payload);
    if (lastSaveError && lastSaveError.reason !== 'warned') {
      // A later success means the pressure passed; clear the banner.
      lastSaveError = null;
      saveErrorListeners.forEach((fn) => fn(null));
    }
    return true;
  } catch (e: any) {
    const quota = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22);
    if (quota && Date.now() - lastPruneAt > PRUNE_COOLDOWN_MS) {
      // Storage is full: clear regenerable caches and shrink bounded history
      // first (the "old shit" — feed caches, stale flags, ancient stats), then
      // retry the exact write once. A successful retry also clears the banner,
      // so the user only ever sees "storage is full" when pruning could not
      // recover the write. Never touches tracks, playlists, likes or settings.
      lastPruneAt = Date.now();
      const freed = pruneForQuota();
      if (freed > 0) console.warn(`[vinyl] storage full — pruned ~${freed} bytes of stale data, retrying "${key}"`);
      try {
        localStorage.setItem(LS_PREFIX + key, payload);
        if (lastSaveError) {
          lastSaveError = null;
          saveErrorListeners.forEach((fn) => fn(null));
        }
        return true;
      } catch {
        /* fall through to the error path — pruning was not enough */
      }
    }
    const reason = quota ? 'storage is full' : 'this browser is blocking local storage';
    // Keep only the latest failure, and notify at most once per 30s so a
    // persist loop cannot flood the UI.
    const now = Date.now();
    if (!lastSaveError || now - lastSaveError.at > 30000) {
      lastSaveError = { key, at: now, reason };
      saveErrorListeners.forEach((fn) => fn(lastSaveError));
    }
    return false;
  }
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
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    ...saved,
    losslessInstances: Array.isArray(saved.losslessInstances) && saved.losslessInstances.length > 0
      ? saved.losslessInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : DEFAULT_SETTINGS.losslessInstances,
    saavnInstances: swapDeadSaavnMirror(
      Array.isArray(saved.saavnInstances) && saved.saavnInstances.length > 0
        ? saved.saavnInstances.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : DEFAULT_SETTINGS.saavnInstances,
    ),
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
  // One-time region migration (Dec 2026): installs whose country was only ever
  // the old auto-default and who never picked a region in Settings move to the
  // India default. Deliberate choices (countryExplicit) are untouched, and the
  // migration is idempotent — once country is 'IN' the condition never fires.
  if (!saved.countryExplicit && settings.country === 'US') settings.country = 'IN';
  // Dead lossless addon cleanup (Dec 2026): the old default addon deployment
  // now 404s at its root, so saved lists pinning it wasted a request on every
  // search/play for nothing. Strip it; an empty list is valid (the built-in
  // FLAC sources need no addon instance).
  settings.losslessInstances = settings.losslessInstances.filter(
    (b) => b.replace(/\/$/, '') !== 'https://bitchord-monochrome-addon.onrender.com',
  );
  return settings;
}

export function saveSettings(s: Settings): void {
  // Always persist a complete snapshot so a newer key (autoMiniPlayer, perfMode,
  // mixRefreshMinutes) can never be missing from storage on the next boot.
  saveJSON('settings', sanitizeSettings(s));
}

// ---------- IndexedDB blobs with in-memory fallback ----------
/**
 * True when blob storage is actually durable (IndexedDB reachable and never
 * failed this session). Audit V-05: the app must not present a memory-only
 * fallback as safely saved offline content — the UI asks this before claiming
 * anything is stored, and Settings shows the answer.
 */
export function idbHealthy(): boolean {
  return !_idbBroken && getIdbStore() !== null;
}

let degradedNotified = false;
/** One-shot: the first time a blob falls back to memory, tell the user. */
function notifyDegraded() {
  if (degradedNotified || typeof window === 'undefined') return;
  degradedNotified = true;
  try { window.dispatchEvent(new CustomEvent('vinyl:storage-degraded')); } catch { /* no window */ }
}
/** Test hook — lets a suite exercise the first-fallback path twice. */
export function __resetDegradedNotice() { degradedNotified = false; }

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
  notifyDegraded();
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
  // Every backup is redacted at the source, so a manual export, a cloud push and
  // a future caller cannot each forget. Credentials never enter the payload.
  return { app: 'vinyl', version: 1, exportedAt: Date.now(), ...data, settings: redactSettings(data.settings) as Settings };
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

/**
 * A backup is untrusted input: it can be hand-edited, truncated, from another
 * version, or enormous. The old parser checked three fields and spread the rest
 * straight into the store, so a malformed file could put `undefined` tracks, a
 * string where a number belonged, or a 400MB blob into the library and only fail
 * later — after the previous library had already been replaced.
 *
 * Now: hard size cap, per-field typing, drop-invalid-entirely, and a preview so
 * the user sees what they are about to import before it happens.
 */
const MAX_BACKUP_CHARS = 80 * 1024 * 1024;

export interface BackupPreview {
  data: BackupData;
  tracks: number;
  playlists: number;
  liked: number;
  history: number;
  skipped: number;
  warnings: string[];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function inspectBackup(text: string): BackupPreview {
  if (typeof text !== 'string' || !text.trim()) throw new Error('That file is empty');
  if (text.length > MAX_BACKUP_CHARS) throw new Error('That backup is too large to import safely');
  let d: any;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON — it may be truncated or corrupted');
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('Not a Vinyl backup file');
  if (d.app !== 'vinyl') throw new Error('Not a Vinyl backup file');
  if (!Array.isArray(d.tracks)) throw new Error('This backup has no track list');
  const warnings: string[] = [];
  if (d.version && Number(d.version) > 1) warnings.push(`Made by a newer version (v${d.version}); unknown fields were ignored.`);

  let skipped = 0;
  const tracks = d.tracks.filter((t: any) => {
    const ok = t && typeof t.id === 'string' && typeof t.title === 'string' && t.id.length > 0 && t.id.length < 512;
    if (!ok) skipped++;
    return ok;
  }).map((t: any) => ({
    ...t,
    artist: str(t.artist, 'Unknown artist'),
    album: t.album === undefined ? undefined : str(t.album),
    duration: num(t.duration),
    source: typeof t.source === 'string' ? t.source : 'youtube',
    addedAt: num(t.addedAt, Date.now()),
  }));

  const playlists = (Array.isArray(d.playlists) ? d.playlists : []).filter((p: any) => p && typeof p.id === 'string').map((p: any) => ({
    ...p,
    // A blank name is treated as missing, not preserved: an unnamed playlist is
    // unusable in the sidebar and the old parser already normalised it.
    name: str(p.name).trim() || 'Playlist',
    trackIds: Array.isArray(p.trackIds) ? p.trackIds.filter((x: any) => typeof x === 'string') : [],
    updatedAt: num(p.updatedAt, Date.now()),
    createdAt: num(p.createdAt, Date.now()),
  }));

  const liked = Array.isArray(d.liked) ? d.liked.filter((x: any) => typeof x === 'string') : [];
  const history = (Array.isArray(d.history) ? d.history : [])
    .filter((h: any) => h && typeof h.trackId === 'string')
    .map((h: any) => ({ ...h, at: num(h.at, Date.now()), seconds: num(h.seconds) }));

  const stats = d.stats && typeof d.stats === 'object' && !Array.isArray(d.stats) ? d.stats : {};
  const settings = d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings) ? d.settings : {};

  return {
    data: { ...d, tracks, playlists, liked, history, stats, settings } as BackupData,
    tracks: tracks.length,
    playlists: playlists.length,
    liked: liked.length,
    history: history.length,
    skipped,
    warnings,
  };
}

export function parseBackup(text: string): BackupData {
  return inspectBackup(text).data;
}

export type { Track, Playlist, HistoryEntry, PlayStat };
