/**
 * Stream-sourcing session discipline for the lossless / JioSaavn / Piped tiers.
 *
 * Ported ideas (and only the portable ones) from YumaPlayer's `flaccore`:
 *
 *  - `AggregatorRateLimiter`  → per-source circuit breaker + 429 backoff with a
 *    self-tuning rate (repeated 429s halve the source's rate instead of the app
 *    hammering a community service until it is suspended).
 *  - `MissMemoryMs` (30 min)  → a definitive "this song is not in that
 *    catalogue" is remembered, so a swipe through a playlist does not re-query
 *    the same dead song on every pass.
 *  - `FlacStreamUrl.expiresAtMs` → a resolved stream URL is reused only until
 *    it is about to expire. Vinyl already caches resolved FLAC URLs for the
 *    shared `CACHE_TTL` (5 min), which is what broke long listening: a JioSaavn
 *    CDN link / Monochrome signed URL answers 403 minutes later and the track
 *    "skips" mid-song. URLs now carry an expiry and are never handed out after
 *    it.
 *
 * Deliberately NOT ported from Yuma: nothing here touches provider credentials
 * or scrapes a catalogue without CORS (a browser cannot). The tier *order*
 * (FLAC → JioSaavn → YouTube) and the parallel speculative resolution Vinyl
 * already has are kept exactly as they are.
 *
 * Everything in this file is pure: no timers are left running, no fetch happens
 * here, and `now` can be injected so the behaviour is unit-testable.
 */

export type StreamTier = 'lossless' | 'saavn' | 'piped';

/** How long a *definitive* miss is remembered (Yuma uses 30 min). */
export const MISS_TTL_MS = 30 * 60 * 1000;

/**
 * A resolved URL is treated as expired slightly before the provider says it
 * does: the audio element opens the URL after we hand it over, so being early
 * is free and being late is a mid-song 403.
 */
export const URL_EXPIRY_MARGIN_MS = 20 * 1000;

/** No provider URL lives longer than this by default (matches the old TTL). */
export const CACHE_TTL = 5 * 60 * 1000;

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_RATE_LIMIT_EVENTS = 64;

export interface ResolvedEntry<T> {
  value: T;
  /** Absolute epoch ms after which this entry must not be handed out. */
  expiresAt: number;
}

interface MissRecord {
  at: number;
}

interface BreakerState {
  /** Number of consecutive hard failures (5xx / network / unparseable). */
  failures: number;
  /** Absolute epoch ms until which this source must not be contacted. */
  cooldownUntil: number;
  /** Absolute epoch ms until which a 429 says "slow down". */
  backoffUntil: number;
  /** Timestamps of recent 429s, trimmed to the rolling window. */
  rateLimitedAt: number[];
  /**
   * A *persistent* trust penalty (0…0.75). The rolling window alone is not
   * enough: the 429 backoff and the window are both a minute, so by the time the
   * source may be retried the evidence is gone and we would hammer it at the
   * same rate again. The penalty survives the window and only decays on clean
   * successes, which is the "self-tuning" part of Yuma's rate limiter.
   */
  penalty: number;
}

const DEFAULT_STATE = (): BreakerState => ({
  failures: 0,
  cooldownUntil: 0,
  backoffUntil: 0,
  rateLimitedAt: [],
  penalty: 0,
});

/** Thresholds, kept conservative on purpose (these are community services). */
export const BREAKER_FAILURES = 3;
export const BREAKER_COOLDOWN_MS = 5 * 60 * 1000;
export const BACKOFF_429_MS = 60 * 1000;
export const RATE_LIMIT_TRIP = 4;

export class StreamSession {
  private readonly resolved = new Map<string, ResolvedEntry<unknown>>();
  private readonly misses = new Map<string, MissRecord>();
  private readonly state = new Map<string, BreakerState>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /* ---------------------------------------------------------------- */
  /* Resolved-URL cache with expiry                                     */
  /* ---------------------------------------------------------------- */

  /**
   * Store a resolved stream. `ttlMs` should be the provider's own lifetime when
   * it is known (a signed URL's `etsp`, a CDN's `expires`); otherwise the
   * default cache window is used.
   */
  remember<T>(key: string, value: T, ttlMs: number = CACHE_TTL): void {
    const ttl = Number.isFinite(ttlMs) ? Math.max(0, Math.min(ttlMs, CACHE_TTL)) : CACHE_TTL;
    this.resolved.set(key, { value, expiresAt: this.now() + ttl });
  }

  /** Return a cached value only while it is still safe to play. */
  recall<T>(key: string): T | null {
    const hit = this.resolved.get(key);
    if (!hit) return null;
    if (this.now() >= hit.expiresAt - URL_EXPIRY_MARGIN_MS) {
      this.resolved.delete(key);
      return null;
    }
    return hit.value as T;
  }

  /** Drop one key (e.g. the deck reported a 403 mid-play). */
  forget(key: string): void {
    this.resolved.delete(key);
  }

  /**
   * Drop every entry whose URL is [url]. The player knows the URL that died, not
   * the cache key it was stored under, so this is the inversion it needs.
   */
  forgetUrl(url: string): void {
    if (!url) return;
    for (const [key, entry] of this.resolved) {
      const value = entry.value as { url?: string } | null;
      if (value && value.url === url) this.resolved.delete(key);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Miss memory — "not in that catalogue" is a fact, not a failure     */
  /* ---------------------------------------------------------------- */

  noteMiss(key: string): void {
    this.misses.set(key, { at: this.now() });
  }

  isKnownMiss(key: string): boolean {
    const m = this.misses.get(key);
    if (!m) return false;
    if (this.now() - m.at >= MISS_TTL_MS) {
      this.misses.delete(key);
      return false;
    }
    return true;
  }

  clearMiss(key: string): void {
    this.misses.delete(key);
  }

  /* ---------------------------------------------------------------- */
  /* Circuit breaker + 429 backoff per source                           */
  /* ---------------------------------------------------------------- */

  private stateOf(source: string): BreakerState {
    let s = this.state.get(source);
    if (!s) {
      s = DEFAULT_STATE();
      this.state.set(source, s);
    }
    return s;
  }

  /**
   * May we contact this source right now? False while it is circuit-broken or
   * inside a 429 backoff. Callers should skip the source and try the next one
   * instead of waiting — a dead tier must never delay the song.
   */
  canTry(source: string): boolean {
    const s = this.stateOf(source);
    const now = this.now();
    return now >= s.cooldownUntil && now >= s.backoffUntil;
  }

  /** Milliseconds until [canTry] would be true again (0 when ready). */
  waitMs(source: string): number {
    const s = this.stateOf(source);
    const now = this.now();
    return Math.max(0, Math.max(s.cooldownUntil, s.backoffUntil) - now);
  }

  reportSuccess(source: string): void {
    const s = this.stateOf(source);
    s.failures = 0;
    s.cooldownUntil = 0;
    // A success recovers trust gradually: one clean answer undoes one 429
    // penalty, so a source that was rate-limited three times needs three clean
    // answers before it regains its full share of the race.
    s.penalty = Math.max(0, Number((s.penalty - 0.25).toFixed(2)));
    s.rateLimitedAt = [];
  }

  reportFailure(source: string): void {
    const s = this.stateOf(source);
    s.failures += 1;
    if (s.failures >= BREAKER_FAILURES) {
      s.cooldownUntil = this.now() + BREAKER_COOLDOWN_MS;
      s.failures = 0;
    }
  }

  /**
   * A 429 (or 503 with a Retry-After) means "slow down", not "broken": back off
   * for a minute without tripping the breaker, and if it keeps happening shrink
   * the source's share of the race instead of retrying at the same rate.
   */
  reportRateLimited(source: string, retryAfterMs?: number): void {
    const s = this.stateOf(source);
    const now = this.now();
    const wait = Number.isFinite(retryAfterMs) && (retryAfterMs as number) > 0
      ? Math.min(retryAfterMs as number, 10 * 60 * 1000)
      : BACKOFF_429_MS;
    s.backoffUntil = Math.max(s.backoffUntil, now + wait);
    s.rateLimitedAt.push(now);
    if (s.rateLimitedAt.length > MAX_RATE_LIMIT_EVENTS) s.rateLimitedAt.splice(0, s.rateLimitedAt.length - MAX_RATE_LIMIT_EVENTS);
    s.rateLimitedAt = s.rateLimitedAt.filter((t) => t >= now - RATE_LIMIT_WINDOW_MS);
    if (s.rateLimitedAt.length >= RATE_LIMIT_TRIP) {
      // 5+ 429s inside a minute: cut this source's share instead of retrying it
      // at the same rate. The window is cleared so the next trip needs fresh
      // evidence (the same rule Yuma's limiter applies).
      s.penalty = Math.min(0.75, Number((s.penalty + 0.25).toFixed(2)));
      s.rateLimitedAt = [];
    }
  }

  /**
   * How much this source should be trusted in the next race, 1 = full.
   * Repeated 429s inside a minute halve it, down to a floor of 0 (skip).
   */
  weight(source: string): number {
    const s = this.stateOf(source);
    if (!this.canTry(source)) return 0;
    return Math.max(0, Number((1 - s.penalty).toFixed(2)));
  }

  /**
   * Manual reset (Settings → "reset sources", and `clearApiCache()`).
   *
   * Resetting *everything* must drop the resolved URLs and the miss memory too,
   * not just the breakers: a stale-but-unexpired URL from a previous quality
   * tier / proxy setting is exactly the kind of thing a reset is asked to clear.
   */
  reset(source?: string): void {
    if (source) {
      this.state.delete(source);
      return;
    }
    this.state.clear();
    this.resolved.clear();
    this.misses.clear();
  }

  /** Diagnostics for the Settings panel / tests. */
  snapshot(): {
    sources: Record<string, { fails: number; cooldownMs: number; backoffMs: number; weight: number }>;
    resolvedKeys: number;
    missedKeys: number;
  } {
    const sources: Record<string, { fails: number; cooldownMs: number; backoffMs: number; weight: number }> = {};
    for (const key of this.state.keys()) {
      const s = this.stateOf(key);
      const now = this.now();
      sources[key] = {
        fails: s.failures,
        cooldownMs: Math.max(0, s.cooldownUntil - now),
        backoffMs: Math.max(0, s.backoffUntil - now),
        weight: this.weight(key),
      };
    }
    return { sources, resolvedKeys: this.resolved.size, missedKeys: this.misses.size };
  }
}

/**
 * Extract the expiry of a signed stream URL.
 *
 * Sources we have seen in the wild:
 *  - Qobuz / qbdlx signed URLs: `?etsp=<unix seconds>`
 *  - generic CDN links: `expires=` / `exp=` / `expire=` (seconds or ms)
 *  - `X-Amz-*` presigned: `X-Amz-Date` + `X-Amz-Expires`
 *
 * Returns absolute epoch ms, or null when the URL carries no expiry.
 */
export function urlExpiryMs(url: string): number | null {
  if (!url || typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url, 'https://vinyl.local');
  } catch {
    return null;
  }
  const p = parsed.searchParams;

  const numeric = (name: string): number | null => {
    const raw = p.get(name);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const etsp = numeric('etsp') ?? numeric('expires') ?? numeric('exp') ?? numeric('expire') ?? numeric('expiry');
  if (etsp !== null) return etsp > 1e12 ? etsp : etsp * 1000;

  const amzExpires = numeric('X-Amz-Expires');
  const amzDate = p.get('X-Amz-Date');
  if (amzExpires !== null) {
    if (amzDate) {
      const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
      if (m) {
        const signedAt = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
        return signedAt + amzExpires * 1000;
      }
    }
    return Date.now() + amzExpires * 1000;
  }

  return null;
}

/**
 * TTL to cache a resolved URL for: the provider's own lifetime when we can read
 * it, capped at the shared cache window, with a small floor so a URL that is
 * about to expire is not cached at all.
 */
export function ttlForUrl(url: string, now: number = Date.now()): number {
  const exp = urlExpiryMs(url);
  if (exp === null) return CACHE_TTL;
  const left = exp - now;
  if (left <= URL_EXPIRY_MARGIN_MS) return 0;
  return Math.min(left, CACHE_TTL);
}

/** Parse `Retry-After` (seconds or an HTTP date) into ms. */
export function retryAfterMs(header: string | null | undefined, now: number = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = String(header).trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (Number.isFinite(at)) return Math.max(0, at - now);
  return undefined;
}

/**
 * One session for the whole app. Sources are keyed by their host so a dead
 * mirror and its healthy sibling are tracked separately, exactly like Yuma's
 * per-source buckets.
 */
export const streamSession = new StreamSession();
