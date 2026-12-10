import { describe, expect, it, beforeEach } from 'vitest';
import {
  StreamSession,
  MISS_TTL_MS,
  CACHE_TTL,
  URL_EXPIRY_MARGIN_MS,
  BREAKER_FAILURES,
  BREAKER_COOLDOWN_MS,
  BACKOFF_429_MS,
  urlExpiryMs,
  ttlForUrl,
  retryAfterMs,
} from '../src/lib/streamSession';

/* Controlled clock so every window is deterministic. */
let now = 1_700_000_000_000;
const clock = () => now;
const advance = (ms: number) => { now += ms; };

let session: StreamSession;
beforeEach(() => {
  now = 1_700_000_000_000;
  session = new StreamSession(clock);
});

/* ------------------------------------------------------------------ */
/* 1. Resolved-URL cache honours the provider's own expiry             */
/* ------------------------------------------------------------------ */
describe('resolved-URL cache with expiry', () => {
  it('hands a cached stream back while it is still valid', () => {
    session.remember('k', { url: 'https://cdn/x.flac' }, CACHE_TTL);
    expect(session.recall<{ url: string }>('k')?.url).toBe('https://cdn/x.flac');
  });

  it('never hands back a URL inside the safety margin, and drops it', () => {
    // A URL with 30s left is useless: the deck opens it a moment later, and by
    // then the provider 403s — the mid-song skip this module exists to stop.
    session.remember('k', { url: 'u' }, URL_EXPIRY_MARGIN_MS + 5_000);
    advance(6_000);
    expect(session.recall('k')).toBeNull();
    // …and it is gone rather than lingering.
    expect(session.snapshot().resolvedKeys).toBe(0);
  });

  it('expires an entry at the default window even without a provider TTL', () => {
    session.remember('k', { url: 'u' });
    advance(CACHE_TTL - URL_EXPIRY_MARGIN_MS - 1);
    expect(session.recall('k')).not.toBeNull();
    advance(URL_EXPIRY_MARGIN_MS + 2); // into the safety margin
    expect(session.recall('k')).toBeNull();
  });

  it('never caches a URL longer than the shared window', () => {
    session.remember('k', { url: 'u' }, 60 * 60 * 1000);
    advance(CACHE_TTL + 1);
    expect(session.recall('k')).toBeNull();
  });

  it('forgetUrl drops exactly the dead stream, not the whole cache', () => {
    session.remember('a', { url: 'https://dead' });
    session.remember('b', { url: 'https://alive' });
    session.forgetUrl('https://dead');
    expect(session.recall('a')).toBeNull();
    expect(session.recall('b')).not.toBeNull();
  });

  it('a zero-ttl resolve (URL about to expire) is not cached at all', () => {
    session.remember('k', { url: 'u' }, 0);
    expect(session.recall('k')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* 2. Miss memory — a catalogue "no" is remembered                     */
/* ------------------------------------------------------------------ */
describe('miss memory', () => {
  it('remembers a definitive miss for the miss window, then forgets it', () => {
    session.noteMiss('lossless:song-a');
    expect(session.isKnownMiss('lossless:song-a')).toBe(true);
    advance(MISS_TTL_MS - 1);
    expect(session.isKnownMiss('lossless:song-a')).toBe(true);
    advance(2);
    expect(session.isKnownMiss('lossless:song-a')).toBe(false);
  });

  it('a success clears the miss (the song became available)', () => {
    session.noteMiss('saavn:song-b');
    session.clearMiss('saavn:song-b');
    expect(session.isKnownMiss('saavn:song-b')).toBe(false);
  });

  it('keys are independent across tiers', () => {
    session.noteMiss('lossless:x');
    expect(session.isKnownMiss('saavn:x')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Circuit breaker: dead hosts are skipped, not retried forever     */
/* ------------------------------------------------------------------ */
describe('circuit breaker', () => {
  it('skips a source after the failure threshold, then recovers on its own', () => {
    for (let i = 0; i < BREAKER_FAILURES; i++) session.reportFailure('lossless:https://dead');
    expect(session.canTry('lossless:https://dead')).toBe(false);
    expect(session.waitMs('lossless:https://dead')).toBeGreaterThan(0);
    advance(BREAKER_COOLDOWN_MS + 1);
    expect(session.canTry('lossless:https://dead')).toBe(true);
  });

  it('a success resets the failure streak', () => {
    session.reportFailure('s');
    session.reportFailure('s');
    session.reportSuccess('s');
    session.reportFailure('s');
    expect(session.canTry('s')).toBe(true); // 1 failure after a reset, not 3
  });

  it('one dead mirror does not park its healthy sibling', () => {
    for (let i = 0; i < BREAKER_FAILURES; i++) session.reportFailure('lossless:a');
    expect(session.canTry('lossless:a')).toBe(false);
    expect(session.canTry('lossless:b')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* 4. 429 handling: slow down, do not break                            */
/* ------------------------------------------------------------------ */
describe('rate limiting', () => {
  it('a 429 backs off without tripping the breaker', () => {
    session.reportRateLimited('saavn:x');
    expect(session.canTry('saavn:x')).toBe(false);
    expect(session.snapshot().sources['saavn:x'].fails).toBe(0);
    advance(BACKOFF_429_MS + 1);
    expect(session.canTry('saavn:x')).toBe(true);
  });

  it('honours a Retry-After longer than the default backoff', () => {
    session.reportRateLimited('piped:y', 5 * 60 * 1000);
    advance(BACKOFF_429_MS + 1);
    expect(session.canTry('piped:y')).toBe(false);
    advance(5 * 60 * 1000);
    expect(session.canTry('piped:y')).toBe(true);
  });

  it('caps an absurd Retry-After instead of parking the source for a day', () => {
    session.reportRateLimited('piped:z', 24 * 60 * 60 * 1000);
    advance(10 * 60 * 1000 + 1);
    expect(session.canTry('piped:z')).toBe(true);
  });

  it('repeated 429s shrink the source weight instead of hammering it', () => {
    expect(session.weight('piped:w')).toBe(1);
    for (let i = 0; i < 5; i++) session.reportRateLimited('piped:w');
    advance(BACKOFF_429_MS + 1); // the backoff window passes; the signal remains
    expect(session.weight('piped:w')).toBeLessThan(1);
    expect(session.weight('piped:w')).toBeGreaterThanOrEqual(0);
    // It never reaches zero: a slowed-down source is still worth one attempt
    // when every other tier is out (a recovering network must not be locked out).
    for (let i = 0; i < 10; i++) session.reportRateLimited('piped:w');
    advance(BACKOFF_429_MS + 1);
    expect(session.weight('piped:w')).toBeGreaterThan(0);
  });

  it('a success clears the 429 signal so the source returns at full weight', () => {
    for (let i = 0; i < 5; i++) session.reportRateLimited('piped:w');
    session.reportSuccess('piped:w');
    advance(BACKOFF_429_MS + 1);
    expect(session.weight('piped:w')).toBe(1);
  });

  it('is rate-limited but never permanently punished', () => {
    for (let i = 0; i < 6; i++) session.reportRateLimited('piped:q');
    advance(60 * 1000 + BACKOFF_429_MS);
    expect(session.canTry('piped:q')).toBe(true);
    // The penalty survives the window (that is what stops us hammering it)…
    expect(session.weight('piped:q')).toBeLessThan(1);
    expect(session.weight('piped:q')).toBeGreaterThan(0);
    // …and three clean answers restore it completely.
    for (let i = 0; i < 3; i++) session.reportSuccess('piped:q');
    expect(session.weight('piped:q')).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* 5. URL expiry parsing across the providers we actually meet         */
/* ------------------------------------------------------------------ */
describe('urlExpiryMs', () => {
  it('reads qbdlx/Qobuz etsp (seconds)', () => {
    expect(urlExpiryMs('https://x/y.flac?etsp=1700000123&other=1')).toBe(1_700_000_123_000);
  });

  it('reads generic expires= in seconds and in milliseconds', () => {
    expect(urlExpiryMs('https://x/y?expires=1700000123')).toBe(1_700_000_123_000);
    expect(urlExpiryMs('https://x/y?exp=1700000123000')).toBe(1_700_000_123_000);
  });

  it('reads an S3 presigned URL (X-Amz-Date + X-Amz-Expires)', () => {
    const url = 'https://b.s3.amazonaws.com/k.flac?X-Amz-Date=20231114T221320Z&X-Amz-Expires=3600';
    const exp = urlExpiryMs(url);
    const signedAt = Date.UTC(2023, 10, 14, 22, 13, 20);
    expect(exp).toBe(signedAt + 3_600_000);
  });

  it('returns null for a URL with no expiry and never throws on garbage', () => {
    expect(urlExpiryMs('https://x/y.flac')).toBeNull();
    expect(urlExpiryMs('')).toBeNull();
    expect(urlExpiryMs('not a url at all')).toBeNull();
    expect(urlExpiryMs(null as unknown as string)).toBeNull();
  });

  it('ttlForUrl caps at the shared window and floors at zero when nearly expired', () => {
    expect(ttlForUrl('https://x/y.flac', now)).toBe(CACHE_TTL);
    expect(ttlForUrl(`https://x/y.flac?etsp=${Math.floor((now + 60_000) / 1000)}`, now)).toBe(60_000);
    expect(ttlForUrl(`https://x/y.flac?etsp=${Math.floor((now + 5_000) / 1000)}`, now)).toBe(0);
    expect(ttlForUrl(`https://x/y.flac?etsp=${Math.floor((now + 86_400_000) / 1000)}`, now)).toBe(CACHE_TTL);
  });
});

describe('retryAfterMs', () => {
  it('parses seconds', () => {
    expect(retryAfterMs('30')).toBe(30_000);
  });

  it('parses an HTTP date relative to now', () => {
    const in90 = new Date(now + 90_000).toUTCString();
    expect(retryAfterMs(in90, now)).toBeGreaterThan(85_000);
    expect(retryAfterMs(in90, now)).toBeLessThan(95_000);
  });

  it('ignores an absent or unparseable header', () => {
    expect(retryAfterMs(null)).toBeUndefined();
    expect(retryAfterMs('')).toBeUndefined();
    expect(retryAfterMs('soon')).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* 5b. reset() is a real reset                                         */
/* ------------------------------------------------------------------ */
describe('reset', () => {
  it('drops resolved URLs and miss memory as well as breakers', () => {
    session.remember('k', { url: 'u' });
    session.noteMiss('m');
    for (let i = 0; i < BREAKER_FAILURES; i++) session.reportFailure('s');
    session.reset();
    expect(session.recall('k')).toBeNull();
    expect(session.isKnownMiss('m')).toBe(false);
    expect(session.canTry('s')).toBe(true);
  });

  it('a per-source reset leaves the other sources and the cache alone', () => {
    session.remember('k', { url: 'u' });
    for (let i = 0; i < BREAKER_FAILURES; i++) session.reportFailure('a');
    for (let i = 0; i < BREAKER_FAILURES; i++) session.reportFailure('b');
    session.reset('a');
    expect(session.canTry('a')).toBe(true);
    expect(session.canTry('b')).toBe(false);
    expect(session.recall('k')).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* 6. Scenario walk-throughs (the glitches these rules prevent)        */
/* ------------------------------------------------------------------ */
describe('sourcing scenarios', () => {
  it('playlist swipe: a song the catalogue lacks is queried once, not every skip', () => {
    const key = 'lossless:missing song';
    let queries = 0;
    const resolveOnce = () => {
      if (session.isKnownMiss(key)) return null; // remembered
      queries += 1;
      session.noteMiss(key);
      return null;
    };
    for (let i = 0; i < 5; i++) resolveOnce();
    expect(queries).toBe(1);
    advance(MISS_TTL_MS + 1);
    resolveOnce();
    expect(queries).toBe(2);
  });

  it('long listening: a 5-minute-old signed URL is replaced before it 403s', () => {
    const signed = `https://cdn/x.flac?etsp=${Math.floor((now + 120_000) / 1000)}`;
    session.remember('song', { url: signed }, ttlForUrl(signed, now));
    advance(101_000); // 19s left — inside the margin
    expect(session.recall('song')).toBeNull(); // re-resolves instead of 403 mid-song
  });

  it('mid-play 403: the dead URL is forgotten and the tier is retried, not skipped', () => {
    session.remember('song', { url: 'https://cdn/dead.flac' }, CACHE_TTL);
    // …deck errors on that URL…
    session.forgetUrl('https://cdn/dead.flac');
    expect(session.recall('song')).toBeNull();
    // The tier itself is still healthy, so the retry is allowed immediately.
    expect(session.canTry('lossless:https://mirror')).toBe(true);
  });

  it('a rate-limited provider is only skipped while it asked to be', () => {
    session.reportRateLimited('saavn:mirror', 20_000);
    expect(session.canTry('saavn:mirror')).toBe(false);
    advance(21_000);
    expect(session.canTry('saavn:mirror')).toBe(true);
  });
});
