import type { Lyrics, LyricLine, LyricWord, Track } from './types';
import { cleanTitle } from './format';

const lyricCache = new Map<string, Lyrics>();

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const min = parseInt(minStr, 10) || 0;
  const sec = parseInt(secStr, 10) || 0;
  const frac = fracStr ? parseInt(fracStr.padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
  return min * 60 + sec + frac;
}

/**
 * Parses inline Enhanced LRC word tags (`<00:12.34>word` or mid-line `[00:12.34]word`).
 * Returns null if the line has no inline word timestamps.
 */
function parseInlineWords(body: string, lineStart: number, nextLineTime?: number): { cleanText: string; words: LyricWord[] } | null {
  const tagRe = /[<[](\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?[>\]]/g;
  const matches = Array.from(body.matchAll(tagRe));
  if (!matches.length) return null;

  const rawWords: { start: number; text: string }[] = [];
  let cursor = 0;
  let currentStart = lineStart;

  for (const m of matches) {
    const idx = m.index ?? 0;
    const before = body.slice(cursor, idx);
    if (before.trim()) {
      for (const token of before.trim().split(/\s+/)) {
        rawWords.push({ start: currentStart, text: token });
      }
    }
    currentStart = parseTimestamp(m[1], m[2], m[3]);
    cursor = idx + m[0].length;
  }
  const tail = body.slice(cursor);
  if (tail.trim()) {
    const tokens = tail.trim().split(/\s+/);
    const span = Math.max(0.25, (nextLineTime ? Math.min(nextLineTime - currentStart, tokens.length * 0.4) : tokens.length * 0.35));
    tokens.forEach((tok, idx) => {
      rawWords.push({ start: currentStart + (idx / tokens.length) * span, text: tok });
    });
  }

  const cleanText = body.replace(tagRe, ' ').replace(/\s+/g, ' ').trim();
  if (!rawWords.length || !cleanText) return { cleanText, words: [] };

  const capEnd = nextLineTime ? Math.max(lineStart + 0.3, nextLineTime - 0.06) : rawWords[rawWords.length - 1].start + 0.6;
  const words: LyricWord[] = rawWords.map((w, i) => {
    const nextStart = i + 1 < rawWords.length ? rawWords[i + 1].start : capEnd;
    const end = Math.max(w.start + 0.08, nextStart);
    return { start: Number(w.start.toFixed(3)), end: Number(end.toFixed(3)), text: w.text };
  });
  return { cleanText, words };
}

/**
 * Synthesizes natural syllable/length-weighted word timings across a line's active window
 * when standard LRC provides only line-start timestamps.
 */
function synthesizeWords(text: string, start: number, nextLineTime?: number): LyricWord[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  // Natural vocal phrase duration: bounded so long instrumental gaps after a line don't stretch words unnaturally
  const naturalMax = Math.max(1.4, tokens.length * 0.44 + 0.4);
  const rawWindow = nextLineTime !== undefined ? Math.max(0.35, nextLineTime - start - 0.12) : naturalMax;
  const phraseDuration = Math.min(rawWindow, naturalMax);

  const weights = tokens.map((tok) => {
    const alpha = tok.replace(/[^a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF\u0900-\u097F\u3040-\u30FF\u4E00-\u9FFF]/g, '');
    const pauseBonus = /[,.;!?—–-]$/.test(tok) ? 1.4 : 0;
    return Math.max(1.2, Math.pow(Math.max(1, alpha.length), 0.72) + pauseBonus);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  let t = start;
  return tokens.map((tok, i) => {
    const dur = (weights[i] / totalWeight) * phraseDuration;
    const wStart = t;
    const wEnd = t + Math.max(0.08, dur);
    t = wEnd;
    return {
      start: Number(wStart.toFixed(3)),
      end: Number(wEnd.toFixed(3)),
      text: tok,
    };
  });
}

export function parseLRC(lrc: string): LyricLine[] {
  const rawEntries: { time: number; body: string }[] = [];
  const leadRe = /^(?:\s*\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\])+/;
  const tagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const raw of (lrc || '').split(/\r?\n/)) {
    const leadMatch = leadRe.exec(raw);
    if (!leadMatch) continue;
    const leadPart = leadMatch[0];
    const body = raw.slice(leadPart.length).trim();
    tagRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    const times: number[] = [];
    while ((m = tagRe.exec(leadPart))) {
      times.push(parseTimestamp(m[1], m[2], m[3]));
    }
    for (const t of times) {
      rawEntries.push({ time: t, body });
    }
  }

  rawEntries.sort((a, b) => a.time - b.time);

  return rawEntries.map((entry, idx) => {
    const nextTime = idx + 1 < rawEntries.length ? rawEntries[idx + 1].time : undefined;
    const inline = parseInlineWords(entry.body, entry.time, nextTime);
    if (inline) {
      return {
        time: entry.time,
        text: inline.cleanText,
        words: inline.words.length ? inline.words : synthesizeWords(inline.cleanText, entry.time, nextTime),
      };
    }
    const cleanText = entry.body.replace(/[<[]\d{1,2}:\d{2}(?:[.:]\d{1,3})?[>\]]/g, '').trim();
    return {
      time: entry.time,
      text: cleanText,
      words: cleanText ? synthesizeWords(cleanText, entry.time, nextTime) : [],
    };
  });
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

async function fetchJSON(url: string, timeout = 7500): Promise<any> {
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
    const synced = typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()
      ? parseLRC(data.syncedLyrics)
      : [];
    const plain = typeof data.plainLyrics === 'string' && data.plainLyrics.trim()
      ? data.plainLyrics
      : synced.map((l) => l.text).join('\n');
    const lyrics: Lyrics = {
      synced,
      plain,
      source: 'LRCLIB',
      instrumental: Boolean(data.instrumental),
    };
    if (lyricCache.size > 120) {
      const oldest = lyricCache.keys().next().value;
      if (oldest) lyricCache.delete(oldest);
    }
    lyricCache.set(key, lyrics);
    return lyrics;
  } catch {
    return null;
  }
}

export async function translateText(text: string, target: string): Promise<string> {
  if (!text.trim() || target === 'en') return text;
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 5000);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(text)}`;
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) return text;
    const d = await r.json();
    if (Array.isArray(d) && Array.isArray(d[0])) return d[0].map((x: any) => x?.[0] || '').join('');
    return text;
  } catch {
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function toRomaji(text: string): Promise<string> {
  try {
    const wanakana = await import('wanakana');
    if (wanakana.isJapanese(text)) return wanakana.toRomaji(text);
  } catch { /* ignore */ }
  return '';
}

export function clearLyricsCache() { lyricCache.clear(); }
