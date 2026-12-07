import { describe, it, expect } from 'vitest';
import { parseTasteFile, detectLinkProvider, summarizePayload, PROVIDER_LABEL } from '../src/lib/tasteSync';
import { hasTasteSignal, tasteSignature, splitArtistCredits, cleanArtistName } from '../src/lib/taste';
// Raw source is only available under Vitest's node runner; the production build
// type-checks this file, so read it through a guarded Vite raw import.
import controllerSource from '../src/player/controller.ts?raw';
const CONTROLLER_SRC: string = typeof controllerSource === 'string' ? controllerSource : '';
import type { FollowedArtist, HistoryEntry, Playlist, PlayStat } from '../src/lib/types';

const empty = { history: [] as HistoryEntry[], liked: [] as string[], stats: {} as Record<string, PlayStat>, following: [] as FollowedArtist[], playlists: [] as Playlist[] };

describe('cold-start taste gate (item #6 / #8)', () => {
  it('shows nothing personalized for a brand-new user', () => {
    expect(hasTasteSignal(empty)).toBe(false);
  });

  it('requires ≥1s of real listening — a 0.4s tap is not taste', () => {
    expect(hasTasteSignal({ ...empty, history: [{ trackId: 'a', at: 1, seconds: 0.4 }] })).toBe(false);
    expect(hasTasteSignal({ ...empty, history: [{ trackId: 'a', at: 1, seconds: 1.2 }] })).toBe(true);
  });

  it('ignores skipped listens but accepts a like, follow, curated playlist or search intent', () => {
    expect(hasTasteSignal({ ...empty, history: [{ trackId: 'a', at: 1, seconds: 30, skipped: true }] })).toBe(false);
    expect(hasTasteSignal({ ...empty, liked: ['t1'] })).toBe(true);
    expect(hasTasteSignal({ ...empty, following: [{ id: 'c1', name: 'Radiohead', addedAt: 1 }] })).toBe(true);
    expect(hasTasteSignal({ ...empty, playlists: [{ id: 'p1', name: 'Mine', trackIds: ['a'], createdAt: 1, updatedAt: 1 }] })).toBe(true);
    expect(hasTasteSignal({ ...empty, searchHistory: ['arctic monkeys'] })).toBe(true);
    expect(hasTasteSignal({ ...empty, searchHistory: ['a'] })).toBe(false);
  });

  it('treats auto-followed artists and generated mixes as non-signal', () => {
    expect(hasTasteSignal({ ...empty, following: [{ id: 'c1', name: 'X', addedAt: 1, auto: true }] })).toBe(false);
    expect(hasTasteSignal({
      ...empty,
      playlists: [{ id: 'p1', name: 'Daily Mix', trackIds: ['a'], createdAt: 1, updatedAt: 1, tags: ['vinyl-suggestion'] }],
    })).toBe(false);
  });

  it('taste signature changes the instant a metric changes (live mix refresh)', () => {
    const a = tasteSignature({ ...empty, history: [], stats: {} });
    const b = tasteSignature({ ...empty, history: [{ trackId: 'x', at: 1, seconds: 20 }], stats: {} });
    const c = tasteSignature({ ...empty, history: [], stats: { x: { trackId: 'x', count: 3, seconds: 500, lastPlayed: 1, skips: 0 } } });
    expect(a).not.toBe(b);
    expect(b).not.toBe(c);
  });

  it('splits featured credits so artist frequency is not inflated', () => {
    expect(splitArtistCredits('Drake feat. Future')).toEqual(['Drake', 'Future']);
    expect(splitArtistCredits('Calvin Harris & Dua Lipa')).toEqual(['Calvin Harris', 'Dua Lipa']);
    expect(cleanArtistName('Arijit Singh - Topic')).toBe('Arijit Singh');
  });
});

describe('taste sync link detection (item #16 mode 1)', () => {
  it('detects every supported provider', () => {
    expect(detectLinkProvider('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toBe('spotify');
    expect(detectLinkProvider('https://music.youtube.com/playlist?list=OLAK5uy_abc')).toBe('youtube');
    expect(detectLinkProvider('https://music.apple.com/us/playlist/chill/pl.u-abc123')).toBe('applemusic');
    expect(detectLinkProvider('https://www.deezer.com/en/playlist/908622995')).toBe('deezer');
  });

  it('rejects arbitrary links and plain text', () => {
    expect(detectLinkProvider('https://example.com/playlist/1')).toBeNull();
    expect(detectLinkProvider('not a url')).toBeNull();
  });

  it('has a human label for every provider it can return', () => {
    for (const p of ['spotify', 'youtube', 'applemusic', 'deezer', 'lastfm', 'listenbrainz'] as const) {
      expect(PROVIDER_LABEL[p]).toBeTruthy();
    }
  });
});

describe('taste sync local file parsing (item #16 mode 3)', () => {
  it('parses Spotify StreamingHistory_music_*.json with repeat counts', () => {
    const json = JSON.stringify([
      { endTime: '2024-01-02 10:00', artistName: 'Radiohead', trackName: 'Weird Fishes', msPlayed: 300000 },
      { endTime: '2024-01-03 11:00', artistName: 'Radiohead', trackName: 'Weird Fishes', msPlayed: 301000 },
      { endTime: '2024-01-04 12:00', artistName: 'Björk', trackName: 'Jóga', msPlayed: 250000 },
    ]);
    const p = parseTasteFile(json, 'StreamingHistory_music_0.json');
    expect(p.source).toBe('Spotify streaming history');
    expect(p.tracks.find((t) => t.title === 'Weird Fishes')?.plays).toBe(2);
    expect(p.artists[0].name).toBe('Radiohead');
    expect(p.artists[0].plays).toBe(2);
    expect(p.totalPlays).toBe(3);
  });

  it('parses the newer Spotify extended streaming history field names', () => {
    const json = JSON.stringify([{
      ts: '2024-02-01T09:00:00Z',
      master_metadata_track_name: 'Nightcall',
      master_metadata_album_artist_name: 'Kavinsky',
      master_metadata_album_album_name: 'OutRun',
      ms_played: 240000,
    }]);
    const p = parseTasteFile(json, 'endsong_0.json');
    expect(p.tracks[0]).toMatchObject({ title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' });
  });

  it('parses Spotify YourLibrary.json likes + artists', () => {
    const json = JSON.stringify({
      tracks: [{ track: 'Svefn-g-englar', artist: 'Sigur Rós', album: 'Ágætis byrjun' }],
      artists: [{ name: 'Sigur Rós' }],
    });
    const p = parseTasteFile(json, 'YourLibrary.json');
    expect(p.likes).toHaveLength(1);
    expect(p.likes[0]).toEqual({ title: 'Svefn-g-englar', artist: 'Sigur Rós' });
    expect(p.artists[0].name).toBe('Sigur Rós');
  });

  it('parses Exportify CSV with quoted fields, album + play count columns', () => {
    const csv = [
      'Track URI,Track Name,Artist Name(s),Album Name,Play Count',
      'spotify:track:1,"Weird Fishes / Arpeggi","Radiohead","In Rainbows",12',
      'spotify:track:2,"Jóga, Vespertine Mix","Björk","Vespertine",4',
    ].join('\n');
    const p = parseTasteFile(csv, 'exportify.csv');
    expect(p.source).toBe('Exportify CSV');
    expect(p.tracks).toHaveLength(2);
    expect(p.tracks.find((t) => t.artist === 'Björk')?.title).toBe('Jóga, Vespertine Mix');
    expect(p.playlists[0].items).toHaveLength(2);
    expect(p.totalPlays).toBe(16);
  });

  it('parses Apple Music plist XML exports with play counts', () => {
    const xml = `<?xml version="1.0"?><plist version="1.0"><dict><key>Tracks</key><dict>
      <key>1</key><dict><key>Name</key><string>Pyramids</string><key>Artist</key><string>Frank Ocean</string><key>Album</key><string>channel ORANGE</string><key>Play Count</key><string>9</string></dict>
      <key>2</key><dict><key>Name</key><string>Ivy</string><key>Artist</key><string>Frank Ocean</string><key>Album</key><string>Blonde</string><key>Play Count</key><string>3</string></dict>
    </dict></dict></plist>`;
    const p = parseTasteFile(xml, 'Library.xml');
    expect(p.source).toBe('Apple Music library XML');
    expect(p.tracks.map((t) => t.title)).toEqual(expect.arrayContaining(['Pyramids', 'Ivy']));
    expect(p.totalPlays).toBe(12);
    expect(p.artists[0].name).toBe('Frank Ocean');
  });

  it('parses a YouTube Music Takeout CSV', () => {
    const csv = 'Video ID,Title,Channel,Plays\nabc,Weird Fishes - Radiohead,Radiohead - Topic,7\n';
    const p = parseTasteFile(csv, 'youtube-takeout.csv');
    expect(p.source).toBe('YouTube Music Takeout CSV');
    expect(p.tracks[0]).toMatchObject({ title: 'Weird Fishes - Radiohead', artist: 'Radiohead' });
    expect(p.totalPlays).toBe(7);
  });

  it('falls back to "Artist - Song" text lines and never throws on junk', () => {
    const p = parseTasteFile('Radiohead - Weird Fishes\nBjörk - Jóga', 'notes.txt');
    expect(p.tracks.map((t) => t.artist)).toEqual(['Radiohead', 'Björk']);
    const junk = parseTasteFile('', 'empty.csv');
    expect(junk.tracks).toHaveLength(0);
    expect(summarizePayload(junk)).toContain('0 artists');
    expect(() => parseTasteFile('{ broken json', 'x.json')).not.toThrow();
    expect(() => parseTasteFile('!!!!', 'weird.bin')).not.toThrow();
  });
});

describe('MediaSession artwork for Dynamic Island / lock screen (#3)', () => {
  it('always advertises the local PWA icons so the OS tile is never blank', async () => {
    if (!CONTROLLER_SRC) return;
    const src = CONTROLLER_SRC;
    for (const size of ['180x180', '192x192', '512x512']) {
      expect(src).toContain(`sizes: '${size}'`);
    }
    // Real artwork is multi-size AND the guaranteed-local icons are appended.
    expect(src).toMatch(/artwork\.push\(\.\.\.localArtwork\)/);
    expect(src).toMatch(/setPositionState/);
    expect(src).toMatch(/audioSession\.type !== 'playback'/);
  });
});
