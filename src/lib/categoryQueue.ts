/* ------------------------------------------------------------------------- */
/* Category queues — turning one chip into a real playlist.                   */
/*                                                                           */
/* The bar used to play "every library track whose title guessed this genre", */
/* which for a normal library is one or two songs, then it fell back to a     */
/* public stream that has nothing to do with the listener. That is why it     */
/* felt generic. A chip has to produce a *queue*:                             */
/*                                                                            */
/*   1. the listener's own tracks in that category, ranked by their taste     */
/*      (so it starts with the song they would have picked);                  */
/*   2. topped up from search using chart/album seeds built from their own    */
/*      tracks, de-duplicated by artist so one chart cannot flood it;         */
/*   3. anything already in the queue is skipped, never repeated.             */
/*                                                                            */
/* All of it runs on click, never in render, and the search work is bounded to  */
/* two requests with a hard timeout — a slow network degrades to "library     */
/* only" instead of a spinner.                                                */
/* ------------------------------------------------------------------------- */
import type { Track } from './types';
import { search } from './api';
import { scoreTrackForTaste, type TasteProfile } from './taste';
import { categoriesOf, trackHourFit, type HourShape } from './timebar';
import { isChartish, type CategoryChipLike } from './categories';
import { familyCap } from './songFamily';

export interface BuildQueueOpts {
  chip: CategoryChipLike;
  pool: Track[];
  profile: TasteProfile;
  hideExplicit?: boolean;
  /** Skip anything already played recently — passed by the caller. */
  recentIds?: Set<string>;
  /** Hour-fit ranking for the library part (see libraryTracksForChip). */
  shape?: HourShape;
  hour?: number;
  /** When given, only these ids count as "the listener's own" for the library
   *  part — the merged store also holds the feed's catalogue cache. */
  engaged?: Set<string>;
  /** Additional categories a mood draws from, after chip.id. */
  extraCategories?: string[];
  /** How many tracks the finished queue should hold. */
  target?: number;
  /** Overall budget for the network top-up. */
  searchTimeoutMs?: number;
  /** Injectable for tests. */
  searchFn?: (q: string) => Promise<Track[]>;
}

export interface BuiltQueue {
  tracks: Track[];
  /** Where the queue came from, for the toast / debug. */
  fromLibrary: number;
  fromSearch: number;
  /** Searches that were actually attempted (0 = the library was enough). */
  queries: string[];
}

const DEFAULT_TARGET = 15;

/** Dedupe by track id, then by (artist, normalised title) so the same song from
 *  two sources does not appear twice. */
function dedupe(list: Track[]): Track[] {
  const seenIds = new Set<string>();
  const seenSongs = new Set<string>();
  const out: Track[] = [];
  for (const t of list) {
    if (!t || seenIds.has(t.id)) continue;
    const songKey = `${t.artist.toLowerCase().trim()}|${t.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    if (seenSongs.has(songKey)) continue;
    seenIds.add(t.id);
    seenSongs.add(songKey);
    out.push(t);
  }
  return out;
}

/** Cap how many tracks any single artist contributes, so a chart full of one
 *  artist does not turn the queue into an album. */
function capPerArtist(list: Track[], cap: number): Track[] {
  const counts = new Map<string, number>();
  const out: Track[] = [];
  for (const t of list) {
    const a = t.artist.toLowerCase().trim();
    const n = counts.get(a) || 0;
    if (n >= cap) continue;
    counts.set(a, n + 1);
    out.push(t);
  }
  return out;
}

/** Strength of a track's claim to a category: 1 = it names it, 0 = no.
 *  Exported because the mood engine and the tests need the same rule the
 *  queue uses — one definition, or the tile says one thing and the queue
 *  plays another. */
export function categoryWeight(t: Track, chipId: string): number {
  return categoriesOf(t).includes(chipId) ? 1 : 0;
}

export function libraryTracksForChip(opts: {
  chip: CategoryChipLike;
  pool: Track[];
  profile: TasteProfile;
  hideExplicit?: boolean;
  recentIds?: Set<string>;
  /** When given, only engaged tracks can open the queue (see ownership.ts). */
  engaged?: Set<string>;
  /** When given, songs the listener actually plays at this hour lead the
   *  queue — "Chill" at midnight should not open with the Chill track they
   *  only ever hear at lunch. */
  shape?: HourShape;
  hour?: number;
  /** Additional categories a *mood* is built from (see playCategory). */
  extraCategories?: string[];
}): Track[] {
  const { chip, pool, profile, hideExplicit, recentIds, shape, hour, engaged } = opts;
  const wanted = [chip.id, ...(opts.extraCategories || [])];
  const inCategory = pool.filter((t) => (
    t && !t.id.startsWith('idb:')        // a missing local file cannot play
    && !(hideExplicit && t.explicit)
    && (!engaged || engaged.has(t.id))   // catalogue cache is not ownership
    && wanted.some((id) => categoryWeight(t, id) > 0)
  ));
  // Tracks explicitly named after the category come first; inside each group,
  // rank by the listener's own taste so the queue opens with "their" pick.
  const named = inCategory.filter((t) => !isChartish(t));
  const charts = inCategory.filter(isChartish);
  // Taste decides the base order; the hour can lift a track up to +60%, enough
  // to overtake a close rival but never to resurrect something the listener
  // does not like at all.
  const timeFit = (t: Track) => (shape && hour != null ? trackHourFit(shape, t.id, hour) : 0);
  const rank = (list: Track[]) => list
    .map((t) => ({ t, s: scoreTrackForTaste(t, profile, { hideExplicit, recentIds }) * (1 + 0.6 * timeFit(t)) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.t);
  // ONE recording per composition: a library holding eleven "Blinding Lights"
  // variants must not open a mood with all eleven (songFamily.ts).
  return familyCap([...rank(named), ...rank(charts)]);
}

export async function buildCategoryQueue(opts: BuildQueueOpts): Promise<BuiltQueue> {
  const target = opts.target ?? DEFAULT_TARGET;
  const timeout = opts.searchTimeoutMs ?? 4500;
  const searchFn = opts.searchFn || (async (q: string) => {
    const res = await search(q, 'songs');
    return res.map((r) => r.track).filter(Boolean) as Track[];
  });

  const lib = libraryTracksForChip(opts);
  let queue = capPerArtist(dedupe(lib), 3);
  const queries: string[] = [];
  let fromSearch = 0;

  // The library alone rarely fills a queue; top it up from the chip's seeds.
  if (queue.length < target && opts.chip.seeds.length) {
    const seeds = [...opts.chip.seeds].slice(0, 3);
    const budget = Math.max(1200, Math.floor(timeout / Math.max(1, seeds.length)));
    const results = await Promise.all(seeds.map(async (q) => {
      queries.push(q);
      try {
        const tracks = await Promise.race([
          searchFn(q),
          new Promise<Track[]>((resolve) => setTimeout(() => resolve([]), budget)),
        ]);
        return { q, tracks };
      } catch {
        return { q, tracks: [] as Track[] };
      }
    }));
    const gathered: Track[] = [];
    for (const r of results) {
      for (const t of r.tracks) {
        if (opts.hideExplicit && t.explicit) continue;
        if (opts.recentIds?.has(t.id)) continue;
        gathered.push(t);
      }
    }
    const before = queue.length;
    // Search results are cover/karaoke-heavy (the "eleven Blinding Lights"
    // incident): family-cap merges them against what the library already put
    // in the queue, so a composition never appears twice by any artist.
    queue = capPerArtist(familyCap(dedupe([...queue, ...gathered])), 3);
    fromSearch = Math.max(0, queue.length - before);
  }

  // Never hand back a one-song "queue" if there is any library at all: a single
  // track is exactly what made the bar feel generic.
  if (queue.length < 2) {
    const extra = libraryTracksForChip({ ...opts, chip: opts.chip }).slice(0, target);
    queue = familyCap(dedupe([...queue, ...extra]));
  }

  return { tracks: queue.slice(0, target), fromLibrary: Math.min(lib.length, queue.length), fromSearch, queries };
}
