import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * The Settings → Network health check used to sit on "Checking mirrors…" forever.
 *
 * Two causes, both structural:
 *   · the loop only probed on its 90 s interval, never at start, and skipped
 *     entirely while the tab was hidden — so `lastAt` could stay 0 for minutes;
 *   · the `running` / `lastAt` bookkeeping lived inside the loop's own closure,
 *     so the "Check now" button could start a probe that the panel never saw.
 *
 * These tests pin the contract the panel relies on.
 */
const freshNetwork = async () => {
  vi.resetModules();
  return import('../src/lib/network');
};

describe('mirror health store', () => {
  beforeEach(() => { vi.useRealTimers(); });

  it('a manual check is reported as running, then settled', async () => {
    const net = await freshNetwork();
    expect(net.getMirrorHealth().running).toBe(false);
    net.setHealthRunning(true);
    expect(net.getMirrorHealth().running).toBe(true);
    expect(net.getMirrorHealth().lastAt).toBe(0);
    net.markHealthChecked(1000);
    expect(net.getMirrorHealth().running).toBe(false);
    expect(net.getMirrorHealth().lastAt).toBe(1000);
  });

  it('never moves "last checked" backwards (out-of-order completions)', async () => {
    const net = await freshNetwork();
    net.markHealthChecked(5000);
    net.markHealthChecked(2000); // a slower probe finishing later must not rewind it
    expect(net.getMirrorHealth().lastAt).toBe(5000);
  });

  it('records a per-mirror result and publishes it to subscribers', async () => {
    const net = await freshNetwork();
    let published = 0;
    const unsub = net.subscribeMirrors(() => { published++; });
    net.recordMirrorHealth('lossless:https://a.mock', 'FLAC', 42, true);
    net.recordMirrorHealth('saavn:https://b.mock', 'JioSaavn', 0, false);
    unsub();
    const entries = net.getMirrorHealth().entries;
    expect(entries.length).toBe(2);
    // healthy hosts sort first
    expect(entries[0].ok).toBe(true);
    expect(entries[0].rttMs).toBe(42);
    expect(published).toBeGreaterThanOrEqual(2);
  });

  it('the loop probes immediately when there is no reading yet', async () => {
    vi.useFakeTimers();
    const net = await freshNetwork();
    const probe = vi.fn(async () => { net.markHealthChecked(); });
    const stop = net.startHealthLoop(probe, 90_000);
    // No reading yet → the panel must not stay on "Checking mirrors…".
    vi.advanceTimersByTime(1);
    expect(probe).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });
});
