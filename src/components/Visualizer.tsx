import React, { useEffect, useRef } from 'react';
import { player } from '../player/controller';

export default function Visualizer({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const analyser = player.getAnalyser();
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a59';
      if (analyser && playing) {
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        const bars = 28;
        const step = Math.floor(data.length / bars);
        for (let i = 0; i < bars; i++) {
          const v = data[i * step] / 255;
          const bh = Math.max(2, v * h);
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.5 + v * 0.5;
          ctx.fillRect(i * (w / bars) + 1, h - bh, w / bars - 2, bh);
        }
      } else {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.25;
        for (let i = 0; i < 28; i++) ctx.fillRect(i * (w / 28) + 1, h - 3, w / 28 - 2, 3);
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  return <canvas ref={ref} width={280} height={34} style={{ width: '100%', maxWidth: 280, height: 34 }} />;
}
