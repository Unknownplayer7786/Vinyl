import { useSyncExternalStore } from 'react';

export type NetworkTier = 'fast' | 'moderate' | 'slow';

export interface NetworkSnapshot {
  tier: NetworkTier;
  online: boolean;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  ewmaRttMs: number;
  flacStalls: number;
  degradedUntil: number;
  reason: string;
}

const STALL_WINDOW_MS = 90_000;
const DEGRADE_HOLD_MS = 45_000;

class NetworkMonitor {
  private listeners = new Set<() => void>();
  private ewmaRtt = 140;
  private healthySamples = 0;
  private stallTimestamps: number[] = [];
  private degradedUntil = 0;
  private forcedTier: NetworkTier | null = null;
  private snap: NetworkSnapshot;

  constructor() {
    this.snap = this.compute();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.refresh);
      window.addEventListener('offline', this.refresh);
      const conn = this.getConn();
      if (conn && typeof conn.addEventListener === 'function') {
        conn.addEventListener('change', this.refresh);
      }
    }
  }

  private getConn(): any {
    if (typeof navigator === 'undefined') return null;
    return (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection || null;
  }

  private refresh = () => {
    this.update();
  };

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): NetworkSnapshot => this.snap;

  /**
   * Record an explicit startup/mirror probe round-trip. Unlike noteLatency this
   * also treats sub-8ms synthetic probes as signal so calibration stays warm.
   */
  recordProbeSuccess(rttMs: number) {
    if (!isFinite(rttMs) || rttMs <= 0) return;
    this.ewmaRtt = Math.round(this.ewmaRtt * 0.6 + Math.max(1, rttMs) * 0.4);
    this.healthySamples += 1;
    if (this.healthySamples >= 3 && Date.now() >= this.degradedUntil) this.stallTimestamps = [];
    this.update();
  }

  /** Record real HTTP round-trip latency from successful network calls. */
  noteLatency(ms: number) {
    if (!isFinite(ms) || ms <= 0) return;
    // Ignore instant local/cache hits (< 8ms)
    if (ms < 8) return;
    this.ewmaRtt = Math.round(this.ewmaRtt * 0.65 + ms * 0.35);
    if (ms < 320) {
      this.healthySamples += 1;
      // Fast sustained responses allow early recovery back to Lossless FLAC
      if (this.healthySamples >= 3 && Date.now() >= this.degradedUntil) {
        this.stallTimestamps = [];
      }
    } else if (ms > 1600) {
      this.healthySamples = 0;
    }
    this.update();
  }

  /** Record smooth high-rate buffer progress so FLAC can be regained promptly. */
  noteHealthyBufferProgress(bufferedAheadSec: number) {
    if (bufferedAheadSec >= 10) {
      this.healthySamples += 1;
      if (this.healthySamples >= 2 && Date.now() >= this.degradedUntil) {
        this.stallTimestamps = [];
        this.degradedUntil = 0;
        this.update();
      }
    }
  }

  /** Record a mid-playback FLAC buffer underrun; degrades to JioSaavn temporarily. */
  noteFlacStall() {
    const now = Date.now();
    this.healthySamples = 0;
    this.stallTimestamps = this.stallTimestamps.filter((t) => now - t < STALL_WINDOW_MS);
    this.stallTimestamps.push(now);
    this.degradedUntil = now + DEGRADE_HOLD_MS;
    this.update();
  }

  /** Clear temporary stall penalty (e.g. when user manually toggles Lossless FLAC). */
  clearPenalty() {
    this.stallTimestamps = [];
    this.degradedUntil = 0;
    this.ewmaRtt = 140;
    this.update();
  }

  /** Test hook & deterministic simulation for poor/recovering connectivity. */
  setForcedTier(tier: NetworkTier | null) {
    this.forcedTier = tier;
    if (tier === 'fast') {
      this.stallTimestamps = [];
      this.degradedUntil = 0;
      this.ewmaRtt = 120;
    }
    this.update();
  }

  private compute(): NetworkSnapshot {
    const now = Date.now();
    this.stallTimestamps = this.stallTimestamps.filter((t) => now - t < STALL_WINDOW_MS);
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const conn = this.getConn();
    const effectiveType = typeof conn?.effectiveType === 'string' ? conn.effectiveType : '4g';
    const downlinkMbps = typeof conn?.downlink === 'number' && conn.downlink > 0 ? conn.downlink : null;
    const rttMs = typeof conn?.rtt === 'number' && conn.rtt > 0 ? conn.rtt : null;
    const saveData = Boolean(conn?.saveData);

    if (this.forcedTier) {
      return {
        tier: this.forcedTier,
        online,
        effectiveType: this.forcedTier === 'slow' ? '2g' : this.forcedTier === 'moderate' ? '3g' : '4g',
        downlinkMbps: this.forcedTier === 'slow' ? 0.6 : this.forcedTier === 'moderate' ? 2.0 : 25,
        rttMs: this.forcedTier === 'slow' ? 850 : this.forcedTier === 'moderate' ? 480 : 60,
        ewmaRttMs: this.ewmaRtt,
        flacStalls: this.stallTimestamps.length,
        degradedUntil: this.degradedUntil,
        reason: this.forcedTier === 'fast' ? 'High-speed connection' : 'Low network signal — using JioSaavn',
      };
    }

    if (!online) {
      return {
        tier: 'slow',
        online: false,
        effectiveType,
        downlinkMbps,
        rttMs,
        ewmaRttMs: this.ewmaRtt,
        flacStalls: this.stallTimestamps.length,
        degradedUntil: this.degradedUntil,
        reason: 'Offline',
      };
    }

    if (saveData || effectiveType === 'slow-2g' || effectiveType === '2g' || (downlinkMbps !== null && downlinkMbps < 1.2) || (rttMs !== null && rttMs >= 800)) {
      return {
        tier: 'slow',
        online,
        effectiveType,
        downlinkMbps,
        rttMs,
        ewmaRttMs: this.ewmaRtt,
        flacStalls: this.stallTimestamps.length,
        degradedUntil: this.degradedUntil,
        reason: 'Very low bandwidth — compact JioSaavn active',
      };
    }

    if (
      effectiveType === '3g' ||
      (downlinkMbps !== null && downlinkMbps < 3.2) ||
      (rttMs !== null && rttMs >= 500) ||
      this.ewmaRtt >= 1100 ||
      now < this.degradedUntil ||
      this.stallTimestamps.length >= 2
    ) {
      return {
        tier: 'moderate',
        online,
        effectiveType,
        downlinkMbps,
        rttMs,
        ewmaRttMs: this.ewmaRtt,
        flacStalls: this.stallTimestamps.length,
        degradedUntil: this.degradedUntil,
        reason: now < this.degradedUntil
          ? 'FLAC buffered recently — temporarily using JioSaavn until link stabilizes'
          : 'Moderate connection — using JioSaavn 320kbps',
      };
    }

    return {
      tier: 'fast',
      online,
      effectiveType,
      downlinkMbps,
      rttMs,
      ewmaRttMs: this.ewmaRtt,
      flacStalls: this.stallTimestamps.length,
      degradedUntil: 0,
      reason: 'Fast connection — Lossless FLAC active',
    };
  }

  private update() {
    const next = this.compute();
    const prev = this.snap;
    if (
      prev &&
      prev.tier === next.tier &&
      prev.online === next.online &&
      prev.effectiveType === next.effectiveType &&
      prev.flacStalls === next.flacStalls &&
      prev.reason === next.reason
    ) {
      this.snap = next;
      return;
    }
    this.snap = next;
    this.listeners.forEach((fn) => fn());
  }
}

export const networkMonitor = new NetworkMonitor();

if (typeof window !== 'undefined') {
  (window as any).__VINYL_NET = networkMonitor;
}

export function useNetworkQuality(): NetworkSnapshot {
  return useSyncExternalStore(networkMonitor.subscribe, networkMonitor.getSnapshot, networkMonitor.getSnapshot);
}

/* ------------------------------------------------------------------ */
/* Continuous mirror & link health (not just at boot)                  */
/* ------------------------------------------------------------------ */

export interface MirrorHealth {
  key: string;
  label: string;
  rttMs: number;
  ok: boolean;
  checkedAt: number;
}

const mirrorState = new Map<string, MirrorHealth>();
const mirrorListeners = new Set<() => void>();
let mirrorSnapshot: { entries: MirrorHealth[]; lastAt: number; running: boolean } = { entries: [], lastAt: 0, running: false };
let healthTimer: ReturnType<typeof setInterval> | null = null;
let probeFn: (() => Promise<void>) | null = null;

function publishMirrors() {
  mirrorSnapshot = {
    entries: Array.from(mirrorState.values()).sort((a, b) => Number(b.ok) - Number(a.ok) || a.rttMs - b.rttMs),
    lastAt: mirrorSnapshot.lastAt,
    running: mirrorSnapshot.running,
  };
  mirrorListeners.forEach((fn) => fn());
}

export function recordMirrorHealth(key: string, label: string, rttMs: number, ok: boolean) {
  mirrorState.set(key, { key, label, rttMs, ok, checkedAt: Date.now() });
  publishMirrors();
}

/**
 * Drop every entry whose key is not in `keepKeys`. Source lists are user-editable:
 * a removed instance must leave the connection panel immediately, not haunt it
 * until the next reload (the map otherwise only ever grows).
 */
export function pruneMirrorHealth(keepKeys: Set<string>) {
  let removed = false;
  for (const key of Array.from(mirrorState.keys())) {
    if (!keepKeys.has(key)) { mirrorState.delete(key); removed = true; }
  }
  if (removed) publishMirrors();
}

export function subscribeMirrors(fn: () => void) {
  mirrorListeners.add(fn);
  return () => { mirrorListeners.delete(fn); };
}

export function getMirrorHealth() {
  return mirrorSnapshot;
}

/**
 * Health-check bookkeeping lives here so *every* entry point (the 90 s loop, the
 * "Check now" button, the boot calibration) reports the same state. It used to
 * live inside the loop's closure only, which meant a manual check never showed
 * as running and `lastAt` stayed 0 — the panel sat on "Checking mirrors…"
 * forever, and the button looked dead.
 */
export function setHealthRunning(running: boolean) {
  if (mirrorSnapshot.running === running) return;
  mirrorSnapshot = { ...mirrorSnapshot, running };
  publishMirrors();
}

export function markHealthChecked(at = Date.now()) {
  // Only ever move forward. The boot calibration and a loop probe can settle out
  // of order, and an older completion must not make the panel read "checked 40s
  // ago" right after a fresh check.
  mirrorSnapshot = { ...mirrorSnapshot, lastAt: Math.max(at, mirrorSnapshot.lastAt), running: false };
  publishMirrors();
}

/**
 * Re-probe every configured mirror on a slow timer and re-arm parked hosts.
 * Runs while the tab is visible (plus once on wake) so a mirror that is alive
 * again is never skipped for ten minutes — which is what used to make a song
 * open on YT Music even though FLAC was back.
 */
export function startHealthLoop(probe: () => Promise<void>, everyMs = 90_000): () => void {
  probeFn = probe;
  if (healthTimer) clearInterval(healthTimer);

  /** Runs one check through the shared probe. Never overlaps, never while hidden. */
  const tick = (force = false) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!probeFn) return;
    if (mirrorSnapshot.running) return;
    // A stale "last checked" is the whole point of a health check: force a fresh
    // probe when the state is unknown, otherwise respect the caller's cadence.
    if (!force && Date.now() - mirrorSnapshot.lastAt < everyMs / 2) return;
    void probeFn().catch(() => undefined);
  };

  // Probe immediately when we have no reading yet, so the panel is never blank
  // and a boot-time failure can never leave it stuck on "Checking mirrors…".
  if (!mirrorSnapshot.lastAt) setTimeout(() => tick(true), 0);
  healthTimer = setInterval(() => tick(true), everyMs);

  if (typeof document !== 'undefined' && !healthVisibilityBound) {
    healthVisibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tick(false);
    });
  }

  return () => { if (healthTimer) { clearInterval(healthTimer); healthTimer = null; } };
}

let healthVisibilityBound = false;

/** Read-only diagnostic hook (tests + bug reports): current mirror health state. */
if (typeof window !== 'undefined') {
  (window as unknown as { __vinylMirrorHealth?: () => unknown }).__vinylMirrorHealth = () => mirrorSnapshot;
}

export function useMirrorHealth() {
  return useSyncExternalStore(subscribeMirrors, getMirrorHealth, getMirrorHealth);
}
