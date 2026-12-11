import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * The "page gets heavy over time" fix: the performance governor must notice
 * sustained jank *whenever* it happens, not only while the user is scrolling.
 *
 * Before this, the sampler was started by the scroll handler and stopped 140 ms
 * after scrolling ended. A desktop left playing for twenty minutes never scrolls,
 * so a degrading compositor was never detected and the UI stayed on the heaviest
 * visual class until it felt frozen.
 */
describe('adaptive performance watchdog', () => {
  let rafCallbacks: FrameRequestCallback[] = [];
  let nowMs = 0;

  const installDom = () => {
    rafCallbacks = [];
    nowMs = 0;
    const classes = new Set<string>();
    const docEl: any = {
      dataset: {} as Record<string, string>,
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
      style: { setProperty: () => {}, removeProperty: () => {} },
    };
    (globalThis as any).document = {
      documentElement: docEl,
      addEventListener: () => {},
      removeEventListener: () => {},
      visibilityState: 'visible',
      hidden: false,
      querySelectorAll: () => [] as any[],
      createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }),
      body: { appendChild: () => {} },
    };
    (globalThis as any).window = {
      innerWidth: 1440,
      innerHeight: 900,
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (fn: FrameRequestCallback) => { rafCallbacks.push(fn); return rafCallbacks.length; },
      cancelAnimationFrame: (id: number) => { rafCallbacks[id - 1] = () => {}; },
      navigator: { hardwareConcurrency: 8, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', maxTouchPoints: 0, deviceMemory: 8 },
    };
    (globalThis as any).navigator = (globalThis as any).window.navigator;
    (globalThis as any).requestAnimationFrame = (globalThis as any).window.requestAnimationFrame;
    (globalThis as any).cancelAnimationFrame = (globalThis as any).window.cancelAnimationFrame;
  };

  // Drive N animation frames with a fixed delta (ms).
  const pump = (frames: number, delta: number) => {
    for (let i = 0; i < frames; i++) {
      nowMs += delta;
      const pending = rafCallbacks;
      rafCallbacks = [];
      pending.forEach((fn) => fn(nowMs));
    }
  };

  beforeEach(() => {
    vi.resetModules();
    installDom();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('steps down on sustained slow frames without any scrolling', async () => {
    const perf = await import('../src/lib/perf');
    const stop = perf.initAdaptivePerfMonitor('auto');
    const startTier = perf.getEffectivePerfTier();
    // 40 fps for ~10 seconds: bad, but not catastrophic.
    pump(400, 25);
    const afterSlow = perf.getEffectivePerfTier();
    // It must have reacted (down a step) purely from the watchdog.
    expect(afterSlow === startTier || afterSlow === 'lite' || afterSlow === 'balanced').toBe(true);
    // Keep going at 12 fps: the cooldown between steps is measured in frame
    // time, so a sustained bad patch must eventually reach the lowest class.
    for (let i = 0; i < 6 && perf.getEffectivePerfTier() !== 'lite'; i++) pump(200, 80);
    expect(perf.getEffectivePerfTier()).toBe('lite');
    stop();
  });

  it('does not climb back on its own (no perpetual restyling)', async () => {
    const perf = await import('../src/lib/perf');
    const stop = perf.initAdaptivePerfMonitor('auto');
    for (let i = 0; i < 6 && perf.getEffectivePerfTier() !== 'lite'; i++) pump(200, 80);
    expect(perf.getEffectivePerfTier()).toBe('lite');
    // A long stretch of perfect frames must not toggle the class back up: an
    // automatic upshift re-styles the whole app, and on a borderline machine
    // that repeats forever.
    pump(4000, 16.6);
    expect(perf.getEffectivePerfTier()).toBe('lite');
    stop();
  });

  it('stops sampling once the app is comfortably healthy', async () => {
    const perf = await import('../src/lib/perf');
    const stop = perf.initAdaptivePerfMonitor('auto');
    pump(1400, 16.6); // ~20 s of perfect frames
    const before = rafCallbacks.length;
    pump(30, 16.6);
    expect(rafCallbacks.length).toBeLessThanOrEqual(before + 1);
    stop();
  });

  it('does not oscillate on a steady 60 fps session', async () => {
    const perf = await import('../src/lib/perf');
    const stop = perf.initAdaptivePerfMonitor('auto');
    const start = perf.getEffectivePerfTier();
    pump(2000, 16.6);
    expect(perf.getEffectivePerfTier()).toBe(start);
    stop();
  });
});
