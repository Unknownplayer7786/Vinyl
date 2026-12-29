import type { Track } from './types';
import { songFamilyKey } from './songFamily';

/**
 * Smart Shuffle — Spotify's playlist algorithm, rebuilt client-side
 * (tear-apart in docs/ALGORITHM_PLAYLISTS.md).
 *
 * Spotify's rule: for playlists with **more than 15 tracks**, shuffling
 * inserts **one personalisation pick for every three playlist tracks** —
 * recommendations drawn from the listener's taste space, interleaved into
 * the set so discovery happens inside the vibe instead of after it.
 *
 * Vinyl's adaptation: the picks are chosen here as a pure function (taste
 * score of library tracks that are NOT already in the playlist), and the
 * controller APPENDS them behind the playlist — the existing shuffle order
 * then scatters them through the session (1-in-3 cadence preserved by
 * count), while the queue protocol (prioritised/FIFO/append-behind) never
 * changes. Deterministic for a given input: ties break on a stable hash.
 */

/** Spotify's activation threshold: playlists with ≤15 tracks stay pure. */
export const SMART_SHUFFLE_MIN_TRACKS = 16;

/** One pick per three playlist tracks, capped so a long set can't flood. */
export function smartShuffleWant(playlistLength: number): number {
  if (playlistLength < SMART_SHUFFLE_MIN_TRACKS) return 0;
  return Math.min(12, Math.floor(playlistLength / 3));
}

function hash(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}

export interface SmartShuffleOpts {
  /** taste scorer in [0,∞) — 0 means "no signal" and never gets picked */
  taste: (t: Track) => number;
  hideExplicit?: boolean;
}

/**
 * The personalisation picks for a shuffled playlist: highest taste score
 * among library tracks outside the playlist, with artist diversity (never
 * 3 of the same artist among the picks) and an explicit hard-gate.
 */
export function smartShufflePicks(playlist: Track[], pool: Track[], opts: SmartShuffleOpts): Track[] {
  const want = smartShuffleWant(playlist.length);
  if (want <= 0) return [];
  const inPlaylist = new Set(playlist.map((t) => t.id));
  // A pick may never be another recording of a song already in the playlist
  // (no covers/karaoke of the playlist's own tracks — songFamily.ts).
  const playlistFamilies = new Set(playlist.map((t) => songFamilyKey(t)));
  const scored: { t: Track; s: number }[] = [];
  for (const t of pool) {
    if (inPlaylist.has(t.id)) continue;
    if (opts.hideExplicit && t.explicit) continue;
    if (playlistFamilies.has(songFamilyKey(t))) continue;
    const s = opts.taste(t);
    if (s > 0) scored.push({ t, s });
  }
  scored.sort((a, b) => b.s - a.s || hash(a.t.id) - hash(b.t.id));

  const out: Track[] = [];
  const artistRun = new Map<string, number>();
  const pickFamilies = new Set<string>();
  for (const { t } of scored) {
    if (out.length >= want) break;
    const run = artistRun.get(t.artist || '') || 0;
    if (run >= 2) continue; // artist diversity among the picks
    const family = songFamilyKey(t);
    if (pickFamilies.has(family)) continue; // one recording per composition
    out.push(t);
    artistRun.set(t.artist || '', run + 1);
    pickFamilies.add(family);
  }
  return out;
}
