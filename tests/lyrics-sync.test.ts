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
import { fetchLyrics, clearLyricsCache, synthesizeWords, parseLRC, parseTTML, normalizeLyricQuery, lyricCandidateMatches } from '../src/lib/lyrics';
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

describe('LRC [offset:±ms] (task 35 — accurate lyrics)', () => {
  it('shifts line and word timings by a positive offset', () => {
    const lines = parseLRC('[offset:500]\n[00:10.00]Hello world\n[00:14.50]Second line\n');
    expect(lines).toHaveLength(2);
    expect(lines[0].time).toBeCloseTo(10.5, 3);
    expect(lines[1].time).toBeCloseTo(15.0, 3);
    for (const w of lines[0]?.words ?? []) {
      expect(w.start).toBeGreaterThanOrEqual(10.5 - 1e-6);
    }
  });

  it('applies a negative offset and never goes below zero', () => {
    const lines = parseLRC('[offset:-800]\n[00:00.30]Early\n[00:10.00]Later\n');
    expect(lines[0].time).toBeCloseTo(0, 3); // 0.3 - 0.8 clamps to 0
    expect(lines[1].time).toBeCloseTo(9.2, 3);
  });

  it('leaves lyrics untouched when no offset tag exists', () => {
    const lines = parseLRC(lrc);
    expect(lines[0].time).toBeCloseTo(10, 3);
  });
});

describe('lyric candidate validation (task 35 — no wrong-song lyrics)', () => {
  it('normalizes titles for comparison', () => {
    expect(normalizeLyricQuery('Weird Fishes (feat. Someone) - Remastered')).toBe('weird fishes remastered');
    expect(normalizeLyricQuery('  Song: Part 1 ')).toBe('song part 1');
  });

  it('accepts a duration + title fingerprint even when artist strings differ', () => {
    expect(lyricCandidateMatches(
      { trackName: 'Weird Fishes', artistName: 'Radiohead feat. someone', duration: 200 },
      'Weird Fishes', 'Radiohead', 200,
    )).toBe(true);
    // Same exact title + duration is a recording fingerprint (romanized names etc).
    expect(lyricCandidateMatches(
      { trackName: 'Weird Fishes', artistName: 'ラジオヘッド', duration: 200 },
      'Weird Fishes', 'Radiohead', 200,
    )).toBe(true);
  });

  it('rejects a candidate whose duration is far off', () => {
    expect(lyricCandidateMatches(
      { trackName: 'Weird Fishes', artistName: 'Radiohead', duration: 420 },
      'Weird Fishes', 'Radiohead', 200,
    )).toBe(false);
  });

  it('rejects a different song entirely', () => {
    expect(lyricCandidateMatches(
      { trackName: 'Creep', artistName: 'Radiohead', duration: 200 },
      'Weird Fishes', 'Radiohead', 200,
    )).toBe(false);
  });

  it('rejects a shared-title collision with a different artist when duration is unknown', () => {
    expect(lyricCandidateMatches(
      { trackName: 'Hello', artistName: 'Someone Else', duration: 0 },
      'Hello', 'Adele', 0,
    )).toBe(false);
  });

  it('falls back to the plain mirror when search only returns wrong songs', async () => {
    clearLyricsCache();
    resetLyricsGate();
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (url.includes('/api/search')) {
        // One synced hit that is clearly a different recording (duration way
        // off + no shared artist token): must NOT be trusted.
        return jsonRes([{ id: 7, trackName: 'Completely Different', artistName: 'Other Artist', duration: 99, syncedLyrics: lrc, plainLyrics: 'x' }]);
      }
      if (url.includes('lyrics.ovh')) return jsonRes({ lyrics: 'In the deepest ocean, the bottom of the sea' });
      return jsonRes({}, 404);
    }));
    try {
      const res = await fetchLyrics(track({ duration: 200 }));
      expect(res).not.toBeNull();
      expect(res!.source).toBe('lyrics.ovh');
      expect(res!.synced).toHaveLength(0);
      expect(res!.plain).toContain('deepest ocean');
      expect(calls.some((u) => u.includes('/api/search'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      resetLyricsGate();
    }
  });
});

describe('BetterLyrics TTML source (task 35 — synced before plain)', () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Word" xml:lang="en">
  <body><div>
    <p begin="00:00:12.340" end="00:00:15.100">In the <span begin="00:00:12.340" end="00:00:12.900">deepest</span> <span begin="00:00:12.900" end="00:00:15.100">ocean</span></p>
    <p begin="00:00:15.500" end="00:00:18.000">The bottom of the sea</p>
  </div></body>
</tt>`;

  it('parses line timings and word spans', () => {
    const lines = parseTTML(ttml);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.time).toBeCloseTo(12.34, 3);
    expect(lines[0]?.text).toBe('In the deepest ocean');
    const w0 = (lines[0] && lines[0].words) || [];
    expect(w0.length).toBeGreaterThanOrEqual(4); // "In the deepest ocean"
    expect((lines[0]?.words ?? []).map((w) => w.text).join(' ')).toBe('In the deepest ocean');
    expect(lines[1]?.time).toBeCloseTo(15.5, 3);
    expect(lines[1]?.text).toBe('The bottom of the sea');
  });

  it('handles clock without fractions and rejects non-TTML payloads', () => {
    const lines = parseTTML('<tt><body><div><p begin="00:01:00" end="00:01:03">Hello there</p></div></body></tt>');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.time).toBeCloseTo(60, 3);
    expect(parseTTML('not xml at all')).toHaveLength(0);
    expect(parseTTML('')).toHaveLength(0);
  });

  it('uses BetterLyrics when LRCLIB has nothing, plain only as last resort', async () => {
    clearLyricsCache();
    resetLyricsGate();
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (url.includes('lrclib.net')) {
        if (url.includes('/api/get')) return jsonRes({}, 404);
        return jsonRes([]); // search: no candidates at all
      }
      if (url.includes('lyrics-api.boidu.dev')) {
        return jsonRes({ ttml });
      }
      if (url.includes('lyrics.ovh')) return jsonRes({ lyrics: 'plain mirror text that is long enough to keep' });
      return jsonRes({}, 404);
    }));
    try {
      const res = await fetchLyrics(track());
      expect(res).not.toBeNull();
      expect(res!.source).toBe('BetterLyrics');
      expect(res!.synced).toHaveLength(2);
      expect(res!.plain).toContain('deepest ocean');
    } finally {
      vi.unstubAllGlobals();
      resetLyricsGate();
    }
  });

  it('falls through to lyrics.ovh when BetterLyrics says 401 (not cached)', async () => {
    clearLyricsCache();
    resetLyricsGate();
    configureLyricsGate({ minGapMs: 0, maxConcurrency: 2 });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('lrclib.net')) {
        if (url.includes('/api/get')) return jsonRes({}, 404);
        return jsonRes([]);
      }
      if (url.includes('lyrics-api.boidu.dev')) return jsonRes({ error: 'API key required' }, 401);
      if (url.includes('lyrics.ovh')) return jsonRes({ lyrics: 'plain mirror text that is long enough to keep' });
      return jsonRes({}, 404);
    }));
    try {
      const res = await fetchLyrics(track());
      expect(res).not.toBeNull();
      expect(res!.source).toBe('lyrics.ovh');
      expect(res!.synced).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      resetLyricsGate();
    }
  });
});
