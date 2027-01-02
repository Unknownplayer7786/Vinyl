import { useEffect, useRef } from 'react';
import { player } from '../player/controller';
import { useSettings } from '../state/library';

/**
 * Full-screen spectrum bars.
 *
 * - Pill-shaped bars with a glass sheen (white gloss cap → accent → shaded
 *   base) floating directly on the background — no frame/outline box.
 * - Temporal smoothing: fast attack, floaty release, so heights bounce
 *   instead of jumping frame-to-frame.
 * - Colour follows the track: the album palette hint from FullPlayer wins,
 *   otherwise a MutationObserver re-reads `--accent` the moment dynamic
 *   theming rewrites it (the old code read it once per effect run, which is
 *   why the bars kept the previous track's colour).
 */
export default function Visualizer({ playing, trackId, colorHint }: { playing: boolean; trackId?: string; colorHint?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useSettings();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Crispness: the backing store must be sized in DEVICE pixels, not CSS
    // pixels — a fixed 280×44 bitmap stretched over a 1.25×/1.5×/2× display
    // is what made the bars look blurry. Everything draws in CSS space;
    // ctx.setTransform(dpr) maps it onto the high-res bitmap.
    const bars = 28;
    let w = 280, h = 44;
    const layout = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      // Integer CSS width — fractional container widths resample too.
      w = Math.max(120, Math.min(280, Math.floor(canvas.clientWidth || 280)));
      h = 44;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    layout();
    let idleNow = () => {};
    const ro = new ResizeObserver(() => { layout(); idleNow(); });
    ro.observe(canvas);

    const readAccent = () =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#1ed760';
    let accent = colorHint || readAccent();

    // Dynamic theming rewrites --accent imperatively; watch the style
    // attribute so the bars follow without re-running the whole effect.
    const obs = new MutationObserver(() => {
      if (!colorHint) accent = readAccent();
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

    // Per-bar smoothed height (0..1) — the bounce lives here.
    const levels = new Float32Array(bars);

    const roundRect = (x: number, y: number, bw: number, bh: number, r: number) => {
      const rr = Math.max(0, Math.min(r, bw / 2, bh / 2));
      ctx.beginPath();
      if (typeof (ctx as any).roundRect === 'function') {
        (ctx as any).roundRect(x, y, bw, bh, rr);
        return;
      }
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + bw, y, x + bw, y + bh, rr);
      ctx.arcTo(x + bw, y + bh, x, y + bh, rr);
      ctx.arcTo(x, y + bh, x, y, rr);
      ctx.arcTo(x, y, x + bw, y, rr);
      ctx.closePath();
    };

    /** Glass pill: frosted tray + sheened capsule. */
    const drawBar = (i: number, v: number) => {
      const barW = w / bars;
      const x = i * barW + 1.5;
      const bw = barW - 3;
      const bh = Math.max(6, v * (h - 4));
      const y = h - bh;

      const r = bw / 2;
      roundRect(x, y, bw, bh, r);
      const grad = ctx.createLinearGradient(0, y, 0, y + bh);
      // Gloss cap → body → shaded base: the "curvish" glass finish.
      grad.addColorStop(0, 'rgba(255,255,255,0.75)');
      grad.addColorStop(0.18, accent);
      grad.addColorStop(1, accent);
      ctx.globalAlpha = 0.55 + v * 0.45;
      ctx.fillStyle = grad;
      ctx.fill();

      // Inner shade at the base sells the glass depth.
      if (bh > 10) {
        const shade = ctx.createLinearGradient(0, y + bh * 0.55, 0, y + bh);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.28)');
        ctx.fillStyle = shade;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const idle = () => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < bars; i++) {
        const v = 0.10 + 0.05 * Math.sin(i * 0.7);
        drawBar(i, v);
      }
      ctx.globalAlpha = 1;
    };

    idleNow = idle;

    const analyser = player.getAnalyser();
    const bitPerfect = player.isBitPerfect();
    canvas.style.transition = 'opacity .35s ease-out';
    if (!playing || !settings.animations || (!analyser && !bitPerfect)) {
      // No signal to show: fade the strip out instead of leaving a frozen
      // dotted flatline that reads as a broken duplicate progress bar.
      canvas.style.opacity = '0';
      levels.fill(0.12);
      idle();
      return;
    }
    canvas.style.opacity = '1';

    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let raf = 0;
    const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

    const draw = (ts: number) => {
      if (!visible() || !canvas.isConnected || canvas.offsetParent === null) { raf = 0; return; }
      raf = requestAnimationFrame(draw);
      ctx.clearRect(0, 0, w, h);

      if (analyser && data) analyser.getByteFrequencyData(data);
      for (let i = 0; i < bars; i++) {
        let target: number;
        if (analyser && data) {
          const step = Math.max(1, Math.floor(data.length / bars));
          // Low bars read their own band; high bars average a window so the
          // top end doesn't flicker on single bins.
          const from = i * step;
          const to = Math.min(data.length, from + step);
          let sum = 0;
          for (let k = from; k < to; k++) sum += data[k];
          target = (sum / Math.max(1, to - from)) / 255;
        } else {
          // Bit-perfect cross-origin FLAC bypasses AudioContext — gentle pulse.
          const t = ts * 0.0036;
          const center = 1 - Math.abs((i / (bars - 1)) * 2 - 1) * 0.55;
          const wave = 0.45 + 0.35 * Math.sin(t + i * 0.48) + 0.2 * Math.cos(t * 1.7 - i * 0.31);
          target = Math.max(0.1, Math.min(0.95, wave * center));
        }
        // Fast attack, floaty release — this is the smooth bounce.
        const cur = levels[i];
        const rate = target > cur ? 0.32 : 0.085;
        levels[i] = cur + (target - cur) * rate;
        drawBar(i, Math.max(0.06, levels[i]));
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    const onVis = () => { if (visible() && !raf) raf = requestAnimationFrame(draw); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      obs.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      cancelAnimationFrame(raf);
    };
  }, [playing, settings.animations, settings.accent, trackId, colorHint]);

  return <canvas ref={ref} width={280} height={44} style={{ width: 280, maxWidth: '100%', height: 44, display: 'block' }} aria-hidden="true" />;
}
