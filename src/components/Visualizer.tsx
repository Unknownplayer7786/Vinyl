import React, { useEffect, useRef } from 'react';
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
    // No animation loop when paused, and none when the engine has no analyser
    // (YouTube playback) — a static idle row is all there is to show.
    if (!playing || !analyser || !settings.animations) { idle(); return; }

    const data = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      ctx.clearRect(0, 0, w, h);
      analyser.getByteFrequencyData(data);
      const step = Math.max(1, Math.floor(data.length / bars));
      ctx.fillStyle = accent;
      for (let i = 0; i < bars; i++) {
        const v = data[i * step] / 255;
        const bh = Math.max(2, v * h);
        ctx.globalAlpha = 0.5 + v * 0.5;
        ctx.fillRect(i * (w / bars) + 1, h - bh, w / bars - 2, bh);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing, settings.animations, settings.accent]);
  return <canvas ref={ref} width={280} height={34} style={{ width: '100%', maxWidth: 280, height: 34 }} aria-hidden="true" />;
}
