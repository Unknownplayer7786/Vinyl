import { describe, it, expect } from 'vitest';
import { CATEGORIES } from '../src/lib/categories';
import { buildHourShape, moodOrder, trackHourFit } from '../src/lib/timebar';
import { libraryTracksForChip } from '../src/lib/categoryQueue';
import { playCategory, type PlayCategoryDeps } from '../src/lib/playCategory';
import { engagedTrackIds } from '../src/lib/ownership';
import { buildTasteProfile } from '../src/lib/taste';
import type { Track, HistoryEntry } from '../src/lib/types';

const T = (id: string, title: string, artist: string, album = ''): Track =>
  ({ id, title, artist, album, duration: 220, source: 'youtube' });

const H = (trackId: string, hour: number, daysAgo = 2): HistoryEntry => ({
  trackId, at: Date.now() - daysAgo * 86400000 - (new Date().getHours() - hour) * 3600000,
  seconds: 200,
});

const profileOf = (tracks: Record<string, Track>, history: HistoryEntry[]) => buildTasteProfile({
  tracks, history, liked: [], stats: {}, searchHistory: [],
  settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
} as never);

describe('per-track hour shape', () => {
  // Two chill tracks: one is a morning habit, one is a midnight habit.
  const tracks = {
    m: T('m', 'Morning Lo-fi Coffee', 'Nujabes', 'Lo-fi Beats'),
    n: T('n', 'Midnight Lo-fi Rain', 'Jinsang', 'Lo-fi Beats'),
  };
  const history = [
    ...Array.from({ length: 8 }, () => H('m', 8)),
    ...Array.from({ length: 8 }, () => H('n', 23)),
  ];
  const shape = buildHourShape(history, tracks);

  it('learns WHEN each song is played, not just which genre', () => {
    expect(trackHourFit(shape, 'm', 8)).toBeGreaterThan(0.9);
    expect(trackHourFit(shape, 'm', 23)).toBeLessThan(0.3);
    expect(trackHourFit(shape, 'n', 23)).toBeGreaterThan(0.9);
    expect(trackHourFit(shape, 'n', 8)).toBeLessThan(0.3);
  });

  it('a song never played has no hour fit, and smoothing keeps neighbours alive', () => {
    expect(trackHourFit(shape, 'never-played', 12)).toBe(0);
    // 22:00 is next to the 23:00 peak — smoothed, it should still count.
    expect(trackHourFit(shape, 'n', 22)).toBeGreaterThan(0.3);
  });
});

describe('hour-aware queue ranking', () => {
  const morning = T('m', 'Morning Lo-fi Coffee', 'Nujabes', 'Lo-fi Beats');
  const midnight = T('n', 'Midnight Lo-fi Rain', 'Jinsang', 'Lo-fi Beats');
  const pool = [morning, midnight];
  const tracksMap = { m: morning, n: midnight };
  // Equal play counts (so taste is ~even), but each belongs to its own hour.
  const history = [
    ...Array.from({ length: 8 }, () => H('m', 8)),
    ...Array.from({ length: 8 }, () => H('n', 23)),
  ];
  const shape = buildHourShape(history, tracksMap);
  const profile = profileOf(tracksMap, history);
  const chip = { id: 'lofi', label: 'Lo-fi', seeds: [] };

  it('the same category opens with a different song at a different hour', () => {
    const atMorning = libraryTracksForChip({ chip, pool, profile, shape, hour: 8 });
    const atNight = libraryTracksForChip({ chip, pool, profile, shape, hour: 23 });
    expect(atMorning.map((t) => t.id)).toContain('m');
    expect(atNight.map((t) => t.id)).toContain('n');
    expect(atMorning[0].id).toBe('m');
    expect(atNight[0].id).toBe('n');
  });

  it('without a shape the order is pure taste (no crash on empty history)', () => {
    const noShape = libraryTracksForChip({ chip, pool, profile });
    expect(noShape.length).toBe(2);
  });
});

describe('mood grid order', () => {
  const lofi = Array.from({ length: 6 }, (_, i) => T(`l${i}`, `Lo-fi beat ${i}`, 'Nujabes', 'Lo-fi Beats'));
  const techno = Array.from({ length: 4 }, (_, i) => T(`t${i}`, `Techno ${i}`, 'Disclosure', 'Electronic Dance'));
  const pool = [...lofi, ...techno];
  const history = [
    ...lofi.flatMap((t) => Array.from({ length: 4 }, () => H(t.id, 9))),
    ...techno.flatMap((t) => Array.from({ length: 4 }, () => H(t.id, 23))),
  ];

  it('leads with what this listener plays at THIS hour', () => {
    const morning = moodOrder({ pool, history, hour: 9 });
    const night = moodOrder({ pool, history, hour: 23 });
    expect(morning[0].id).toBe('lofi');
    expect(night[0].id).toBe('electronic');
  });

  it('owned categories always outrank unowned, and all 16 are present', () => {
    const rows = moodOrder({ pool, history, hour: 9 });
    expect(rows.length).toBe(CATEGORIES.length);
    const firstUnowned = rows.findIndex((r) => !r.owned);
    const lastOwned = rows.reduce((a, r, i) => (r.owned ? i : a), -1);
    expect(firstUnowned).toBeGreaterThan(lastOwned);
    expect(rows.find((r) => r.id === 'lofi')?.depth).toBe(6);
    expect(rows.find((r) => r.id === 'lofi')?.peakHour).toBe(9);
  });

  it('an empty library keeps the curated order and marks nothing owned', () => {
    const rows = moodOrder({ pool: [], history: [], hour: 9 });
    expect(rows.every((r) => !r.owned && r.nowFit === 0)).toBe(true);
    expect(rows[0].id).toBe(CATEGORIES[0].id);
  });
});

describe('ownership (the catalogue cache is not yours)', () => {
  const mine = T('m1', 'My Lo-fi', 'Nujabes', 'Lo-fi Beats');
  const cached = T('c9', 'Chart Lo-fi Cache', 'Some Chart Act', 'Lo-fi Beats');
  const tracks = { m1: mine, c9: cached };

  it('played, liked, playlist-saved, offline and local tracks count; cached charts do not', () => {
    const ids = engagedTrackIds({
      liked: ['l1'],
      history: [
        { trackId: 'h1', at: Date.now(), seconds: 180 },          // a real play
        { trackId: 'h2', at: Date.now(), seconds: 1, skipped: true }, // a skip is not
      ],
      playlists: [{ trackIds: ['p1'] }],
      tracks: {
        o1: T('o1', 'x', 'y'),                                  // downloaded
        f1: { ...T('f1', 'x', 'y'), source: 'local' },          // own file
      },
    });
    expect(ids.has('l1') && ids.has('h1') && ids.has('p1')).toBe(true);
    expect(ids.has('h2')).toBe(false);
    // offline/local flags count via the store
    const withStore = engagedTrackIds({
      liked: [], history: [], playlists: [],
      tracks: { o1: { ...T('o1', 'x', 'y'), offline: true }, f1: { ...T('f1', 'x', 'y'), source: 'local' } },
    });
    expect(withStore.has('o1') && withStore.has('f1')).toBe(true);
  });

  it('moodOrder ignores catalogue cache when engagement is provided', () => {
    const pool = [mine, cached];
    const engaged = new Set(['m1']);
    const rows = moodOrder({ pool, history: [], hour: 10, engaged });
    const lofi = rows.find((r) => r.id === 'lofi')!;
    expect(lofi.depth).toBe(1);                 // only the engaged one
    // without the filter the cache would have counted too
    const unfiltered = moodOrder({ pool, history: [], hour: 10 });
    expect(unfiltered.find((r) => r.id === 'lofi')!.depth).toBe(2);
  });

  it('the queue never opens with a cached chart track the listener never chose', async () => {
    const profile = profileOf(tracks, []);
    const deps = { playTracks: () => {}, addToQueue: () => {}, openSearch: () => {}, toast: () => {} };
    let first: Track[] = [];
    await playCategory({
      chip: { id: 'lofi', label: 'Lo-fi', seeds: [], depth: 1 },
      pool: [cached, mine], profile, history: [], engaged: new Set(['m1']),
      searchFn: async () => [], hour: 10,
    }, { ...deps, playTracks: (t) => { if (!first.length) first = t; } });
    expect(first.map((t) => t.id)).toEqual(['m1']);
  });
});

describe('playCategory flow', () => {
  const mkDeps = (): PlayCategoryDeps & { calls: Record<string, unknown[][]> } => {
    const calls: Record<string, unknown[][]> = { playTracks: [], addToQueue: [], openSearch: [], toast: [] };
    return {
      calls,
      playTracks: (t) => { calls.playTracks.push([t]); },
      addToQueue: (t) => { calls.addToQueue.push([t]); },
      openSearch: (q) => { calls.openSearch.push([q]); },
      toast: (m, k, a) => { calls.toast.push([m, k, a]); },
    };
  };
  const chill = [
    T('c1', 'Chillhop Essentials 2024', 'Various Artists', 'Chillhop'),
    T('c2', 'Sunset Chill', 'Tycho', 'Chill'),
    T('c3', 'Evening Wind Down', 'Nujabes', 'Chill Beats'),
  ];
  const tracksMap = Object.fromEntries(chill.map((t) => [t.id, t]));
  const profile = profileOf(tracksMap, chill.map((t) => H(t.id, 20)));

  it('an owned category starts playing INSTANTLY — a hanging search cannot stall the tap', async () => {
    const deps = mkDeps();
    const never = () => new Promise<Track[]>(() => { /* hangs forever */ });
    const result = await playCategory({
      chip: { id: 'chill', label: 'Chill', seeds: ['chill beats'], depth: 3 },
      pool: chill, profile, history: [], searchFn: never, hour: 20,
    }, deps);
    expect(result).toBe('played');
    expect(deps.calls.playTracks.length).toBe(1);
    expect((deps.calls.playTracks[0][0] as Track[]).length).toBe(3);
    // The top-up was fired but its result is not awaited by the tap.
    expect(deps.calls.openSearch.length).toBe(0);
  });

  it('the top-up appends behind the music instead of blocking it', async () => {
    const deps = mkDeps();
    const extra = [T('x1', 'Extra Chill One', 'Boards of Canada', 'Chill'), T('x2', 'Extra Chill Two', 'Bonobo', 'Chill')];
    let resolveSearch: (t: Track[]) => void = () => {};
    const gate = new Promise<Track[]>((r) => { resolveSearch = r; });
    const played = playCategory({
      chip: { id: 'chill', label: 'Chill', seeds: ['chill'], depth: 3 },
      pool: chill, profile, history: [], searchFn: () => gate, hour: 20,
    }, deps);
    expect(deps.calls.playTracks.length).toBe(1);   // music started already
    expect(deps.calls.addToQueue.length).toBe(0);    // top-up still pending
    resolveSearch(extra);
    await played;
    await new Promise((r) => setTimeout(r, 20));
    expect(deps.calls.addToQueue.length).toBe(1);
    const appended = deps.calls.addToQueue[0][0] as Track[];
    expect(appended.every((t) => !chill.some((c) => c.id === t.id))).toBe(true);
  });

  it('an unowned category plays from search; a failed search leads to the search page', async () => {
    const deps = mkDeps();
    const found = [T('s1', 'Sleepy Jazz', 'Some Artist', 'Jazz'), T('s2', 'Night Jazz', 'Other Artist', 'Jazz')];
    const played = await playCategory({
      chip: { id: 'jazz', label: 'Jazz', seeds: ['jazz essentials'], depth: 0 },
      pool: chill, profile, history: [], searchFn: async () => found, hour: 22,
    }, deps);
    expect(played).toBe('played');
    expect((deps.calls.playTracks[0][0] as Track[])[0].id).toBe('s1');

    const deps2 = mkDeps();
    const missed = await playCategory({
      chip: { id: 'jazz', label: 'Jazz', seeds: ['jazz essentials'], depth: 0 },
      pool: chill, profile, history: [], searchFn: async () => [], hour: 22,
    }, deps2);
    expect(missed).toBe('searched');
    expect(deps2.calls.openSearch.length).toBe(1);
    expect(deps2.calls.playTracks.length).toBe(0);
  });

  it('taking a tile fires onPlayed once (the bar records its reaction there)', async () => {
    const deps = mkDeps();
    let reactions = 0;
    await playCategory({
      chip: { id: 'chill', label: 'Chill', seeds: [], depth: 3 },
      pool: chill, profile, history: [], searchFn: async () => [], hour: 20,
      onPlayed: () => { reactions++; },
    }, deps);
    expect(reactions).toBe(1);
  });
});
