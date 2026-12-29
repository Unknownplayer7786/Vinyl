/* ------------------------------------------------------------------------- */
/* Playing a category — one flow, shared by the time-of-day bar and the        */
/* Moods & genres grid, so the two can never drift apart.                      */
/*                                                                            */
/* The contract (learned from the "it feels generic" bug):                    */
/*   1. Playback starts from the listener's own library IMMEDIATELY — a tap   */
/*      never waits on the network.                                           */
/*   2. The library part is ranked by taste, lifted by hour-fit, so the       */
/*      queue opens with the song they would have picked *at this time*.      */
/*   3. A bounded search top-up streams in behind the music and appends; a    */
/*      slow network just means a shorter queue, never a stalled tap.         */
/*   4. A category the listener owns nothing in leads somewhere (search),     */
/*      it does not pretend to play.                                          */
/*                                                                            */
/* Everything side-effectful (player, router, toasts) is injected so the flow */
/* itself is unit-testable without a DOM or an audio stack.                   */
/* ------------------------------------------------------------------------- */
import type { Track } from './types';
import type { HistoryEntry } from './types';
import type { TasteProfile } from './taste';
import type { CategoryChipLike } from './categories';
import { buildCategoryQueue, libraryTracksForChip } from './categoryQueue';
import { chipQuery, hourShapeCached, type HourShape } from './timebar';
import { songFamilyKey } from './songFamily';

export interface PlayCategoryDeps {
  playTracks: (tracks: Track[]) => void;
  addToQueue: (tracks: Track[]) => void;
  openSearch: (query: string) => void;
  toast: (msg: string, kind: 'success' | 'info', action?: { label: string; onClick: () => void }) => void;
}

export interface PlayCategoryOpts {
  chip: CategoryChipLike & { depth?: number };
  pool: Track[];
  profile: TasteProfile;
  history: HistoryEntry[];
  hideExplicit?: boolean;
  shuffle?: boolean;
  /** Hour the click happened in (defaults to now) — drives the hour-fit
   *  ranking of the library part. */
  hour?: number;
  /** Called once playback actually starts — the bar records its reaction here. */
  onPlayed?: (shuffle: boolean) => void;
  /** When given, only engaged tracks count as "yours" (see ownership.ts). */
  engaged?: Set<string>;
  /** Additional categories a mood is built from, after `chip.id`. A mood is a
   *  feeling spread across categories ("Workout" = workout + electronic +
   *  hiphop), so its queue draws from all of them. */
  extraCategories?: string[];
  /** Injectable for tests: the hour shape and the network. */
  shape?: HourShape;
  searchFn?: (q: string) => Promise<Track[]>;
}

/** Fisher-Yates, but keep the strongest opening track first so a shuffle still
 *  starts with something that fits. */
export function shuffleList<T>(tracks: T[]): T[] {
  const rest = tracks.slice(1);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...tracks.slice(0, 1), ...rest];
}

/**
 * Play a category as a queue. Returns 'played' | 'searched' | 'empty' so the
 * caller can decide what to show (the bar marks itself busy; the grid does
 * nothing — the toast says enough).
 */
export async function playCategory(opts: PlayCategoryOpts, deps: PlayCategoryDeps): Promise<'played' | 'searched' | 'empty'> {
  const { chip, pool, profile, hideExplicit, shuffle = false } = opts;
  const hour = opts.hour ?? new Date().getHours();
  const shape = opts.shape ?? (opts.history.length
    ? hourShapeCached(opts.history, Object.fromEntries(pool.map((t) => [t.id, t])), Date.now())
    : undefined);
  const recentIds = new Set((opts.history || []).slice(0, 40).map((h) => h.trackId));

  const owned = libraryTracksForChip({
    chip, pool, profile, hideExplicit, recentIds,
    shape, hour, engaged: opts.engaged, extraCategories: opts.extraCategories,
  });

  if (!owned.length) {
    // Nothing owned: the category can only lead somewhere. Try a bounded
    // search queue; if even that finds nothing, open the search page so the
    // tap is never a dead end.
    const built = await buildCategoryQueue({
      chip, pool, profile, hideExplicit, recentIds,
      searchFn: opts.searchFn, shape, hour, engaged: opts.engaged,
      extraCategories: opts.extraCategories,
    });
    if (!built.tracks.length) {
      deps.openSearch(chipQuery(chip.id));
      return 'searched';
    }
    opts.onPlayed?.(shuffle);
    deps.playTracks(shuffle ? shuffleList(built.tracks) : built.tracks);
    return 'played';
  }

  opts.onPlayed?.(shuffle);
  const opening = shuffle ? shuffleList(owned) : owned;
  deps.playTracks(opening);
  deps.toast(`${chip.label} · ${opening.length} of your tracks`, 'success', {
    label: 'Shuffle',
    onClick: () => deps.playTracks(shuffleList(opening)),
  });

  // Top up behind the music (bounded, so a slow network just means a shorter
  // queue rather than a broken one).
  void (async () => {
    const more = await buildCategoryQueue({
      chip: { ...chip, seeds: chip.seeds },
      extraCategories: opts.extraCategories,
      pool: owned,                       // library part already queued
      profile,
      hideExplicit,
      recentIds,
      target: 15,
      searchFn: opts.searchFn,
      shape, hour,
    });
    const openingFamilies = new Set(opening.map(songFamilyKey));
    const fresh = more.tracks.filter((t) =>
      !opening.some((o) => o.id === t.id) && !openingFamilies.has(songFamilyKey(t)));
    if (fresh.length) {
      deps.addToQueue(shuffle ? shuffleList(fresh) : fresh);
      deps.toast(`+${fresh.length} more ${chip.label}`, 'info');
    }
  })();

  return 'played';
}
