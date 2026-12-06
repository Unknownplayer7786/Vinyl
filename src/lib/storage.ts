import { get, set, del, keys, createStore } from 'idb-keyval';
import type { BackupData, Settings, Track, Playlist, HistoryEntry, PlayStat } from './types';
import { DEFAULT_SETTINGS } from './defaults';

const LS_PREFIX = 'vinyl:';
const fileStore = createStore('vinyl-files', 'files');

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(value)); } catch { /* quota */ }
}

export function removeLS(key: string): void {
  try { localStorage.removeItem(LS_PREFIX + key); } catch { /* ignore */ }
}

export function loadSettings(): Settings {
  const saved = loadJSON<Partial<Settings>>('settings', {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    losslessInstances: Array.isArray(saved.losslessInstances) ? saved.losslessInstances : DEFAULT_SETTINGS.losslessInstances,
    saavnInstances: Array.isArray(saved.saavnInstances) ? saved.saavnInstances : DEFAULT_SETTINGS.saavnInstances,
    pipedInstances: Array.isArray(saved.pipedInstances) ? saved.pipedInstances : DEFAULT_SETTINGS.pipedInstances,
    invidiousInstances: Array.isArray(saved.invidiousInstances) ? saved.invidiousInstances : DEFAULT_SETTINGS.invidiousInstances,
    eq: { ...DEFAULT_SETTINGS.eq, ...(saved.eq || {}) },
    mediaServer: { ...DEFAULT_SETTINGS.mediaServer, ...(saved.mediaServer || {}) },
  };
}

export function saveSettings(s: Settings): void { saveJSON('settings', s); }

// ---------- IndexedDB blobs (local files + offline cache) ----------
export async function putFile(id: string, blob: Blob): Promise<void> { await set(id, blob, fileStore); }
export async function getFile(id: string): Promise<Blob | undefined> { return get(id, fileStore); }
export async function deleteFile(id: string): Promise<void> { await del(id, fileStore); }
export async function listFileIds(): Promise<string[]> { return (await keys(fileStore)) as string[]; }

export async function fileUrl(id: string): Promise<string | null> {
  const blob = await getFile(id);
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

export async function clearFiles(): Promise<void> {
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
  if (d.app !== 'vinyl' || !Array.isArray(d.tracks)) throw new Error('Not a Vinyl backup file');
  return d as BackupData;
}

export type { Track, Playlist, HistoryEntry, PlayStat };
