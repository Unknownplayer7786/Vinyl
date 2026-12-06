export interface SbSegment { start: number; end: number; category: string; }

const sbCache = new Map<string, SbSegment[]>();

export async function fetchSponsorSegments(
  videoId: string,
  apiUrl: string,
  categories: string[],
  expectedDuration = 0,
): Promise<SbSegment[]> {
  const key = `${apiUrl}:${videoId}:${categories.join(',')}:${Math.round(expectedDuration)}`;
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
    const segs: SbSegment[] = (Array.isArray(d) ? d : [])
      .filter((x: any) => {
        if (typeof x?.votes === 'number' && x.votes < 0) return false;
        // Reject synthetic API-spam entries with videoDuration=0, 0 votes, and unlocked
        const vidDur = Number(x?.videoDuration) || 0;
        if (vidDur === 0 && !x?.locked && (Number(x?.votes) || 0) <= 0) return false;
        if (expectedDuration > 0 && vidDur > 0 && Math.abs(vidDur - expectedDuration) > 15) return false;
        return true;
      })
      .map((x: any) => ({
        start: Number(x.segment?.[0]) || 0,
        end: Number(x.segment?.[1]) || 0,
        category: String(x.category || ''),
      }))
      .filter((s) => {
        if (s.end <= s.start + 0.3) return false;
        if (expectedDuration > 0 && s.end - s.start >= expectedDuration * 0.65) return false;
        return true;
      });
    sbCache.set(key, segs);
    return segs;
  } catch { return []; }
}

export function segmentAt(segs: SbSegment[], time: number): SbSegment | null {
  for (const s of segs) if (time >= s.start && time < s.end - 0.2) return s;
  return null;
}

export function clearSbCache() { sbCache.clear(); }
