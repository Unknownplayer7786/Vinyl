/**
 * LRCLIB is the only full-priority lyrics database that answers a browser
 * directly (Access-Control-Allow-Origin: *) — but it is rate limited per IP to
 * ~45 requests/minute and answers 429 + `Retry-After` inside a *tightly spaced
 * burst* even to a single tab. A burst is exactly what Vinyl produces when a
 * user taps through a queue: every track change kicks off an /api/get (plus an
 * /api/search fallback), and the floating-player path fetches too. The old code
 * swallowed the 429 as a plain error, so it fell through to the search endpoint,
 * got 429 again, and the panel said "No lyrics found for this track." — from the
 * user's seat, lyric sync was simply gone.
 *
 * This gate is the missing piece: at most MAX_CONCURRENT requests in flight, a
 * minimum gap between starts, and a global "blocked until" that honours
 * Retry-After. Rate limiting is normal traffic, not a failure — nothing here
 * reports it as one.
 */

export interface LyricsGateWindow {
  /** Requests currently in flight. */
  inFlight: number;
  /** Epoch ms before which no request may start (0 = open). */
  blockedUntil: number;
  /** (min) gap in ms between two request starts. */
  lastStart: number;
}

export const DEFAULT_MIN_GAP_MS = 520;
export const DEFAULT_MAX_CONCURRENCY = 2;
/** Retry-After ceilings: LRCLIB sends 1s, but never let the UI hang on a long one. */
export const MAX_BLOCK_MS = 8000;

let minGapMs = DEFAULT_MIN_GAP_MS;
let maxConcurrency = DEFAULT_MAX_CONCURRENCY;
let inFlight = 0;
let blockedUntil = 0;
let lastStart = 0;
const waiters: (() => void)[] = [];

const now = () => Date.now();

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

async function acquire(): Promise<void> {
  // Global hold (429 / Retry-After) first: nothing may start, in any tab of the
  // app, until it expires.
  while (blockedUntil > now()) await sleep(blockedUntil - now());
  if (inFlight < maxConcurrency) {
    const gap = lastStart + minGapMs - now();
    if (gap > 0) await sleep(gap);
    // Re-check the hold: it may have been set while we waited for the gap.
    if (blockedUntil > now()) return acquire();
    inFlight += 1;
    lastStart = now();
    return;
  }
  // Concurrency full — queue behind the next release.
  await new Promise<void>((resolve) => waiters.push(resolve));
  return acquire();
}

function release() {
  inFlight = Math.max(0, inFlight - 1);
  const next = waiters.shift();
  if (next) next();
}

/**
 * Runs one LRCLIB request under the gate. `retryOn429` performs a single,
 * polite retry after the server's own Retry-After (default 1s) before giving up.
 */
export async function gatedLyricsRequest(
  run: () => Promise<Response>,
  opts: { retryOn429?: boolean } = {},
): Promise<Response> {
  await acquire();
  let res: Response;
  try {
    res = await run();
  } finally {
    release();
  }
  if (res.status === 429 && opts.retryOn429) {
    const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
    holdFor(retryAfter);
    await sleep(retryAfter);
    await acquire();
    try {
      return await run();
    } finally {
      release();
    }
  }
  if (res.status === 429) {
    holdFor(parseRetryAfter(res.headers.get('retry-after')));
  }
  return res;
}

/** Parses `Retry-After` (seconds or HTTP date) into ms, clamped to MAX_BLOCK_MS. */
export function parseRetryAfter(value: string | null | undefined, fallbackMs = 1200): number {
  if (!value) return Math.min(fallbackMs, MAX_BLOCK_MS);
  const secs = Number(value.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.min(Math.max(secs * 1000, 250), MAX_BLOCK_MS);
  const when = Date.parse(value);
  if (Number.isFinite(when)) return Math.min(Math.max(when - now(), 250), MAX_BLOCK_MS);
  return Math.min(fallbackMs, MAX_BLOCK_MS);
}

/** Puts every queued and future request on hold (`Retry-After` semantics). */
export function holdFor(ms: number) {
  blockedUntil = Math.max(blockedUntil, now() + Math.min(Math.max(ms, 0), MAX_BLOCK_MS));
}

/** True when the server asked us to back off and the hold has not expired. */
export function isRateLimited(): boolean {
  return blockedUntil > now();
}

export function lyricsGateWindow(): LyricsGateWindow {
  return { inFlight, blockedUntil, lastStart };
}

/** Test/DI hook: tighten the gate so suites run in milliseconds, not minutes. */
export function configureLyricsGate(opts: { minGapMs?: number; maxConcurrency?: number } = {}) {
  if (opts.minGapMs !== undefined) minGapMs = Math.max(0, opts.minGapMs);
  if (opts.maxConcurrency !== undefined) maxConcurrency = Math.max(1, opts.maxConcurrency);
}

export function resetLyricsGate() {
  minGapMs = DEFAULT_MIN_GAP_MS;
  maxConcurrency = DEFAULT_MAX_CONCURRENCY;
  inFlight = 0;
  blockedUntil = 0;
  lastStart = 0;
  waiters.splice(0, waiters.length).forEach((w) => w());
}
