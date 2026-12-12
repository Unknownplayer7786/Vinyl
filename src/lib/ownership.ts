/* ------------------------------------------------------------------------- */
/* Ownership — which tracks are actually the listener's.                       */
/*                                                                            */
/* `lib.tracks` is a merged store: the listener's own music AND the catalogue */
/* cache the home feed merged in so its rails can play. Counting the cache as */
/* "yours" is how a brand-new listener gets told "9 of yours" about tracks    */
/* they never chose — the generic-feeling bug, one level down.                */
/*                                                                            */
/* One definition, used by the Library page, the time-of-day bar, the mood    */
/* grid, and the category queues: a track is YOURS if you played it (past     */
/* the skip threshold), liked it, saved it to a playlist, downloaded it, or   */
/* it came from your own files.                                               */
/* ------------------------------------------------------------------------- */
import type { HistoryEntry, Track } from './types';

export interface EngagementSource {
  liked: string[];
  history: HistoryEntry[];
  playlists: { trackIds: string[] }[];
  /** The merged store — consulted only for offline/local flags. */
  tracks?: Record<string, Track>;
}

/** Ids this listener genuinely touched: played ≥2s without skipping, liked,
 *  saved into an own playlist, downloaded for offline, or imported from
 *  local files. Catalogue cache entries fail every test. */
export function engagedTrackIds(src: EngagementSource): Set<string> {
  const ids = new Set<string>();
  for (const id of src.liked) ids.add(id);
  for (const h of src.history) {
    if (!h.skipped && (h.seconds || 0) >= 2) ids.add(h.trackId);
  }
  for (const p of src.playlists) for (const id of p.trackIds) ids.add(id);
  if (src.tracks) {
    for (const t of Object.values(src.tracks)) {
      if (t && (t.offline || t.source === 'local')) ids.add(t.id);
    }
  }
  return ids;
}
