import { describe, expect, it } from 'vitest';
import { sanitizeLyrics, shouldSuppressLyricRow } from '../src/lib/lyrics';
import type { Lyrics, LyricLine } from '../src/lib/types';

const line = (text: string, time = 1): LyricLine => ({ text, time, words: [] });

describe('lyric row sanitizer (ported from LastWave)', () => {
  it('suppresses credit, provider, copyright and metadata rows', () => {
    expect(shouldSuppressLyricRow('Written by J. Cole')).toBe(true);
    expect(shouldSuppressLyricRow('Lyrics provided by LRCLIB')).toBe(true);
    expect(shouldSuppressLyricRow('[ar: Drake]')).toBe(true);
    expect(shouldSuppressLyricRow('© 2024 Universal Music')).toBe(true);
    expect(shouldSuppressLyricRow('Lyricist: someone')).toBe(true);
    expect(shouldSuppressLyricRow('纯音乐，请欣赏')).toBe(true);
    expect(shouldSuppressLyricRow('[Chorus]')).toBe(true);
    expect(shouldSuppressLyricRow('Instrumental')).toBe(true);
  });

  it('keeps real sung lines, including ones with colons inside', () => {
    expect(shouldSuppressLyricRow('I saw the city lights')).toBe(false);
    expect(shouldSuppressLyricRow('Wait: is that really you?')).toBe(false);
    expect(shouldSuppressLyricRow('3AM in the morning')).toBe(false);
  });

  it('drops junk rows from synced lyrics without touching timing', () => {
    const lyrics: Lyrics = {
      synced: [line('Hello world', 10), line('Written by Someone', 12), line('Keep me', 14)],
      plain: '',
      source: 'LRCLIB',
    };
    const out = sanitizeLyrics(lyrics);
    expect(out.synced.map((l) => l.text)).toEqual(['Hello world', 'Keep me']);
    expect(out.synced[1].time).toBe(14);
  });

  it('filters plain lyrics and strips light markup', () => {
    const lyrics: Lyrics = {
      synced: [],
      plain: '<p>First line</p><br>Lyrics provided by LRCLIB\nSecond line',
      source: 'lyrics.ovh',
    };
    const out = sanitizeLyrics(lyrics);
    expect(out.plain).toBe('First line\n\nSecond line'); // </p>+<br> both open a row
  });

  it('never empties a lyric when every row trips a rule (misfire guard)', () => {
    const lyrics: Lyrics = { synced: [line('Music', 1)], plain: 'Music', source: 'LRCLIB' };
    const out = sanitizeLyrics(lyrics);
    expect(out.synced).toHaveLength(1);
    expect(out.plain).toBe('Music');
  });
});
