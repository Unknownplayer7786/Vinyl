import type { Lyrics, LyricLine, Track } from './types';
import { cleanTitle } from './format';

const lyricCache = new Map<string, Lyrics>();

export function parseLRC(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const re = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of lrc.split(/\r?\n/)) {
    const text = raw.replace(re, '').trim();
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    const times: number[] = [];
    while ((m = re.exec(raw))) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      let frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
      times.push(min * 60 + sec + frac);
    }
    if (times.length && text) for (const t of times) lines.push({ time: t, text });
    else if (times.length && !text) for (const t of times) lines.push({ time: t, text: '' });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

export function activeLineIndex(lines: LyricLine[], time: number): number {
  if (!lines.length) return -1;
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= time + 0.15) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

async function fetchJSON(url: string, timeout = 9000): Promise<any> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeout);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

export async function fetchLyrics(track: Track, opts: { lrclib?: boolean } = {}): Promise<Lyrics | null> {
  const key = `${track.id}:${track.title}:${track.artist}`;
  if (lyricCache.has(key)) return lyricCache.get(key)!;
  if (opts.lrclib === false) return null;
  const title = cleanTitle(track.title);
  const artist = track.artist;
  const duration = Math.round(track.duration || 0);
  try {
    let data: any = null;
    if (duration > 0) {
      try {
        data = await fetchJSON(`https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}&duration=${duration}`);
      } catch { data = null; }
    }
    if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
      const arr = await fetchJSON(`https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`);
      if (Array.isArray(arr) && arr.length) {
        const withSync = arr.find((x: any) => x.syncedLyrics);
        data = withSync || arr[0];
      }
    }
    if (!data) return null;
    const synced = data.syncedLyrics ? parseLRC(data.syncedLyrics) : [];
    const lyrics: Lyrics = {
      synced,
      plain: data.plainLyrics || synced.map((l) => l.text).join('\n'),
      source: 'LRCLIB',
      instrumental: !!data.instrumental,
    };
    lyricCache.set(key, lyrics);
    return lyrics;
  } catch {
    return null;
  }
}

export async function translateText(text: string, target: string): Promise<string> {
  if (!text.trim() || target === 'en') return text;
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(text)}`;
    const r = await fetch(url);
    if (!r.ok) return text;
    const d = await r.json();
    if (Array.isArray(d) && Array.isArray(d[0])) return d[0].map((x: any) => x[0]).join('');
    return text;
  } catch { return text; }
}

export async function toRomaji(text: string): Promise<string> {
  try {
    const wanakana = await import('wanakana');
    if (wanakana.isJapanese(text)) return wanakana.toRomaji(text);
  } catch { /* ignore */ }
  return '';
}

export function clearLyricsCache() { lyricCache.clear(); }
