import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { search } from '../src/lib/api';

// Regression tests for the "no songs loading when searched" report:
// 1) both search floors (Piped + Saavn) can flap to empty for a few seconds
//    at a time (verified live) — search() retries the race once after 700ms.
// 2) empty results must NOT be cached for the 5-minute TTL, or one flap
//    becomes minutes of "No results" for the same query.

let pipedCalls = 0;
let flapThenOk = true;

function installFetchStub() {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const u = String(url);
      const json = (data: unknown) => ({
        ok: true,
        status: 200,
        json: async () => data,
        text: async () => JSON.stringify(data),
      });
      if (u.includes('saavn.vercel.app')) {
        return json({ data: { results: [] } });
      }
      if (u.includes('private.coffee') || u.includes('ducks.party')) {
        pipedCalls += 1;
        // First race round: the first instance answers empty-fast, which wins
        // the internal hedge race and aborts the second instance before it
        // fetches — exactly 1 piped call. The retry round's first call (2nd
        // overall) finally answers with an item.
        if (flapThenOk && pipedCalls > 1) {
          return json({
            items: [
              {
                url: '/watch?v=dQw4w9WgXcQ',
                shortId: 'dQw4w9WgXcQ',
                title: 'Flap Song',
                uploaderName: 'Flap Artist',
                uploader: 'Flap Artist',
                duration: 212,
                thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
                type: 'stream',
              },
            ],
          });
        }
        return json({ items: [] });
      }
      if (u.includes('darkness.services')) return json([]);
      return json({});
    }),
  );
}

describe('search empty-result handling', () => {
  beforeEach(() => {
    pipedCalls = 0;
    flapThenOk = true;
    installFetchStub();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retries once when both floors flap empty, then returns results', async () => {
    const res = await search('flapquery', 'songs');
    expect(res.length).toBe(1);
    expect(res[0].title).toBe('Flap Song');
    expect(pipedCalls).toBeGreaterThan(1); // round 1 (1 call) + retry round (2nd call)
  }, 20000);

  it('does not cache empty results (a later search hits the network again)', async () => {
    flapThenOk = false;
    const first = await search('neverquery', 'songs');
    expect(first).toEqual([]);
    const callsAfterFirst = pipedCalls;
    expect(callsAfterFirst).toBeGreaterThan(0);

    const second = await search('neverquery', 'songs');
    expect(second).toEqual([]);
    expect(pipedCalls).toBeGreaterThan(callsAfterFirst);
  }, 20000);
});
