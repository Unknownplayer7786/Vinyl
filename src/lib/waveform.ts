import type { Track } from './types';
import { getFile } from './storage';

const BARS = 56;
const waveCache = new Map<string, number[]>();

function setCache(key: string, peaks: number[]) {
  if (waveCache.size > 90) {
    const oldest = waveCache.keys().next().value;
    if (oldest) waveCache.delete(oldest);
  }
  waveCache.set(key, peaks);
}

/**
 * Deterministic, musically-shaped amplitude envelope for tracks whose stream
 * is cross-origin opaque (bit-perfect FLAC without ACAO, or YouTube iframe).
 * Features realistic intro ramp, verse/chorus contrast, bridge dip, and outro taper.
 */
export function syntheticWaveform(seedKey: string, bars = BARS): number[] {
  let h = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };

  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;
  const bridgePos = 0.62 + rand() * 0.12;

  const raw: number[] = [];
  for (let i = 0; i < bars; i++) {
    const p = i / Math.max(1, bars - 1);
    const intro = p < 0.08 ? 0.35 + (p / 0.08) * 0.65 : 1;
    const outro = p > 0.88 ? Math.max(0.22, 1 - ((p - 0.88) / 0.12) * 0.78) : 1;
    const bridgeDip = 1 - 0.36 * Math.exp(-Math.pow((p - bridgePos) / 0.075, 2));
    const macro = 0.62 + 0.24 * Math.sin(p * Math.PI * 3.6 + phaseA) + 0.14 * Math.cos(p * Math.PI * 7.2 + phaseB);
    const transient = 0.72 + rand() * 0.52;
    raw.push(Math.max(0.14, intro * outro * bridgeDip * macro * transient));
  }

  const max = Math.max(...raw, 0.01);
  return raw.map((v) => Math.max(0.14, Math.min(1, Number((v / max).toFixed(3)))));
}

/**
 * Computes normalized peak bars from real PCM samples.
 */
export function peaksFromChannelData(samples: Float32Array, bars = BARS): number[] {
  if (!samples || samples.length < bars) return syntheticWaveform('short', bars);
  const block = Math.floor(samples.length / bars);
  const stride = Math.max(1, Math.floor(block / 64));
  const out = new Array<number>(bars).fill(0);
  let max = 0;

  for (let b = 0; b < bars; b++) {
    const start = b * block;
    const end = Math.min(samples.length, start + block);
    let sumSq = 0;
    let peak = 0;
    let n = 0;
    for (let i = start; i < end; i += stride) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
      sumSq += v * v;
      n++;
    }
    const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
    const val = rms * 0.65 + peak * 0.35;
    out[b] = val;
    if (val > max) max = val;
  }

  if (max < 1e-4) return syntheticWaveform('silent', bars);
  return out.map((v) => Math.max(0.14, Math.min(1, Number((v / max).toFixed(3)))));
}

/**
 * Resolves a 56-bar waveform for `track`. Decodes real PCM when an offline/local
 * blob is stored in IndexedDB (`idb:` or `audio:<track.id>`); otherwise returns
 * an instant musically-structured waveform with zero extra network contention.
 */
export async function getTrackWaveform(track: Track | null, bars = BARS): Promise<number[]> {
  if (!track) return new Array<number>(bars).fill(0.22);
  const key = `${track.id}:${bars}`;
  const cached = waveCache.get(key);
  if (cached) return cached;

  const fallback = syntheticWaveform(`${track.id}:${track.title}:${track.duration}`, bars);
  // Seed immediately so callers never wait on slow decodes
  setCache(key, fallback);

  try {
    let blob: Blob | undefined;
    if (track.source === 'local' && track.url?.startsWith('idb:')) {
      blob = await getFile(track.url.slice(4));
    } else if (track.offline) {
      blob = await getFile(`audio:${track.id}`);
    }
    // Avoid decoding gigantic >25MB blobs on low-memory phones
    if (!blob || blob.size > 25 * 1024 * 1024) return fallback;

    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return fallback;
    const buf = await blob.arrayBuffer();
    const ctx = new AudioCtx();
    try {
      const audioBuf = await ctx.decodeAudioData(buf.slice(0));
      const real = peaksFromChannelData(audioBuf.getChannelData(0), bars);
      setCache(key, real);
      return real;
    } finally {
      try { await ctx.close(); } catch { /* ignore */ }
    }
  } catch {
    return fallback;
  }
}
