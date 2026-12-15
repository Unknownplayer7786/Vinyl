import type { Lyrics, LyricLine, LyricWord, Track } from './types';
import { cleanTitle } from './format';
import { gatedLyricsRequest, holdFor, parseRetryAfter } from './lyricsRateGate';

const lyricCache = new Map<string, Lyrics>();
/** Negative entries expire: a rate-limited track must be looked up again soon. */
const MISS_TTL_MS = 45_000;
const missCache = new Map<string, { lyrics: Lyrics; at: number }>();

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
export function synthesizeWords(text: string, start: number, nextLineTime?: number): LyricWord[] {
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

type JsonResult = { ok: true; data: any } | { ok: false; status: number; rateLimited: boolean };

/**
 * One rate-gated LRCLIB GET.
 *
 * 404 is a real "we don't have this track" and must never be retried; 429 means
 * the database is busy with us (it allows ~45 requests/min per IP) and is
 * retried once after the server's own Retry-After. Anything else (5xx, offline)
 * is a transient failure, not a proof the lyrics do not exist.
 */
async function lyricsJSON(url: string, timeout = 9000, retryOn429 = true): Promise<JsonResult> {
  const once = async (): Promise<JsonResult> => {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), timeout);
    try {
      const r = await gatedLyricsRequest(() => fetch(url, { signal: c.signal }), { retryOn429 });
      if (r.status === 429) {
        holdFor(parseRetryAfter(r.headers.get('retry-after')));
        return { ok: false, status: 429, rateLimited: true };
      }
      if (!r.ok) return { ok: false, status: r.status, rateLimited: false };
      return { ok: true, data: await r.json() };
    } catch {
      return { ok: false, status: 0, rateLimited: false };
    } finally {
      clearTimeout(t);
    }
  };
  const first = await once();
  // The gate already retried inside a 429 response; if we still landed on a
  // busy server, wait out the hold once more and give it one final chance.
  if (!first.ok && first.rateLimited) {
    // The gate's acquire() already waits out the hold before the next attempt;
    // one last try, then report the busy server honestly.
    return once();
  }
  return first;
}

/** Plain-lyrics mirror (lyrics.ovh): CORS-open, no key, no sync timings. Used when
 *  LRCLIB has no entry for the track — better a readable page of lyrics than a
 *  dead end, and the panel labels it "plain" either way. */
async function fetchPlainFallback(title: string, artist: string, timeout = 8000): Promise<string> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeout);
  try {
    const artistSlug = encodeURIComponent(artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)[0].trim() || artist);
    const r = await fetch(`https://api.lyrics.ovh/v1/${artistSlug}/${encodeURIComponent(title)}`, { signal: c.signal });
    if (!r.ok) return '';
    const d = await r.json();
    const text = typeof d?.lyrics === 'string' ? d.lyrics.replace(/\r/g, '').trim() : '';
    return text.length > 40 ? text : '';
  } catch {
    return '';
  } finally {
    clearTimeout(t);
  }
}

/**
 * Fetches lyrics for a track.
 *
 * Returns `null` only when the user has turned lyrics off. Otherwise it always
 * returns a `Lyrics`, and a miss says *why* (`miss`): a rate-limited database is
 * a "come back in a moment", not "this song has no lyrics". Misses are cached
 * briefly so a queue skip-fest cannot hammer the API, and reads that the user
 * already has are served from memory instantly (no re-fetch, no flicker).
 */
/* ---------------------------------------------------------------------------
 * Row sanitizer — ported from LastWave's LyricsSanitizer (Kotlin).
 * Credit/provider/metadata/filler rows are never sung: keeping them puts fake
 * rows on the timeline. Rules only remove whole rows, so sync timing of every
 * remaining row is untouched. Speaker-role staging was not ported (no role
 * model in Vinyl's lyric types).
 * ------------------------------------------------------------------------ */

const SUPPRESSIONS: RegExp[] = [
  // "Written by …", "Lyrics provided by …"
  /^(?:lyrics?|words?|music|song|composition|arrangement|translation|romani[sz]ation|transcription|sync(?:ed|hroni[sz]ed)?|tim(?:ed|ing)|subtitles?|lrc|karaoke)?\s*(?:written|composed|produced|arranged|performed|provided|licensed|powered|courtesy|translated|romani[sz]ed|transcribed|synced|synchroni[sz]ed|timed|edited|encoded|uploaded|submitted|contributed|mixed|mastered)\s*(?:by|of)\b.*$/i,
  // "Lyricist: …", "作词：…"
  /^(?:lyricists?|lyrics|composers?|music|writers?|songwriters?|producers?|arrangers?|arrangement|mix(?:ing)?|master(?:ing)?|engineers?|vocals?\s*producer|publishers?|label|copyright|credits?|contributors?|source|provider|translators?|translation|transcriber|lrc\s*maker|title|artist|album|creator|author|length|offset|by|作词|作詞|作曲|编曲|編曲|词|詞|曲|制作人|製作人|监制|監製|混音|母带|母帶|录音|錄音|和声|和聲|吉他|贝斯|鼓|弦乐|出品|发行|發行|策划|企划|统筹|作詞者|作曲者|編曲者)\s*[:：].*$/i,
  // LRC id tags left inside the body
  /^\[(?:ar|ti|al|au|by|offset|length|re|ve|tool|#)\s*:[^\]]*\]$/i,
  // Provider watermarks
  /^(?:(?:lyrics|synced lyrics|lrc)\s*(?:from|via|by|on)?\s*)?(?:lrclib|genius|kugou|netease|qq\s*music|spotify|apple\s*music|binilyrics|paxsenix|lyricsplus|megalobiz|unison|betterlyrics|lyricfind|petitlyrics|azlyrics|youtube\s*music)(?:\.com)?\s*(?:lyrics)?\s*$/i,
  /^.*\b(?:lrclib|lyricfind|paxsenix|binilyrics|lyricsplus|megalobiz|betterlyrics|petitlyrics)\b.*$/i,
  /^(?:©|\(c\)|copyright\b|℗|all rights reserved).*$/i,
  /^\**\s*(?:this lyrics? is not for commercial use|lyrics? (?:are|is) not (?:yet )?(?:available|synced)).*$/i,
  // Instrumental / missing-lyrics filler notices
  /^(?:纯音乐[，,\s]*请欣赏.*|纯音乐.*|此歌曲为没有填词的纯音乐.*|没有填词.*|暂无歌词.*|歌词加载中.*|無歌詞.*|インストゥルメンタル.*)$/i,
  // Section headers & stage directions
  /^[\[(]\s*(?:intro|outro|verse|pre[-\s]?chorus|post[-\s]?chorus|chorus|hook|bridge|refrain|interlude|break|drop|breakdown|instrumental|solo|guitar\s*solo|piano\s*solo|music|applause|cheering|beat\s*drop|spoken|skit)(?:\s*\d+)?(?:\s*[:\-–].*)?\s*[\])]$/i,
  /^(?:instrumental|music|applause|cheering|beat\s*drop|guitar\s*solo|piano\s*solo)$/i,
];

/** True when the row is a credit / metadata / filler row, never a sung lyric. */
export function shouldSuppressLyricRow(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  return SUPPRESSIONS.some((re) => re.test(trimmed));
}

function stripLightMarkup(text: string): string {
  if (!/<[a-z!/]/i.test(text)) return text;
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|section|article|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Drop suppressed rows from synced + plain lyrics without touching timings. */
export function sanitizeLyrics(lyrics: Lyrics): Lyrics {
  const synced = lyrics.synced.filter((l) => !shouldSuppressLyricRow(l.text));
  const plainRaw = stripLightMarkup(lyrics.plain || '');
  const plainRows = plainRaw.split(/\r?\n/);
  const plainKept = plainRows.filter((r) => !shouldSuppressLyricRow(r));
  // Never let a cleanup turn a full lyric into an empty panel: if everything
  // was suppressed the rule misfired, so keep the provider payload as-is.
  if (lyrics.synced.length && !synced.length) return lyrics;
  if (plainRaw && plainRows.length && !plainKept.length) return lyrics;
  return {
    ...lyrics,
    synced,
    plain: plainKept.join('\n').replace(/^\n+|\n+$/g, ''),
  };
}

export async function fetchLyrics(track: Track, opts: { lrclib?: boolean; force?: boolean } = {}): Promise<Lyrics | null> {
  const key = `${track.id}:${track.title}:${track.artist}`;
  if (lyricCache.has(key)) return lyricCache.get(key)!;

  // A cached miss is only reused for passive lookups. An explicit retry (the
  // panel's "Try again now", or its own timer) must actually hit the network.
  const miss = opts.force ? undefined : missCache.get(key);
  if (miss && Date.now() - miss.at < MISS_TTL_MS) return miss.lyrics;

  if (opts.lrclib === false) return null;

  const title = cleanTitle(track.title);
  const artist = track.artist;
  const duration = Math.round(track.duration || 0);

  const remember = (raw: Lyrics) => {
    const lyrics = sanitizeLyrics(raw);
    if (missCache.has(key)) missCache.delete(key);
    if (lyrics.synced.length || lyrics.plain.trim()) {
      if (lyricCache.size > 120) {
        const oldest = lyricCache.keys().next().value;
        if (oldest) lyricCache.delete(oldest);
      }
      lyricCache.set(key, lyrics);
    } else {
      if (missCache.size > 120) {
        const oldest = missCache.keys().next().value;
        if (oldest) missCache.delete(oldest);
      }
      missCache.set(key, { lyrics, at: Date.now() });
    }
    return lyrics;
  };

  const empty = (missKind: Lyrics['miss']): Lyrics => ({ synced: [], plain: '', source: 'LRCLIB', miss: missKind });

  try {
    let data: any = null;
    let sawBusy = false;
    let sawTransient = false;

    if (duration > 0) {
      const exact = await lyricsJSON(
        `https://lrclib.net/api/get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}&duration=${duration}`,
      );
      if (exact.ok) data = exact.data;
      else if (exact.rateLimited) sawBusy = true;
      else if (exact.status === 0 || exact.status >= 500) sawTransient = true;
    }

    if (!data || (!data.syncedLyrics && !data.plainLyrics)) {
      const found = await lyricsJSON(
        `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}`,
      );
      if (found.ok && Array.isArray(found.data) && found.data.length) {
        const withSync = found.data.find((x: any) => x.syncedLyrics);
        data = withSync || found.data[0];
      } else if (!found.ok && found.rateLimited) sawBusy = true;
      else if (!found.ok && (found.status === 0 || found.status >= 500)) sawTransient = true;
    }

    if (data && (data.syncedLyrics || data.plainLyrics)) {
      const synced = typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()
        ? parseLRC(data.syncedLyrics)
        : [];
      const plain = typeof data.plainLyrics === 'string' && data.plainLyrics.trim()
        ? data.plainLyrics
        : synced.map((l) => l.text).join('\n');
      return remember({
        synced,
        plain,
        source: 'LRCLIB',
        instrumental: Boolean(data.instrumental),
      });
    }

    if (data && data.instrumental) {
      return remember({ synced: [], plain: '', source: 'LRCLIB', instrumental: true, miss: 'not-found' });
    }

    // The database is busy with us: do not claim the song has no lyrics, and do
    // not fall through to another provider either — a hold usually clears in a
    // second or two and the panel retries on its own.
    if (sawBusy && !data) return remember(empty('rate-limited'));

    // Genuinely absent from LRCLIB → a plain-lyrics mirror, then honest not-found.
    const fallback = await fetchPlainFallback(title, artist);
    if (fallback) {
      return remember({ synced: [], plain: fallback, source: 'lyrics.ovh' });
    }

    return remember(empty(sawTransient ? 'offline' : 'not-found'));
  } catch {
    return remember(empty('offline'));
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

export function clearLyricsCache() { lyricCache.clear(); missCache.clear(); }
