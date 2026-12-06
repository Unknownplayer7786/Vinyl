import { useSyncExternalStore } from 'react';
import type { Track } from './types';
import { player } from '../player/controller';
import { library } from '../state/library';
import { deleteFile, getFile, storageEstimate } from './storage';
import { toast } from '../state/toast';

export interface OfflineVaultState {
  busy: boolean;
  label: string;
  done: number;
  total: number;
  failed: number;
}

let state: OfflineVaultState = { busy: false, label: '', done: 0, total: 0, failed: 0 };
let abortId = 0;
const listeners = new Set<() => void>();

function emit(patch: Partial<OfflineVaultState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function useOfflineVault(): OfflineVaultState {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => state,
    () => state,
  );
}

export function cancelOfflineVault() {
  abortId += 1;
  if (state.busy) {
    emit({ busy: false });
    toast('Offline download cancelled', 'info');
  }
}

export async function pinTracksOffline(tracks: Track[], label = 'Playlist'): Promise<number> {
  const remote = tracks.filter((t) => t && t.source !== 'local');
  if (!remote.length) {
    toast('No streamable tracks to download', 'info');
    return 0;
  }
  if (state.busy) {
    toast('An offline download batch is already running', 'info');
    return 0;
  }

  const runId = ++abortId;
  emit({ busy: true, label, done: 0, total: remote.length, failed: 0 });
  toast(`Saving “${label}” offline (${remote.length} tracks)…`, 'info');

  let cursor = 0;
  let savedCount = 0;
  let failedCount = 0;

  const worker = async () => {
    while (cursor < remote.length) {
      if (runId !== abortId) return;
      const t = remote[cursor++];
      try {
        // Skip re-downloading if blob already exists in IndexedDB
        const existing = await getFile(`audio:${t.id}`);
        if (existing) {
          if (!t.offline) library.updateTrack(t.id, { offline: true });
          savedCount += 1;
          emit({ done: savedCount + failedCount });
          continue;
        }
        // Check browser quota headroom (keep >= 32 MB free)
        const est = await storageEstimate();
        if (est.quota > 0 && est.quota - est.usage < 32 * 1024 * 1024) {
          toast('Browser storage is nearly full — paused offline downloads', 'error');
          abortId += 1;
          return;
        }
        const ok = await player.downloadTrackSilent(t);
        if (ok) savedCount += 1;
        else failedCount += 1;
      } catch {
        failedCount += 1;
      }
      if (runId === abortId) {
        emit({ done: savedCount + failedCount, failed: failedCount });
      }
    }
  };

  try {
    await Promise.all([worker(), worker()]);
  } finally {
    if (runId === abortId) {
      emit({ busy: false });
      if (savedCount > 0) {
        toast(`Saved ${savedCount}/${remote.length} tracks from “${label}” offline`, 'success');
      } else {
        toast(`Could not cache tracks from “${label}” offline`, 'error');
      }
    }
  }
  return savedCount;
}

export async function removeTracksOffline(tracks: Track[], label = 'Selection'): Promise<void> {
  let removed = 0;
  for (const t of tracks) {
    if (!t || t.source === 'local') continue;
    try {
      await deleteFile(`audio:${t.id}`);
      if (t.offline) {
        library.updateTrack(t.id, { offline: false });
        removed += 1;
      }
    } catch { /* ignore */ }
  }
  toast(removed > 0 ? `Removed ${removed} offline track${removed === 1 ? '' : 's'} (${label})` : 'No offline copies to remove', 'info');
}
