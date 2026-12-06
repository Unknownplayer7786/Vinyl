import { describe, expect, it } from 'vitest';
import {
  buildLosslessQuery,
  formatLosslessLabel,
  isLosslessCorsSafe,
  matchLosslessTrack,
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
        'https://bitchord-lossless-extension.vercel.app/c',
        '',
      ),
    ).toBe(false);
  });

  it('marks streams routed through customProxy or same-host /play relay as corsSafe=true', () => {
    expect(
      isLosslessCorsSafe(
        'https://tracks.monochrome.st/track/68621766',
        'https://bitchord-lossless-extension.vercel.app/c',
        'https://my-cors-proxy.example.workers.dev/?url=',
      ),
    ).toBe(true);
    expect(
      isLosslessCorsSafe(
        'https://bitchord-lossless-extension.vercel.app/c/play?url=https%3A%2F%2Ftracks.monochrome.st%2Ftrack%2F1',
        'https://bitchord-lossless-extension.vercel.app/c',
        '',
      ),
    ).toBe(true);
  });
});
