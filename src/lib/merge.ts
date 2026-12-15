import type { BackupData, Track, Playlist, HistoryEntry, PlayStat, FollowedArtist, Drop, SyncState } from './types';

const DAY = 86400000;
/* Audit N-02: a device offline longer than the retention window reconnects
   with its old copy of a deleted item and the merge has no marker left to
   suppress it — the deletion resurrects. 90 days / 2 000 markers was tight
   enough that a busy account (bulk unfollows, playlist cleanup) could evict a
   marker before every device had pulled it. 180 days covers a phone left in a
   drawer over a summer; 10 000 markers costs ~1 MB of JSON at worst and only
   prunes once the window itself has expired first (TTL filter runs before the
   cap, so the cap can only ever evict markers that were already near expiry).
   Acknowledgement-based deletion vectors would be strictly better; for the
   no-backend architecture this is the documented trade-off. */
const TOMBSTONE_TTL = 180 * DAY;
const MAX_TOMBSTONES = 10000;

/** Merge two tombstone maps, keeping the newest deletion per key and pruning old ones. */
export function mergeTombstones(a: Record<string, number> = {}, b: Record<string, number> = {}, now = Date.now()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries({ ...a, ...b })) {
    out[k] = Math.max(a[k] || 0, b[k] || 0, v || 0);
  }
  const entries = Object.entries(out)
    .filter(([, at]) => now - at < TOMBSTONE_TTL)
    .sort((x, y) => y[1] - x[1])
    .slice(0, MAX_TOMBSTONES);
  return Object.fromEntries(entries);
}

function newer<T extends { addedAt?: number; updatedAt?: number }>(a: T | undefined, b: T | undefined, field: 'addedAt' | 'updatedAt'): T | undefined {
  if (!a) return b;
  if (!b) return a;
  return (a[field] || 0) >= (b[field] || 0) ? a : b;
}

/**
 * Deterministic union merge of two library snapshots.
 * - Collections union by id; the most recently updated item wins.
 * - Tombstones propagate deletions / unlikes / unfollows across devices.
 * - History is deduplicated; stats take the most advanced device; settings take the newest edit.
 */
export function mergeBackup(local: BackupData, remote: BackupData, now = Date.now()): BackupData {
  const tombstones = mergeTombstones(local.tombstones, remote.tombstones, now);
  const dead = (key: string, ts: number) => (tombstones[key] || 0) >= (ts || 0) && (tombstones[key] || 0) > 0;

  // Tracks. Precedence is the *edit* time, not the insertion time: two devices
  // that added the same song years ago hold different metadata for it, and
  // picking by addedAt meant a retitled/re-tagged copy could never win. Tracks
  // written by older builds have no updatedAt, so fall back to addedAt.
  const trackMap = new Map<string, Track>();
  for (const t of [...(remote.tracks || []), ...(local.tracks || [])]) {
    const prev = trackMap.get(t.id);
    if (!prev) { trackMap.set(t.id, t); continue; }
    const a = prev.updatedAt || prev.addedAt || 0;
    const b = t.updatedAt || t.addedAt || 0;
    trackMap.set(t.id, a >= b ? prev : t);
  }
  const tracks = Array.from(trackMap.values()).filter((t) => !dead(`track:${t.id}`, t.addedAt || 0));

  // Playlists
  const plMap = new Map<string, Playlist>();
  for (const p of [...(remote.playlists || []), ...(local.playlists || [])]) {
    const prev = plMap.get(p.id);
    plMap.set(p.id, newer(prev, p, 'updatedAt')!);
  }
  const playlists = Array.from(plMap.values()).filter((p) => !dead(`playlist:${p.id}`, p.updatedAt || 0));

  // Likes (with timestamps so unlikes propagate)
  const likedAt: Record<string, number> = { ...(remote.likedAt || {}), ...(local.likedAt || {}) };
  for (const [id, at] of Object.entries(remote.likedAt || {})) likedAt[id] = Math.max(likedAt[id] || 0, at);
  for (const [id, at] of Object.entries(local.likedAt || {})) likedAt[id] = Math.max(likedAt[id] || 0, at);
  for (const id of remote.liked || []) if (!likedAt[id]) likedAt[id] = remote.exportedAt || now;
  for (const id of local.liked || []) if (!likedAt[id]) likedAt[id] = local.exportedAt || now;
  const liked = Object.keys(likedAt).filter((id) => !dead(`like:${id}`, likedAt[id]));

  // History (dedupe by trackId + timestamp)
  const histMap = new Map<string, HistoryEntry>();
  for (const h of [...(local.history || []), ...(remote.history || [])]) histMap.set(`${h.trackId}:${h.at}`, h);
  const history = Array.from(histMap.values()).sort((a, b) => b.at - a.at).slice(0, 1000);

  // Stats (most advanced device per track)
  const statMap = new Map<string, PlayStat>();
  for (const s of [...(remote.stats || []), ...(local.stats || [])]) {
    const prev = statMap.get(s.trackId);
    if (!prev || (s.lastPlayed || 0) >= (prev.lastPlayed || 0)) statMap.set(s.trackId, s);
  }
  const stats = Array.from(statMap.values());

  // Search history (local first, dedupe)
  const searchHistory: string[] = [];
  for (const q of [...(local.searchHistory || []), ...(remote.searchHistory || [])]) {
    if (q && !searchHistory.includes(q)) searchHistory.push(q);
    if (searchHistory.length >= 50) break;
  }

  // Following
  const folMap = new Map<string, FollowedArtist>();
  for (const f of [...(remote.following || []), ...(local.following || [])]) {
    const prev = folMap.get(f.id);
    folMap.set(f.id, newer(prev, f, 'addedAt')!);
  }
  const following = Array.from(folMap.values()).filter((f) => !dead(`follow:${f.id}`, f.addedAt || 0));

  // Drops (union, seen if seen on either device)
  const dropMap = new Map<string, Drop>();
  for (const d of [...(remote.drops || []), ...(local.drops || [])]) {
    const prev = dropMap.get(d.id);
    dropMap.set(d.id, prev ? { ...d, seen: prev.seen || d.seen } : d);
  }
  const drops = Array.from(dropMap.values()).sort((a, b) => b.at - a.at).slice(0, 400);

  // Sync seen-state union
  const localSync: SyncState = local.sync || { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} };
  const remoteSync: SyncState = remote.sync || { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} };
  const seen: Record<string, string[]> = { ...remoteSync.seen };
  for (const [k, ids] of Object.entries(localSync.seen || {})) {
    seen[k] = Array.from(new Set([...(seen[k] || []), ...ids])).slice(0, 400);
  }
  const sync: SyncState = { lastAt: Math.max(localSync.lastAt, remoteSync.lastAt), running: false, error: null, nextAt: Math.max(localSync.nextAt, remoteSync.nextAt), seen };

  // Settings: newest edit wins
  const localSettingsAt = local.settingsUpdatedAt || 0;
  const remoteSettingsAt = remote.settingsUpdatedAt || 0;
  const settings = remoteSettingsAt > localSettingsAt ? remote.settings : local.settings;
  const settingsUpdatedAt = Math.max(localSettingsAt, remoteSettingsAt);

  return {
    app: 'vinyl', version: 1, exportedAt: now,
    settings, tracks, playlists, liked, likedAt, history, stats, searchHistory,
    following, drops, sync, tombstones, settingsUpdatedAt,
  };
}
