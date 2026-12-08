import { useEffect, useRef } from 'react';
import { player } from '../player/controller';
import { useSettings } from '../state/library';

export default function Visualizer({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useSettings();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width, h = canvas.height;
    const bars = 28;
    // Reading a computed style every frame forces a full style recalc 60×/s.
    // Resolve the accent once per run instead.
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a59';

    const idle = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.25;
      for (let i = 0; i < bars; i++) ctx.fillRect(i * (w / bars) + 1, h - 3, w / bars - 2, 3);
    };

    const analyser = player.getAnalyser();
    const bitPerfect = player.isBitPerfect();
    if (!playing || !settings.animations || (!analyser && !bitPerfect)) { idle(); return; }

    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let raf = 0;
    // A hidden tab or a closed sheet must not keep a canvas loop alive: on a
    // phone that loop was running next to the rotating disc for no reason.
    const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';
    const draw = (ts: number) => {
      if (!visible() || !canvas.isConnected || canvas.offsetParent === null) { raf = 0; return; }
      raf = requestAnimationFrame(draw);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = accent;
      if (analyser && data) {
        analyser.getByteFrequencyData(data);
        const step = Math.max(1, Math.floor(data.length / bars));
        for (let i = 0; i < bars; i++) {
          const v = data[i * step] / 255;
          const bh = Math.max(2, v * h);
          ctx.globalAlpha = 0.5 + v * 0.5;
          ctx.fillRect(i * (w / bars) + 1, h - bh, w / bars - 2, bh);
        }
      } else {
        // Bit-perfect cross-origin FLAC bypasses AudioContext — animate a gentle
        // audiophile pulse envelope while sound is actively playing.
        const t = ts * 0.0036;
        for (let i = 0; i < bars; i++) {
          const center = 1 - Math.abs((i / (bars - 1)) * 2 - 1) * 0.55;
          const wave = 0.45 + 0.35 * Math.sin(t + i * 0.48) + 0.2 * Math.cos(t * 1.7 - i * 0.31);
          const v = Math.max(0.1, Math.min(0.95, wave * center));
          const bh = Math.max(3, v * h);
          ctx.globalAlpha = 0.45 + v * 0.5;
          ctx.fillRect(i * (w / bars) + 1, h - bh, w / bars - 2, bh);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    const onVis = () => { if (visible() && !raf) raf = requestAnimationFrame(draw); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); cancelAnimationFrame(raf); };
  }, [playing, settings.animations, settings.accent]);
  return <canvas ref={ref} width={280} height={34} style={{ width: '100%', maxWidth: 280, height: 34 }} aria-hidden="true" />;
}
