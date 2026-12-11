import { describe, it, expect } from 'vitest';
import { barSlotOf, scoreGenres, suggestGenres, chipQuery, chipLabel, BAR_SLOTS } from '../src/lib/timebar';
import { buildTasteProfile, type TasteProfile } from '../src/lib/taste';
import type { Track, HistoryEntry } from '../src/lib/types';

const at = (hour: number, minute = 0) => new Date(2026, 5, 10, hour, minute, 0).getTime();

const tracks: Record<string, Track> = {};
const addTrack = (id: string, title: string, artist: string, album = '') => {
  tracks[id] = { id, title, artist, album, duration: 180, source: 'youtube', videoId: id } as Track;
};
// A listener who plays lo-fi in the morning and techno at night.
for (let i = 0; i < 12; i++) addTrack(`yt:lofi${i}`, `Lo-fi study beat ${i}`, ['Nujabes', 'Jinsang', 'Chillhop'][i % 3], 'Lo-fi Beats');
for (let i = 0; i < 12; i++) addTrack(`yt:techno${i}`, `Techno house track ${i}`, ['Disclosure', 'Fred Again', 'Flume'][i % 3], 'Electronic');
for (let i = 0; i < 8; i++) addTrack(`yt:pop${i}`, `Pop hit ${i}`, ['Dua Lipa', 'Sabrina Carpenter'][i % 2], 'Pop Hits');

const history: HistoryEntry[] = [];
// 9 mornings of lo-fi-only listening, 9 late nights of electronic-only.
for (let d = 0; d < 9; d++) {
  const morning = at(8, 10 + d * 3);
  history.push({ trackId: `yt:lofi${d % 12}`, at: morning, seconds: 175 });
  const night = at(23, 5 + d * 2);
  history.push({ trackId: `yt:techno${d % 12}`, at: night, seconds: 170 });
}
history.sort((a, b) => b.at - a.at);

const input = {
  tracks, history, liked: [], stats: {}, searchHistory: [],
  settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
} as never;

const profileAt = (hour: number): TasteProfile => buildTasteProfile(input, at(hour));

const pool = Object.values(tracks);

describe('day-part buckets', () => {
  it('covers all 24 hours with no gaps', () => {
    const seen = new Set(BAR_SLOTS);
    const got = new Set<string>();
    for (let h = 0; h < 24; h++) got.add(barSlotOf(h));
    expect([...got].sort()).toEqual([...seen].sort());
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

describe('time-of-day suggestions', () => {
  it('suggests morning listening in the morning and night listening at night', () => {
    const morning = scoreGenres({ profile: profileAt(8), pool, now: at(8), limit: 5 });
    const night = scoreGenres({ profile: profileAt(23), pool, now: at(23), limit: 5 });
    expect(morning.slot).toBe('early');
    expect(night.slot).toBe('night');
    expect(morning.chips[0].id).toBe('lofi');
    expect(night.chips[0].id).toBe('electronic');
    expect(morning.chips).not.toEqual(night.chips);
  });

  it('marks chips as personal once real listening backs them', () => {
    const r = scoreGenres({ profile: profileAt(23), pool, now: at(23) });
    expect(r.personal).toBe(true);
    expect(r.chips[0].personal).toBe(true);
  });

  it('never invents genres outside the taxonomy', () => {
    const r = scoreGenres({ profile: profileAt(19), pool, now: at(19), limit: 9 });
    for (const c of r.chips) expect(chipQuery(c.id)).toBeTruthy();
    expect(new Set(r.chips.map((c) => c.id)).size).toBe(r.chips.length);
  });

  it('returns the requested number of chips, never fewer than three', () => {
    for (const h of [3, 8, 13, 18, 21]) {
      const r = scoreGenres({ profile: profileAt(h), pool, now: at(h), limit: 5 });
      expect(r.chips.length).toBeGreaterThanOrEqual(3);
      expect(r.chips.length).toBeLessThanOrEqual(5);
    }
  });

  it('stays on a clock-appropriate set with no taste signal at all', () => {
    const cold = buildTasteProfile({
      tracks, history: [], liked: [], stats: {}, searchHistory: [],
      settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true },
    } as never, at(8));
    const r = scoreGenres({ profile: cold, pool, now: at(8) });
    expect(r.personal).toBe(false);
    expect(r.chips.length).toBeGreaterThan(0);
    expect(r.chips.some((c) => ['lofi', 'chill', 'folk', 'jazz', 'ambient', 'indie', 'pop'].includes(c.id))).toBe(true);
  });

  it('prefers genres it can actually play right now', () => {
    const r = scoreGenres({ profile: profileAt(23), pool, now: at(23) });
    expect(r.chips.some((c) => c.depth > 0)).toBe(true);
  });

  it('does not depend on Object key order for ties', () => {
    const a = scoreGenres({ profile: profileAt(23), pool, now: at(23) });
    const shuffled = Object.fromEntries(Object.entries(tracks).reverse());
    const b = scoreGenres({ profile: profileAt(23), pool: Object.values(shuffled), now: at(23) });
    expect(a.chips.map((c) => c.id)).toEqual(b.chips.map((c) => c.id));
  });
});

describe('memoisation', () => {
  it('returns the identical object for repeated asks in the same hour', () => {
    const p = profileAt(23);
    const one = suggestGenres({ profile: p, pool, now: at(23, 1) });
    const two = suggestGenres({ profile: p, pool, now: at(23, 41) });
    expect(two).toBe(one);
  });

  it('recomputes when the hour bucket changes', () => {
    const p = profileAt(23);
    const night = suggestGenres({ profile: p, pool, now: at(23) });
    const morning = suggestGenres({ profile: p, pool, now: at(8) });
    expect(morning).not.toBe(night);
    expect(morning.slot).not.toBe(night.slot);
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
