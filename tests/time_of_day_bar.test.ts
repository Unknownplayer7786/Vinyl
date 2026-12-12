import { describe, it, expect, beforeEach } from 'vitest';
import {
  barSlotOf, scoreGenres, suggestGenres, chipQuery, chipLabel, BAR_SLOTS,
  buildHourShape, bestHourOffset, applyReaction, decayedReaction, nextLearned,
} from '../src/lib/timebar';
import { buildTasteProfile } from '../src/lib/taste';
import type { Track, HistoryEntry } from '../src/lib/types';

const at = (hour: number, minute = 0, day = 10) => new Date(2026, 5, day, hour, minute, 0).getTime();

const tracks: Record<string, Track> = {};
const addTrack = (id: string, title: string, artist: string, album = '') => {
  tracks[id] = { id, title, artist, album, duration: 180, source: 'youtube', videoId: id } as Track;
};
// A listener who plays lo-fi every morning and techno every night.
for (let i = 0; i < 12; i++) addTrack(`yt:lofi${i}`, `Lo-fi study beat ${i}`, ['Nujabes', 'Jinsang', 'Chillhop'][i % 3], 'Lo-fi Beats');
for (let i = 0; i < 12; i++) addTrack(`yt:techno${i}`, `Techno house track ${i}`, ['Disclosure', 'Fred Again', 'Flume'][i % 3], 'Electronic');
for (let i = 0; i < 8; i++) addTrack(`yt:pop${i}`, `Pop hit ${i}`, ['Dua Lipa', 'Sabrina Carpenter'][i % 2], 'Pop Hits');
const pool = Object.values(tracks);

const seedHistory = (): HistoryEntry[] => {
  const h: HistoryEntry[] = [];
  for (let d = 0; d < 9; d++) {
    h.push({ trackId: `yt:lofi${d % 12}`, at: at(8, 10 + d * 3, 1 + d), seconds: 175 });
    h.push({ trackId: `yt:techno${d % 12}`, at: at(23, 5 + d * 2, 1 + d), seconds: 170 });
  }
  return h.sort((a, b) => b.at - a.at);
};
const history = seedHistory();

const profileFor = (hist: HistoryEntry[], now: number) => buildTasteProfile({
  tracks, history: hist, liked: [], stats: {}, searchHistory: [],
  settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
} as never, now);

const suggestAt = (hour: number, extra: Partial<Parameters<typeof scoreGenres>[0]> = {}) => {
  const now = at(hour);
  return scoreGenres({ profile: profileFor(history, now), pool, history, now, ...extra });
};

beforeEach(() => { /* memo cache is keyed, no reset needed */ });

describe('day-part buckets', () => {
  it('covers all 24 hours with no gaps', () => {
    const got = new Set<string>();
    for (let h = 0; h < 24; h++) got.add(barSlotOf(h));
    expect([...got].sort()).toEqual([...BAR_SLOTS].sort());
  });

  it('puts the hours where you would expect', () => {
    expect(barSlotOf(7)).toBe('early');
    expect(barSlotOf(10)).toBe('morning');
    expect(barSlotOf(14)).toBe('afternoon');
    expect(barSlotOf(19)).toBe('evening');
    expect(barSlotOf(2)).toBe('night');
    expect(barSlotOf(23)).toBe('night');
  });
});

describe('the hour-of-day shape', () => {
  it('learns that this listener is lo-fi in the morning and electronic at night', () => {
    const shape = buildHourShape(history, tracks, at(8));
    const lofi = shape.byGenre.get('lofi')!;
    const electronic = shape.byGenre.get('electronic')!;
    expect(lofi[8]).toBeGreaterThan(lofi[23]);
    expect(electronic[23]).toBeGreaterThan(electronic[8]);
  });

  it('smooths across adjacent hours instead of falling off a cliff', () => {
    const shape = buildHourShape(history, tracks, at(8));
    const lofi = shape.byGenre.get('lofi')!;
    expect(lofi[9]).toBeGreaterThan(0);   // one hour after an 8am play
    expect(lofi[10]).toBeGreaterThan(0);  // edge of the smoothing radius
    expect(lofi[9]).toBeLessThan(lofi[8]); // but weaker than the real hour
  });

  it('wraps around midnight', () => {
    const h: HistoryEntry[] = [{ trackId: 'yt:techno0', at: at(1), seconds: 170 }];
    const shape = buildHourShape(h, tracks, at(1));
    const el = shape.byGenre.get('electronic')!;
    expect(el[23]).toBeGreaterThan(0);  // 23:00 informs 01:00 and vice versa
    expect(el[0]).toBeGreaterThan(0);
  });

  it('prefers a nearby hour when the routine is clearly there', () => {
    const shape = buildHourShape(history, tracks, at(8));
    // This listener's routine is 08:00; asking at 06:30 should reach for 08:00.
    expect([0, 1, 2]).toContain(bestHourOffset(shape.evidence, 6));
  });

  it('stays on the real clock when nothing nearby is stronger', () => {
    const flat = new Array(24).fill(1);
    expect(bestHourOffset(flat, 12)).toBe(0);
  });
});

describe('adapting to the listener', () => {
  it('suggests morning music in the morning and night music at night', () => {
    const morning = suggestAt(8);
    const night = suggestAt(23);
    expect(morning.chips[0].id).toBe('lofi');
    expect(night.chips[0].id).toBe('electronic');
    expect(morning.chips.map((c) => c.id)).not.toEqual(night.chips.map((c) => c.id));
  });

  it('marks chips as personal once real listening backs them', () => {
    const r = suggestAt(23);
    expect(r.personal).toBe(true);
    expect(r.chips[0].personal).toBe(true);
  });

  it('damps a genre the listener was just in', () => {
    const now = at(23, 30);
    const fresh: HistoryEntry[] = [{ trackId: 'yt:techno1', at: now - 5 * 60_000, seconds: 170 }, ...history];
    const quiet = suggestAt(23, { history, now });
    const justPlayed = scoreGenres({ profile: profileFor(fresh, now), pool, history: fresh, now });
    const before = quiet.chips.find((c) => c.id === 'electronic')!.score;
    const after = justPlayed.chips.find((c) => c.id === 'electronic')!.score;
    expect(after).toBeLessThan(before);
  });

  it('lifts a genre it has not touched today once the hour is well known', () => {
    const now = at(23, 30);
    const r = scoreGenres({ profile: profileFor(history, now), pool, history, now });
    // Nine nights of listening here is enough to stop calling this hour a guess.
    expect(r.exploring).toBe(false);
    // Pop is owned but never played at night: the exploration lift is what keeps
    // the bar from being a loop of the same two genres.
    expect(r.chips.some((c) => c.id === 'pop')).toBe(true);
  });

  it('grows more confident as the hour gains evidence', () => {
    const thin = history.filter((h) => new Date(h.at).getHours() === 23).slice(0, 1);
    const many = history;
    const c1 = scoreGenres({ profile: profileFor(thin, at(23)), pool, history: thin, now: at(23) }).confidence;
    const c2 = scoreGenres({ profile: profileFor(many, at(23)), pool, history: many, now: at(23) }).confidence;
    expect(c2).toBeGreaterThan(c1);
  });

  it('lowers a genre that keeps being dismissed at this time of day', () => {
    const now = at(23, 30);
    const base = scoreGenres({ profile: profileFor(history, now), pool, history, now });
    const before = base.chips.find((c) => c.id === 'electronic')!.score;
    let reactions = applyReaction({ byGenreSlot: {} }, 'electronic', 'night', -1);
    reactions = applyReaction(reactions, 'electronic', 'night', -1);
    const after = scoreGenres({ profile: profileFor(history, now), pool, history, now, reactions });
    const nowScore = after.chips.find((c) => c.id === 'electronic')?.score ?? 0;
    expect(nowScore).toBeLessThan(before);
  });

  it('raises a genre that keeps being opened at this time of day', () => {
    const now = at(8);
    const base = scoreGenres({ profile: profileFor(history, now), pool, history, now });
    const lofiBefore = base.chips.find((c) => c.id === 'lofi')!.score;
    const reactions = applyReaction({ byGenreSlot: {} }, 'lofi', 'early', 1.5);
    const after = scoreGenres({ profile: profileFor(history, now), pool, history, now, reactions });
    expect(after.chips.find((c) => c.id === 'lofi')!.score).toBeGreaterThanOrEqual(lofiBefore);
  });

  it('calls an hour it never listens at "still learning", even with a big history', () => {
    const r = suggestAt(4); // this listener has never played anything at 04:00
    expect(r.exploring).toBe(true);
    const known = suggestAt(23);
    expect(known.exploring).toBe(false);
  });

  it('is honest about thin evidence', () => {
    const thin = [{ trackId: 'yt:lofi0', at: at(8), seconds: 175 }];
    const r = scoreGenres({ profile: profileFor(thin, at(8)), pool, history: thin, now: at(8) });
    expect(r.exploring).toBe(true);
    expect(r.confidence).toBeLessThan(0.35);
    expect(r.personal).toBe(true);
  });
});

describe('suggestion quality', () => {
  it('never invents genres outside the taxonomy', () => {
    const r = suggestAt(19, { limit: 9 });
    for (const c of r.chips) expect(chipQuery(c.id)).toBeTruthy();
    expect(new Set(r.chips.map((c) => c.id)).size).toBe(r.chips.length);
  });

  it('returns a sensible number of chips for every hour', () => {
    for (const h of [3, 8, 13, 18, 21, 23]) {
      const r = suggestAt(h, { limit: 5 });
      expect(r.chips.length).toBeGreaterThanOrEqual(3);
      expect(r.chips.length).toBeLessThanOrEqual(5);
    }
  });

  it('stays clock-appropriate with no taste signal at all', () => {
    const cold = buildTasteProfile({
      tracks, history: [], liked: [], stats: {}, searchHistory: [],
      settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
    } as never, at(8));
    const r = scoreGenres({ profile: cold, pool, now: at(8), history: [] });
    expect(r.personal).toBe(false);
    expect(r.exploring).toBe(true);
    expect(r.chips.length).toBeGreaterThan(0);
  });

  it('prefers genres it can actually play right now', () => {
    expect(suggestAt(23).chips.some((c) => c.depth > 0)).toBe(true);
  });

  it('does not depend on object key order for ties', () => {
    const now = at(23);
    const a = scoreGenres({ profile: profileFor(history, now), pool, history, now });
    const shuffled = Object.fromEntries(Object.entries(tracks).reverse());
    const b = scoreGenres({ profile: profileFor(history, now), pool: Object.values(shuffled), history, now });
    expect(a.chips.map((c) => c.id)).toEqual(b.chips.map((c) => c.id));
  });
});

describe('learning is sticky, evidence is not', () => {
  const oldHistory = () => history.map((h) => ({ ...h, at: h.at - 120 * 86400e3 })); // 120 days stale

  it('does not call an hour "still learning" again once it was learned', () => {
    // Evidence has aged out, so confidence is thin again...
    const stale = oldHistory();
    const now = at(23);
    const p = profileFor(stale, now);
    const noMemory = scoreGenres({ profile: p, pool, history: stale, now });
    expect(noMemory.exploring).toBe(true);
    // ...but with the persisted learned set, the bar says "refresher", not "beginner".
    const remembered = scoreGenres({ profile: p, pool, history: stale, now, learned: ['night'] });
    expect(remembered.exploring).toBe(false);
    expect(remembered.needsRefresher).toBe(true);
  });

  it('records a day-part as learned the first time it stops being a guess', () => {
    expect(nextLearned([], { slot: 'night', exploring: true })).toEqual([]);
    expect(nextLearned([], { slot: 'night', exploring: false })).toEqual(['night']);
    // and never duplicates
    expect(nextLearned(['night'], { slot: 'night', exploring: false })).toEqual(['night']);
  });

  it('never reports more than total confidence', () => {
    for (const h of [4, 8, 13, 19, 23]) expect(suggestAt(h).confidence).toBeLessThanOrEqual(0.97);
  });
});

describe('the bar is never empty', () => {
  it('still offers chips with an empty library and no history', () => {
    const cold = buildTasteProfile({
      tracks: {}, history: [], liked: [], stats: {}, searchHistory: [],
      settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
    } as never, at(19));
    const r = scoreGenres({ profile: cold, pool: [], history: [], now: at(19) });
    expect(r.chips.length).toBeGreaterThanOrEqual(3);
    for (const c of r.chips) expect(c.label.length).toBeGreaterThan(0);
  });
});

describe('reaction store', () => {
  it('clamps within bounds and stays per day-part', () => {
    let r = { byGenreSlot: {} } as ReturnType<typeof applyReaction>;
    for (let i = 0; i < 8; i++) r = applyReaction(r, 'lofi', 'early', 1);
    expect(decayedReaction(r, 'lofi', 'early')).toBeLessThanOrEqual(3);
    expect(decayedReaction(r, 'lofi', 'night')).toBe(0);
  });

  it('survives being handed garbage', () => {
    expect(decayedReaction({ byGenreSlot: {} }, 'nope', 'night')).toBe(0);
    expect(decayedReaction(undefined, 'lofi', 'night')).toBe(0);
  });
});

describe('memoisation', () => {
  it('returns the identical object for repeated asks in the same hour', () => {
    const now = at(23, 1);
    const profile = profileFor(history, now);
    const one = suggestGenres({ profile, pool, history, now });
    const two = suggestGenres({ profile, pool, history, now: now + 60_000 });
    expect(two).toBe(one);
  });

  it('recomputes when the hour bucket changes', () => {
    const night = suggestGenres({ profile: profileFor(history, at(23)), pool, history, now: at(23) });
    const morning = suggestGenres({ profile: profileFor(history, at(8)), pool, history, now: at(8) });
    expect(morning).not.toBe(night);
  });

  it('recomputes when a reaction is recorded', () => {
    const now = at(23);
    const profile = profileFor(history, now);
    const a = suggestGenres({ profile, pool, history, now });
    const b = suggestGenres({ profile, pool, history, now, reactions: applyReaction({ byGenreSlot: {} }, 'lofi', 'night', -1) });
    expect(b).not.toBe(a);
  });
});

describe('labels and queries', () => {
  it('shortens taxonomy labels for the bar', () => {
    expect(chipLabel('rnb')).toBe('R&B');
    expect(chipLabel('hiphop')).toBe('Hip-Hop');
    expect(chipLabel('lofi')).toBe('Lo-fi');
  });
  it('gives every genre a search query fallback', () => {
    expect(chipQuery('lofi')).toContain('lofi');
    expect(chipQuery('nonexistent')).toBeTruthy();
  });
});
