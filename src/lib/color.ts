export interface AlbumPalette {
  accent: string;
  secondary: string;
  tertiary: string;
}

const paletteCache = new Map<string, AlbumPalette>();

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h * 360, s, l];
}

function hslToRgbCss(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hue < 60) { r1 = c; g1 = x; }
  else if (hue < 120) { r1 = x; g1 = c; }
  else if (hue < 180) { g1 = c; b1 = x; }
  else if (hue < 240) { g1 = x; b1 = c; }
  else if (hue < 300) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  return `rgb(${clampByte((r1 + m) * 255)}, ${clampByte((g1 + m) * 255)}, ${clampByte((b1 + m) * 255)})`;
}

function fallbackHarmonicFromSeed(seed: string): AlbumPalette {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const h = Math.abs(hash) % 360;
  return {
    accent: hslToRgbCss(h, 0.78, 0.62),
    secondary: hslToRgbCss((h + 44) % 360, 0.72, 0.54),
    tertiary: hslToRgbCss((h + 295) % 360, 0.68, 0.48),
  };
}

export async function extractPalette(imageUrl: string): Promise<AlbumPalette | null> {
  if (!imageUrl) return null;
  const cached = paletteCache.get(imageUrl);
  if (cached) return cached;

  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Image timeout')), 3500);
      img.onload = () => { clearTimeout(timer); resolve(); };
      img.onerror = () => { clearTimeout(timer); reject(new Error('Image load error')); };
    });
    img.src = imageUrl;
    await loaded;

    const canvas = document.createElement('canvas');
    const size = 32;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    // 12 hue buckets (30deg each) to capture distinct vibrant tones on the cover
    const buckets: { count: number; r: number; g: number; b: number; score: number }[] =
      Array.from({ length: 12 }, () => ({ count: 0, r: 0, g: 0, b: 0, score: 0 }));

    let bestPixel: { r: number; g: number; b: number; score: number } | null = null;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 180) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const [h, sat, light] = rgbToHsl(r, g, b);
      if (light < 0.14 || light > 0.86) continue;
      const score = sat * 2.1 + (1 - Math.abs(light - 0.52));
      if (!bestPixel || score > bestPixel.score) bestPixel = { r, g, b, score };
      if (sat > 0.12) {
        const bIdx = Math.min(11, Math.floor(h / 30));
        const bk = buckets[bIdx];
        bk.count += 1;
        bk.r += r;
        bk.g += g;
        bk.b += b;
        bk.score += score;
      }
    }

    if (!bestPixel) {
      // Monochrome / pure black-or-white sleeve fallback so atmospheric glow always works
      let rSum = 0, gSum = 0, bSum = 0, n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 180) continue;
        rSum += data[i]; gSum += data[i + 1]; bSum += data[i + 2]; n++;
      }
      const avg = n ? Math.round((rSum + gSum + bSum) / (3 * n)) : 120;
      const mid = Math.max(72, Math.min(188, avg));
      bestPixel = { r: mid, g: Math.max(64, mid - 8), b: Math.min(210, mid + 14), score: 0.4 };
    }
    const boost = (v: number) => clampByte(v * 1.15 + 20);
    // Keep accents in the vivid band: pastel covers otherwise extract to
    // washed-out creams that make every accent-filled control look broken.
    // Near-grey sleeves keep their desaturation (no invented hue).
    const vivid = (r: number, g: number, b: number): string => {
      const [h, s, l] = rgbToHsl(r, g, b);
      const sat = s < 0.08 ? s : Math.max(0.5, s);
      const li = Math.min(0.62, Math.max(0.4, l));
      return hslToRgbCss(h, sat, li);
    };
    const accent = vivid(boost(bestPixel.r), boost(bestPixel.g), boost(bestPixel.b));
    const [baseH, baseS] = rgbToHsl(bestPixel.r, bestPixel.g, bestPixel.b);

    const ranked = buckets
      .filter((b) => b.count >= 4)
      .sort((a, b) => b.score - a.score)
      .map((b) => ({
        r: b.r / b.count,
        g: b.g / b.count,
        b: b.b / b.count,
      }));

    let secondary = hslToRgbCss((baseH + 42) % 360, Math.max(0.55, baseS), 0.54);
    let tertiary = hslToRgbCss((baseH + 305) % 360, Math.max(0.5, baseS * 0.9), 0.46);

    if (ranked.length >= 2) {
      const s = ranked[1];
      secondary = vivid(boost(s.r), boost(s.g), boost(s.b));
    }
    if (ranked.length >= 3) {
      const t = ranked[2];
      tertiary = vivid(boost(t.r), boost(t.g), boost(t.b));
    }

    const pal: AlbumPalette = { accent, secondary, tertiary };
    if (paletteCache.size > 100) {
      const firstKey = paletteCache.keys().next().value;
      if (firstKey) paletteCache.delete(firstKey);
    }
    paletteCache.set(imageUrl, pal);
    return pal;
  } catch {
    return fallbackHarmonicFromSeed(imageUrl);
  }
}

export async function extractAccent(imageUrl: string): Promise<string | null> {
  const pal = await extractPalette(imageUrl);
  return pal ? pal.accent : null;
}
