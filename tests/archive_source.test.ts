import { describe, expect, it, vi } from 'vitest';
import {
  ARCHIVE_BASE,
  iaArtistOf,
  iaDownloadUrl,
  iaFieldedSearchUrl,
  iaRowsFromMetadata,
  iaSearchUrl,
  iaSeconds,
  iaTitleFromFilename,
  matchLosslessTrack,
  searchArchiveOrgFlac,
} from '../src/lib/lossless';
import type { Track } from '../src/lib/types';

function mkTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'yt:aaaaaaaaaaa',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    duration: 200,
    thumbnail: '',
    source: 'youtube',
    videoId: 'aaaaaaaaaaa',
    addedAt: 1,
    ...overrides,
  };
}

describe('iaTitleFromFilename', () => {
  it('strips extension, underscores, leading track numbers and folders', () => {
    expect(iaTitleFromFilename('01 - Blinding Lights.flac')).toBe('Blinding Lights');
    expect(iaTitleFromFilename('Blinding_Lights.flac')).toBe('Blinding Lights');
    expect(iaTitleFromFilename('album/03. Blinding Lights.FLAC')).toBe('Blinding Lights');
  });

  it('never returns an empty title for odd-but-real names', () => {
    expect(iaTitleFromFilename('track.flac')).toBe('track');
    expect(iaTitleFromFilename('')).toBe('');
  });
});

describe('iaSeconds', () => {
  it('rounds numeric seconds and rejects garbage', () => {
    expect(iaSeconds('200.53')).toBe(201);
    expect(iaSeconds(200)).toBe(200);
    expect(iaSeconds('later')).toBe(0);
    expect(iaSeconds(-5)).toBe(0);
    expect(iaSeconds(undefined)).toBe(0);
  });
});

describe('iaArtistOf', () => {
  it('takes the first creator whether string or array', () => {
    expect(iaArtistOf({ creator: 'The Weeknd' }, {})).toBe('The Weeknd');
    expect(iaArtistOf({ creator: ['The Weeknd', 'Daft Punk'] }, {})).toBe('The Weeknd');
    expect(iaArtistOf({}, { creator: 'Fallback Artist' })).toBe('Fallback Artist');
    expect(iaArtistOf({}, {})).toBe('');
  });
});

describe('iaDownloadUrl', () => {
  it('encodes identifier and keeps path separators inside filenames', () => {
    expect(iaDownloadUrl('abc/def', 'folder/01 - Song.flac')).toBe(
      `${ARCHIVE_BASE}/download/abc%2Fdef/folder/01%20-%20Song.flac`,
    );
  });
});

describe('iaSearchUrl', () => {
  it('is free-text over mediatype audio + format Flac (the proven query shape)', () => {
    const url = iaSearchUrl('blinding lights the weeknd');
    expect(url).toContain(`${ARCHIVE_BASE}/advancedsearch.php`);
    expect(decodeURIComponent(url)).toContain('mediatype:(audio) AND format:(Flac) AND (blinding lights the weeknd)');
    expect(url).toContain('output=json');
  });

  it('fielded search phrase-matches title and creator for precision', () => {
    const url = iaFieldedSearchUrl('So What', 'Miles Davis');
    const q = decodeURIComponent(url);
    expect(q).toContain('title:("So What")');
    expect(q).toContain('creator:("Miles Davis")');
    expect(q).toContain('format:(Flac)');
    // Quotes inside values are escaped, never break the query apart.
    expect(decodeURIComponent(iaFieldedSearchUrl('Say "What"', ''))).toContain('title:("Say \\"What\\"")');
  });
});

describe('iaRowsFromMetadata', () => {
  const doc = { identifier: 'some-item', title: 'Album Name', creator: 'The Weeknd' };
  const payload = {
    metadata: { title: 'Album Name' },
    files: [
      { name: '01 - Other Song.flac', length: '195.00' },
      { name: '02 - Blinding Lights.flac', length: '200.10' },
      { name: 'spectrogram.png', length: '200' },
      { name: 'notes.txt', length: '10' },
      { name: '__ia_meta.json', length: '1' },
      { name: 'huge-set.flac', length: '7200' },
      { name: 'way-too-short.flac', length: '8' },
    ],
  };

  it('keeps only playable FLAC rows with plausible lengths and clean titles', () => {
    const rows = iaRowsFromMetadata(doc, payload);
    expect(rows.map((r) => r.title)).toEqual(['Other Song', 'Blinding Lights']);
    expect(rows[0]).toMatchObject({
      id: 'some-item|01 - Other Song.flac',
      artist: 'The Weeknd',
      album: 'Album Name',
      format: 'flac',
      audioQuality: 'LOSSLESS',
      url: `${ARCHIVE_BASE}/download/some-item/01%20-%20Other%20Song.flac`,
    });
    expect(rows.every((r) => r.duration > 0)).toBe(true);
  });

  it('orders rows by duration distance when the track length is known', () => {
    const rows = iaRowsFromMetadata(doc, payload, 200);
    expect(rows[0].title).toBe('Blinding Lights');
  });

  it('returns nothing for an item without files or identifier', () => {
    expect(iaRowsFromMetadata(doc, { files: [] })).toEqual([]);
    expect(iaRowsFromMetadata({}, payload)).toEqual([]);
  });
});

describe('searchArchiveOrgFlac', () => {
  const docs = { response: { docs: [{ identifier: 'live-tape', title: 'Live', creator: 'The Weeknd' }] } };
  const meta = {
    metadata: { creator: 'The Weeknd' },
    files: [{ name: 'Blinding Lights.flac', length: '200' }],
  };

  it('turns search + metadata into matcher-shaped rows', async () => {
    const fetchImpl = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('advancedsearch')) return { ok: true, json: async () => docs } as any;
      if (u.includes('/metadata/')) return { ok: true, json: async () => meta } as any;
      throw new Error('unexpected url ' + u);
    }) as any;
    const rows = await searchArchiveOrgFlac(mkTrack(), fetchImpl, 4000);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: 'Blinding Lights', artist: 'The Weeknd', duration: 200 });
    expect(rows[0].url).toContain('/download/live-tape/');
  });

  it('falls through to free-text rows when every fielded probe misses', async () => {
    const fetchImpl = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('advancedsearch')) {
        const fielded = decodeURIComponent(u).includes('title:("');
        return { ok: true, json: async () => (fielded ? { response: { docs: [] } } : docs) } as any;
      }
      return { ok: true, json: async () => meta } as any;
    }) as any;
    const rows = await searchArchiveOrgFlac(mkTrack(), fetchImpl, 4000);
    expect(rows).toHaveLength(1);
  });

  it('returns [] on network failure without throwing', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline'); }) as any;
    await expect(searchArchiveOrgFlac(mkTrack(), fetchImpl, 1000)).resolves.toEqual([]);
  });

  it('fires fielded and free-text probes together and merges their docs', async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('advancedsearch')) {
        urls.push(u);
        const fielded = decodeURIComponent(u).includes('title:("');
        return { ok: true, json: async () => (fielded ? { response: { docs: [] } } : docs) } as any;
      }
      return { ok: true, json: async () => meta } as any;
    }) as any;
    const rows = await searchArchiveOrgFlac(mkTrack(), fetchImpl, 4000);
    expect(urls.length).toBeGreaterThanOrEqual(2);
    expect(urls.some((u) => decodeURIComponent(u).includes('title:("'))).toBe(true);
    expect(urls.some((u) => !decodeURIComponent(u).includes('title:("'))).toBe(true);
    expect(rows).toHaveLength(1);
  });

  it('honours artistFallback: an uploader-named row still matches on title+duration', () => {
    const item = {
      id: 'i|01 - Blinding Lights.flac',
      title: 'Blinding Lights',
      artist: 'some-uploader-42',
      album: 'Live Tape',
      duration: 200,
      format: 'flac',
      audioQuality: 'LOSSLESS',
      artistFallback: true,
      url: 'https://example/stream.flac',
    };
    const match = matchLosslessTrack(mkTrack(), [item]);
    expect(match).not.toBeNull();
    // Without the flag the same row is correctly rejected for the credit.
    const strict = matchLosslessTrack(mkTrack(), [{ ...item, artistFallback: false }]);
    expect(strict).toBeNull();
  });

  it('feeds matchLosslessTrack a row the strict matcher accepts with a directUrl', async () => {
    const fetchImpl = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('advancedsearch')) return { ok: true, json: async () => docs } as any;
      return { ok: true, json: async () => meta } as any;
    }) as any;
    const rows = await searchArchiveOrgFlac(mkTrack(), fetchImpl, 4000);
    const match = matchLosslessTrack(mkTrack(), rows);
    expect(match).not.toBeNull();
    expect(match?.directUrl).toContain(`${ARCHIVE_BASE}/download/live-tape/`);
    expect(match?.duration).toBe(200);
  });
});
