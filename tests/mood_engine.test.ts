import { describe, it, expect } from 'vitest';
import {
  clockMood, moodOfTrack, sessionMood, hourMood, activityAtHour,
  moodMixes, moodGroups, moodFit, tracksForMood, CATEGORY_MOODS,
} from '../src/lib/moodEngine';
import { CATEGORY_BY_ID } from '../src/lib/categories';
import { categoriesOf } from '../src/lib/timebar';
import { libraryTracksForChip } from '../src/lib/categoryQueue';
import { buildTasteProfile } from '../src/lib/taste';
import type { Track, HistoryEntry } from '../src/lib/types';

const T = (id: string, title: string, artist: string, album = ''): Track =>
  ({ id, title, artist, album, duration: 220, source: 'youtube' });

/** A play that happened `daysAgo` days ago at `hour`:00. */
const H = (trackId: string, hour: number, daysAgo = 2, seconds = 200): HistoryEntry => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 10, 0, 0);
  return { trackId, at: d.getTime(), seconds };
};

/* ---------------------------------------------------------------- library -- */
// A listener whose taste is unambiguous in mood space.

const edm = Array.from({ length: 6 }, (_, i) => T(`e${i}`, `EDM banger ${i}`, 'Calvin Harris', 'Electronic Dance'));
const techno = Array.from({ length: 4 }, (_, i) => T(`t${i}`, `Techno workout ${i}`, 'Charlotte de Witte', 'Techno Gym'));
const lofi = Array.from({ length: 5 }, (_, i) => T(`l${i}`, `Lo-fi study beat ${i}`, 'Nujabes', 'Lo-fi Beats'));
const ambient = Array.from({ length: 3 }, (_, i) => T(`a${i}`, `Ambient focus ${i}`, 'Max Richter', 'Ambient Study'));
const jazz = Array.from({ length: 4 }, (_, i) => T(`j${i}`, `Jazz standards ${i}`, 'Miles Davis', 'Kind of Blue'));

const library = [...edm, ...techno, ...lofi, ...ambient, ...jazz];
const tracks: Record<string, Track> = Object.fromEntries(library.map((t) => [t.id, t]));
const owned = new Map<string, Track[]>();
for (const t of library) {
  for (const id of categoriesOf(t)) {
    const list = owned.get(id);
    if (list) list.push(t); else owned.set(id, [t]);
  }
}

/* ---------------------------------------------------------------- tests ---- */

describe('mood space', () => {
  it('places every category on a 0..1 intensity/valence map', () => {
    expect(CATEGORY_MOODS.length).toBeGreaterThanOrEqual(16);
    for (const m of CATEGORY_MOODS) {
      expect(m.intensity).toBeGreaterThanOrEqual(0);
      expect(m.intensity).toBeLessThanOrEqual(1);
      expect(m.valence).toBeGreaterThanOrEqual(0);
      expect(m.valence).toBeLessThanOrEqual(1);
      expect(m.word.length).toBeGreaterThan(2);
    }
    // the map is ordered the way people would order it
    expect(CATEGORY_BY_ID.get('sleep')!.intensity).toBeLessThan(CATEGORY_BY_ID.get('lofi')!.intensity);
    expect(CATEGORY_BY_ID.get('lofi')!.intensity).toBeLessThan(CATEGORY_BY_ID.get('pop')!.intensity);
    expect(CATEGORY_BY_ID.get('pop')!.intensity).toBeLessThan(CATEGORY_BY_ID.get('electronic')!.intensity);
  });

  it('reads a track mood from its categories, not its title', () => {
    const m = moodOfTrack(T('x', 'Some Untitled Thing', 'Calvin Harris', 'Electronic Dance'))!;
    expect(m.intensity).toBeGreaterThan(0.7);
    expect(moodOfTrack(T('y', 'Warm Keys', 'Miles Davis', 'Kind of Blue'))!.intensity).toBeLessThan(0.55);
    expect(moodOfTrack(T('z', 'Unknown Artist', 'nobody at all'))).toBeNull();
  });

  it('has an honest clock prior: evenings are high energy, 3am is not', () => {
    expect(clockMood(19).intensity).toBeGreaterThan(clockMood(3).intensity + 0.5);
    expect(clockMood(3).intensity).toBeLessThan(0.2);
    expect(clockMood(19).valence).toBeGreaterThan(clockMood(4).valence);
  });

  it('mood fit rewards the matching category and punishes the opposite', () => {
    const evening = clockMood(19);
    expect(moodFit(CATEGORY_BY_ID.get('electronic')!, evening))
      .toBeGreaterThan(moodFit(CATEGORY_BY_ID.get('sleep')!, evening));
  });
});

describe('the listener who works out in the evening and focuses at night', () => {
  // Exactly the shape the user described:
  //   evenings  → EDM / workout / techno
  //   late night → lo-fi / ambient focus
  const history: HistoryEntry[] = [];
  for (let d = 1; d <= 28; d++) {
    for (const t of [...edm.slice(0, 3), ...techno.slice(0, 2)]) history.push(H(t.id, 19, d));
    for (const t of [...lofi.slice(0, 2), ...ambient.slice(0, 2)]) history.push(H(t.id, 23, d));
  }

  it('says the evening is a high-intensity mood and the night is a low one', () => {
    const evening = hourMood({ history, tracks, hour: 19 });
    const night = hourMood({ history, tracks, hour: 23 });
    expect(evening.learned).toBeGreaterThan(0.6);
    expect(evening.source).toBe('listening');
    expect(evening.target.intensity).toBeGreaterThan(0.7);
    expect(night.target.intensity).toBeLessThan(0.4);
    expect(evening.target.intensity - night.target.intensity).toBeGreaterThan(0.3);
  });

  it('offers a WORKOUT / EDM mix in the evening — the user’s own example', () => {
    const { tiles } = moodGroups({ history, tracks, owned, hour: 19 });
    const top = tiles[0];
    expect(top.parts.some((p) => ['workout', 'electronic', 'hiphop'].includes(p))).toBe(true);
    expect(top.fit).toBeGreaterThan(0.6);
    // and the label names the mood, not just a genre
    expect(/Workout|Party|Loud|Feel-good/.test(top.label)).toBe(true);
    expect(top.label.toLowerCase()).toMatch(/mix|edm|workout/);
  });

  it('offers FOCUS / lo-fi at night — the other half of the example', () => {
    const { tiles } = moodGroups({ history, tracks, owned, hour: 23 });
    const top = tiles[0];
    expect(top.parts.some((p) => ['focus', 'lofi', 'classical', 'sleep', 'chill'].includes(p))).toBe(true);
    expect(top.fit).toBeGreaterThan(0.6);
    expect(tiles[0].parts).not.toEqual(moodGroups({ history, tracks, owned, hour: 19 }).tiles[0].parts);
  });

  it('keeps the tile order different at 19:00 and 23:00 for the same library', () => {
    const evening = moodGroups({ history, tracks, owned, hour: 19 }).tiles.map((t) => t.key);
    const night = moodGroups({ history, tracks, owned, hour: 23 }).tiles.map((t) => t.key);
    expect(evening).not.toEqual(night);
  });

  it('marks those tiles as learned from listening, not guessed from the clock', () => {
    const { tiles } = moodGroups({ history, tracks, owned, hour: 19 });
    expect(tiles[0].source).toBe('listening');
    expect(tiles[0].why).toMatch(/around now|usual/);
  });

  it('knows they are active at those hours and not at 5am', () => {
    expect(activityAtHour(history, 19)).toBeGreaterThan(0.8);
    expect(activityAtHour(history, 23)).toBeGreaterThan(0.5);
    expect(activityAtHour(history, 5)).toBeLessThan(0.2);
  });

  it('gives a mood-fit mix name, and the queue behind it is theirs', () => {
    const { tiles } = moodGroups({ history, tracks, owned, hour: 19 });
    const list = tracksForMood(tiles[0], owned);
    expect(list.length).toBeGreaterThan(2);
    for (const t of list) expect(t.id.startsWith('e') || t.id.startsWith('t')).toBe(true);
  });
});

describe('a mood queue draws from every category in the mood', () => {
  const history: HistoryEntry[] = [];
  for (let d = 1; d <= 20; d++) for (const t of [...edm.slice(0, 2), ...techno.slice(0, 2)]) history.push(H(t.id, 19, d));

  it('"Workout" pulls workout + electronic + techno tracks into one queue', () => {
    const { tiles } = moodGroups({ history, tracks, owned, hour: 19 });
    const pump = tiles.find((t) => t.key === 'pump')!;
    const list = tracksForMood(pump, owned);
    const kinds = new Set(list.map((t) => (t.id.startsWith('t') ? 'workout' : 'edm')));
    expect(kinds.size).toBe(2);
    expect(list.length).toBeGreaterThanOrEqual(8);
  });

  it('the queue builder honours extraCategories as a union, not a filter', () => {
    const pool = [...edm, ...techno, ...lofi, ...ambient, ...jazz];
    const profile = buildTasteProfile({
      tracks, history, liked: [], stats: {}, searchHistory: [],
      settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
    } as never);
    // electronic/workout overlap in this library (a "Techno workout" tags both),
    // so prove the union with categories that do not overlap: jazz + rnb.
    const rnb = [T('r1', 'Neo soul groove', 'Erykah Badu', 'Soul'), T('r2', 'Slow jam', 'SZA', 'Soul')];
    const wide = [...library, ...rnb];
    const onlyJazz = libraryTracksForChip({ chip: { id: 'jazz', label: 'Jazz', seeds: [] }, pool: wide, profile });
    const smooth = libraryTracksForChip({
      chip: { id: 'jazz', label: 'Smooth · soul', seeds: [] },
      extraCategories: ['rnb'],
      pool: wide, profile,
    });
    expect(smooth.length).toBeGreaterThan(onlyJazz.length);
    expect(smooth.some((t) => t.id.startsWith('r'))).toBe(true);
    // and a mood that has no music of its own never shrinks the queue
    const none = libraryTracksForChip({
      chip: { id: 'jazz', label: 'Jazz', seeds: [] }, extraCategories: ['sleep'], pool, profile,
    });
    expect(none.length).toBe(onlyJazz.length);
  });
});

describe('changing mood mid-session', () => {
  const now = Date.now();
  const at = (minAgo: number, id: string): HistoryEntry => ({ trackId: id, at: now - minAgo * 60000, seconds: 200 });

  it('notices a ramp-up within the session and leans the next suggestion up', () => {
    const ramp = [at(40, 'l0'), at(32, 'l1'), at(24, 'e0'), at(12, 'e1'), at(4, 'e2')];
    const s = sessionMood(ramp, tracks, now);
    expect(s.point).not.toBeNull();
    expect(s.minutes).toBeGreaterThan(30);
    // the run ends higher-energy than it started
    expect(s.intensityTrend).toBeGreaterThan(0);
  });

  it('ignores a session that ended hours ago', () => {
    const old = [{ trackId: 'e0', at: now - 5 * 3600000, seconds: 200 }];
    expect(sessionMood(old, tracks, now).point).toBeNull();
  });
});

describe('honesty and safety', () => {
  it('falls back to the clock (and says so) with no history at all', () => {
    const { mood, tiles } = moodGroups({ history: [], tracks, owned, hour: 21 });
    expect(mood.source).toBe('clock');
    expect(mood.learned).toBe(0);
    expect(tiles.every((t) => t.source === 'clock')).toBe(true);
    // still ordered by fit, so the grid is never random
    expect(tiles[0].fit).toBeGreaterThanOrEqual(tiles[tiles.length - 1].fit);
  });

  it('never returns a mood tile with no categories behind it', () => {
    const { tiles } = moodGroups({ history: [], tracks, owned, hour: 12 });
    for (const t of tiles) expect(t.parts.length).toBeGreaterThan(0);
  });

  it('survives history that references tracks it does not have', () => {
    const ghost: HistoryEntry[] = Array.from({ length: 10 }, (_, i) => H('missing-' + i, 20, i + 1));
    const r = moodMixes({ history: ghost, tracks, owned, hour: 20 });
    expect(r.mood.target.intensity).toBeGreaterThan(0);
    expect(r.mixes.length).toBeGreaterThan(0);
  });

  it('mix suggestions are ordered by score and each has a reason', () => {
    const history = Array.from({ length: 10 }, (_, i) => H('e' + (i % 6), 19, i + 1));
    const { mixes } = moodMixes({ history, tracks, owned, hour: 19 });
    for (let i = 1; i < mixes.length; i++) expect(mixes[i - 1].score).toBeGreaterThanOrEqual(mixes[i].score);
    for (const m of mixes) {
      expect(m.mixLabel.length).toBeGreaterThan(2);
      expect(m.why.length).toBeGreaterThan(4);
      expect(['listening', 'session', 'clock']).toContain(m.source);
    }
  });

  it('pairs the leader with a different-energy category when it helps', () => {
    const history = Array.from({ length: 20 }, (_, i) => H('e' + (i % 6), 19, i % 28 + 1));
    const { mixes } = moodMixes({ history, tracks, owned, hour: 19 });
    // the top mix may name two parts; when it does they must differ
    if (mixes[0].parts.length === 2) expect(mixes[0].parts[0]).not.toBe(mixes[0].parts[1]);
  });
});
