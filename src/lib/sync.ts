import { library } from '../state/library';
import { channelTracks, playlistTracks } from './api';
import { buildTasteProfile, type TasteProfile } from './taste';
import { toast } from '../state/toast';
import { diffNewTracks, unionSeen, isBaselineRun, sourceKey, mapLimit } from './syncUtils';
import type { FollowedArtist, Playlist, Track } from './types';

export interface SyncResult { newCount: number; sources: number; errors: string[]; skipped?: boolean; }

let runningPromise: Promise<SyncResult> | null = null;
let loopTimer: any = null;
let focusHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;

/** Auto-follow the strongest taste artists that have a known channel id. */
export function ensureAutoFollows(profile: TasteProfile, max = 8): number {
  const lib = library.getSnapshot();
  if (!lib.settings.syncArtists) return 0;
  const tracks = Object.values(lib.tracks);
  let added = 0;
  const autoCount = lib.following.filter((f) => f.auto).length;
  for (const a of profile.artists.slice(0, 10)) {
    if (autoCount + added >= max) break;
    const match = tracks.find((t) => t.artist.toLowerCase() === a.key && t.channelId);
    if (!match?.channelId) continue;
    if (library.isFollowing(match.channelId)) continue;
    library.followArtist({ id: match.channelId, name: match.artist, thumbnail: match.thumbnail }, true);
    added++;
  }
  return added;
}

async function syncArtist(f: FollowedArtist, hideExplicit: boolean): Promise<number> {
  const data = await channelTracks(f.id, true, f.name);
  const lib = library.getSnapshot();
  const key = sourceKey('artist', f.id);
  const seen = lib.sync.seen[key] || [];
  const fetched = data.tracks.filter((t) => !(hideExplicit && t.explicit));
  const ids = fetched.map((t) => t.id);
  let newTracks: Track[] = [];
  if (!isBaselineRun(seen, [])) {
    const newIds = new Set(diffNewTracks(ids, seen, []));
    newTracks = fetched.filter((t) => newIds.has(t.id));
  }
  if (newTracks.length) {
    library.addTracks(newTracks);
    library.addDrops(newTracks.map((t) => ({
      trackId: t.id, sourceKind: 'artist' as const, sourceId: f.id, sourceName: data.name || f.name, at: Date.now(),
    })));
  }
  library.rememberSeen(key, unionSeen(seen, ids));
  library.touchFollowed(f.id);
  return newTracks.length;
}

async function syncPlaylist(p: Playlist, hideExplicit: boolean): Promise<number> {
  if (!p.remoteId) return 0;
  const data = await playlistTracks(p.remoteId, true);
  const lib = library.getSnapshot();
  const key = sourceKey(p.remoteKind || 'playlist', p.remoteId);
  const seen = lib.sync.seen[key] || [];
  const baseline = p.trackIds;
  const fetched = data.tracks.filter((t) => !(hideExplicit && t.explicit));
  const ids = fetched.map((t) => t.id);
  let newTracks: Track[] = [];
  if (!isBaselineRun(seen, baseline)) {
    const newIds = new Set(diffNewTracks(ids, seen, baseline));
    newTracks = fetched.filter((t) => newIds.has(t.id));
  }
  if (newTracks.length) {
    library.addTracks(newTracks);
    library.addDrops(newTracks.map((t) => ({
      trackId: t.id, sourceKind: (p.remoteKind || 'playlist') as 'playlist' | 'album', sourceId: p.remoteId!, sourceName: data.title || p.name, at: Date.now(),
    })));
    if (p.autoSync) {
      const merged = [...p.trackIds, ...newTracks.map((t) => t.id).filter((id) => !p.trackIds.includes(id))];
      library.updatePlaylist(p.id, { trackIds: merged, lastSyncAt: Date.now() });
    }
  } else {
    library.updatePlaylist(p.id, { lastSyncAt: Date.now() });
  }
  library.rememberSeen(key, unionSeen(seen, ids));
  return newTracks.length;
}

function notifyDrops(count: number) {
  try {
    const s = library.getSnapshot().settings;
    if (!s.syncNotifications || count <= 0) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    new Notification('Vinyl · new drops', { body: `${count} new track${count === 1 ? '' : 's'} from artists and playlists you follow.`, icon: './icon-192.png' });
  } catch { /* ignore */ }
}

export async function runSync(opts: { force?: boolean; silent?: boolean } = {}): Promise<SyncResult> {
  if (runningPromise) return runningPromise;
  const settings = library.getSnapshot().settings;
  if (!settings.autoSync && !opts.force) return { newCount: 0, sources: 0, errors: [], skipped: true };

  runningPromise = (async () => {
    library.setSync({ running: true, error: null });
    const errors: string[] = [];
    let newCount = 0;
    let sources = 0;
    try {
      const lib = library.getSnapshot();
      const profile = buildTasteProfile(lib);
      if (lib.settings.syncArtists) ensureAutoFollows(profile);
      const snap = library.getSnapshot();
      const artists = snap.settings.syncArtists ? snap.following.slice(0, 12) : [];
      const playlists = snap.settings.syncPlaylists ? snap.playlists.filter((p) => p.remoteId && p.autoSync).slice(0, 12) : [];
      sources = artists.length + playlists.length;

      await mapLimit(artists, 3, async (f) => {
        try { newCount += await syncArtist(f, snap.settings.hideExplicit); }
        catch (e: any) { errors.push(`${f.name}: ${e?.message || 'failed'}`); }
      });
      await mapLimit(playlists, 3, async (p) => {
        try { newCount += await syncPlaylist(p, snap.settings.hideExplicit); }
        catch (e: any) { errors.push(`${p.name}: ${e?.message || 'failed'}`); }
      });

      const interval = Math.max(5, snap.settings.syncIntervalMinutes) * 60000;
      library.setSync({ running: false, lastAt: Date.now(), nextAt: Date.now() + interval, error: errors.length ? errors.slice(0, 3).join(' · ') : null });
      if (newCount > 0) {
        notifyDrops(newCount);
        if (!opts.silent) toast(`${newCount} new drop${newCount === 1 ? '' : 's'} synced`, 'success', { label: 'View', onClick: () => { window.location.hash = '/foryou'; } });
      } else if (opts.force && !opts.silent) {
        toast('Everything is up to date', 'info');
      }
      return { newCount, sources, errors };
    } catch (e: any) {
      library.setSync({ running: false, error: e?.message || 'Sync failed', lastAt: Date.now() });
      return { newCount, sources, errors: [e?.message || 'Sync failed'] };
    } finally {
      runningPromise = null;
    }
  })();
  return runningPromise;
}

export function syncNow() { return runSync({ force: true }); }

export async function requestSyncNotifications(): Promise<boolean> {
  try {
    if (typeof Notification === 'undefined') return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    const p = await Notification.requestPermission();
    return p === 'granted';
  } catch { return false; }
}

/** Install the background loop + focus/online triggers. Returns a cleanup function. */
export function initAutoSync(): () => void {
  const s = library.getSnapshot().settings;
  if (loopTimer) { clearInterval(loopTimer); loopTimer = null; }
  if (focusHandler) window.removeEventListener('focus', focusHandler);
  if (onlineHandler) window.removeEventListener('online', onlineHandler);

  if (s.autoSync) {
    const interval = Math.max(1, s.syncIntervalMinutes || 5) * 60000;
    loopTimer = setInterval(() => { runSync({ silent: true }); }, interval);
    focusHandler = () => {
      const st = library.getSnapshot();
      if (!st.settings.autoSync || st.sync.running) return;
      if (Date.now() - st.sync.lastAt > Math.max(1, st.settings.syncIntervalMinutes || 5) * 60000 * 0.5) runSync({ silent: true });
    };
    onlineHandler = () => { runSync({ silent: true }); };
    window.addEventListener('focus', focusHandler);
    window.addEventListener('online', onlineHandler);
    if (s.syncOnStart) setTimeout(() => runSync({ silent: true }), 2500);
  }
  return () => {
    if (loopTimer) clearInterval(loopTimer);
    if (focusHandler) window.removeEventListener('focus', focusHandler);
    if (onlineHandler) window.removeEventListener('online', onlineHandler);
    loopTimer = null; focusHandler = null; onlineHandler = null;
  };
}
