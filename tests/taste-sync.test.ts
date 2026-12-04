import { describe, it, expect } from 'vitest';
import {
  buildTasteProfile, scoreTrackForTaste, rankTracks, tasteMatch,
  inferGenres, trackGenres, slotOf, GENRE_BY_ID, type TasteInput,
} from '../src/lib/taste';
import { diffNewTracks, unionSeen, isBaselineRun, sourceKey, mapLimit } from '../src/lib/syncUtils';
import type { Track, HistoryEntry, Settings } from '../src/lib/types';

const NOW = 1_700_000_000_000;
const DAY = 86400000;

function track(id: string, title: string, artist: string, extra: Partial<Track> = {}): Track {
  return { id, title, artist, duration: 200, source: 'youtube', videoId: id, ...extra };
}

function input(over: Partial<TasteInput> = {}): TasteInput {
  return {
    tracks: {}, history: [], liked: [], stats: {}, searchHistory: [],
    settings: { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true } as Pick<Settings, 'tasteHalfLifeDays' | 'discoveryIntensity' | 'personalization'>,
    ...over,
  };
}

function hist(trackId: string, seconds: number, at: number, extra: Partial<HistoryEntry> = {}): HistoryEntry {
  return { trackId, at, seconds, ...extra };
}

describe('genre inference', () => {
  it('detects genres from keywords', () => {
    expect(inferGenres('lofi study beats').map((g) => g.id)).toContain('lofi');
    expect(inferGenres('Daft Punk electronic').map((g) => g.id)).toContain('electronic');
    expect(inferGenres('Arijit Singh bollywood').map((g) => g.id)).toContain('indian');
  });
  it('returns empty for unknown text', () => {
    expect(inferGenres('xyzzy plugh')).toEqual([]);
  });
  it('uses title + artist + album', () => {
    const g = trackGenres(track('a', 'Song', 'Unknown', { album: 'Jazz Sessions' }));
    expect(g.map((x) => x.id)).toContain('jazz');
  });
});

describe('taste profile', () => {
  it('empty input yields low confidence and defaults', () => {
    const p = buildTasteProfile(input(), NOW);
    expect(p.confidence).toBe(0);
    expect(p.totalPlays).toBe(0);
    expect(p.energy).toBeCloseTo(0.5);
    expect(p.tags).toContain('Warming up');
  });

  it('counts completed plays and builds artist/genre signals', () => {
    const t = track('t1', 'Blinding Lights', 'The Weeknd');
    const p = buildTasteProfile(input({
      tracks: { t1: t },
      history: [hist('t1', 200, NOW - DAY, { duration: 200, completed: 1 })],
    }), NOW);
    expect(p.totalPlays).toBe(1);
    expect(p.artists[0].label).toBe('The Weeknd');
    expect(p.genres.length).toBeGreaterThan(0);
    expect(p.completion).toBeCloseTo(1);
  });

  it('skips produce negative signal and reduce artist score', () => {
    const t = track('t1', 'Song', 'Artist A');
    const liked = buildTasteProfile(input({ tracks: { t1: t }, history: [hist('t1', 190, NOW - DAY, { duration: 200, completed: 0.95 })] }), NOW);
    const skipped = buildTasteProfile(input({ tracks: { t1: t }, history: [hist('t1', 5, NOW - DAY, { duration: 200, skipped: true })] }), NOW);
    expect(skipped.totalSkips).toBe(1);
    expect(skipped.totalPlays).toBe(0);
    const likedScore = liked.artistIndex['artist a']?.raw ?? 0;
    const skipScore = skipped.artistIndex['artist a']?.raw ?? 0;
    expect(likedScore).toBeGreaterThan(skipScore);
  });

  it('half-life decay reduces old plays', () => {
    const t = track('t1', 'Song', 'Artist A');
    const recent = buildTasteProfile(input({ tracks: { t1: t }, history: [hist('t1', 200, NOW - DAY, { completed: 1 })] }), NOW);
    const old = buildTasteProfile(input({ tracks: { t1: t }, history: [hist('t1', 200, NOW - 60 * DAY, { completed: 1 })] }), NOW);
    expect(recent.artistIndex['artist a'].raw).toBeGreaterThan(old.artistIndex['artist a'].raw);
  });

  it('likes boost confidence and artist signal', () => {
    const t = track('t1', 'Song', 'Artist A', { addedAt: NOW - DAY });
    const p = buildTasteProfile(input({ tracks: { t1: t }, liked: ['t1'] }), NOW);
    expect(p.confidence).toBeGreaterThan(0);
    expect(p.artistIndex['artist a'].likes).toBe(1);
  });

  it('slotOf maps hours correctly', () => {
    expect(slotOf(8)).toBe('morning');
    expect(slotOf(14)).toBe('afternoon');
    expect(slotOf(19)).toBe('evening');
    expect(slotOf(23)).toBe('night');
    expect(slotOf(2)).toBe('night');
  });
});

describe('candidate scoring', () => {
  const t = track('t1', 'Instant Crush', 'Daft Punk');
  const profile = buildTasteProfile(input({
    tracks: { t1: t },
    history: [hist('t1', 200, NOW - DAY, { duration: 200, completed: 1 })],
  }), NOW);

  it('known artist scores higher than unknown', () => {
    const known = scoreTrackForTaste(t, profile);
    const unknown = scoreTrackForTaste(track('x', 'Track', 'Nobody'), profile);
    expect(known).toBeGreaterThan(unknown);
  });

  it('recently played tracks are penalized', () => {
    const fresh = scoreTrackForTaste(t, profile);
    const recent = scoreTrackForTaste(t, profile, { recentIds: new Set(['t1']) });
    expect(fresh).toBeGreaterThan(recent);
  });

  it('hideExplicit strongly penalizes explicit tracks', () => {
    const ex = track('e', 'Song', 'Daft Punk', { explicit: true });
    expect(scoreTrackForTaste(ex, profile, { hideExplicit: true })).toBeLessThan(-50);
  });

  it('rankTracks orders by score', () => {
    const ranked = rankTracks([track('x', 'T', 'Nobody'), t], profile);
    expect(ranked[0].id).toBe('t1');
  });

  it('tasteMatch returns 0..100', () => {
    const m = tasteMatch([t], profile);
    expect(m).toBeGreaterThanOrEqual(0);
    expect(m).toBeLessThanOrEqual(100);
    expect(tasteMatch([], profile)).toBe(0);
  });

  it('long compilations are penalized', () => {
    const comp = track('c', 'Full Album 1 hour', 'Daft Punk', { duration: 3600 });
    expect(scoreTrackForTaste(comp, profile)).toBeLessThan(scoreTrackForTaste(t, profile));
  });
});

describe('sync diffing', () => {
  it('diffNewTracks returns only unseen ids', () => {
    expect(diffNewTracks(['a', 'b', 'c'], ['a'], [])).toEqual(['b', 'c']);
  });
  it('diffNewTracks respects baseline', () => {
    expect(diffNewTracks(['a', 'b', 'c'], [], ['a', 'b'])).toEqual(['c']);
  });
  it('diffNewTracks dedupes and skips empty', () => {
    expect(diffNewTracks(['a', 'a', '', 'b'], [], [])).toEqual(['a', 'b']);
  });
  it('unionSeen merges and caps', () => {
    const u = unionSeen(['a', 'b'], ['b', 'c'], 3);
    expect(u).toEqual(['b', 'c', 'a']);
    expect(unionSeen(['a', 'b', 'c', 'd'], ['e'], 2)).toEqual(['e', 'a']);
  });
  it('isBaselineRun true only when both empty', () => {
    expect(isBaselineRun([], [])).toBe(true);
    expect(isBaselineRun(['a'], [])).toBe(false);
    expect(isBaselineRun([], ['a'])).toBe(false);
  });
  it('sourceKey formats correctly', () => {
    expect(sourceKey('artist', 'UC123')).toBe('artist:UC123');
    expect(sourceKey('playlist', 'PL1')).toBe('playlist:PL1');
  });
  it('mapLimit preserves order and limits concurrency', async () => {
    let active = 0, maxActive = 0;
    const items = [1, 2, 3, 4, 5];
    const out = await mapLimit(items, 2, async (n) => {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(maxActive).toBeLessThanOrEqual(2);
  });
  it('mapLimit handles empty array', async () => {
    expect(await mapLimit([], 3, async (n: number) => n)).toEqual([]);
  });
});

describe('genre taxonomy integrity', () => {
  it('every genre has required fields and valid hue', () => {
    for (const g of GENRE_BY_ID.values()) {
      expect(g.label).toBeTruthy();
      expect(g.keywords.length).toBeGreaterThan(0);
      expect(g.energy).toBeGreaterThanOrEqual(0);
      expect(g.energy).toBeLessThanOrEqual(1);
      expect(g.hue).toBeGreaterThanOrEqual(0);
      expect(g.hue).toBeLessThan(360);
      expect(g.query).toBeTruthy();
    }
  });
});
