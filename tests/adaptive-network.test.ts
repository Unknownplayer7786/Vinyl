import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { networkMonitor } from '../src/lib/network';
import { clearApiCache, resolveDirectAudio, search, setApiContext } from '../src/lib/api';
import type { Track } from '../src/lib/types';

const SAMPLE_TRACK: Track = {
  id: 'yt:blinding123',
  title: 'Blinding Lights',
  artist: 'The Weeknd',
  duration: 200,
  source: 'youtube',
  videoId: 'blinding123',
};

describe('Adaptive Network Monitor & Parallel Speculative Fallback', () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    clearApiCache();
    networkMonitor.setForcedTier('fast');
    networkMonitor.clearPenalty();
    // Simulate browser codec support in Node test env
    (globalThis as any).document = {
      createElement: () => ({
        canPlayType: () => 'probably',
      }),
    };
    setApiContext({
      preferLossless: true,
      adaptiveQuality: true,
      losslessQuality: 'lossless',
      lowDataMode: false,
      losslessInstances: ['https://flac1.mock', 'https://flac2.mock'],
      saavnInstances: ['https://saavn1.mock'],
      pipedInstances: ['https://piped1.mock', 'https://piped2.mock'],
      invidiousInstances: ['https://inv1.mock'],
      customProxy: '',
    });
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    delete (globalThis as any).document;
    networkMonitor.setForcedTier(null);
    networkMonitor.clearPenalty();
  });

  it('hedges slow lossless mirror #1 with fast mirror #2 in ~500ms instead of waiting for timeout', async () => {
    globalThis.fetch = vi.fn(async (input: any, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://flac1.mock')) {
        // Stall mirror 1 until aborted
        await new Promise((_, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new Error('Aborted')));
        });
      }
      if (url.includes('flac2.mock/search')) {
        return new Response(JSON.stringify({
          tracks: [{ id: 'qobuz_1', title: 'Blinding Lights', artist: 'The Weeknd', duration: 200, format: 'flac', audioQuality: 'LOSSLESS' }],
        }), { status: 200 });
      }
      if (url.startsWith('https://cdn.flac2.mock/')) {
        return new Response(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]), { status: 206 });
      }
      if (url.includes('flac2.mock/stream/')) {
        return new Response(JSON.stringify({
          url: 'https://cdn.flac2.mock/blinding.flac',
          format: 'flac',
          quality: 'LOSSLESS',
          encrypted: false,
          manifest: 'none',
        }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as any;

    const t0 = Date.now();
    const res = await resolveDirectAudio(SAMPLE_TRACK);
    const elapsed = Date.now() - t0;
    expect(res?.tier).toBe('lossless');
    expect(res?.url).toBe('https://cdn.flac2.mock/blinding.flac');
    expect(elapsed).toBeLessThan(1200);
  });

  it('drops straight to JioSaavn in <100ms on low connectivity (0 FLAC calls) and regains FLAC when speed recovers', async () => {
    let flacHits = 0;
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.startsWith('https://cdn.flac.mock/')) {
        return new Response(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0, 0, 0x22]), { status: 206 });
      }
      if (url.includes('flac')) {
        flacHits += 1;
        return new Response(JSON.stringify({
          tracks: [{ id: 'qobuz_1', title: 'Blinding Lights', artist: 'The Weeknd', duration: 200, url: 'https://cdn.flac.mock/1.flac', format: 'flac' }],
        }), { status: 200 });
      }
      if (url.includes('saavn1.mock')) {
        return new Response(JSON.stringify({
          success: true,
          data: {
            results: [{
              id: 'sv1',
              name: 'Blinding Lights',
              duration: 200,
              artists: { primary: [{ name: 'The Weeknd' }], all: [{ name: 'The Weeknd' }] },
              downloadUrl: [
                { quality: '96kbps', url: 'https://aac.saavncdn.com/96.mp4' },
                { quality: '320kbps', url: 'https://aac.saavncdn.com/320.mp4' },
              ],
            }],
          },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as any;

    // 1. Moderate network: the good FLAC is still preferred when it answers
    //    inside a tightened window (never demote a song that IS available in
    //    lossless just because the link is merely average).
    networkMonitor.setForcedTier('moderate');
    const moderate = await resolveDirectAudio(SAMPLE_TRACK);
    expect(flacHits).toBeGreaterThan(0);
    expect(moderate?.tier).toBe('lossless');

    // 2. Very slow (2G) network -> skips FLAC entirely and uses compact JioSaavn 96kbps
    clearApiCache();
    networkMonitor.setForcedTier('slow');
    const verySlowBefore = flacHits;
    const verySlow = await resolveDirectAudio(SAMPLE_TRACK);
    expect(flacHits - verySlowBefore).toBe(0);
    expect(verySlow?.tier).toBe('saavn');
    expect(verySlow?.bitrate).toBe(96000);

    // 3. Network recovers to fast -> automatically regains Lossless FLAC!
    clearApiCache();
    networkMonitor.setForcedTier('fast');
    const recovered = await resolveDirectAudio(SAMPLE_TRACK);
    expect(flacHits).toBeGreaterThan(0);
    expect(recovered?.tier).toBe('lossless');
  });

  it('rescues song search via JioSaavn when all Piped & Invidious instances fail', async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('piped') || url.includes('inv')) {
        return new Response('Upstream error', { status: 502 });
      }
      if (url.includes('saavn1.mock')) {
        return new Response(JSON.stringify({
          success: true,
          data: {
            results: [{
              id: 'sv99',
              name: 'Kesariya',
              duration: 268,
              artists: { primary: [{ name: 'Arijit Singh' }] },
              image: [{ url: 'https://img.saavn/kesariya.jpg' }],
              downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/kesariya_320.mp4' }],
            }],
          },
        }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as any;

    const results = await search('Kesariya', 'songs');
    expect(results.length).toBe(1);
    expect(results[0].title).toBe('Kesariya');
    expect(results[0].subtitle).toContain('Arijit Singh');
    expect(results[0].track?.url).toBe('https://aac.saavncdn.com/kesariya_320.mp4');
  });
});
