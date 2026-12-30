import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseMcpBuzzResults, cleanBuzzQuery, fetchBuzz } from '../src/lib/buzz';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';

describe('MCP buzz result mapping', () => {
  it('unwraps content[].text JSON envelopes and maps items', () => {
    const items = parseMcpBuzzResults([{
      platform: 'tiktok',
      payload: {
        result: {
          content: [{
            type: 'text',
            text: JSON.stringify({
              results: [{
                url: 'https://www.tiktok.com/@x/video/1',
                snippet: 'This song is EVERYWHERE #viral https://vt.tiktok.com/abc',
                author: { name: 'DJ Fanpage' },
              }],
            }),
          }],
        },
      },
    }]);
    expect(items).toHaveLength(1);
    expect(items[0].platformLabel).toBe('TikTok');
    expect(items[0].author).toBe('DJ Fanpage');
    expect(items[0].query).toBe('This song is EVERYWHERE viral');
    expect(items[0].url).toBe('https://www.tiktok.com/@x/video/1');
  });

  it('unwraps structuredContent and plain results arrays', () => {
    const items = parseMcpBuzzResults([
      {
        platform: 'reddit',
        payload: { result: { structuredContent: { results: [{ url: 'https://reddit.com/r/popheads/comments/1', text: 'r/popheads: the chorus of the year', author: 'alice' }] } } },
      },
      {
        platform: 'youtube',
        payload: [{ url: 'https://youtube.com/watch?v=abc', title: 'Shorts song blowing up', author: { handle: '@label' } }],
      },
    ]);
    expect(items.map((i) => i.platformLabel)).toEqual(['Reddit', 'YouTube']);
    expect(items[1].author).toBe('@label');
  });

  it('drops junk rows, dedupes by platform+url, rejects non-http urls', () => {
    const items = parseMcpBuzzResults([{
      platform: 'x',
      payload: {
        results: [
          { url: 'https://x.com/a/status/1', snippet: 'same post' },
          { url: 'https://x.com/a/status/1', snippet: 'same post again' },
          { url: 'https://x.com/a/status/2' },
          { url: 'javascript:alert(1)', snippet: 'kept but url dropped' },
          null,
          'garbage',
          { snippet: '   ' },
        ],
      },
    }]);
    expect(items).toHaveLength(2);
    expect(items[1].url).toBeUndefined();
    expect(parseMcpBuzzResults([])).toEqual([]);
    expect(parseMcpBuzzResults([{ platform: 'x', payload: null }])).toEqual([]);
  });
});

describe('cleanBuzzQuery', () => {
  it('takes the first line, strips urls, un-hashes tags, trims', () => {
    expect(cleanBuzzQuery('Song of the summer?? #punjabi #viral https://youtu.be/x\nsecond line')).toBe('Song of the summer?? punjabi viral');
    expect(cleanBuzzQuery('')).toBe('');
    expect(cleanBuzzQuery('   ')).toBe('');
  });

  it('caps length so search boxes stay sane', () => {
    expect(cleanBuzzQuery('x'.repeat(200)).length).toBe(80);
  });
});

describe('buzz settings defaults', () => {
  it('the rail is opt-in (off) with no key by default', () => {
    expect(DEFAULT_SETTINGS.buzzEnabled).toBe(false);
    expect(DEFAULT_SETTINGS.agentReachKey).toBe('');
  });
});

describe('fetchBuzz failure + cache modes', () => {
  const mem = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
  };
  beforeEach(() => {
    mem.clear();
    vi.stubGlobal('localStorage', fakeStorage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const okResp = (items: unknown[]) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ result: { content: [{ type: 'text', text: JSON.stringify({ results: items }) }] } }),
  });
  const row = { url: 'https://youtube.com/watch?v=abc', snippet: 'Arijit Singh new song viral', platform: 'youtube' };

  it('no key returns [] without any network call', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    await expect(fetchBuzz('', 'ZZ')).resolves.toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('offline (fetch rejects) resolves [] instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(fetchBuzz('test-key', 'ZZ')).resolves.toEqual([]);
  });

  it('401 from every platform resolves []', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));
    await expect(fetchBuzz('bad-key', 'ZZ')).resolves.toEqual([]);
  });

  it('fresh cache short-circuits the network', async () => {
    mem.set('vinyl:buzz:ZZ', JSON.stringify({
      at: Date.now(),
      items: [{ id: 'youtube:x', platform: 'youtube', platformLabel: 'YouTube', text: 'Cached song', query: 'Cached song' }],
    }));
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const items = await fetchBuzz('test-key', 'ZZ');
    expect(items).toHaveLength(1);
    expect(items[0].text).toBe('Cached song');
    expect(f).not.toHaveBeenCalled();
  });

  it('successful search maps items and writes the cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResp([row])));
    const items = await fetchBuzz('test-key', 'ZY', true);
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].platform).toBe('youtube');
    expect(mem.has('vinyl:buzz:ZY')).toBe(true);
  });
});
