import { describe, it, expect } from 'vitest';
import { smartShufflePicks, smartShuffleWant, SMART_SHUFFLE_MIN_TRACKS } from '../src/lib/smartShuffle';
import type { Track } from '../src/lib/types';

const mk = (id: string, artist: string, title = id): Track => ({
  id, title, artist, duration: 200, source: 'youtube', videoId: id,
});

const playlist = (n: number): Track[] =>
  Array.from({ length: n }, (_, i) => mk(`p${i}`, `Playlist Artist ${i % 4}`, `seed ${i}`));

describe('smartShuffleWant — Spotify’s 1-in-3 rule', () => {
  it('stays off for sets of 15 tracks or fewer', () => {
    expect(smartShuffleWant(15)).toBe(0);
    expect(smartShuffleWant(SMART_SHUFFLE_MIN_TRACKS - 1)).toBe(0);
  });

  it('activates at 16 and picks one per three tracks', () => {
    expect(smartShuffleWant(16)).toBe(5);
    expect(smartShuffleWant(30)).toBe(10);
    expect(smartShuffleWant(90)).toBe(12); // capped — never floods
  });
});

describe('smartShufflePicks', () => {
  const pool = [
    ...playlist(18),
    mk('t1', 'Loved Artist', 'great one'),
    mk('t2', 'Loved Artist', 'great two'),
    mk('t3', 'Loved Artist', 'great three'),
    mk('t4', 'Other Loved', 'also good'),
    mk('t5', 'Nobody', 'zero signal'),
  ];
  const taste = (t: Track) => (t.id.startsWith('t') && t.id !== 't5' ? 5 : 0);

  it('never picks tracks already in the playlist', () => {
    const picks = smartShufflePicks(playlist(18), pool, { taste });
    expect(picks.some((t) => t.id.startsWith('p'))).toBe(false);
  });

  it('returns nothing when the taste scorer has no signal', () => {
    expect(smartShufflePicks(playlist(40), pool, { taste: () => 0 })).toEqual([]);
  });

  it('caps artist streaks among the picks', () => {
    const picks = smartShufflePicks(playlist(40), pool, { taste });
    const artists = picks.map((t) => t.artist);
    // t1+t2 = two Loved Artist picks, t3 must be skipped (streak ≥2)
    expect(artists.filter((a) => a === 'Loved Artist').length).toBeLessThanOrEqual(2);
    expect(artists).toContain('Other Loved');
  });

  it('honours the explicit gate', () => {
    const loud: Track = { ...mk('t6', 'Other Loved', 'explicit cut'), explicit: true };
    const withLoud = [...pool, loud];
    const loudTaste = (t: Track) => (t.id.startsWith('t') ? 5 : 0);
    const allowed = smartShufflePicks(playlist(40), withLoud, { taste: loudTaste });
    const gated = smartShufflePicks(playlist(40), withLoud, { taste: loudTaste, hideExplicit: true });
    expect(allowed.some((t) => t.id === 't6')).toBe(true);
    expect(gated.some((t) => t.id === 't6')).toBe(false);
  });

  it('is deterministic for the same input', () => {
    const a = smartShufflePicks(playlist(40), [...pool].reverse(), { taste });
    const b = smartShufflePicks(playlist(40), pool, { taste });
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id));
  });
});
