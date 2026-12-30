import { describe, expect, it } from 'vitest';
import {
  buildLosslessQuery,
  commonsRowsFromPages,
  commonsSearchUrl,
  formatLosslessLabel,
  gdRowsFromSearch,
  gdSearchUrl,
  gdUrlUrl,
  instableRowsFromSearch,
  instableSearchUrl,
  instableStreamUrl,
  isLosslessCorsSafe,
  matchLosslessTrack,
  searchGdStudioFlac,
  searchInstableFlac,
  searchWikimediaFlac,
} from '../src/lib/lossless';
import type { Track } from '../src/lib/types';

function mkTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'yt:abc12345678',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    duration: 200,
    thumbnail: '',
    source: 'youtube',
    videoId: 'abc12345678',
    addedAt: 1,
    ...overrides,
  };
}

function mkCandidate(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: '68621766',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    duration: 200,
    format: 'FLAC',
    audioQuality: 'HI_RES_LOSSLESS',
    ...overrides,
  };
}

describe('buildLosslessQuery', () => {
  it('strips YouTube video noise, Artist - Title prefixes, and channel suffixes cleanly', () => {
    const q = buildLosslessQuery(mkTrack({
      title: 'The Weeknd - Blinding Lights (Official Music Video) [4K]',
      artist: 'The Weeknd - Topic',
    }));
    expect(q).toBe('blinding lights the weeknd');
  });

  it('keeps featured artist names while cleaning VEVO and ft. punctuation', () => {
    const q = buildLosslessQuery(mkTrack({
      title: 'Starboy ft. Daft Punk (Official Audio)',
      artist: 'TheWeekndVEVO',
    }));
    expect(q).toContain('starboy');
    expect(q).toContain('theweeknd');
    expect(q).toContain('daft punk');
  });
});

describe('matchLosslessTrack', () => {
  it('matches an exact BitChord / EchoMusic addon studio track (even with Artist - Title video naming)', () => {
    const best = matchLosslessTrack(
      mkTrack({ title: 'The Weeknd - Blinding Lights (Official Music Video)', artist: 'The Weeknd - Topic' }),
      [
        mkCandidate({ id: 'wrong', title: 'Save Your Tears' }),
        mkCandidate({ id: 'exact', duration: 201 }),
      ],
    );
    expect(best?.id).toBe('exact');
  });

  it('supports direct Monochrome /search/tracks items with artists array', () => {
    const best = matchLosslessTrack(mkTrack({ title: 'Instant Crush', artist: 'Daft Punk', duration: 337 }), [
      {
        id: 2450123,
        title: 'Instant Crush',
        artists: [{ name: 'Daft Punk' }, { name: 'Julian Casablancas' }],
        duration: 337,
        audioQuality: 'LOSSLESS',
      },
    ]);
    expect(best?.id).toBe('2450123');
  });

  it('rejects remixes, slowed+reverb, live, covers, radio edits, and instrumentals when studio is requested', () => {
    const candidates = [
      mkCandidate({ id: 'remix', title: 'Blinding Lights (Major Lazer Remix)' }),
      mkCandidate({ id: 'slowed', title: 'Blinding Lights (Slowed + Reverb)' }),
      mkCandidate({ id: 'live', title: 'Blinding Lights (Live at SoFi Stadium)' }),
      mkCandidate({ id: 'cover', title: 'Blinding Lights (Acoustic Cover)', artist: 'Some Cover Band' }),
      mkCandidate({ id: 'radio', title: 'Blinding Lights (Radio Edit)' }),
      mkCandidate({ id: 'inst', title: 'Blinding Lights (Instrumental)' }),
    ];
    expect(matchLosslessTrack(mkTrack(), candidates)).toBeNull();
  });

  it('matches a remix only when the user specifically chose a remix', () => {
    const wantRemix = mkTrack({ title: 'Blinding Lights (Chromatics Remix)', duration: 261 });
    const studio = mkCandidate({ id: 'studio', title: 'Blinding Lights', duration: 200 });
    const remix = mkCandidate({ id: 'remix', title: 'Blinding Lights (Chromatics Remix)', duration: 262 });
    expect(matchLosslessTrack(wantRemix, [studio, remix])?.id).toBe('remix');
  });

  it('rejects candidates whose duration drifts beyond 28 seconds', () => {
    const drifted = mkCandidate({ id: 'extended', duration: 245 });
    expect(matchLosslessTrack(mkTrack({ duration: 200 }), [drifted])).toBeNull();
  });

  it('rejects a completely different artist with the same song title', () => {
    const imposter = mkCandidate({ id: 'wrong-artist', artist: 'Kidz Bop Kids' });
    expect(matchLosslessTrack(mkTrack(), [imposter])).toBeNull();
  });
});

describe('formatLosslessLabel', () => {
  it('formats Hi-Res bit-depth and sample-rate accurately', () => {
    expect(formatLosslessLabel({ sampleRate: 96000, bitDepth: 24, quality: 'HI_RES_LOSSLESS' }))
      .toBe('FLAC · 24-bit/96kHz');
  });

  it('formats standard CD lossless accurately', () => {
    expect(formatLosslessLabel({ sampleRate: 44100, bitDepth: 16, quality: 'LOSSLESS' }))
      .toBe('FLAC · 16-bit/44.1kHz');
  });

  it('falls back cleanly when stream metadata omits sampleRate/bitDepth', () => {
    expect(formatLosslessLabel({ quality: 'HI_RES_LOSSLESS' })).toBe('FLAC · Hi-Res');
    expect(formatLosslessLabel({ quality: 'LOSSLESS' })).toBe('FLAC · Lossless');
    expect(formatLosslessLabel()).toBe('FLAC · Lossless');
  });
});

describe('isLosslessCorsSafe', () => {
  it('marks tracks.monochrome.st as corsSafe=false without a custom CORS proxy', () => {
    expect(
      isLosslessCorsSafe(
        'https://tracks.monochrome.st/track/68621766',
        'https://bitchord-monochrome-addon.onrender.com/c',
        '',
      ),
    ).toBe(false);
  });

  it('marks streams routed through customProxy or same-host /play relay as corsSafe=true', () => {
    expect(
      isLosslessCorsSafe(
        'https://tracks.monochrome.st/track/68621766',
        'https://bitchord-monochrome-addon.onrender.com/c',
        'https://my-cors-proxy.example.workers.dev/?url=',
      ),
    ).toBe(true);
    expect(
      isLosslessCorsSafe(
        'https://bitchord-monochrome-addon.onrender.com/c/play?url=https%3A%2F%2Ftracks.monochrome.st%2Ftrack%2F1',
        'https://bitchord-monochrome-addon.onrender.com/c',
        '',
      ),
    ).toBe(true);
  });

  it('marks the built-in pull-source CDNs corsSafe=true (ACAO: * verified live)', () => {
    // Dec-2026 built-ins: GDStudio streams (music.126.net), Wikimedia Commons
    // (upload.wikimedia.org), archive.org delivery hosts.
    expect(isLosslessCorsSafe('https://m801.music.126.net/abc/stream.flac', 'https://music-api.gdstudio.xyz', '')).toBe(true);
    expect(isLosslessCorsSafe('https://upload.wikimedia.org/wikipedia/commons/a/b/file.flac', 'https://commons.wikimedia.org', '')).toBe(true);
    expect(isLosslessCorsSafe('https://ia801409.us.archive.org/1/items/x/song.flac', 'https://archive.org', '')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Dec-2026 built-in FLAC sources (GDStudio / Instable / Commons)      */
/* ------------------------------------------------------------------ */

function jsonFetch(handler: (url: string) => any): typeof fetch {
  return (async (input: any) => {
    const url = String(typeof input === 'string' ? input : input?.url ?? '');
    const body = await handler(url);
    return {
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as Response;
  }) as typeof fetch;
}

describe('GDStudio sounding rows', () => {
  it('builds br=999 endpoints and reshapes search rows (no duration = 0)', () => {
    expect(gdSearchUrl('Daft Punk Get Lucky')).toContain('types=search&source=netease');
    expect(gdUrlUrl('26349642')).toContain('types=url');
    expect(gdUrlUrl('26349642')).toContain('br=999');
    const rows = gdRowsFromSearch([
      { id: '26349642', name: 'Get Lucky', artist: ['Daft Punk', 'Pharrell Williams'], album: 'Random Access Memories' },
      { id: '', name: 'No Id Song', artist: ['X'] },
      { id: '26349642', name: 'Duplicate Row', artist: ['Daft Punk'] },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'netease:26349642', title: 'Get Lucky', artist: 'Daft Punk, Pharrell Williams', duration: 0, format: 'flac' });
  });

  it('a GDStudio row matches the strict track matcher despite duration 0', () => {
    const rows = gdRowsFromSearch([
      { id: '26349642', name: 'Get Lucky', artist: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'], album: 'Random Access Memories' },
    ]);
    const m = matchLosslessTrack(
      mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }),
      rows,
    );
    expect(m?.id).toBe('netease:26349642');
  });

  it('searchGdStudioFlac resolves a br=999 URL per matched row via fake fetch', async () => {
    const seen: string[] = [];
    const fetchImpl = jsonFetch((url) => {
      seen.push(url);
      if (url.includes('types=search')) {
        return [{ id: '26349642', name: 'Get Lucky', artist: ['Daft Punk'], album: 'Random Access Memories' }];
      }
      if (url.includes('types=url')) {
        expect(url).toContain('br=999');
        return { url: 'https://m801.music.126.net/x/stream.flac', br: 999, size: 24000000 };
      }
      throw new Error('unexpected url ' + url);
    });
    const rows = await searchGdStudioFlac(mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }), fetchImpl, 2000);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('netease:26349642');
    expect(rows[0].url).toContain('music.126.net');
    expect(seen.some((u) => u.includes('types=url'))).toBe(true);
  });
});

describe('Instable sounding rows', () => {
  it('reshapes Qobuz items: version into title, kHz to Hz, ms guard', () => {
    expect(instableSearchUrl('x y')).toContain('/api/search?q=x%20y');
    expect(instableStreamUrl('12861286', 27)).toContain('/api/player/stream/12861286?quality=27');
    const rows = instableRowsFromSearch([
      {
        id: 12861286,
        title: 'Get Lucky',
        version: 'Radio Edit',
        duration: 367,
        maximum_bit_depth: 24,
        maximum_sampling_rate: 44.1,
        performer: { name: 'Daft Punk' },
        artists: [{ name: 'Daft Punk' }, { name: 'Pharrell Williams' }],
        album: { title: 'Random Access Memories' },
      },
      { id: 999, title: 'Not Streamable', duration: 100, performer: { name: 'Daft Punk' }, streamable: false },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Get Lucky (Radio Edit)');
    expect(rows[0].artist.toLowerCase()).toContain('daft punk');
    expect(rows[0].bitDepth).toBe(24);
    expect(rows[0].sampleRate).toBe(44100);
  });

  it('searchInstableFlac sends the dummy bearer and rejects sample previews', async () => {
    const auths: string[] = [];
    const fetchImpl = (async (input: any, init: any) => {
      const url = String(typeof input === 'string' ? input : input?.url ?? '');
      auths.push(String(init?.headers?.Authorization ?? ''));
      const body = url.includes('/api/search')
        ? { success: true, data: { tracks: { items: [
            { id: 12861286, title: 'Get Lucky', duration: 367, maximum_bit_depth: 24, maximum_sampling_rate: 44.1, performer: { name: 'Daft Punk' }, album: { title: 'Random Access Memories' } },
          ] } } }
        : url.includes('quality=27')
          ? { url: 'https://stream.example/preview.flac', sample: true }
          : { url: 'https://stream.example/full.flac', sample: false };
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;
    const rows = await searchInstableFlac(mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }), fetchImpl, 2000, 'hires');
    expect(auths.every((a) => a === 'Bearer instable-public')).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0].url).toBe('https://stream.example/full.flac');
  });
});

describe('Wikimedia Commons sounding rows', () => {
  it('builds the origin=* search URL and filters non-FLAC / out-of-window files', () => {
    expect(commonsSearchUrl('Beethoven Moonlight')).toContain('origin=*');
    const rows = commonsRowsFromPages([
      { title: 'File:Beethoven - Egmont Overture, Op. 84 (Musopen Symphony).flac', imageinfo: [{ url: 'https://upload.wikimedia.org/x.flac', mime: 'audio/flac', duration: 540.9 }] },
      { title: 'File:Too short.flac', imageinfo: [{ url: 'https://upload.wikimedia.org/y.flac', mime: 'audio/flac', duration: 5 }] },
      { title: 'File:Midi version.mid', imageinfo: [{ url: 'https://upload.wikimedia.org/z.mid', mime: 'audio/midi', duration: 300 }] },
      { title: 'File:Audio ogg.ogg', imageinfo: [{ url: 'https://upload.wikimedia.org/a.ogg', mime: 'application/ogg', duration: 200 }] },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Beethoven - Egmont Overture, Op. 84 (Musopen Symphony)');
    expect(rows[0].artistFallback).toBe(true);
    expect(rows[0].duration).toBe(541);
  });

  it('searchWikimediaFlac returns direct FLAC rows via fake fetch', async () => {
    const fetchImpl = jsonFetch((url) => {
      expect(url).toContain('commons.wikimedia.org');
      return { query: { pages: {
        1: { title: 'File:Beethoven - Egmont Overture, Op. 84 (Musopen Symphony).flac', imageinfo: [{ url: 'https://upload.wikimedia.org/x.flac', mime: 'audio/flac', duration: 540.9 }] },
      } } };
    });
    const rows = await searchWikimediaFlac(mkTrack({ title: 'Beethoven Egmont Overture', artist: 'Ludwig van Beethoven', duration: 541 }), fetchImpl, 2000);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].url).toContain('upload.wikimedia.org');
  });
});

describe('isLosslessCorsSafe built-ins (Dec 2026)', () => {
  it('marks music.126.net / upload.wikimedia.org / archive.org hosts corsSafe', () => {
    expect(isLosslessCorsSafe('https://m801.music.126.net/a/b.flac', 'https://music-api.gdstudio.xyz', '')).toBe(true);
    expect(isLosslessCorsSafe('https://upload.wikimedia.org/wikipedia/commons/x.flac', 'https://commons.wikimedia.org', '')).toBe(true);
    expect(isLosslessCorsSafe('https://ia801409.us.archive.org/1/items/x/f.flac', 'https://archive.org', '')).toBe(true);
    // Unknown commercial CDNs stay untrusted without a proxy.
    expect(isLosslessCorsSafe('https://unknown-cdn.example.com/f.flac', 'https://instable.arcod.xyz', '')).toBe(false);
  });
});

describe('GDStudio transport fallback (CORS-blocked direct)', () => {
  it('falls back to a public CORS relay when direct fetches are blocked', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (input: any) => {
      const url = String(typeof input === 'string' ? input : input?.url ?? '');
      seen.push(url);
      if (!url.includes('allorigins') && !url.includes('codetabs')) {
        // Simulate the browser CORS block: TypeError, no response at all.
        throw new TypeError('Failed to fetch');
      }
      const decoded = decodeURIComponent(url);
      const body = decoded.includes('types=url')
        ? { url: 'https://m801.music.126.net/x/stream.flac', br: 999 }
        : [{ id: '26349642', name: 'Get Lucky', artist: ['Daft Punk'], album: 'Random Access Memories' }];
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;
    const rows = await searchGdStudioFlac(
      mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }),
      fetchImpl,
      3000,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].id).toBe('netease:26349642');
    expect(rows[0].url).toContain('music.126.net');
    expect(seen.some((u) => u.includes('allorigins'))).toBe(true);
  });

  it('gives up cleanly (empty list) when every transport fails', async () => {
    const fetchImpl = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
    const rows = await searchGdStudioFlac(
      mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }),
      fetchImpl,
      2500,
    );
    expect(rows).toEqual([]);
  });
});

describe('Instable variant fallback', () => {
  it('tries the second query wording when the first returns no tracks', async () => {
    let searchCalls = 0;
    const fetchImpl = (async (input: any) => {
      const url = String(typeof input === 'string' ? input : input?.url ?? '');
      const body = url.includes('/api/search')
        ? (++searchCalls === 1
            ? { success: true, data: { tracks: { items: [] } } }
            : { success: true, data: { tracks: { items: [
                { id: 12861286, title: 'Get Lucky', duration: 367, maximum_bit_depth: 24, maximum_sampling_rate: 44.1, performer: { name: 'Daft Punk' }, album: { title: 'Random Access Memories' } },
              ] } } })
        : { url: 'https://stream.example/full.flac', sample: false };
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as typeof fetch;
    const rows = await searchInstableFlac(
      mkTrack({ title: 'Get Lucky', artist: 'Daft Punk', duration: 367 }),
      fetchImpl,
      3000,
      'lossless',
    );
    expect(searchCalls).toBe(2);
    expect(rows).toHaveLength(1);
    expect(rows[0].url).toBe('https://stream.example/full.flac');
  });
});
