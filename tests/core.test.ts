import { describe, it, expect } from 'vitest';
import { parseLRC, activeLineIndex } from '../src/lib/lyrics';
import { formatTime, cleanTitle, guessArtist, shuffleArray, clamp } from '../src/lib/format';
import { segmentAt } from '../src/lib/sponsorblock';
import { pipedItemToResult } from '../src/lib/api';

describe('LRC parsing', () => {
  it('parses timestamps and text', () => {
    const lines = parseLRC('[00:01.00]Hello\n[00:03.50]World\n[00:05]Again');
    expect(lines.length).toBe(3);
    expect(lines[0].time).toBeCloseTo(1);
    expect(lines[1].time).toBeCloseTo(3.5);
    expect(lines[2].text).toBe('Again');
  });
  it('handles repeated timestamps', () => {
    const lines = parseLRC('[00:01.00][00:04.00]Chorus');
    expect(lines.length).toBe(2);
    expect(lines[1].time).toBeCloseTo(4);
  });
  it('finds active line', () => {
    const lines = parseLRC('[00:01]A\n[00:03]B\n[00:06]C');
    expect(activeLineIndex(lines, 0)).toBe(-1);
    expect(activeLineIndex(lines, 2)).toBe(0);
    expect(activeLineIndex(lines, 4)).toBe(1);
    expect(activeLineIndex(lines, 10)).toBe(2);
  });
});

describe('format helpers', () => {
  it('formats time', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3671)).toBe('1:01:11');
  });
  it('cleans titles', () => {
    expect(cleanTitle('Song (Official Video)')).toBe('Song');
    expect(cleanTitle('Song [Official Audio]')).toBe('Song');
  });
  it('guesses artist from dash', () => {
    expect(guessArtist('Artist - Title', 'Uploader')).toEqual({ artist: 'Artist', title: 'Title' });
    expect(guessArtist('Title', 'Uploader')).toEqual({ artist: 'Uploader', title: 'Title' });
  });
  it('shuffles without losing items', () => {
    const arr = [1, 2, 3, 4, 5];
    const s = shuffleArray(arr);
    expect(s.sort()).toEqual(arr);
  });
  it('clamps', () => { expect(clamp(5, 0, 3)).toBe(3); expect(clamp(-1, 0, 3)).toBe(0); });
});

describe('sponsorblock', () => {
  it('finds segment at time', () => {
    const segs = [{ start: 10, end: 20, category: 'intro' }];
    expect(segmentAt(segs, 12)?.category).toBe('intro');
    expect(segmentAt(segs, 21)).toBeNull();
  });
});

describe('api mapping', () => {
  it('maps piped song item', () => {
    const r = pipedItemToResult({ url: '/watch?v=abc12345678', title: 'Artist - Song (Official Video)', uploaderName: 'Uploader', duration: 200, thumbnail: 't.jpg' }, 'song');
    expect(r?.kind).toBe('song');
    expect(r?.track?.videoId).toBe('abc12345678');
    expect(r?.track?.artist).toBe('Artist');
    expect(r?.track?.title).toBe('Song');
  });
  it('maps piped playlist item', () => {
    const r = pipedItemToResult({ url: '/playlist?list=PL123', title: 'Album', uploaderName: 'Artist' }, 'album');
    expect(r?.kind).toBe('album');
    expect(r?.id).toBe('PL123');
  });
});
