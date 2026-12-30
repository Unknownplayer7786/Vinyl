import type { Track } from './types';
import type { ResolvedStream } from './api';

/**
 * JioSaavn mirrors, verified 15 Dec 2026 (search 200 + `data.results` shape,
 * `access-control-allow-origin: *`, real `_320.mp4` AAC bytes from
 * aac.saavncdn.com with CDN CORS `*`, catalogs checked for international and
 * Indian queries). The previous primary (saavnx.vercel.app) and saavn.sumit.co
 * are down/limited — sumit.co kept as secondary pending recovery.
 */
export const DEFAULT_SAAVN_INSTANCES = [
  'https://saavn.vercel.app',
];

/** The default mirror that Vercel disabled (402 DEPLOYMENT_DISABLED). */
export const DEAD_SAAVN_MIRROR = 'https://saavnx.vercel.app';
/** Verified replacement (15 Dec 2026): shape, CORS and 320 kbps AAC bytes. */
export const VERIFIED_SAAVN_MIRROR = 'https://saavn.vercel.app';

/** Dropped from defaults: success responses carry no Access-Control-Allow-Origin,
 * so every direct browser fetch is CORS-blocked (verified live, Dec 2026; the
 * host also rate-limits hard). Only reachable if a user re-adds it behind a proxy. */
export const DEAD_CORS_SAAVN_MIRROR = 'https://saavn.sumit.co';

/**
 * Settings saved by an older build pin old default mirror lists, which would
 * keep dead hosts forever. Swap the dead vercel default for the verified one,
 * strip the CORS-dead mirror, and keep every other entry (custom mirrors stay
 * exactly as configured).
 */
export function swapDeadSaavnMirror(list: string[]): string[] {
  const isDead = (b: string) => b === DEAD_SAAVN_MIRROR || b === DEAD_CORS_SAAVN_MIRROR;
  if (!list.some(isDead)) return list;
  const kept = list.filter((b) => !isDead(b) && b !== VERIFIED_SAAVN_MIRROR);
  return [VERIFIED_SAAVN_MIRROR, ...kept];
}

const VARIANT_PATTERNS: [string, RegExp][] = [
  ['remix', /\bremix\b/i],
  ['nightcore', /\bnightcore\b/i],
  ['slowed', /\bslowed\b/i],
  ['reverb', /\breverb\b/i],
  ['sped up', /\bsped\s+up\b/i],
  ['lofi', /\blo[-\s]?fi\b/i],
  ['unplugged', /\bunplugged\b/i],
  ['acoustic', /\bacoustic\b/i],
  ['live', /\blive\b/i],
  ['karaoke', /\bkaraoke\b/i],
  ['instrumental', /\binstrumental\b/i],
  ['cover', /\bcover\b/i],
  ['8d', /\b8d\b/i],
  ['mashup', /\bmashup\b/i],
  ['reprise', /\breprise(?:d)?\b/i],
  ['piano', /\bpiano\s+version\b/i],
  ['female', /\bfemale\s+version\b/i],
  ['male', /\bmale\s+version\b/i],
  ['club mix', /\b(trance|club|psy|electro|extended|vip)\s+mix\b/i],
  ['bootleg', /\b(bootleg|flip)\b/i],
  ['radio edit', /\bradio\s+edit\b/i],
];

const LABEL_STOPWORDS = new Set([
  'music', 'records', 'record', 'entertainment', 'india', 'ltd', 'limited',
  'pvt', 'private', 'company', 'co', 'studios', 'studio', 'films', 'film',
  'audio', 'official', 'channel', 'vevo', 'topic', 'digital', 'media', 'global',
]);

/**
 * Check whether the current browser can decode a given audio MIME/codec.
 * Real desktop & mobile browsers (Edge, Chrome, Safari, Firefox) support AAC
 * (`mp4a.40.2`), whereas unbranded Linux Chromium builds without proprietary
 * codecs return `""` — checking up front avoids futile network/demuxer errors.
 */
export function canPlayMime(mime: string): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const a = document.createElement('audio');
    if (typeof a.canPlayType !== 'function') return true;
    return a.canPlayType(mime) !== '';
  } catch {
    return true;
  }
}

export function decodeHtml(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function normWords(raw: string): string {
  return decodeHtml(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/gi, 'o')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();
}

export function extractVariants(title: string): Set<string> {
  const clean = decodeHtml(title);
  const out = new Set<string>();
  for (const [tag, re] of VARIANT_PATTERNS) {
    if (re.test(clean)) out.add(tag);
  }
  return out;
}

export function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

export function coreTitle(raw: string): string {
  let s = decodeHtml(raw);
  // Strip parenthesized / bracketed metadata: (From "..."), (feat. ...), (Official Video), (1999 Remaster), etc.
  s = s.replace(/[\(\[][^\)\]]*\b(from|feat\.?|ft\.?|featuring|with|prod\.?|official|video|audio|lyric|lyrics|visualizer|hd|hq|4k|remaster(?:ed)?|explicit|clean|deluxe|bonus|motion\s+picture|soundtrack|ost)[^\)\]]*[\)\]]/gi, ' ');
  // Strip trailing "- From ..." or "feat. ..." outside brackets
  s = s.replace(/\s+-\s+from\s+.+$/i, ' ');
  s = s.replace(/\b(feat\.?|ft\.?|featuring)\s+[^-\(\[]+$/i, ' ');
  s = s.replace(/\b(official\s+(music\s+)?(video|audio)|lyric\s+video|explicit\s+version|clean\s+version)\b/gi, ' ');
  // Strip variant tags from core so "(Unplugged)" and "Unplugged" compare equal after variant parity passes
  for (const [, re] of VARIANT_PATTERNS) s = s.replace(re, ' ');
  return normWords(s);
}

export function splitArtistCredits(raw: string): string[] {
  const cleaned = decodeHtml(raw)
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, ' ')
    .replace(/\b(vevo|official\s+channel|official)\b/gi, ' ');
  return cleaned
    .split(/[,;&/|×]+|\b(?:feat\.?|ft\.?|featuring|with|and|x)\b/i)
    .map((p) => normWords(p))
    .filter(Boolean);
}

export function featuredInTitle(title: string): string[] {
  const decoded = decodeHtml(title);
  const out: string[] = [];
  const re = /\b(?:feat\.?|ft\.?|featuring)\s+([^\)\]\-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(decoded)) !== null) {
    out.push(...splitArtistCredits(m[1]));
  }
  return out;
}

export function tokensMatch(want: string, got: string): boolean {
  if (!want || !got) return false;
  if (want === got) return true;
  const wWords = want.split(' ').filter(Boolean);
  const gWords = got.split(' ').filter(Boolean);
  if (!wWords.length || !gWords.length) return false;
  const wSet = new Set(wWords);
  const gSet = new Set(gWords);
  const wInG = wWords.every((w) => gSet.has(w)) && wWords.some((w) => w.length >= 3);
  const gInW = gWords.every((g) => wSet.has(g)) && gWords.some((g) => g.length >= 3);
  return wInG || gInW;
}

function stripLabelNoise(s: string): string {
  return s
    .split(' ')
    .filter((w) => w && !LABEL_STOPWORDS.has(w))
    .join(' ');
}

function extractSaavnArtists(item: any): string[] {
  const names: string[] = [];
  const pushList = (list: any) => {
    if (!list) return;
    if (typeof list === 'string') { names.push(...splitArtistCredits(list)); return; }
    if (Array.isArray(list)) {
      for (const a of list) {
        if (typeof a === 'string') names.push(...splitArtistCredits(a));
        else if (a?.name) names.push(...splitArtistCredits(a.name));
      }
    }
  };
  pushList(item?.artists?.primary);
  pushList(item?.artists?.featured);
  pushList(item?.artists?.all);
  pushList(item?.primaryArtists);
  pushList(item?.featuredArtists);
  if (typeof item?.artist === 'string') pushList(item.artist);
  return Array.from(new Set(names));
}

function pickBestDownload(item: any, preferCompact = false): { url: string; bitrate: number } | null {
  const dl = item?.downloadUrl;
  const candidates: { url: string; kbps: number }[] = [];
  if (Array.isArray(dl)) {
    for (const entry of dl) {
      const rawUrl: string = entry?.url || entry?.link || '';
      if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
      const kbps = parseInt(String(entry?.quality || ''), 10) || 96;
      candidates.push({ url: rawUrl.replace(/^http:\/\//i, 'https://'), kbps });
    }
  } else if (typeof dl === 'string' && /^https?:\/\//i.test(dl)) {
    candidates.push({ url: dl.replace(/^http:\/\//i, 'https://'), kbps: 320 });
  } else if (typeof item?.media_url === 'string' && /^https?:\/\//i.test(item.media_url)) {
    candidates.push({ url: item.media_url.replace(/^http:\/\//i, 'https://'), kbps: 320 });
  }
  if (!candidates.length) return null;
  if (preferCompact) {
    // When decoding whole-file in WASM (unbranded Linux Chromium), 96kbps AAC
    // cuts download size by ~3.3x so playback starts in ~3 seconds.
    candidates.sort((a, b) => Math.abs(a.kbps - 96) - Math.abs(b.kbps - 96));
  } else {
    candidates.sort((a, b) => b.kbps - a.kbps);
  }
  return { url: candidates[0].url, bitrate: candidates[0].kbps * 1000 };
}

/**
 * Strictly match a Track against JioSaavn search results.
 * Never returns a cover, remix, nightcore, live version, or unrelated song:
 * core title, variant tags, artist/label credit, and duration must all agree.
 */
export function stripArtistPrefix(rawTitle: string, rawArtist: string): string {
  const parts = decodeHtml(rawTitle).split(/\s+[-–—]\s+/);
  if (parts.length < 2) return rawTitle;
  const credits = splitArtistCredits(rawArtist);
  const head = splitArtistCredits(parts[0]);
  if (head.length > 0 && credits.length > 0 && head.some((h) => credits.some((c) => tokensMatch(h, c)))) {
    return parts.slice(1).join(' - ');
  }
  return rawTitle;
}

export function matchSaavnSong(track: Track, items: any[], preferCompact = false): ResolvedStream | null {
  if (!Array.isArray(items) || !items.length) return null;
  const cleanTrackTitle = stripArtistPrefix(track.title || '', track.artist || '');
  const wantTitle = coreTitle(cleanTrackTitle);
  if (!wantTitle) return null;
  const wantWords = new Set(wantTitle.split(' ').filter((w) => w.length > 0));
  const wantVariants = extractVariants(cleanTrackTitle);
  const wantCredits = Array.from(new Set([
    ...splitArtistCredits(track.artist || ''),
    ...featuredInTitle(track.title || ''),
  ]));
  const wantDur = Number(track.duration) || 0;

  let best: { score: number; stream: ResolvedStream } | null = null;

  for (const item of items) {
    const rawName: string = item?.name || item?.title || '';
    if (!rawName) continue;

    // 1. Variant parity (hard gate: never swap studio <-> remix/nightcore/live/unplugged/cover)
    const gotVariants = extractVariants(rawName);
    if (!sameSet(wantVariants, gotVariants)) continue;

    // 2. Core title match (hard gate)
    const gotTitle = coreTitle(rawName);
    if (!gotTitle) continue;
    const gotWords = new Set(gotTitle.split(' ').filter((w) => w.length > 0));
    let titleScore = 0;
    if (wantTitle === gotTitle) {
      titleScore = 1;
    } else if (sameSet(wantWords, gotWords)) {
      titleScore = 0.95;
    } else if (wantWords.size >= 3 && gotWords.size >= 3) {
      let overlap = 0;
      for (const w of wantWords) if (gotWords.has(w)) overlap++;
      const precision = overlap / gotWords.size;
      const recall = overlap / wantWords.size;
      if (precision >= 0.85 && recall >= 0.85) titleScore = 0.88;
    }
    if (titleScore === 0) continue;

    // 3. Artist or label credit match (hard gate: rejects random indie covers)
    const gotArtists = extractSaavnArtists(item);
    const artistMatched = wantCredits.some((w) => gotArtists.some((g) => tokensMatch(w, g)));
    let labelMatched = false;
    if (!artistMatched && item?.label) {
      const cleanLabel = stripLabelNoise(normWords(String(item.label)));
      if (cleanLabel.length >= 3) {
        labelMatched = wantCredits.some((w) => {
          const cw = stripLabelNoise(w);
          return cw.length >= 3 && tokensMatch(cw, cleanLabel);
        });
      }
    }
    if (!artistMatched && !labelMatched) continue;

    // 4. Duration gate (hard gate when both sides know duration)
    const gotDur = Number(item?.duration) || 0;
    let durPenalty = 0;
    if (wantDur > 0 && gotDur > 0) {
      const diff = Math.abs(gotDur - wantDur);
      const maxAllowed = Math.max(25, wantDur * 0.15);
      if (diff > maxAllowed) continue;
      durPenalty = diff / 100;
    }

    // 5. Stream link extraction
    const picked = pickBestDownload(item, preferCompact);
    if (!picked) continue;

    const score = titleScore + (artistMatched ? 0.2 : 0.08) + (picked.bitrate >= 320000 ? 0.05 : 0) - durPenalty;
    if (!best || score > best.score) {
      best = {
        score,
        stream: {
          url: picked.url,
          mime: 'audio/mp4',
          bitrate: picked.bitrate,
          source: 'JioSaavn',
        },
      };
    }
  }

  return best?.stream || null;
}

export function buildSaavnQuery(track: Track): string {
  const cleanTrackTitle = stripArtistPrefix(track.title || '', track.artist || '');
  const t = coreTitle(cleanTrackTitle) || normWords(cleanTrackTitle);
  const primaryArtist = splitArtistCredits(track.artist || '')[0] || '';
  const vars = Array.from(extractVariants(cleanTrackTitle)).join(' ');
  return [t, vars, primaryArtist].filter(Boolean).join(' ').trim();
}
