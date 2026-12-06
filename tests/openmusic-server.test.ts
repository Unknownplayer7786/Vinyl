import { describe, expect, it } from 'vitest';
import {
  isMediaServerConfigured,
  mapJellyfinItem,
  mapSubsonicSong,
  md5Hex,
  normalizeServerBase,
} from '../src/lib/mediaserver';
import { mapAudiusTrack, mapJamendoTrack } from '../src/lib/openmusic';
import { canonicalArtist, diversifyMixTracks, buildLocalSuggestions } from '../src/lib/recommend';
import { buildTasteProfile } from '../src/lib/taste';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';
import type { LibraryState } from '../src/state/library';
import type { MediaServerConfig, Track } from '../src/lib/types';

describe('md5Hex (RFC 1321 Subsonic auth vectors)', () => {
  it('matches official RFC 1321 test vectors and multi-block strings', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('a')).toBe('0cc175b9c0f1b6a831c399e269772661');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(md5Hex('abcdefghijklmnopqrstuvwxyz')).toBe('c3fcd3d76192e4007dfb496cca67e13b');
    expect(md5Hex('12345678901234567890123456789012345678901234567890123456789012345678901234567890'))
      .toBe('57edf4a22be3c955ac49da2e2107b67a');
  });
});

describe('Navidrome / Subsonic / Jellyfin mappers & defensive dataset handling', () => {
  const subCfg: MediaServerConfig = {
    enabled: true,
    type: 'subsonic',
    url: 'https://navidrome.local:4533/rest/',
    username: 'alice',
    password: 'secret',
    apiKey: '',
  };

  it('normalizes server URLs and strips trailing /rest cleanly', () => {
    expect(normalizeServerBase('https://navidrome.local:4533/rest/')).toBe('https://navidrome.local:4533');
    expect(normalizeServerBase('192.168.1.25:8096/')).toBe('https://192.168.1.25:8096');
    expect(normalizeServerBase('')).toBe('');
  });

  it('maps Subsonic FLAC tracks in lossless vs low-data mode and rejects malformed rows', () => {
    const flac = mapSubsonicSong(
      { id: 'tr-99', title: 'Veridis Quo', artist: 'Daft Punk', album: 'Discovery', duration: 345, suffix: 'flac', coverArt: 'al-1' },
      subCfg,
      false,
    );
    expect(flac?.id).toBe('subsonic:tr-99');
    expect(flac?.mime).toBe('audio/flac');
    expect(flac?.url).toContain('maxBitRate=0');

    const low = mapSubsonicSong(
      { id: 'tr-99', title: 'Veridis Quo', artist: 'Daft Punk', duration: 345, suffix: 'flac' },
      subCfg,
      true,
    );
    expect(low?.mime).toBe('audio/mpeg');
    expect(low?.url).toContain('maxBitRate=128');

    expect(mapSubsonicSong(null, subCfg)).toBeNull();
    expect(mapSubsonicSong({ id: '', title: '' }, subCfg)).toBeNull();
  });

  it('maps Jellyfin Audio items accurately and converts RunTimeTicks', () => {
    const jf = mapJellyfinItem(
      {
        Id: 'jf-42',
        Name: 'Everything In Its Right Place',
        Artists: ['Radiohead'],
        Album: 'Kid A',
        RunTimeTicks: 251_0000000,
        Container: 'flac',
        ImageTags: { Primary: 'tag1' },
      },
      'https://jf.example.com',
      'tok123',
      'user1',
      false,
    );
    expect(jf?.id).toBe('jellyfin:jf-42');
    expect(jf?.duration).toBe(251);
    expect(jf?.mime).toBe('audio/flac');
    expect(jf?.url).toContain('MaxStreamingBitrate=999999999');
    expect(isMediaServerConfigured(subCfg)).toBe(true);
    expect(isMediaServerConfigured({ ...subCfg, enabled: false })).toBe(false);
  });
});

describe('Audius & Jamendo dataset mappers', () => {
  it('maps streamable Audius tracks and filters deleted/unstreamable entries', () => {
    const good = mapAudiusTrack({
      id: 'ZRRBr6',
      title: 'Midnight Drive',
      duration: 198,
      genre: 'Electronic',
      user: { name: 'SynthRunner' },
      artwork: { '480x480': 'https://img.audius.co/cover.jpg' },
    });
    expect(good?.id).toBe('audius:ZRRBr6');
    expect(good?.source).toBe('audius');
    expect(good?.url).toContain('/v1/tracks/ZRRBr6/stream');

    expect(mapAudiusTrack({ id: 'x', title: 'Deleted', is_delete: true })).toBeNull();
    expect(mapAudiusTrack({ id: 'x', title: 'Locked', is_streamable: false })).toBeNull();
  });

  it('maps Jamendo tracks, upgrades http URLs, and rejects missing audio links', () => {
    const good = mapJamendoTrack({
      id: 2069449,
      name: 'Cosmic Inspiration',
      artist_name: 'ZaharVips',
      album_name: 'Nebula',
      duration: 184,
      image: 'http://img.jamendo.com/1.jpg',
      audio: 'http://prod-1.storage.jamendo.com/?trackid=2069449',
    });
    expect(good?.id).toBe('jamendo:2069449');
    expect(good?.url?.startsWith('https://')).toBe(true);
    expect(good?.thumbnail?.startsWith('https://')).toBe(true);
    expect(mapJamendoTrack({ id: 1, name: 'No Audio', audio: '' })).toBeNull();
  });
});

describe('Spotify-style Multi-Artist Mix Diversification', () => {
  it('caps per-artist dominance, prevents back-to-back same-artist clumping, and blends multiple artists', () => {
    const artists = [
      'The Weeknd', 'Daft Punk', 'SZA', 'Frank Ocean',
      'Disclosure', 'Justice', 'Tame Impala', 'Kavinsky',
    ];
    const tracks: Track[] = [];
    // Put 10 tracks by The Weeknd in one playlist + 2 tracks each for 7 other artists
    for (let i = 0; i < 10; i++) {
      tracks.push({
        id: `yt:wknd-${i}`,
        title: `Weeknd Song ${i}`,
        artist: i % 2 === 0 ? 'The Weeknd' : 'The Weeknd - Topic',
        duration: 200,
        source: 'youtube',
        videoId: `wknd000000${i}`,
        thumbnail: `https://img.example/wknd-${i}.jpg`,
      });
    }
    artists.slice(1).forEach((artist, ai) => {
      for (let j = 0; j < 2; j++) {
        tracks.push({
          id: `yt:peer-${ai}-${j}`,
          title: `${artist} Cut ${j}`,
          artist,
          duration: 210,
          source: 'youtube',
          videoId: `peer000${ai}00${j}`,
          thumbnail: `https://img.example/${ai}-${j}.jpg`,
        });
      }
    });

    const trackMap: Record<string, Track> = {};
    for (const t of tracks) trackMap[t.id] = t;

    const lib: LibraryState = {
      tracks: trackMap,
      playlists: [{
        id: 'playlist:mono',
        name: 'Mono Playlist',
        trackIds: tracks.slice(0, 10).map((t) => t.id),
        createdAt: 1,
        updatedAt: 1,
      }],
      liked: ['yt:wknd-0', 'yt:peer-0-0', 'yt:peer-1-0'],
      likedAt: {},
      history: [
        { trackId: 'yt:wknd-0', at: Date.now() - 1000, seconds: 190, duration: 200, completed: 0.95 },
        { trackId: 'yt:peer-0-0', at: Date.now() - 2000, seconds: 200, duration: 210, completed: 0.95 },
      ],
      stats: {
        'yt:wknd-0': { trackId: 'yt:wknd-0', count: 5, seconds: 950, lastPlayed: Date.now() - 1000 },
        'yt:peer-0-0': { trackId: 'yt:peer-0-0', count: 3, seconds: 600, lastPlayed: Date.now() - 2000 },
      },
      searchHistory: [],
      settings: DEFAULT_SETTINGS,
      following: [],
      drops: [],
      sync: { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} },
      tombstones: {},
      settingsUpdatedAt: 1,
      tasteClearedAt: 0,
      ready: true,
    };

    const profile = buildTasteProfile(lib);
    const mix = diversifyMixTracks(tracks, profile, lib, { limit: 16, maxPerArtist: 3 });

    // 1. At most 3 tracks by The Weeknd (including "- Topic" variant!)
    const weekndCount = mix.filter((t) => canonicalArtist(t).includes('weeknd')).length;
    expect(weekndCount).toBeLessThanOrEqual(3);

    // 2. Spans at least 7 distinct artists
    const uniqueArtists = new Set(mix.map(canonicalArtist)).size;
    expect(uniqueArtists).toBeGreaterThanOrEqual(7);

    // 3. Zero back-to-back tracks by the same artist
    for (let i = 1; i < mix.length; i++) {
      expect(canonicalArtist(mix[i])).not.toBe(canonicalArtist(mix[i - 1]));
    }

    // 4. Local suggestions include 4-artist collage & multi-artist "Featuring ..." description
    const suggestions = buildLocalSuggestions(profile, lib);
    const daily = suggestions.find((s) => s.kind === 'daily');
    expect(daily).toBeTruthy();
    expect(daily!.artistCount).toBeGreaterThanOrEqual(5);
    expect(daily!.description).toContain('Featuring');
    expect(daily!.collage?.length).toBe(4);
  });
});
