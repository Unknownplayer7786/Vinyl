export async function extractAccent(imageUrl: string): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = imageUrl;
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(); });
    const canvas = document.createElement('canvas');
    const size = 32;
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    let best: { r: number; g: number; b: number; score: number } | null = null;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const light = (max + min) / 2 / 255;
      if (light < 0.15 || light > 0.85) continue;
      const score = sat * 2 + (1 - Math.abs(light - 0.5));
      if (!best || score > best.score) best = { r, g, b, score };
    }
    if (!best) return null;
    // boost saturation / ensure contrast on dark bg
    const { r, g, b } = best;
    const boost = (v: number) => Math.min(255, Math.round(v * 1.15 + 20));
    return `rgb(${boost(r)}, ${boost(g)}, ${boost(b)})`;
  } catch {
    return null;
  }
}
