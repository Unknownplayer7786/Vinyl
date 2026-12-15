import { describe, expect, it } from 'vitest';
import {
  buildLosslessQuery,
  losslessQueryVariants,
  matchLosslessCandidates,
  probeAudioUrl,
  rankLosslessCandidates,
  sniffAudioKind,
} from '../src/lib/lossless';
import type { Track } from '../src/lib/types';

const flac = (...b: number[]) => new Uint8Array(b);
const track = (title: string, artist: string, duration = 200) =>
  ({ id: 't', title, artist, duration, source: 'youtube', videoId: 'v' } as unknown as Track);

describe('sniffing the first bytes', () => {
  it('recognises real FLAC, MP3, Ogg and MP4 from magic numbers', () => {
    expect(sniffAudioKind(flac(0x66, 0x4c, 0x61, 0x43))).toBe('flac'); // fLaC
    expect(sniffAudioKind(flac(0x49, 0x44, 0x33, 0x04))).toBe('mp3');  // ID3
    expect(sniffAudioKind(flac(0xff, 0xfb, 0x90, 0x64))).toBe('mp3');  // frame sync
    expect(sniffAudioKind(flac(0x4f, 0x67, 0x67, 0x53))).toBe('ogg');  // OggS
    expect(sniffAudioKind(flac(0x00, 0x00, 0x00, 0x20))).toBe('unknown');
  });

  it('does not mistake an error document for audio', () => {
    // This is the exact body `tracks.monochrome.st` served with a 401, and the
    // reason a dead mirror used to be cached as a FLAC success.
    const json = new TextEncoder().encode('{"error":"Unauthorized"}');
    expect(sniffAudioKind(json)).toBe('unknown');
    const html = new TextEncoder().encode('<html><body>404</body></html>');
    expect(sniffAudioKind(html)).toBe('unknown');
  });

  it('treats a non-2xx response as unplayable without reading the body', async () => {
    const fake = (async () => new Response('{"error":"Unauthorized"}', { status: 401 })) as unknown as typeof fetch;
    expect(await probeAudioUrl('https://host/track/1', 500, fake)).toBe('unknown');
  });

  it('rejects non-http URLs outright', async () => {
    let called = false;
    const fake = (async () => { called = true; return new Response(); }) as unknown as typeof fetch;
    expect(await probeAudioUrl('javascript:alert(1)', 500, fake)).toBe('unknown');
    expect(called).toBe(false);
  });

  it('returns flac when the bytes really are flac', async () => {
    const fake = (async () => new Response(flac(0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22), { status: 206 })) as unknown as typeof fetch;
    expect(await probeAudioUrl('https://m801.music.126.net/x.flac', 500, fake)).toBe('flac');
  });
});

describe('candidate ranking', () => {
  it('prefers a direct file and demotes token-walled hosts', () => {
    const ranked = rankLosslessCandidates([
      { id: 'a', title: 'X', url: 'https://tracks.monochrome.st/track/1' },
      { id: 'b', title: 'X', url: 'https://m801.music.126.net/x.flac' },
      { id: 'c', title: 'X' },
    ]);
    expect(ranked[0].id).toBe('b');
    expect(ranked[ranked.length - 1].id).toBe('a');
  });
});

describe('matchLosslessCandidates', () => {
  const items = [
    { id: 'qobuz_140663332700000000_a', title: 'Blinding Lights', artist: 'The Weeknd', duration: 200, format: 'flac', audioQuality: 'LOSSLESS' },
    { id: 'qobuz_193017810700000000_b', title: 'Blinding Lights', artist: 'The Weeknd', duration: 200, format: 'flac', audioQuality: 'LOSSLESS' },
    { id: 'qobuz_147864777700000000_c', title: 'Blinding Lights (Remix)', artist: 'The Weeknd', duration: 240, format: 'flac' },
    { id: 'qobuz_999999999999999999_d', title: 'Blinding Lights', artist: 'Some Cover Band', duration: 200, format: 'flac' },
  ];

  it('returns every strict match instead of only the best one', () => {
    const out = matchLosslessCandidates(track('Blinding Lights', 'The Weeknd'), items);
    expect(out.length).toBe(2);
    expect(out.map((m) => m.id).sort()).toEqual(['qobuz_140663332700000000_a', 'qobuz_193017810700000000_b']);
  });

  it('still refuses remixes and covers — breadth never loosens matching', () => {
    const out = matchLosslessCandidates(track('Blinding Lights', 'The Weeknd'), items);
    expect(out.some((m) => /Remix/.test(m.title))).toBe(false);
    expect(out.some((m) => /Cover/.test(m.artist))).toBe(false);
  });

  it('caps the probe list so a huge catalogue cannot stall a play', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: `qobuz_${140663332700000000 + i}_x${i}`,
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      duration: 200,
      format: 'flac',
    }));
    expect(matchLosslessCandidates(track('Blinding Lights', 'The Weeknd'), many).length).toBeLessThanOrEqual(8);
  });
});

describe('query variants', () => {
  it('keeps the precise query first and adds cheap fallbacks', () => {
    const v = losslessQueryVariants(track('Brown Munde', 'AP Dhillon'));
    // coreTitle normalises to lower case, so compare case-insensitively.
    expect(v[0]).toBe('brown munde ap dhillon');
    expect(v.map((q) => q.toLowerCase())).toContain('brown munde');
  });

  it('includes a de-spaced spelling, which is the only way some songs surface', () => {
    const v = losslessQueryVariants(track('Nuvole Bianche', 'Ludovico Einaudi'));
    expect(v.map((q) => q.toLowerCase())).toContain('nuvolebianche');
  });

  it('never returns duplicates or empty strings', () => {
    const v = losslessQueryVariants(track('Kesariya', 'Arijit Singh'));
    expect(new Set(v.map((q) => q.toLowerCase())).size).toBe(v.length);
    expect(v.every((q) => q.trim().length > 0)).toBe(true);
  });

  it('agrees with the canonical query on the first entry', () => {
    const t = track('Shape of You', 'Ed Sheeran', 233);
    expect(losslessQueryVariants(t)[0]).toBe(buildLosslessQuery(t));
  });
});

describe('sniff/probe hardening (second-pass review F-02/F-03)', () => {
  it('reads MP4 ftyp at offset 4, where ISO-BMFF puts it (F-02)', () => {
    // bytes 0-3 = box size, 4-7 = 'ftyp'. The old check looked at offset 1
    // and could never match, so MP4 responses were mislabelled 'unknown'.
    expect(sniffAudioKind(flac(0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70))).toBe('mp4');
  });

  it('recognises RIFF/WAVE at its real offsets', () => {
    const wav = flac(0x52, 0x49, 0x46, 0x46, 0x24, 0x08, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45);
    expect(sniffAudioKind(wav)).toBe('wav');
    // RIFF without WAVE (e.g. an AVI) is not audio.
    expect(sniffAudioKind(flac(0x52, 0x49, 0x46, 0x46, 0x24, 0x08, 0x00, 0x00, 0x41, 0x56, 0x49, 0x20))).toBe('unknown');
  });

  it('asks for a byte range and reads a single bounded chunk (F-03)', async () => {
    let seen: RequestInit | undefined;
    const fake = (async (_url: string, init?: RequestInit) => {
      seen = init;
      return new Response(flac(0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22, 1, 2, 3, 4), { status: 206 });
    }) as unknown as typeof fetch;
    expect(await probeAudioUrl('https://mirror/x.flac', 500, fake)).toBe('flac');
    const headers = (seen?.headers || {}) as Record<string, string>;
    expect(headers.Range || headers.range).toBe('bytes=0-63');
  });

  it('rejects a JSON error body even when it arrives with a 2xx status (F-03)', async () => {
    const body = new TextEncoder().encode('{"error":"SESSION_REQUIRED"}');
    const fake = (async () => new Response(body, { status: 206 })) as unknown as typeof fetch;
    expect(await probeAudioUrl('https://mirror/x.flac', 500, fake)).toBe('unknown');
  });

  it('recognises MP4 audio served by a 2xx probe', async () => {
    const body = flac(0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70);
    const fake = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
    expect(await probeAudioUrl('https://mirror/x.m4a', 500, fake)).toBe('mp4');
  });
});
