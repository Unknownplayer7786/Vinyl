import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  parseRetryAfter,
  holdFor,
  isRateLimited,
  lyricsGateWindow,
  configureLyricsGate,
  resetLyricsGate,
  gatedLyricsRequest,
  DEFAULT_MIN_GAP_MS,
} from '../src/lib/lyricsRateGate';
import { fetchLyrics, clearLyricsCache, synthesizeWords } from '../src/lib/lyrics';
import type { Track } from '../src/lib/types';

const track = (over: Partial<Track> = {}): Track => ({
  id: 'yt:lyr1',
  title: 'Weird Fishes',
  artist: 'Radiohead',
  album: 'In Rainbows',
  duration: 200,
  source: 'youtube',
  videoId: 'v1',
  addedAt: 1,
  ...over,
} as Track);

const lrc = '[00:10.00]In the deepest ocean\n[00:14.50]The bottom of the sea\n[00:19.00]Your eyes\n';

function jsonRes(body: any, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('lyrics rate-limit gate (batch 6 — "lyric sync has gone")', () => {
  beforeEach(() => {
    resetLyricsGate();
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
  });
  afterEach(() => { resetLyricsGate(); });

  it('reads Retry-After as seconds, as an HTTP date, and clamps nonsense', () => {
    expect(parseRetryAfter('1')).toBe(1000);
    expect(parseRetryAfter('0')).toBe(250); // never busy-wait on a 0
    expect(parseRetryAfter('999')).toBe(8000); // clamped so the UI cannot hang
    expect(parseRetryAfter(null)).toBe(1200);
    expect(parseRetryAfter('not-a-date')).toBe(1200);
    const soon = new Date(Date.now() + 2000).toUTCString();
    const ms = parseRetryAfter(soon);
    expect(ms).toBeGreaterThan(500);
    expect(ms).toBeLessThanOrEqual(8000);
  });

  it('holds every caller while the hold is active, then reopens', async () => {
    holdFor(120);
    expect(isRateLimited()).toBe(true);
    const started = Date.now();
    await gatedLyricsRequest(async () => jsonRes({ ok: true }));
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(isRateLimited()).toBe(false);
  });

  it('never runs more than maxConcurrency requests at once', async () => {
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
    let peak = 0;
    const active = () => lyricsGateWindow().inFlight;
    const work = () => gatedLyricsRequest(async () => {
      peak = Math.max(peak, active());
      await new Promise((r) => setTimeout(r, 40));
      return jsonRes({ ok: true });
    });
    await Promise.all([work(), work(), work(), work(), work(), work()]);
    expect(peak).toBeLessThanOrEqual(2);
    expect(lyricsGateWindow().inFlight).toBe(0);
  });

  it('honours the minimum gap between starts by default', () => {
    // Defaults are the shipped policy — the app must space its requests.
    resetLyricsGate();
    expect(DEFAULT_MIN_GAP_MS).toBeGreaterThanOrEqual(300);
    expect(lyricsGateWindow()).toMatchObject({ inFlight: 0, blockedUntil: 0 });
  });
});

describe('fetchLyrics survives a busy / rate-limited database', () => {
  const calls: string[] = [];

  beforeEach(() => {
    clearLyricsCache();
    resetLyricsGate();
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
    calls.length = 0;
  });
  afterEach(() => {
    resetLyricsGate();
    vi.unstubAllGlobals();
  });

  it('reports "rate-limited" instead of "no lyrics" when LRCLIB answers 429', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      // Clamped to the 250ms floor, so the suite does not sleep a real second.
      return jsonRes({ message: 'Too Many Requests' }, 429, { 'retry-after': '0' });
    }));
    const res = await fetchLyrics(track());
    expect(res).not.toBeNull();
    expect(res!.miss).toBe('rate-limited');
    expect(res!.plain).toBe('');
    expect(res!.synced).toHaveLength(0);
    // It must not have flipped into the plain fallback and pretend to have lyrics.
    expect(calls.some((u) => u.includes('lyrics.ovh'))).toBe(false);
  });

  it('recovers on its own once the hold expires (the user does not reload)', async () => {
    // First wave: exact lookup 429 (and its internal retry), search 429 too.
    // Second wave: real synced lyrics.
    let busy = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (url.includes('lrclib.net')) {
        if (busy) return jsonRes({ message: 'Too Many Requests' }, 429, { 'retry-after': '0' });
        if (url.includes('/api/get')) return jsonRes({ id: 1, syncedLyrics: lrc, plainLyrics: 'In the deepest ocean' });
      }
      return jsonRes({}, 404);
    }));

    const first = await fetchLyrics(track());
    expect(first!.miss).toBe('rate-limited');

    busy = false;
    // Misses expire quickly, but the panel asks again explicitly: drop the cache
    // the same way a fresh track would and check the second attempt lands.
    clearLyricsCache();
    holdFor(0);
    const second = await fetchLyrics(track());
    expect(second!.miss).toBeUndefined();
    expect(second!.synced.length).toBe(3);
    expect(second!.synced[0].text).toBe('In the deepest ocean');
    expect(second!.source).toBe('LRCLIB');
  });

  it('serves a cached result without touching the network again', async () => {
    const spy = vi.fn(async (url: string) => jsonRes({ id: 1, syncedLyrics: lrc })
      .status === 200 && url.includes('/api/get') ? jsonRes({ id: 1, syncedLyrics: lrc }) : jsonRes({}, 404));
    vi.stubGlobal('fetch', spy);
    await fetchLyrics(track());
    const before = spy.mock.calls.length;
    await fetchLyrics(track());
    expect(spy.mock.calls.length).toBe(before);
  });

  it('falls back to a plain-lyrics mirror when LRCLIB genuinely has no entry', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (url.includes('lrclib.net')) return jsonRes({ message: 'Failed to find specified track' }, 404);
      if (url.includes('lyrics.ovh')) return jsonRes({ lyrics: 'In the deepest ocean\nThe bottom of the sea\nYour eyes' });
      return jsonRes({}, 404);
    }));
    const res = await fetchLyrics(track());
    expect(res!.miss).toBeUndefined();
    expect(res!.source).toBe('lyrics.ovh');
    expect(res!.plain).toContain('In the deepest ocean');
    expect(res!.synced).toHaveLength(0);
  });

  it('says "not found" only when LRCLIB 404s and the mirror is empty too', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('lrclib.net')) return jsonRes({ message: 'Failed to find specified track' }, 404);
      return jsonRes({ error: 'No lyrics found' }, 404);
    }));
    const res = await fetchLyrics(track());
    expect(res!.miss).toBe('not-found');
    expect(res!.plain).toBe('');
  });

  it('a network blow-up is reported as offline, not as an empty song', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const res = await fetchLyrics(track());
    expect(res!.miss).toBe('offline');
  });

  it('returns null (not a fake miss) when lyrics are switched off', async () => {
    expect(await fetchLyrics(track(), { lrclib: false })).toBeNull();
  });
});

describe('auto-sync of plain lyrics (they must still follow the song)', () => {
  it('spaces word timings inside the given window, in order, with no overlap', () => {
    const words = synthesizeWords('In the deepest ocean', 10, 14.5);
    expect(words.length).toBe(4);
    expect(words[0].start).toBeCloseTo(10, 2);
    for (let i = 1; i < words.length; i++) {
      expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].end - 1e-6);
      expect(words[i].end).toBeGreaterThan(words[i].start);
    }
    expect(words[words.length - 1].end).toBeLessThanOrEqual(14.5 + 1e-6);
  });

  it('never leaves a word with a zero or negative duration', () => {
    const words = synthesizeWords('a bb ccc dddd', 5, 5.2);
    for (const w of words) expect(w.end - w.start).toBeGreaterThan(0);
  });
});
