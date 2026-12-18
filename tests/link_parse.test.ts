import { describe, expect, it } from 'vitest';
import { parseMusicLink, oEmbedUrlFor } from '../src/lib/linkParse';

const ytId = (s: string): string | null => {
  const r = parseMusicLink(s);
  return r?.type === 'youtube' ? r.id : null;
};

describe('parseMusicLink — YouTube', () => {
  it('recognises every common YouTube URL form', () => {
    expect(parseMusicLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ type: 'youtube', id: 'dQw4w9WgXcQ', original: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    expect(ytId('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PLxx')).toBe('dQw4w9WgXcQ');
    expect(ytId('https://youtu.be/dQw4w9WgXcQ?t=42')).toBe('dQw4w9WgXcQ');
    expect(ytId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ytId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ytId('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ytId('www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('accepts the explicit yt: prefix and bare ids with a digit/separator', () => {
    expect(parseMusicLink('yt:dQw4w9WgXcQ')).toEqual({ type: 'youtube', id: 'dQw4w9WgXcQ', original: 'yt:dQw4w9WgXcQ' });
    expect(parseMusicLink('dQw4w9WgXcQ')?.type).toBe('youtube');
    expect(parseMusicLink('abc-def_123')?.type).toBe('youtube');
  });

  it('never mistakes an ordinary 11-letter word for a video id', () => {
    expect(parseMusicLink('blindinglig')).toBeNull();
    expect(parseMusicLink('never gonna')).toBeNull();
    expect(parseMusicLink('kind of blue')).toBeNull();
  });

  it('returns null for plain queries so normal search runs untouched', () => {
    expect(parseMusicLink('daft punk')).toBeNull();
    expect(parseMusicLink('')).toBeNull();
    expect(parseMusicLink('  ')).toBeNull();
  });
});

describe('parseMusicLink — catalog rewrites', () => {
  it('mines the readable JioSaavn slug into search words', () => {
    const r = parseMusicLink('https://www.jiosaavn.com/song/blinding-lights/GFoUj');
    expect(r?.type).toBe('search');
    expect((r as any)?.q).toContain('blinding lights');
  });

  it('routes Spotify links through oEmbed (opaque ids are never searched)', () => {
    const r = parseMusicLink('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
    expect(r?.type).toBe('oembed');
    expect((r as any)?.url).toContain('open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
  });

  it('uses the Apple Music title slug when it reads like words', () => {
    const r = parseMusicLink('https://music.apple.com/us/song/never-gonna-give-you-up-1234');
    expect(r?.type).toBe('search');
    expect((r as any)?.q).toContain('never gonna give you up');
  });

  it('does not mine opaque unknown hosts', () => {
    expect(parseMusicLink('https://example.com/track/aBcD1234')).toBeNull();
  });
});

describe('oEmbedUrlFor', () => {
  it('builds the Spotify oEmbed endpoint only for Spotify', () => {
    expect(oEmbedUrlFor('https://open.spotify.com/track/abc')).toContain('open.spotify.com/oembed?url=');
    expect(oEmbedUrlFor('https://example.com/x')).toBeNull();
    expect(oEmbedUrlFor('not a url')).toBeNull();
  });
});
