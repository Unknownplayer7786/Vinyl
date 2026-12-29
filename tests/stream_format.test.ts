import { describe, it, expect } from 'vitest';
import { codecRank, isLikelyPreviewStream } from '../src/lib/api';

/**
 * Task 35 — stream format selection (study of Yuma's PlaybackFormatSelector,
 * concepts only): Opus-first codec ranking and preview-rendition rejection
 * for the Piped/Invidious tier.
 */
describe('codecRank (task 35 — Opus for YT Music)', () => {
  it('ranks lossless > opus > aac > other > unknown', () => {
    expect(codecRank('audio/flac')).toBe(4);
    expect(codecRank('audio/webm; codecs="opus"')).toBe(3);
    // YouTube's WebM audio adaptive format is always Opus even without codecs.
    expect(codecRank('audio/webm')).toBe(3);
    expect(codecRank('audio/mp4; codecs="mp4a.40.2"')).toBe(2);
    expect(codecRank('audio/mp4')).toBe(2);
    expect(codecRank('audio/aac')).toBe(2);
    expect(codecRank('audio/ogg; codecs="vorbis"')).toBe(1);
    expect(codecRank('')).toBe(0);
    expect(codecRank('video/mp4')).toBe(0);
  });

  it('is case-insensitive and null-safe', () => {
    expect(codecRank('AUDIO/WEBM;CODECS="OPUS"')).toBe(3);
    expect(codecRank(undefined as unknown as string)).toBe(0);
  });
});

describe('isLikelyPreviewStream (task 35 — never play a teaser as the song)', () => {
  const full = { contentLength: 3_200_000, bitrate: 128_000 }; // 200s of audio

  it('passes whole-track streams', () => {
    expect(isLikelyPreviewStream(full, 200)).toBe(false);
  });

  it('rejects a 30s teaser advertised for a 200s track', () => {
    const teaser = { contentLength: 480_000, bitrate: 128_000 }; // 30s
    expect(isLikelyPreviewStream(teaser, 200)).toBe(true);
  });

  it('ignores short tracks (<90s) where every stream looks "preview-like"', () => {
    const short = { contentLength: 480_000, bitrate: 128_000 };
    expect(isLikelyPreviewStream(short, 60)).toBe(false);
  });

  it('passes streams without size metadata (cannot estimate)', () => {
    expect(isLikelyPreviewStream({ bitrate: 128_000 }, 200)).toBe(false);
    expect(isLikelyPreviewStream({ contentLength: 1_000_000 }, 200)).toBe(false);
  });

  it('tolerates string-typed metadata from Invidious', () => {
    expect(isLikelyPreviewStream({ contentLength: '3200000', bitrate: '128000' }, 200)).toBe(false);
    expect(isLikelyPreviewStream({ contentLength: '480000', bitrate: '128000' }, 200)).toBe(true);
  });
});
