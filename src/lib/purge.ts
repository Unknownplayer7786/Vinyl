import type { Track, Playlist, HistoryEntry, PlayStat } from './types';

/* ------------------------------------------------------------------ */
/* Legacy demo purge                                                   */
/*                                                                     */
/* Older builds shipped eight MDN sample clips and a "Vinyl Demo        */
/* Library" playlist. They are gone: real charts replaced them. This    */
/* migration strips them from an existing library and tombstones them   */
/* so the removal propagates to every synced device instead of coming   */
/* back on the next cloud pull.                                        */
/* ------------------------------------------------------------------ */
const DEMO_PLAYLIST_NAMES = /^vinyl demo library$/i;
export function isDemoTrack(t: Track | undefined): boolean {
  return !!t && ((t as any).source === 'demo' || t.id.startsWith('demo:'));
}
export function isDemoPlaylist(p: Playlist): boolean {
  return p.id === 'playlist:demo' || DEMO_PLAYLIST_NAMES.test(p.name || '');
}

export function purgeDemo(input: {
  tracks: Record<string, Track>; playlists: Playlist[]; liked: string[]; likedAt: Record<string, number>;
  history: HistoryEntry[]; stats: Record<string, PlayStat>; tombstones: Record<string, number>;
}) {
  const now = Date.now();
  const tombstones = { ...input.tombstones };
  let changed = false;
  const tracks = { ...input.tracks };
  const removed = new Set<string>();
  for (const [id, t] of Object.entries(tracks)) {
    if (isDemoTrack(t) || id.startsWith('demo:')) {
      delete tracks[id]; removed.add(id); tombstones[`track:${id}`] = now; changed = true;
    }
  }
  let playlists = input.playlists;
  const demoPlaylists = playlists.filter(isDemoPlaylist);
  if (demoPlaylists.length) {
    for (const p of demoPlaylists) tombstones[`playlist:${p.id}`] = now;
    playlists = playlists.filter((p) => !isDemoPlaylist(p));
    changed = true;
  }
  const keptPlaylists = playlists.map((p) => {
    const ids = p.trackIds.filter((id) => !removed.has(id) && !id.startsWith('demo:'));
    if (ids.length !== p.trackIds.length) { changed = true; return { ...p, trackIds: ids }; }
    return p;
  });
  const liked = input.liked.filter((id) => {
    if (removed.has(id) || id.startsWith('demo:')) { tombstones[`like:${id}`] = now; changed = true; return false; }
    return true;
  });
  const likedAt = { ...input.likedAt };
  for (const id of Object.keys(likedAt)) if (removed.has(id) || id.startsWith('demo:')) { delete likedAt[id]; changed = true; }
  const history = input.history.filter((h) => {
    if (removed.has(h.trackId) || h.trackId.startsWith('demo:')) { changed = true; return false; }
    return true;
  });
  const stats = { ...input.stats };
  for (const id of Object.keys(stats)) if (removed.has(id) || id.startsWith('demo:')) { delete stats[id]; changed = true; }
  return { tracks, playlists: keptPlaylists, liked, likedAt, history, stats, tombstones, changed };
}

