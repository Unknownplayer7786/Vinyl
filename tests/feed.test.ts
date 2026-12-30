import { describe, it, expect } from 'vitest';
import { isChartSong, isCatalogSong, interleaveTracks, chartQueriesFor, CHART_QUERIES } from '../src/lib/charts';
import { purgeDemo, isDemoTrack, isDemoPlaylist } from '../src/lib/purge';
import { ytThumb } from '../src/lib/api';
import type { Track, Playlist } from '../src/lib/types';

const song = (id: string, over: Partial<Track> = {}): Track => ({
  id: `yt:${id}`, title: `Song ${id}`, artist: `Artist ${id}`, duration: 210,
  source: 'youtube', videoId: id, ...over,
});

describe('chart song filtering', () => {
  it('accepts a normal song', () => { expect(isChartSong(song('a'))).toBe(true); });
  it('rejects tracks without a video id', () => { expect(isChartSong(song('a', { videoId: undefined }))).toBe(false); });
  it('rejects shorts and clips under 55s', () => { expect(isChartSong(song('a', { duration: 30 }))).toBe(false); });
  it('rejects hour-long loops', () => { expect(isChartSong(song('a', { duration: 3600 }))).toBe(false); });
  it('accepts unknown duration (0) rather than dropping the song', () => { expect(isChartSong(song('a', { duration: 0 }))).toBe(true); });
  for (const junk of ['Song (REACTION)', 'My Review of Song', 'Song Tutorial', 'Song Karaoke', 'Song 1 hour version', 'Interview with Artist', 'Album Trailer', 'Latest Bollywood Nonstop Jukebox', 'Song WhatsApp Status Video', 'Song LIVE Stream Now', 'Movie Dialogue Scene Clip', 'Song Ringtone Download', 'Hit Songs #shorts', 'Top Hits Continuous Mix 2026']) {
    it(`rejects non-song: ${junk}`, () => { expect(isChartSong(song('a', { title: junk }))).toBe(false); });
  }
  it('keeps legitimate covers and live versions', () => {
    expect(isChartSong(song('a', { title: 'Song (Acoustic Cover)' }))).toBe(true);
    expect(isChartSong(song('b', { title: 'Song - Live at Wembley' }))).toBe(true);
  });
  it('rejects news/podcast uploaders even with clean titles', () => {
    expect(isChartSong(song('a', { artist: 'NDTV News' }))).toBe(false);
    expect(isChartSong(song('a', { artist: 'Some Podcast' }))).toBe(false);
  });
});

describe('catalog song filtering (JioSaavn tier)', () => {
  const cat = (over: Partial<Track> = {}): Track => ({
    id: 'saavn:qcEf8GY8', title: 'Apna Bana Le', artist: 'Arijit Singh', duration: 261,
    source: 'saavn', ...over,
  });
  it('accepts a catalog song with no videoId', () => { expect(isCatalogSong(cat())).toBe(true); });
  it('rejects unknown/zero durations (metadata stubs)', () => { expect(isCatalogSong(cat({ duration: 0 }))).toBe(false); });
  it('rejects shorts-length and hour-long rows', () => {
    expect(isCatalogSong(cat({ duration: 30 }))).toBe(false);
    expect(isCatalogSong(cat({ duration: 3600 }))).toBe(false);
  });
  it('rejects junk titles on the catalog tier too', () => {
    expect(isCatalogSong(cat({ title: 'Top 50 Jukebox Nonstop' }))).toBe(false);
  });
});

describe('chart merging', () => {
  it('round-robins so one query cannot dominate', () => {
    const a = [song('a1'), song('a2'), song('a3')];
    const b = [song('b1'), song('b2')];
    expect(interleaveTracks([a, b]).map((t) => t.videoId)).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']);
  });
  it('dedupes by video id', () => {
    expect(interleaveTracks([[song('x'), song('y')], [song('x'), song('z')]])).toHaveLength(3);
  });
  it('dedupes the same song uploaded by different channels', () => {
    const one = song('x', { title: 'Same Song', artist: 'Same Artist' });
    const two = song('y', { title: 'Same Song (Official Audio)', artist: 'Same Artist' });
    expect(interleaveTracks([[one], [two]])).toHaveLength(1);
  });
  it('handles empty input', () => { expect(interleaveTracks([])).toEqual([]); expect(interleaveTracks([[], []])).toEqual([]); });
});

describe('regional charts', () => {
  it('uses region-specific queries for India', () => { expect(chartQueriesFor('IN')).toEqual(CHART_QUERIES.IN); });
  it('is case-insensitive', () => { expect(chartQueriesFor('in')).toEqual(CHART_QUERIES.IN); });
  it('falls back for unknown regions', () => { expect(chartQueriesFor('ZZ').length).toBeGreaterThan(0); });
  it('falls back to India when country is empty', () => { expect(chartQueriesFor('')).toEqual(CHART_QUERIES.IN); });
  it('has queries for every supported market', () => {
    for (const [k, v] of Object.entries(CHART_QUERIES)) expect(v.length, k).toBeGreaterThanOrEqual(2);
  });
});

describe('artwork sources', () => {
  it('uses letterbox-free sizes', () => {
    expect(ytThumb('abc', 'mq')).toBe('https://i.ytimg.com/vi/abc/mqdefault.jpg');
    expect(ytThumb('abc', 'maxres')).toBe('https://i.ytimg.com/vi/abc/maxresdefault.jpg');
  });
  it('never depends on an instance proxy', () => { expect(ytThumb('abc')).not.toContain('proxy'); });
});

describe('legacy demo purge', () => {
  const base = () => ({
    tracks: {
      'demo:outfoxing': song('d1', { id: 'demo:outfoxing', source: 'local' }),
      'yt:keep': song('keep'),
    } as Record<string, Track>,
    playlists: [
      { id: 'playlist:demo', name: 'Vinyl Demo Library', description: '', trackIds: ['demo:outfoxing'], createdAt: 1, updatedAt: 1 },
      { id: 'playlist:mine', name: 'My Mix', description: '', trackIds: ['demo:outfoxing', 'yt:keep'], createdAt: 1, updatedAt: 1 },
    ] as Playlist[],
    liked: ['demo:outfoxing', 'yt:keep'],
    likedAt: { 'demo:outfoxing': 1, 'yt:keep': 2 },
    history: [{ trackId: 'demo:outfoxing', at: 1, seconds: 10 }, { trackId: 'yt:keep', at: 2, seconds: 20 }],
    stats: { 'demo:outfoxing': { trackId: 'demo:outfoxing', count: 1, seconds: 10, lastPlayed: 1, skips: 0 }, 'yt:keep': { trackId: 'yt:keep', count: 1, seconds: 20, lastPlayed: 2, skips: 0 } },
    tombstones: {} as Record<string, number>,
  });

  it('detects demo tracks by id and by legacy source', () => {
    expect(isDemoTrack(song('x', { id: 'demo:x' }))).toBe(true);
    expect(isDemoTrack({ ...song('x'), source: 'demo' as any })).toBe(true);
    expect(isDemoTrack(song('x'))).toBe(false);
  });
  it('detects the demo playlist by id or name', () => {
    expect(isDemoPlaylist({ id: 'playlist:demo' } as Playlist)).toBe(true);
    expect(isDemoPlaylist({ id: 'x', name: 'Vinyl Demo Library' } as Playlist)).toBe(true);
    expect(isDemoPlaylist({ id: 'x', name: 'My Mix' } as Playlist)).toBe(false);
  });
  it('removes demo tracks, playlists, likes, history and stats', () => {
    const out = purgeDemo(base());
    expect(Object.keys(out.tracks)).toEqual(['yt:keep']);
    expect(out.playlists.map((p) => p.id)).toEqual(['playlist:mine']);
    expect(out.liked).toEqual(['yt:keep']);
    expect(out.likedAt['demo:outfoxing']).toBeUndefined();
    expect(out.history.map((h) => h.trackId)).toEqual(['yt:keep']);
    expect(out.stats['demo:outfoxing']).toBeUndefined();
    expect(out.changed).toBe(true);
  });
  it('strips dangling demo ids out of surviving playlists', () => {
    expect(purgeDemo(base()).playlists[0].trackIds).toEqual(['yt:keep']);
  });
  it('tombstones the removals so cloud sync propagates them', () => {
    const t = purgeDemo(base()).tombstones;
    expect(t['track:demo:outfoxing']).toBeGreaterThan(0);
    expect(t['playlist:playlist:demo']).toBeGreaterThan(0);
    expect(t['like:demo:outfoxing']).toBeGreaterThan(0);
  });
  it('is a no-op on a clean library', () => {
    const clean = { ...base(), tracks: { 'yt:keep': song('keep') }, playlists: [], liked: [], likedAt: {}, history: [], stats: {}, tombstones: {} };
    const out = purgeDemo(clean);
    expect(out.changed).toBe(false);
    expect(Object.keys(out.tombstones)).toHaveLength(0);
  });
  it('is idempotent', () => {
    const once = purgeDemo(base());
    const twice = purgeDemo(once);
    expect(twice.changed).toBe(false);
    expect(twice.tracks).toEqual(once.tracks);
  });
});
