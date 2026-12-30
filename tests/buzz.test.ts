import { describe, it, expect } from 'vitest';
import { parseMcpBuzzResults, cleanBuzzQuery } from '../src/lib/buzz';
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
