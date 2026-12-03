export interface SbSegment { start: number; end: number; category: string; }

const sbCache = new Map<string, SbSegment[]>();

export async function fetchSponsorSegments(videoId: string, apiUrl: string, categories: string[]): Promise<SbSegment[]> {
  const key = `${apiUrl}:${videoId}:${categories.join(',')}`;
  if (sbCache.has(key)) return sbCache.get(key)!;
  if (!videoId || !categories.length) return [];
  try {
    const params = categories.map((c) => `category=${encodeURIComponent(c)}`).join('&');
    const url = `${apiUrl.replace(/\/$/, '')}/api/skipSegments?videoID=${encodeURIComponent(videoId)}&${params}`;
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 7000);
    let r: Response;
    try { r = await fetch(url, { signal: c.signal }); } finally { clearTimeout(t); }
    if (r.status === 404) { sbCache.set(key, []); return []; }
    if (!r.ok) return [];
    const d = await r.json();
    const segs: SbSegment[] = (Array.isArray(d) ? d : []).map((x: any) => ({
      start: x.segment?.[0] ?? 0,
      end: x.segment?.[1] ?? 0,
      category: x.category || '',
    })).filter((s) => s.end > s.start);
    sbCache.set(key, segs);
    return segs;
  } catch { return []; }
}

export function segmentAt(segs: SbSegment[], time: number): SbSegment | null {
  for (const s of segs) if (time >= s.start && time < s.end - 0.2) return s;
  return null;
}

export function clearSbCache() { sbCache.clear(); }
