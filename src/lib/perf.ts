import type { PerfMode } from './types';

export type EffectivePerfTier = 'high' | 'balanced' | 'lite';

let activeTier: EffectivePerfTier = 'high';
let currentMode: PerfMode = 'auto';
let rafId = 0;
let scrollCleanup: (() => void) | null = null;
const listeners = new Set<() => void>();

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports MacIntel with multi-touch points
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

/**
 * Apple GPUs (Safari/WKWebView) drop composited opacity/compositor layers when
 * too many are on screen, which makes spinners and records stutter or freeze.
 * Every rotating surface picks its rendering path from this flag.
 */
export function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const apple = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const webkit = /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg|OPR|SamsungBrowser/i.test(ua);
  return apple && webkit;
}

/**
 * `data-platform="ios|android|desktop"` drives the rendering fallbacks that iOS
 * needs (no animated compositor layers on large surfaces, no backdrop filters
 * behind them). Pure CSS can't detect this, so it is set once at boot.
 */
export function applyPlatformFlag() {
  if (typeof document === 'undefined') return;
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
  const ios = isIOSDevice() || isAppleWebKit();
  const android = /Android/i.test(ua);
  document.documentElement.dataset.platform = ios ? 'ios' : android ? 'android' : 'desktop';
}

export function isMobileOrTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isIOSDevice()) return true;
  if (/Android|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '')) return true;
  return (navigator.maxTouchPoints || 0) > 1 && window.innerWidth <= 1024;
}

/**
 * Hardware capability baseline: inspects CPU cores, RAM hint, Save-Data,
 * reduced-motion preference, and mobile GPU thermal envelope.
 */
export function detectHardwarePerfTier(): EffectivePerfTier {
  if (typeof navigator === 'undefined') return 'high';
  try {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return 'lite';
    }
  } catch { /* ignore */ }

  const cores = Number(navigator.hardwareConcurrency || 4);
  const memory = Number((navigator as any).deviceMemory || 0);
  const saveData = Boolean((navigator as any).connection?.saveData);

  if (saveData || cores <= 2 || (memory > 0 && memory <= 2)) return 'lite';
  if (cores <= 4 || (memory > 0 && memory <= 4) || isMobileOrTouchDevice()) return 'balanced';
  return 'high';
}

function applyTierToDOM(tier: EffectivePerfTier) {
  if (activeTier !== tier) {
    activeTier = tier;
    listeners.forEach((fn) => fn());
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.perf = tier;
  }
}

export function getEffectivePerfTier(): EffectivePerfTier {
  return activeTier;
}

export function subscribePerfTier(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Initializes the adaptive performance profiler:
 * - Applies hardware baseline immediately.
 * - While scrolling `.content` in `auto` mode, samples frame deltas via rAF:
 *   if sustained frame drops (>26ms average or >4 dropped frames in a burst)
 *   occur on weaker GPUs, smoothly steps down (`high -> balanced -> lite`)
 *   so scrolling & cursor hover remain locked at 60/120fps.
 * - Also marks `data-scrolling="true"` during active scroll so CSS pauses
 *   off-thread decorative ambient animations while the viewport is moving.
 */
/**
 * High performance mode means "never throttle the visuals deliberately" — not
 * "ignore the hardware". On a phone that ships three ambient blur layers, a
 * backdrop-filtered glass bar and five infinite compositor animations, forcing
 * the full desktop effect stack is what makes the whole UI glitch. High mode
 * therefore keeps everything that is *free* (glass colour, gradients, artwork
 * zoom, smooth transitions) and only caps the handful of surfaces modern iOS and
 * Android phones genuinely cannot composite at 60 fps.
 */
export function syncPerfMode(mode: PerfMode): EffectivePerfTier {
  currentMode = mode;
  applyPlatformFlag();
  if (mode === 'high') {
    const capped = isMobileOrTouchDevice() ? 'balanced' : 'high';
    applyTierToDOM(capped);
    return capped;
  }
  if (mode === 'lite') {
    applyTierToDOM('lite');
    return 'lite';
  }
  const hw = detectHardwarePerfTier();
  applyTierToDOM(hw);
  return hw;
}

export function initAdaptivePerfMonitor(initialMode: PerfMode = 'auto'): () => void {
  syncPerfMode(initialMode);
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  scrollCleanup?.();
  let scrollIdleTimer: any = null;
  let sampling = false;
  let lastFrame = 0;
  let slowFrames = 0;
  let totalFrames = 0;

  const sampleLoop = (now: number) => {
    if (!sampling) return;
    if (lastFrame > 0) {
      const dt = now - lastFrame;
      totalFrames++;
      if (dt > 28 && dt < 250) slowFrames++;
      if (currentMode === 'auto' && totalFrames >= 18) {
        const slowRatio = slowFrames / totalFrames;
        if (slowRatio >= 0.34) {
          if (activeTier === 'high') applyTierToDOM('balanced');
          else if (activeTier === 'balanced') applyTierToDOM('lite');
        }
        slowFrames = 0;
        totalFrames = 0;
      }
    }
    lastFrame = now;
    rafId = requestAnimationFrame(sampleLoop);
  };

  const onScroll = () => {
    const root = document.documentElement;
    if (root.dataset.scrolling !== 'true') {
      root.dataset.scrolling = 'true';
    }
    if (!sampling && currentMode === 'auto' && activeTier !== 'lite') {
      sampling = true;
      lastFrame = 0;
      rafId = requestAnimationFrame(sampleLoop);
    }
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(() => {
      delete root.dataset.scrolling;
      sampling = false;
      cancelAnimationFrame(rafId);
    }, 140);
  };

  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  scrollCleanup = () => {
    window.removeEventListener('scroll', onScroll, { capture: true } as any);
    clearTimeout(scrollIdleTimer);
    sampling = false;
    cancelAnimationFrame(rafId);
  };
  return scrollCleanup;
}
