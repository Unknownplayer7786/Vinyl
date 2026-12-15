import { describe, expect, it } from 'vitest';
import { buildWrapped } from '../src/lib/wrapped';
import type { HistoryEntry, Track } from '../src/lib/types';

const track = (id: string, title: string, artist: string, album?: string): Track =>
  ({ id, title, artist, album, duration: 200, source: 'youtube' }) as unknown as Track;

const at = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour, 0, 0).getTime();

describe('buildWrapped (ported from LastWave)', () => {
  const tracks: Record<string, Track> = {
    a: track('a', 'Song A', 'Artist One', 'Album X'),
    b: track('b', 'Song B', 'Artist Two', 'Album X'),
    c: track('c', 'Song C', 'Artist One'),
  };
  const history: HistoryEntry[] = [
    { trackId: 'a', at: at(1, 1, 13), seconds: 180 },
    { trackId: 'a', at: at(1, 2, 14), seconds: 200 },
    { trackId: 'b', at: at(1, 2, 23), seconds: 120 },
    { trackId: 'c', at: at(1, 3, 1), seconds: 90 }, // after midnight
    { trackId: 'a', at: at(6, 15, 20), seconds: 240 },
    // outside the year / zero-second rows must not qualify
    { trackId: 'a', at: new Date(2027, 0, 1).getTime(), seconds: 500 }, // after the year
    { trackId: 'b', at: at(2, 10), seconds: 0 },
  ];

  it('aggregates the calendar year with plays, minutes and uniques', () => {
    const w = buildWrapped(history, tracks, 2026);
    expect(w.isEmpty).toBe(false);
    expect(w.plays).toBe(5);
    expect(w.totalSeconds).toBe(180 + 200 + 120 + 90 + 240);
    expect(w.totalMinutes).toBe(Math.round(830 / 60));
    expect(w.uniqueTracks).toBe(3);
    expect(w.uniqueArtists).toBe(2);
    expect(w.activeDays).toBe(4); // Jan 1, Jan 2, Jan 3, Jun 15
    expect(w.streakDays).toBe(3); // Jan 1–3
  });

  it('ranks tracks and artists by listening time', () => {
    const w = buildWrapped(history, tracks, 2026);
    expect(w.topTracks[0].key).toBe('a'); // 620s
    expect(w.topTracks[0].count).toBe(3);
    expect(w.topArtists[0].label).toBe('Artist One');
    expect(w.topAlbums[0].label).toBe('Album X');
  });

  it('reports night share, peak day and never returns empty for data', () => {
    const w = buildWrapped(history, tracks, 2026);
    expect(w.nightPct).toBe(20); // 1 of 5 after midnight
    expect(w.topHour).toBe(1); // earliest hour holding the max count (all hours tie at 1)
    expect(w.peakDay?.seconds).toBe(320); // Jan 2 (200 + 120) is the biggest day
  });

  it('returns an empty snapshot for a year with no plays', () => {
    const w = buildWrapped(history, tracks, 2025);
    expect(w.isEmpty).toBe(true);
    expect(w.plays).toBe(0);
    expect(w.topTracks).toHaveLength(0);
  });
});
