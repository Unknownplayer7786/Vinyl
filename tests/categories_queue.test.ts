import { describe, it, expect } from 'vitest';
import { CATEGORIES, trackCategories, toCategoryId, isChartish, categoryQuery } from '../src/lib/categories';
import { buildCategoryQueue, libraryTracksForChip } from '../src/lib/categoryQueue';
import { buildHourShape, categoryWhen, categoriesOf, scoreGenres } from '../src/lib/timebar';
import { buildTasteProfile } from '../src/lib/taste';
import type { Track, HistoryEntry } from '../src/lib/types';

const T = (id: string, title: string, artist: string, album = ''): Track =>
  ({ id, title, artist, album, duration: 220, source: 'youtube' });

const library: Track[] = [
  T('a1', 'So What', 'Miles Davis', 'Kind of Blue'),
  T('a2', 'Take Five', 'The Dave Brubeck Quartet', 'Time Out'),
  T('a3', 'Blue in Green', 'Bill Evans', 'Kind of Blue'),
  T('r1', 'Bohemian Rhapsody', 'Queen', 'A Night at the Opera'),
  T('r2', 'Smells Like Teen Spirit', 'Nirvana', 'Nevermind'),
  T('h1', 'Lose Yourself', 'Eminem', '8 Mile'),
  T('h2', 'Sicko Mode', 'Travis Scott', 'Astroworld'),
  T('e1', 'One More Time', 'Daft Punk', 'Discovery'),
  T('c1', 'Nuvole Bianche', 'Ludovico Einaudi', 'Una Mattina'),
  T('p1', 'Top 50 Global', 'Various Artists', 'Top 50 Global'),
];

const input = (tracks: Record<string, Track>, history: HistoryEntry[], _now: number) => ({
  tracks, history, liked: [], stats: {}, searchHistory: [],
  settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
} as never);

const tracksMap = Object.fromEntries(library.map((t) => [t.id, t]));

describe('categories', () => {
  it('is the same set the home grid shows, with no duplicates', () => {
    const ids = CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CATEGORIES.length).toBeGreaterThanOrEqual(12);
    for (const c of CATEGORIES) {
      expect(c.label.length).toBeGreaterThan(1);
      expect(c.query.length).toBeGreaterThan(2);
      expect(c.hue).toBeGreaterThanOrEqual(0);
    }
  });

  it('tags a track from its title, artist and album', () => {
    expect(trackCategories(T('x', 'So What', 'Miles Davis', 'Kind of Blue'))).toContain('jazz');
    expect(trackCategories(T('x', 'Smells Like Teen Spirit', 'Nirvana', 'Nevermind'))).toContain('rock');
    expect(trackCategories(T('x', 'Lose Yourself', 'Eminem'))).toContain('hiphop');
    expect(trackCategories(T('x', 'One More Time', 'Daft Punk'))).toContain('electronic');
  });

  it('folds the old 34-genre taxonomy onto the 16 categories', () => {
    expect(toCategoryId('dnb')).toBe('electronic');
    expect(toCategoryId('metal')).toBe('rock');
    expect(toCategoryId('kpop')).toBe('pop');
    expect(toCategoryId('afrobeats')).toBe('party');
    expect(toCategoryId('jazz')).toBe('jazz');
    expect(toCategoryId('not-a-genre')).toBeNull();
  });

  it('recognises charts and playlists, which make better queues than one song', () => {
    expect(isChartish(T('ch1', 'Top 50 Global', 'Various Artists'))).toBe(true);
    expect(isChartish(T('ch2', 'Jazz Classics Essentials', 'X'))).toBe(true);
    expect(isChartish(T('ch3', 'So What', 'Miles Davis'))).toBe(false);
  });

  it('never offers a category it cannot name, and gives every one a query', () => {
    for (const c of CATEGORIES) expect(categoryQuery(c.id)).toBe(c.query);
  });
});

describe('hour shape is built from categories, not from lucky names', () => {
  const now = new Date('2026-12-03T19:30:00').getTime();
  const routine = (): HistoryEntry[] => {
    const out: HistoryEntry[] = [];
    for (let d = 1; d <= 20; d++) {
      for (const [h, id] of [[19, 'a1'], [19, 'a2'], [19, 'a3'], [8, 'r1'], [8, 'r2'], [13, 'h1'], [23, 'e1']] as const) {
        const at = new Date(now); at.setDate(at.getDate() - d); at.setHours(h, 20, 0, 0);
        out.push({ trackId: id, at: at.getTime(), seconds: 200 });
      }
    }
    return out;
  };

  it('places jazz in the evening and rock in the early hours', () => {
    const history = routine();
    const shape = buildHourShape(history, tracksMap, now);
    const jazz = shape.byGenre.get('jazz')!;
    const rock = shape.byGenre.get('rock')!;
    const peak = (arr: number[]) => arr.indexOf(Math.max(...arr));
    expect(peak(jazz)).toBeGreaterThanOrEqual(17);
    expect(peak(jazz)).toBeLessThanOrEqual(21);
    expect(peak(rock)).toBeGreaterThanOrEqual(6);
    expect(peak(rock)).toBeLessThanOrEqual(10);
  });

  it('lets an unnamed track borrow the hour it was played in', () => {
    const mystery = T('m1', 'Untitled Sketch 4', 'zzz unknown');
    expect(categoriesOf(mystery)).toEqual([]);
    const history: HistoryEntry[] = [
      ...routine(),
      { trackId: 'm1', at: (() => { const d = new Date(now); d.setDate(d.getDate() - 2); d.setHours(19, 10, 0, 0); return d.getTime(); })(), seconds: 200 },
    ];
    const shape = buildHourShape(history, { ...tracksMap, m1: mystery }, now);
    const jazzAt19 = shape.byGenre.get('jazz')![19];
    const jazzAt3 = shape.byGenre.get('jazz')![3];
    expect(jazzAt19).toBeGreaterThan(jazzAt3);
    expect(shape.plays).toBeGreaterThan(0);
  });

  it('answers "which category, at what time" for every owned category', () => {
    const rows = categoryWhen({ pool: library, history: routine(), now });
    const ids = rows.map((r) => r.id);
    expect(ids).toContain('jazz');
    expect(ids).toContain('rock');
    const jazz = rows.find((r) => r.id === 'jazz')!;
    expect(jazz.depth).toBeGreaterThanOrEqual(3);
    expect(jazz.slots[0]).toBe('evening');
    expect(jazz.peakHour).toBeGreaterThanOrEqual(17);
    const rock = rows.find((r) => r.id === 'rock')!;
    expect(rock.slots[0]).toBe('early');
    // shares are shares, not raw counts
    for (const r of rows) expect(r.share).toBeGreaterThanOrEqual(0), expect(r.share).toBeLessThanOrEqual(1);
  });

  it('gives the late hour jazz, not a generic fallback, for a jazz listener', () => {
    const profile = buildTasteProfile(input(tracksMap, routine(), now), now);
    const r = scoreGenres({
      profile, pool: library, history: routine(),
      now: (() => { const d = new Date(now); d.setHours(19, 30); return d.getTime(); })(),
    });
    expect(r.chips[0].id).toBe('jazz');
    expect(r.chips[0].depth).toBeGreaterThanOrEqual(3);
    expect(r.coldStart).toBe(false);
  });
});

describe('the bar never offers what the listener cannot play', () => {
  const now = new Date('2026-12-03T19:30:00').getTime();
  const jazzOnly = [T('j1', 'So What', 'Miles Davis', 'Kind of Blue'), T('j2', 'Take Five', 'The Dave Brubeck Quartet', 'Time Out')];
  const jmap = Object.fromEntries(jazzOnly.map((t) => [t.id, t]));
  const routine: HistoryEntry[] = [];
  for (let d = 1; d <= 30; d++) {
    for (const id of ['j1', 'j2']) {
      const at = new Date(now); at.setDate(at.getDate() - d); at.setHours(19, 20, 0, 0);
      routine.push({ trackId: id, at: at.getTime(), seconds: 215 });
    }
  }

  it('for a jazz-only library at 7pm, jazz is the first chip and owns the depth', () => {
    const profile = buildTasteProfile(input(jmap, routine, now), now);
    const r = scoreGenres({ profile, pool: jazzOnly, history: routine, now: new Date('2026-12-03T19:30:00').getTime() });
    expect(r.chips[0].id).toBe('jazz');
    expect(r.chips[0].depth).toBe(2);
    // and the rest of the row exists (a one-chip bar is not a choice)
    expect(r.chips.length).toBeGreaterThanOrEqual(3);
  });

  it('fills the row with unowned categories but never lets them outrank an owned one', () => {
    const profile = buildTasteProfile(input(jmap, routine, now), now);
    const r = scoreGenres({ profile, pool: jazzOnly, history: routine, now: new Date('2026-12-03T19:30:00').getTime() });
    const firstUnowned = r.chips.findIndex((c) => c.depth === 0);
    const lastOwned = r.chips.reduce((acc, c, i) => (c.depth > 0 ? i : acc), -1);
    if (firstUnowned >= 0) expect(firstUnowned).toBeGreaterThan(lastOwned);
  });

  it('offers nothing unowned at all once three owned categories exist', () => {
    const profile = buildTasteProfile(input(tracksMap, routine, now), now);
    const r = scoreGenres({ profile, pool: library, history: routine, now: new Date('2026-12-03T19:30:00').getTime() });
    expect(r.chips.every((c) => c.depth > 0)).toBe(true);
  });
});

describe('a chip is a queue, not a song', () => {
  const now = Date.now();
  const profile = buildTasteProfile(input(tracksMap, [], now), now);
  const chip = { id: 'jazz', label: 'Jazz', seeds: ['jazz'] };

  it('ranks the library by taste so the queue opens with their pick', () => {
    const tracks = libraryTracksForChip({ chip, pool: library, profile });
    expect(tracks.length).toBe(3);
    // every returned track really is jazz
    for (const t of tracks) expect(categoriesOf(t)).toContain('jazz');
  });

  it('tops an owned-but-thin category up from search, without duplicates', async () => {
    const seen: string[] = [];
    const searchFn = async (q: string) => {
      seen.push(q);
      return [
        T('s1', 'Autumn Leaves', 'Bill Evans'),
        T('s2', 'Autumn Leaves', 'Bill Evans'),      // exact duplicate
        T('s3', 'Autumn Leaves (Remastered)', 'Bill Evans'), // same song, other title
        T('s4', 'Kind of Blue', 'Miles Davis'),
        T('s5', 'Milestones', 'Miles Davis'),
        T('s6', 'Moanin', 'Art Blakey'),
      ];
    };
    const built = await buildCategoryQueue({ chip, pool: library, profile, searchFn, target: 8 });
    expect(seen.length).toBeGreaterThan(0);
    expect(built.fromSearch).toBeGreaterThan(0);
    expect(built.tracks.length).toBeLessThanOrEqual(8);
    // no duplicate ids and no duplicate (artist, title) pairs
    const ids = built.tracks.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const songs = built.tracks.map((t) => `${t.artist}|${t.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
    expect(new Set(songs).size).toBe(songs.length);
  });

  it('never returns a single-track "queue" when the library has more', async () => {
    const built = await buildCategoryQueue({
      chip, pool: library, profile,
      searchFn: async () => [],
      target: 10,
    });
    expect(built.tracks.length).toBeGreaterThan(1);
  });

  it('survives search being slow or broken', async () => {
    const built = await buildCategoryQueue({
      chip, pool: library, profile,
      searchFn: () => new Promise((resolve) => setTimeout(() => resolve([T('slow', 'Late', 'Someone')]), 5000)),
      searchTimeoutMs: 400,
      target: 8,
    });
    // falls back to the library rather than throwing or hanging
    expect(built.tracks.length).toBeGreaterThan(0);
    expect(built.tracks.every((t) => t.id !== 'slow')).toBe(true);
  });

  it('caps one artist so a chart cannot flood the queue', async () => {
    const sameArtist = Array.from({ length: 12 }, (_, i) => T(`f${i}`, `Song ${i}`, 'Prolific'));
    const built = await buildCategoryQueue({
      chip, pool: library, profile,
      searchFn: async () => sameArtist,
      target: 12,
    });
    const count = built.tracks.filter((t) => t.artist === 'Prolific').length;
    expect(count).toBeLessThanOrEqual(3);
  });

  it('never includes a local file that is not on this device', async () => {
    const missing = T('idb:gone', 'Old Local Jazz', 'Me');
    const built = await buildCategoryQueue({
      chip, pool: [...library, missing], profile, searchFn: async () => [], target: 10,
    });
    expect(built.tracks.some((t) => t.id === 'idb:gone')).toBe(false);
  });
});
