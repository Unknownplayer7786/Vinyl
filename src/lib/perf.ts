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
 * Any Safari browser — macOS included. `isAppleWebKit()` only covers iPhone/
 * iPad-class devices, which left macOS Safari (a MacBook's default browser)
 * classified as a plain desktop: it got the full backdrop-filter stack
 * (sidebar blur 22px, topbar 24px, player bar 30px+saturate) over animated
 * ambient layers, and Safari's compositor repaints that blur every frame —
 * the flicker/"glitch" users report, worst once playback starts moving things
 * behind the glass. `data-safari="true"` lets CSS give Safari the same
 * opaque pseudo-glass treatment iOS/Android get, at every viewport size.
 */
export function isSafariBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg|OPR|SamsungBrowser|YaBrowser/i.test(ua);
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
  // Separate from platform: macOS Safari is a desktop layout on the same
  // WebKit compositor that drops blurred layers on iOS, so rendering
  // fallbacks key off this flag at any size (see isSafariBrowser).
  document.documentElement.dataset.safari = isSafariBrowser() ? 'true' : 'false';
}

/**
 * `data-display="standalone|browser|fullscreen|minimal-ui"`.
 *
 * When Vinyl is added to an iOS/Android home screen (or run as a desktop app)
 * there is no browser chrome, and with `viewport-fit=cover` the notch, the
 * Dynamic Island and the home indicator belong to the page. CSS needs to know
 * that to keep the top bar out from under them.
 */
export function applyDisplayModeFlag() {
  if (typeof document === 'undefined') return;
  const read = () => {
    const nav = navigator as any;
    let media = false;
    try {
      media = Boolean(
        window.matchMedia?.('(display-mode: standalone)').matches ||
        window.matchMedia?.('(display-mode: fullscreen)').matches ||
        window.matchMedia?.('(display-mode: minimal-ui)').matches,
      );
    } catch { /* matchMedia can throw on very old WebKit */ }
    // `navigator.standalone` is the iOS-specific truth; the media query is the
    // cross-platform one. Either is enough.
    const standalone = (nav.standalone === true) || media ||
      (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches) ||
      (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: fullscreen)').matches) ||
      (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: minimal-ui)').matches);
    document.documentElement.dataset.display = standalone ? 'standalone' : 'browser';
  };
  read();
  try {
    window.matchMedia?.('(display-mode: standalone)').addEventListener('change', read);
    window.matchMedia?.('(display-mode: fullscreen)').addEventListener('change', read);
  } catch { /* older Safari: the flag is read once at boot */ }
}

export function isMobileOrTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (isIOSDevice()) return true;
  if (/Android|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '')) return true;
  return (navigator.maxTouchPoints || 0) > 1 && window.innerWidth <= 1024;
}

/**
 * Automotive head units (BYD DiLink, Android Automotive), smart TVs, and
 * embedded Android WebViews (`; wv)`) often report 4–8 CPU cores and >=4 GB
 * RAM even though their shared GPU cannot composite backdrop blurs or large
 * animated layers at 60 fps. Detect them so they start directly in `lite`
 * mode (crisp pseudo-glass sheen, zero blur jank).
 */
export function isConstrainedEmbeddedBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /;\s*wv\)|BYD|DiLink|Automotive|CarPlay|Tesla|SMART-TV|SmartTV|Tizen|Web0S|WebOS|HbbTV|CrKey|AFT[A-Z0-9]+|Silk\//i.test(ua);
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

  if (isConstrainedEmbeddedBrowser()) return 'lite';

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
/**
 * Device capability class. A phone is a phone even when its `hardwareConcurrency`
 * reads like a laptop — and a flagship phone still cannot composite 30 blurred
 * layers or 12 infinite animations at 60 fps inside a browser tab. Everything
 * that used to be decided by "is this desktop?" now keys off this class, so
 * High performance mode *looks* identical everywhere without ever asking a
 * phone GPU to do desktop work.
 */
export function deviceClass(): 'phone' | 'tablet' | 'desktop' {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const touch = (navigator.maxTouchPoints || 0) > 1;
  const short = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  if (/iPad|Tablet/i.test(ua) || (touch && short >= 600)) return 'tablet';
  if (/iPhone|iPod|Android.*Mobile|Mobile.*Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return 'phone';
  if (isIOSDevice() || isAppleWebKit()) return touch && short >= 600 ? 'tablet' : 'phone';
  if (touch && short < 600) return 'phone';
  return 'desktop';
}

/**
 * Maps the user's Performance setting onto what the *device* can sustain.
 *
 * High performance mode is a promise about visuals, not a promise about frame
 * budget: it keeps the glass colour, the gradients, the artwork, the spinning
 * sleeve and every transition, and it only stops asking a phone or a weak
 * laptop for work that reliably drops frames (giant animated blurs, dozens of
 * infinite keyframes, per-tile backdrop filters). Before this existed, High mode
 * on iOS forced the full desktop effect stack and the whole UI glitched.
 */
export function syncPerfMode(mode: PerfMode): EffectivePerfTier {
  currentMode = mode;
  applyPlatformFlag();
  if (mode === 'high') {
    const hw = detectHardwarePerfTier();
    const cls = deviceClass();
    let capped: EffectivePerfTier = 'high';
    if (cls === 'phone') capped = 'balanced';
    else if (cls === 'tablet') capped = hw === 'lite' ? 'lite' : 'balanced';
    else capped = hw === 'lite' ? 'balanced' : 'high';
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

let watchdogRaf = 0;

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

  /*
   * Health watchdog.
   *
   * Runs a couple of times per minute instead of every frame — a per-frame
   * sampler is itself a cost on exactly the machines that cannot afford one —
   * and gives up once the app has been comfortable for three windows in a row,
   * so an idle session is completely free.
   *
   * It only ever steps DOWN automatically. Climbing back is left to a route
   * change or a reload: this used to step back up after 20 s of good frames,
   * and on a borderline machine that meant re-styling the whole app every 20 s
   * forever — which *is* the "everything feels laggy" report.
   */
  const WINDOW_FRAMES = 240;      // 4 s at 60 fps, 2 s at 120 Hz
  // Refresh-aware budgets (audit: a flat 19 ms average cannot see 120 Hz
  // jank). Per window we take p50 to classify the display (<=11 ms → 120 Hz
  // class, budget 8.33 ms) and judge health by p95 against that class:
  //   comfortable: p95 <= 1.4x budget (≈11.7 ms @120 / 23.3 ms @60)
  //   bad:         p95 >= max(25 ms, 2x budget)  (≈25 ms @120 / 33 ms @60)
  // so a ProMotion device downshifts on real dropped frames, and a 60 Hz
  // device keeps its old 34 ms behaviour.
  let healthLast = 0;
  const healthDts: number[] = [];
  let comfortableStreak = 0;
  let watchdogRunning = true;
  let rafBudget = 0;

  const stopWatchdog = () => {
    watchdogRunning = false;
    cancelAnimationFrame(watchdogRaf);
  };

  const healthLoop = (now: number) => {
    if (!watchdogRunning) return;
    if (document.visibilityState === 'hidden') {
      healthLast = 0; healthDts.length = 0;
      watchdogRaf = requestAnimationFrame(healthLoop);
      return;
    }
    if (healthLast > 0) {
      const dt = now - healthLast;
      if (dt > 0 && dt < 1000) healthDts.push(dt);
    }
    healthLast = now;
    rafBudget++;

    if (healthDts.length >= WINDOW_FRAMES) {
      const sorted = [...healthDts].sort((a, b) => a - b);
      const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
      const p50 = pct(0.5);
      const p95 = pct(0.95);
      healthDts.length = 0;
      // p50 classifies the display this window: <=11 ms is a 120 Hz panel
      // (a 60 Hz panel's ideal frame is 16.7 ms, well above the line).
      const budget = p50 <= 11 ? 8.33 : 16.67;
      const comfortableP95 = budget * 1.4;
      const badP95 = Math.max(25, budget * 2);
      if (currentMode === 'auto') {
        if (p95 <= comfortableP95) {
          comfortableStreak++;
          // Three comfortable windows with nothing to fix: the app is
          // healthy, so stop paying for measurement at all.
          if (comfortableStreak >= 3 && activeTier !== 'lite') { stopWatchdog(); return; }
        } else {
          comfortableStreak = 0;
        }
        if (p95 >= badP95) {
          if (activeTier === 'high') applyTierToDOM('balanced');
          else if (activeTier === 'balanced') { applyTierToDOM('lite'); stopWatchdog(); return; }
        }
      } else if (comfortableStreak >= 3) {
        stopWatchdog(); return;
      }
    }
    if (rafBudget > 60 * 60 * 4) { stopWatchdog(); return; } // 4 min hard cap
    watchdogRaf = requestAnimationFrame(healthLoop);
  };
  watchdogRaf = requestAnimationFrame(healthLoop);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { healthLast = 0; healthDts.length = 0; }
    });
  }

  /*
   * Ambient drift is a one-shot arrival now (see global.css): the layers are
   * permanent compositor layers if they animate forever, and the app was paying
   * for them while idle. Re-arm the animation whenever the accent changes or the
   * tab comes back, so the drift still happens on every arrival.
   */
  // The observer below fires on *every* html style write (accent updates,
  // theme toggles, sheet-progress writes during a drag). Restarting three
  // 62vw gradient layers — three forced reflows plus a fresh 30–44s
  // animation each — on every write made playback visibly hitch on Safari,
  // where the drifting layers also force the backdrop-blurred chrome to
  // repaint continuously. Only a real accent change restarts the drift,
  // at most once per 2.5s; returning to the tab always re-arms it.
  let lastAmbientRestart = 0;
  let lastAmbientAccent = '';
  const restartAmbient = (force = false) => {
    const now = performance.now();
    const accent = document.documentElement.style.getPropertyValue('--accent');
    if (!force && lastAmbientRestart && now - lastAmbientRestart < 2500) return;
    if (!force && accent && accent === lastAmbientAccent && lastAmbientRestart) return;
    lastAmbientRestart = now;
    lastAmbientAccent = accent;
    const nodes = document.querySelectorAll<HTMLElement>('.ambient-bg span');
    for (const n of nodes) {
      n.style.animation = 'none';
      // Force a reflow once, then hand the animation back to the stylesheet.
      void n.offsetWidth;
      n.style.animation = '';
    }
  };
  const onAmbientVisible = () => { if (document.visibilityState === 'visible') restartAmbient(true); };
  // MutationObserver is absent in some embedded/older webviews; the drift then
  // simply plays once on load, which is the documented behaviour anyway.
  const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => restartAmbient()) : null;
  if (observer) observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-accent'] });
  document.addEventListener('visibilitychange', onAmbientVisible);
  const ambientCleanup = () => {
    document.removeEventListener('visibilitychange', onAmbientVisible);
    observer?.disconnect();
  };

  scrollCleanup = () => {
    ambientCleanup();
    window.removeEventListener('scroll', onScroll, { capture: true } as any);
    clearTimeout(scrollIdleTimer);
    sampling = false;
    cancelAnimationFrame(rafId);
    cancelAnimationFrame(watchdogRaf);
  };
  return scrollCleanup;
}
