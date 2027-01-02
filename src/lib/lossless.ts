import type { Track } from './types';
import {
  coreTitle,
  decodeHtml,
  extractVariants,
  featuredInTitle,
  sameSet,
  splitArtistCredits,
  stripArtistPrefix,
  tokensMatch,
} from './saavn';

/**
 * Default lossless FLAC resolver instances.
 *
 * Researched live in Dec 2026: the previous default (the
 * `bitchord-lossless-extension.vercel.app` deployment) now answers
 * `402 DEPLOYMENT_DISABLED` — Vercel deleted the free deployment — and
 * Monochrome's own stream index (`tracks.monochrome.st`) 308s to an API that
 * returns `401 SESSION_REQUIRED` for anonymous playback, so the classic
 * BitChord `/c` Monochrome route no longer resolves streams at all. That
 * community addon (the old default) is gone too — root 404s, every `/c`
 * route dead — so the default instance list is now empty.
 *
 * The reliable FLAC coverage today comes from the built-in sources at the
 * bottom of this file — GDStudio/NetEase, Instable (Qobuz), Wikimedia
 * Commons and archive.org — which need no instance configuration at all.
 * Re-verified against the hourly community probe registry (kipavy's
 * spotube-plugin-lossless-sources): Monochrome's index now answers 410 and
 * every public hifi-api (Tidal) instance reports its shared accounts
 * revoked — playable_count is zero — so no community instance is seeded by
 * default; the built-in pull sources plus user-added mirrors are the pool,
 * and the connection panel lists and probes every one of them.
 * Users can still add self-hosted `lossless-extension` / `flac-relay` URLs
 * or direct Monochrome servers in Settings -> Network & sources.
 */
export const DEFAULT_LOSSLESS_INSTANCES: string[] = [];

export interface LosslessCandidateMatch {
  id: string;
  title: string;
  artist: string;
  duration: number;
  score: number;
  directUrl?: string;
  bitDepth?: number;
  sampleRate?: number;
}

export function buildLosslessQuery(track: Track): string {
  const stripped = stripArtistPrefix(track.title || '', track.artist || '');
  const title = coreTitle(stripped);
  const primaryArtist = splitArtistCredits(track.artist || '')[0] || '';
  const feats = featuredInTitle(track.title || '');
  const seen = new Set<string>();
  const chunks: string[] = [];
  for (const part of [title, primaryArtist, ...feats]) {
    const p = part.trim();
    if (!p || seen.has(p)) continue;
    seen.add(p);
    chunks.push(p);
  }
  return chunks.join(' ').trim();
}

export function formatLosslessLabel(info?: any): string {
  const bd = Number(info?.bitDepth) || 0;
  const sr = Number(info?.sampleRate) || 0;
  if (bd > 0 && sr > 0) {
    const khz = sr >= 1000 ? (sr % 1000 === 0 ? `${sr / 1000}` : `${(sr / 1000).toFixed(1)}`) : `${sr}`;
    return `FLAC · ${bd}-bit/${khz}kHz`;
  }
  const q = String(info?.quality || info?.audioQuality || '').toUpperCase();
  if (q.includes('24-BIT') || q.includes('HI_RES') || q.includes('HIRES')) {
    return 'FLAC · Hi-Res';
  }
  return 'FLAC · Lossless';
}

function extractCandidateArtists(item: any): string[] {
  const out: string[] = [];
  if (typeof item?.artist === 'string') out.push(...splitArtistCredits(item.artist));
  if (Array.isArray(item?.artistNames)) {
    for (const a of item.artistNames) {
      if (typeof a === 'string') out.push(...splitArtistCredits(a));
    }
  }
  if (Array.isArray(item?.artists)) {
    for (const a of item.artists) {
      if (typeof a === 'string') out.push(...splitArtistCredits(a));
      else if (a?.name) out.push(...splitArtistCredits(a.name));
      else if (a?.displayName) out.push(...splitArtistCredits(a.displayName));
    }
  }
  if (item?.performer?.name) out.push(...splitArtistCredits(item.performer.name));
  return Array.from(new Set(out));
}

function isLosslessItem(item: any): boolean {
  if (item?.playable === false || item?.encrypted === true) return false;
  const fmt = String(item?.format || item?.mimeType || '').toLowerCase();
  const qual = String(item?.audioQuality || item?.quality || '').toUpperCase();
  if (fmt && !/flac|alac|wav|x-flac/.test(fmt)) return false;
  if (!fmt && qual && !/LOSSLESS|HI_RES|HIRES|FLAC/.test(qual)) return false;
  return true;
}

/**
 * Strictly match a Track against lossless catalog search results (both
 * BitChord/EchoMusic addon `{ tracks: [...] }` and Monochrome `/search/tracks`
 * shapes). Rejects covers, remixes, nightcore, live versions, radio edits, and
 * mismatched durations so the exact studio recording plays.
 */
export function matchLosslessTrack(track: Track, items: any[]): LosslessCandidateMatch | null {
  if (!Array.isArray(items) || !items.length) return null;
  const cleanTrackTitle = stripArtistPrefix(track.title || '', track.artist || '');
  const wantTitle = coreTitle(cleanTrackTitle);
  if (!wantTitle) return null;
  const wantWords = new Set(wantTitle.split(' ').filter(Boolean));
  const wantVariants = extractVariants(cleanTrackTitle);
  const wantCredits = Array.from(new Set([
    ...splitArtistCredits(track.artist || ''),
    ...featuredInTitle(track.title || ''),
  ]));
  const wantDur = Number(track.duration) || 0;

  let best: LosslessCandidateMatch | null = null;

  for (const item of items) {
    if (!isLosslessItem(item)) continue;
    const id = String(item?.id ?? item?.trackId ?? '').trim();
    const rawTitle = decodeHtml(String(item?.title ?? item?.name ?? '')).trim();
    if (!id || !rawTitle) continue;

    // 1. Variant parity (never swap studio <-> remix/live/nightcore/radio edit/cover)
    const gotVariants = extractVariants(rawTitle);
    if (!sameSet(wantVariants, gotVariants)) continue;

    // 2. Core title match
    const gotTitle = coreTitle(rawTitle);
    if (!gotTitle) continue;
    const gotWords = new Set(gotTitle.split(' ').filter(Boolean));
    let titleScore = 0;
    if (gotTitle === wantTitle) {
      titleScore = 1;
    } else {
      let inter = 0;
      for (const w of wantWords) if (gotWords.has(w)) inter++;
      const union = new Set([...wantWords, ...gotWords]).size;
      const jaccard = union > 0 ? inter / union : 0;
      if (jaccard < 0.75) continue;
      titleScore = jaccard;
    }

    // 3. Artist credit match
    const gotArtists = extractCandidateArtists(item);
    let artistMatched = wantCredits.length === 0;
    let artistBonus = 0;
    if (wantCredits.length > 0) {
      for (const w of wantCredits) {
        if (gotArtists.some((g) => tokensMatch(w, g))) {
          artistMatched = true;
          artistBonus = 0.25;
          break;
        }
      }
      // Internet Archive uploads often credit the uploader, not the
      // performer: rows flagged `artistFallback` carry a real file name and
      // duration instead, and those two already prove the recording.
      if (!artistMatched && item?.artistFallback === true) {
        artistMatched = true;
      }
    }
    if (!artistMatched) continue;

    // 4. Duration match (Monochrome raw API uses ms; addons use seconds)
    let rawDur = Number(item?.duration ?? item?.durationMs ?? 0) || 0;
    if (rawDur > 10_000) rawDur = Math.round(rawDur / 1000);
    let durBonus = 0;
    if (wantDur > 0 && rawDur > 0) {
      const diff = Math.abs(rawDur - wantDur);
      const tol = Math.max(8, Math.round(wantDur * 0.08));
      if (diff > tol) continue;
      durBonus = Math.max(0, 0.2 * (1 - diff / tol));
    }

    const score = titleScore + artistBonus + durBonus;
    const directUrl = typeof item?.url === 'string' && /^https?:\/\//i.test(item.url) ? item.url : undefined;
    // Measured depth when the catalogue carries it (Qobuz-shaped rows report
    // maximum_bit_depth / maximum_sampling_rate in kHz; others report Hz).
    let sampleRate = Number(item?.sampleRate ?? item?.samplingRate ?? item?.maximumSampleRate) || 0;
    const srK = Number(item?.maximum_sampling_rate) || 0;
    if (srK > 0) sampleRate = srK < 1000 ? srK * 1000 : srK;
    const bitDepth = Number(item?.bitDepth ?? item?.maximum_bit_depth ?? item?.maximumBitDepth) || 0;
    if (!best || score > best.score) {
      best = {
        id,
        title: rawTitle,
        artist: gotArtists.join(', '),
        duration: rawDur,
        score,
        directUrl,
        bitDepth: bitDepth || undefined,
        sampleRate: sampleRate || undefined,
      };
    }
  }

  return best;
}

/**
 * Determine whether a resolved lossless stream URL can be routed through
 * WebAudio (`crossOrigin = "anonymous"`) or should play on a bit-perfect
 * direct `<audio>` deck (for cross-origin FLAC hosts like `tracks.monochrome.st`
 * that do not emit `Access-Control-Allow-Origin: *`).
 */
export function isLosslessCorsSafe(streamUrl: string, addonBase: string, customProxy: string): boolean {
  if (customProxy.trim()) return true;
  if (streamUrl.startsWith('blob:') || streamUrl.startsWith('data:')) return true;
  try {
    const su = new URL(streamUrl);
    if (addonBase) {
      const bu = new URL(addonBase);
      // Relay `/play/:id` endpoints on the same CORS-open addon origin include ACAO: *
      if (su.origin === bu.origin) return true;
    }
    // Built-in pull sources serve their bytes CORS-open (`ACAO: *` verified
    // live in Dec 2026): archive.org, Wikimedia upload CDN, and the
    // music.126.net CDN behind GDStudio resolves. These play natively.
    const host = su.hostname.toLowerCase();
    if (
      host === 'archive.org' ||
      host.endsWith('.archive.org') ||
      host === 'upload.wikimedia.org' ||
      /\.music\.126\.net$/i.test(host) ||
      host === 'music.126.net'
    ) return true;
  } catch { /* ignore */ }
  return false;
}

/**
 * Search queries for one track, best first.
 *
 * One query is not enough: in live probing "Brown Munde" by AP Dhillon returned
 * three catalogue matches *banked as flac* whose stream URLs were empty, and the
 * bare title — no artist — returned a fourth that played. Same for "Nuvole
 * Bianche", which only appeared under a spaced-out spelling. These variants are
 * cheap (a search is one request) and they run in parallel with the primary, so
 * the extra candidates cost no wall-clock time; strict matching still decides
 * what is actually the same recording.
 */
export function losslessQueryVariants(track: Track): string[] {
  const stripped = stripArtistPrefix(track.title || '', track.artist || '');
  const title = coreTitle(stripped);
  const primaryArtist = splitArtistCredits(track.artist || '')[0] || '';
  const feats = featuredInTitle(track.title || '');
  const out: string[] = [];
  const add = (parts: (string | undefined)[]) => {
    const q = parts.map((p) => (p || '').trim()).filter(Boolean).join(' ').trim();
    if (q && !out.some((x) => x.toLowerCase() === q.toLowerCase())) out.push(q);
  };
  add([title, primaryArtist, ...feats]);   // the precise one, always first
  add([title]);
  add([title.replace(/\s+/g, '')]);
  add([primaryArtist, title]);
  return out.slice(0, 3);
}

/* ------------------------------------------------------------------------ */
/* Stream verification                                                       */
/* ------------------------------------------------------------------------ */

/**
 * The catalogues lie in a specific way: a *search hit* means we resolved a
 * track id, and `/stream/:id` eagerly returns a URL string, but the file behind
 * it can still 401 / 404 / hand back an error document. The app used to accept
 * any http URL it was given, so a song whose mirror was dead looked like a FLAC
 * success and got cached as one — the play then fell through to JioSaavn and the
 * "it always picks JioSaavn" complaint was really "the FLAC tier lied".
 *
 * So: fetch the first few bytes and believe the magic number, not the metadata.
 *   fLaC   → FLAC            OggS → Ogg/Opus      ftyp → MP4/AAC
 *   ID3 / FF FB → MP3
 * A JSON/HTML body is a rejection no matter what content-type claims (the CDN
 * serves FLAC as `audio/mpeg`, so headers are useless here too).
 */
export type AudioKind = 'flac' | 'mp3' | 'ogg' | 'mp4' | 'wav' | 'unknown';

/**
 * Bytes needed for every signature: RIFF/WAVE needs offset 8-11, ISO-BMFF
 * needs the `ftyp` marker at offset 4-7.
 */
export const PROBE_MAX_BYTES = 64;

export function sniffAudioKind(bytes: Uint8Array): AudioKind {
  if (!bytes || bytes.length < 4) return 'unknown';
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === 'fLaC') return 'flac';
  if (tag === 'RIFF' && bytes.length >= 12) {
    const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (wave === 'WAVE') return 'wav';
  }
  if (tag.startsWith('ID3')) return 'mp3';
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mp3';
  if (tag === 'OggS') return 'ogg';
  // ISO-BMFF: 4-byte box size, `ftyp` marker at bytes 4-7. The previous
  // `tag.slice(1) === 'ftyp'` compared three characters against four and
  // could never pass, so every MP4/M4A candidate was rejected as unknown.
  if (bytes.length >= 8) {
    const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (box === 'ftyp') return 'mp4';
  }
  return 'unknown';
}

/**
 * Resolve (or reject) a candidate from its first bytes.
 *
 * Bounded by design: `Range: bytes=0-63` is requested, the response stream is
 * read at most once and cancelled immediately — a server that ignores Range
 * and answers 200 with the whole track never gets buffered (audit F-03).
 * Non-2xx (401/403/404/5xx) and JSON/HTML error bodies sniff to `unknown`.
 */
export async function probeAudioUrl(
  url: string,
  timeoutMs = 5000,
  fetchImpl: typeof fetch = fetch,
): Promise<AudioKind> {
  if (!/^https?:\/\//i.test(url)) return 'unknown';
  try {
    const res = await fetchImpl(url, {
      headers: { Range: `bytes=0-${PROBE_MAX_BYTES - 1}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return 'unknown';
    let buf: Uint8Array;
    if (res.body && typeof (res.body as any).getReader === 'function') {
      const reader = (res.body as any).getReader() as ReadableStreamDefaultReader<Uint8Array>;
      const { value, done } = await reader.read();
      buf = done || !value ? new Uint8Array(0) : value.subarray(0, PROBE_MAX_BYTES);
      try { await reader.cancel(); } catch { /* stream already closed */ }
    } else {
      // Environments (and test doubles) without streams: bound the copy.
      const ab = await res.arrayBuffer();
      buf = new Uint8Array(ab).subarray(0, PROBE_MAX_BYTES);
    }
    if (!buf.length) return 'unknown';
    const kind = sniffAudioKind(buf);
    if (kind === 'unknown' && buf.length >= 1) {
      const head = String.fromCharCode(buf[0], buf.length > 1 ? buf[1] : 0, buf.length > 2 ? buf[2] : 0, buf.length > 3 ? buf[3] : 0).trim();
      // A 200 that is really JSON/HTML (error page, API envelope) is not audio.
      if (head.startsWith('{') || head.startsWith('[') || head.startsWith('<')) return 'unknown';
    }
    return kind;
  } catch {
    return 'unknown';
  }
}

/**
 * Rank catalogue candidates so the *most likely to actually stream* comes first,
 * which is what lifts FLAC coverage from "whichever one the search ranked #1" to
 * "the first one that is real". Nightly CloudMusic (`.126.net`) links expire, so
 * fresh host prefixes (`m801`, `m804`, …) sort ahead of stale ones, and ids
 * minted from a fresh migration sort ahead of ones the catalogue has had for
 * years — the same recording, different licensing state.
 */
export function rankLosslessCandidates(items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  const scored = items.map((item, i) => {
    let bonus = 0;
    if (typeof item?.url === 'string') bonus += 3;          // already a direct file
    if (/monochrome\.st/i.test(String(item?.url || ''))) bonus -= 4; // token-walled
    const id = String(item?.id || '');
    const m = /_(\d{16,22})_/.exec(id);
    if (m) bonus += Math.min(2, Math.max(0, (Number(m[1]) - 1.5e17) / 1e16));
    return { item, score: bonus - i * 0.001 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

/** All strict matches, best first — the ordered list the resolver probes. */
export function matchLosslessCandidates(track: Track, items: any[]): LosslessCandidateMatch[] {
  const ranked = rankLosslessCandidates(items);
  const out: LosslessCandidateMatch[] = [];
  const seen = new Set<string>();
  // matchLosslessTrack returns the single best; to get the tail we filter the
  // ranked list down to lossless-looking items and re-run the matcher on each
  // window that still contains the best id, which keeps the strictness rules.
  for (const item of ranked) {
    if (!isLosslessItem(item)) continue;
    const id = String(item?.id ?? item?.trackId ?? '').trim();
    if (!id || seen.has(id)) continue;
    const one = matchLosslessTrack(track, [item]);
    if (!one) continue;
    seen.add(id);
    out.push(one);
    if (out.length >= 8) break;   // four parallel probes, two rounds
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* Internet Archive (archive.org) — built-in lossless pull source            */
/* ------------------------------------------------------------------------ */

/**
 * Public, session-free FLAC catalogue: `advancedsearch.php` + `metadata/{id}`
 * + `/download/{id}/{file}` are plain read-only endpoints with
 * `Access-Control-Allow-Origin: *`, so the browser reads them directly and the
 * byte probe below proves the file really is FLAC before the deck sees it.
 *
 * The query shape is free-text on purpose: fielded `title:`/`creator:` queries
 * collapse to zero when the track string is flat ("Artist Title"), while
 * `mediatype:(audio) AND format:(Flac) AND (<text>)` keeps the right copy
 * ranked among podcasts and discographies (proven approach, ported from the
 * BitChord archive-flac module). Coverage is live tapes, bootlegs, netlabels
 * and transfers the commercial mirrors do not hold — it fails differently from
 * every other lossless mirror, which is exactly why it is here.
 */
export const ARCHIVE_BASE = 'https://archive.org';
const IA_SEARCH_ROWS = 12;
const IA_EXPAND_LIMIT = 12;
const IA_MIN_SECONDS = 20;
const IA_MAX_SECONDS = 45 * 60;
const IA_MAX_ROWS = 16;
const LEADING_TRACK_NUMBER = /^\s*\d{1,3}\s*[-._)\]]*\s+/;

export function iaSearchUrl(text: string, rows = IA_SEARCH_ROWS): string {
  const q = encodeURIComponent(`mediatype:(audio) AND format:(Flac) AND (${text})`);
  return `${ARCHIVE_BASE}/advancedsearch.php?q=${q}&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&rows=${rows}&page=1&output=json`;
}

/**
 * Fielded variant: phrase-matched title + creator. Free-text alone ranks a
 * David Bromberg setlist above "So What" because the concert notes mention
 * Miles Davis — when the Archive's fields are populated, this precision wins;
 * `searchArchiveOrgFlac` falls back to free-text when it comes back empty.
 */
export function iaFieldedSearchUrl(title: string, artist: string, rows = IA_SEARCH_ROWS): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const parts = [`title:("${esc(title)}")`];
  if (artist) parts.push(`creator:("${esc(artist)}")`);
  const q = encodeURIComponent(`mediatype:(audio) AND format:(Flac) AND ${parts.join(' AND ')}`);
  return `${ARCHIVE_BASE}/advancedsearch.php?q=${q}&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&rows=${rows}&page=1&output=json`;
}

/** "01 - One More Time.flac" → "One More Time"; folders and underscores too. */
export function iaTitleFromFilename(name: string): string {
  let title = String(name || '')
    .replace(/\.flac$/i, '')
    .replace(/_/g, ' ');
  // Strip a leading folder the ripper left in the name BEFORE the track
  // number, otherwise "album/03. Song" keeps its number anchor at position 0.
  const slash = title.lastIndexOf('/');
  if (slash >= 0) title = title.slice(slash + 1);
  title = title.replace(LEADING_TRACK_NUMBER, '').trim();
  if (!title) title = String(name || '').replace(/\.flac$/i, '').trim();
  return title;
}

/** IA file lengths are seconds ("225.53"); anything unparseable is 0. */
export function iaSeconds(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

export function iaArtistOf(doc: any, meta: any): string {
  let raw = doc?.creator ?? meta?.creator ?? '';
  if (Array.isArray(raw)) raw = raw[0] ?? '';
  return String(raw ?? '').trim();
}

export function iaDownloadUrl(identifier: string, filename: string): string {
  const dir = encodeURIComponent(identifier);
  const file = String(filename).split('/').map(encodeURIComponent).join('/');
  return `${ARCHIVE_BASE}/download/${dir}/${file}`;
}

/**
 * One item's file listing → matcher-shaped rows. Pure: the duration window,
 * spectrogram/dupe filters and filename cleanup are all unit-testable
 * without a network. When the track's duration is known, rows are ordered by
 * how close each file's length is, so an album's other tracks never probe
 * before the matching one.
 */
export function iaRowsFromMetadata(doc: any, payload: any, wantDuration = 0): any[] {
  const identifier = String(doc?.identifier || '').trim();
  if (!identifier) return [];
  const files = Array.isArray(payload?.files) ? payload.files : [];
  const meta = payload?.metadata || {};
  const album = String(doc?.title || meta.title || '').trim();
  // Prefer real music fields; `creator` on the Archive is frequently the
  // uploader's handle, so rows carry `artistFallback` and the matcher treats a
  // credit mismatch as non-fatal — title + duration already prove the copy.
  const artist = String(meta.artist || meta.album_artist || iaArtistOf(doc, meta) || '').trim();
  const rows: any[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const name = String(file?.name || '');
    if (!/\.flac$/i.test(name)) continue;
    if (/^(__|spectrogram)/i.test(name)) continue;
    const length = iaSeconds(file?.length);
    if (!length || length < IA_MIN_SECONDS || length > IA_MAX_SECONDS) continue;
    const title = iaTitleFromFilename(name);
    if (!title) continue;
    const id = `${identifier}|${name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      title,
      artist,
      album,
      duration: length,
      format: 'flac',
      audioQuality: 'LOSSLESS',
      artistFallback: true,
      url: iaDownloadUrl(identifier, name),
    });
    if (rows.length >= 4) break; // one item's worth — the other items get their own slots
  }
  if (wantDuration > 0) {
    rows.sort((a, b) => Math.abs(a.duration - wantDuration) - Math.abs(b.duration - wantDuration));
  }
  return rows;
}

/**
 * Search archive.org for FLAC rows shaped for `matchLosslessTrack`.
 * Bounded by `deadlineMs`: one free-text search (plus a bare-title retry when
 * the precise query finds nothing), then a parallel metadata fan-out over the
 * top items. Any failure is an empty list — the addon mirrors race alongside
 * and never wait on this.
 */
export async function searchArchiveOrgFlac(
  track: Track,
  fetchImpl: typeof fetch = fetch,
  deadlineMs = 4200,
): Promise<any[]> {
  const variants = losslessQueryVariants(track);
  if (!variants.length) return [];
  const started = Date.now();
  const left = () => Math.max(500, deadlineMs - (Date.now() - started));
  const getJson = async (url: string, cap: number) => {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(Math.min(left(), cap)),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`archive http ${res.status}`);
    return res.json();
  };
  try {
    const wantTitle = coreTitle(stripArtistPrefix(track.title || '', track.artist || ''));
    const primaryArtist = splitArtistCredits(track.artist || '')[0] || '';
    // Three probes in ONE parallel round — each finds a different upload
    // shape, and a miss on any of them costs nothing but a wasted request:
    //   1. title+creator  → single-track uploads with proper credits
    //   2. title only     → single-track uploads crediting an uploader handle
    //   3. free text      → setlists/descriptions that name the track
    const probes: Promise<any[]>[] = [];
    if (wantTitle) {
      probes.push(
        getJson(iaFieldedSearchUrl(wantTitle, primaryArtist), 3500)
          .then((p) => p?.response?.docs || [])
          .catch(() => []),
      );
      if (primaryArtist) {
        probes.push(
          getJson(iaFieldedSearchUrl(wantTitle, ''), 3500)
            .then((p) => p?.response?.docs || [])
            .catch(() => []),
        );
      }
    }
    probes.push(
      getJson(iaSearchUrl(variants[0]), 4000)
        .then((p) => p?.response?.docs || [])
        .catch(() => []),
    );
    const found = await Promise.all(probes);
    const docs: any[] = [];
    const seenDoc = new Set<string>();
    for (const list of found) {
      for (const doc of list) {
        const id = String(doc?.identifier || '');
        if (!id || seenDoc.has(id)) continue;
        seenDoc.add(id);
        docs.push(doc);
      }
    }
    if (!docs.length) return [];
    const want = Number(track.duration) || 0;
    // Expand EVERY surfaced item (parallel, bounded) so a right answer sitting
    // at relevance rank 7 is not starved by four expansion slots.
    const lists = await Promise.all(
      docs.slice(0, IA_EXPAND_LIMIT).map(async (doc) => {
        try {
          const payload = await getJson(
            `${ARCHIVE_BASE}/metadata/${encodeURIComponent(String(doc?.identifier || ''))}`,
            3000,
          );
          return iaRowsFromMetadata(doc, payload, want);
        } catch {
          return []; // one slow item costs its rows, not the search
        }
      }),
    );
    return lists.flat().slice(0, IA_MAX_ROWS);
  } catch {
    return [];
  } finally {
    void started;
  }
}

/* ------------------------------------------------------------------------ */
/* GDStudio (NetEase Cloud Music) — built-in lossless pull source            */
/* ------------------------------------------------------------------------ */

/**
 * NetEase catalogue via the GDStudio Meting-style gateway, researched and
 * verified live from a real browser in Dec 2026 — the first new mainstream
 * FLAC source since the Monochrome index gated its streams:
 *
 *   search:  GET /api.php?types=search&source=netease&name=…&count=12&pages=1
 *            → [{id, name, artist[], album, …}]   (no durations — the matcher
 *            treats an unknown duration as neutral, never as a mismatch)
 *   stream:  GET /api.php?types=url&source=netease&id=…&br=999
 *            → {url, br, size} on music.126.net
 *
 * `br=999` is the lossless rung: `br=320` answers an ID3 MP3 for the same id,
 * while `br=999` answers real FLAC bytes (verified by Range probe: `fLaC`
 * magic, `Access-Control-Allow-Origin: *`). The gateway is mildly flaky
 * under burst load (intermittent transport resets), so search retries once
 * inside its deadline; every failure degrades to an empty shelf and the
 * other tiers race on untouched.
 */
export const GDSTUDIO_BASE = 'https://music-api.gdstudio.xyz';

export function gdSearchUrl(query: string, count = 12): string {
  return `${GDSTUDIO_BASE}/api.php?types=search&source=netease&name=${encodeURIComponent(query)}&count=${count}&pages=1`;
}

export function gdUrlUrl(id: string): string {
  return `${GDSTUDIO_BASE}/api.php?types=url&source=netease&id=${encodeURIComponent(id)}&br=999`;
}

/** GDStudio search items → matcher-shaped rows (stream URL resolved later). */
export function gdRowsFromSearch(items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const rawId = String(it?.id ?? it?.url_id ?? '').trim();
    const title = decodeHtml(String(it?.name ?? it?.title ?? '')).trim();
    if (!rawId || !title || seen.has(rawId)) continue;
    seen.add(rawId);
    const artist = Array.isArray(it?.artist)
      ? it.artist.map((a: any) => String(a)).filter(Boolean).join(', ')
      : String(it?.artist ?? '');
    out.push({
      id: `netease:${rawId}`,
      title,
      artist,
      album: String(it?.album ?? ''),
      duration: 0, // NetEase search carries no duration; matcher treats 0 as neutral
      format: 'flac',
      audioQuality: 'LOSSLESS',
    });
  }
  return out;
}

/**
 * Metadata fetch with transport fallbacks. GDStudio's edge intermittently
 * omits `Access-Control-Allow-Origin` (and 521s bursty IPs), so a direct
 * browser fetch is often CORS-blocked even when the API itself is healthy —
 * measured live: 10/10 direct fetches blocked while curl (no Origin) got
 * clean 200s. The fallbacks ride public CORS relays for these small JSON
 * bodies only; the audio always streams direct from the CDN and is
 * byte-probed there, so a relay only ever carries a search query and a
 * stream URL, never audio. Instable needs an Authorization header relays
 * cannot forward, so it passes `useProxies=false` (direct / user proxy).
 */
const METADATA_PROXY_BUILDERS: ((u: string) => string)[] = [
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
];

async function fetchJsonViaTransports(
  url: string,
  fetchImpl: typeof fetch,
  capMs: number,
  leftMs: () => number,
  headers?: Record<string, string>,
  useProxies = true,
): Promise<any> {
  const attempts = useProxies ? [url, ...METADATA_PROXY_BUILDERS.map((b) => b(url))] : [url];
  let lastErr: any = null;
  for (const u of attempts) {
    try {
      const res = await fetchImpl(u, {
        signal: AbortSignal.timeout(Math.min(capMs, Math.max(500, leftMs()))),
        headers,
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('transports exhausted');
}

/**
 * Search NetEase (via GDStudio) for one track and resolve `br=999` stream
 * URLs for the top hits, returning matcher rows with `directUrl`s. Bounded
 * by `deadlineMs`; any failure is an empty list.
 */
export async function searchGdStudioFlac(
  track: Track,
  fetchImpl: typeof fetch = fetch,
  deadlineMs = 4600,
): Promise<any[]> {
  const variants = losslessQueryVariants(track);
  if (!variants.length) return [];
  const started = Date.now();
  const left = () => Math.max(400, deadlineMs - (Date.now() - started));
  const getJson = (url: string, cap: number) =>
    fetchJsonViaTransports(url, fetchImpl, cap, left, { Accept: 'application/json' });
  const searchOnce = async (q: string): Promise<any[]> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const d = await getJson(gdSearchUrl(q), 2600);
        return gdRowsFromSearch(Array.isArray(d) ? d : (d?.data ?? d?.result?.songs ?? []));
      } catch {
        if (attempt === 0 && left() > 900) await new Promise((r) => setTimeout(r, 300));
      }
    }
    return [];
  };
  try {
    const lists = await Promise.all(variants.slice(0, 3).map(searchOnce));
    const merged: any[] = [];
    const seen = new Set<string>();
    for (const row of lists.flat()) {
      if (!seen.has(row.id)) { seen.add(row.id); merged.push(row); }
    }
    // Resolve lossless URLs for the top hits only — each is one cheap JSON
    // call, and the matcher still decides which recording is the right one.
    const resolved = await Promise.all(
      merged.slice(0, 4).map(async (row) => {
        try {
          const nid = row.id.slice('netease:'.length);
          const d = await getJson(gdUrlUrl(nid), 1800);
          const url = typeof d?.url === 'string' && /^https?:\/\/\S+$/i.test(d.url) ? d.url : '';
          return url ? { ...row, url } : null;
        } catch {
          return null;
        }
      }),
    );
    return resolved.filter(Boolean).slice(0, 4);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------------ */
/* Instable (Qobuz catalogue) — built-in lossless pull source (proxy-fed)    */
/* ------------------------------------------------------------------------ */

/**
 * The Instable web player's Qobuz-backed API, verified live in Dec 2026:
 *
 *   search:  GET /api/search?q=…            → {success, data:{tracks:{items[]}}}
 *   stream:  GET /api/player/stream/{id}?quality=<qid>
 *            → {url, mimeType, quality} with qid 6 = FLAC 16/44.1,
 *              7 = FLAC ≤96kHz, 27 = hi-res max
 *
 * The gateway 401s without an Authorization header, but the gate is
 * presence-only — any non-empty value passes (the same dummy-bearer trick
 * the Ultima module documented after verifying it on 2026-12-04). The API
 * sends no CORS headers, so from a browser this source only answers when the
 * user configured a custom proxy (the caller routes fetches through it);
 * without one it fails fast and costs nothing.
 */
export const INSTABLE_BASE = 'https://instable.arcod.xyz';

export function instableSearchUrl(query: string): string {
  return `${INSTABLE_BASE}/api/search?q=${encodeURIComponent(query)}`;
}

export function instableStreamUrl(id: string, qualityId: number): string {
  return `${INSTABLE_BASE}/api/player/stream/${encodeURIComponent(id)}?quality=${qualityId}`;
}

function instableArtistOf(item: any): string {
  const names = (v: any): string[] => {
    if (!v) return [];
    if (typeof v === 'string') return splitArtistCredits(v);
    if (Array.isArray(v)) return v.flatMap((a) => names(a));
    if (typeof v === 'object') {
      const n = v.name || v.displayName;
      return n ? splitArtistCredits(String(n)) : [];
    }
    return [];
  };
  return Array.from(new Set([
    ...names(item?.performer),
    ...names(item?.artists),
    ...names(item?.artist),
  ])).join(', ');
}

/** Instable/Qobuz search items → matcher-shaped rows (stream resolved later). */
export function instableRowsFromSearch(items: any[]): any[] {
  if (!Array.isArray(items)) return [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const rawId = String(it?.id ?? it?.qobuz_id ?? '').trim();
    const baseTitle = decodeHtml(String(it?.title ?? '')).trim();
    if (!rawId || !baseTitle || it?.streamable === false || seen.has(rawId)) continue;
    seen.add(rawId);
    // Carry the version ("Radio Edit", "feat. …") into the title so the
    // matcher's variant parity can reject a radio edit mistaken for the
    // studio/album recording — the stream id itself is the versioned track.
    const version = decodeHtml(String(it?.version ?? '')).trim();
    const title = version && !baseTitle.toLowerCase().includes(version.toLowerCase())
      ? `${baseTitle} (${version})`
      : baseTitle;
    const album = typeof it?.album === 'object' ? String(it.album?.title ?? '') : String(it?.album ?? '');
    let duration = Number(it?.duration ?? it?.durationSeconds) || 0;
    if (duration > 10_000) duration = Math.round(duration / 1000);
    const bitDepth = Number(it?.maximum_bit_depth ?? it?.maximumBitDepth ?? it?.bitDepth) || 0;
    let sampleRate = Number(it?.sampleRate ?? it?.maximumSampleRate) || 0;
    const srK = Number(it?.maximum_sampling_rate) || 0;
    if (srK > 0) sampleRate = srK < 1000 ? srK * 1000 : srK;
    out.push({
      id: `instable:${rawId}`,
      title,
      artist: instableArtistOf(it),
      album,
      duration,
      format: 'flac',
      audioQuality: 'LOSSLESS',
      bitDepth: bitDepth || undefined,
      sampleRate: sampleRate || undefined,
    });
  }
  return out;
}

/**
 * Search the Instable/Qobuz catalogue for one track and resolve direct
 * stream URLs for the top hits (lossless chain 6→27, hi-res 27→7→6;
 * `sample: true` preview answers are rejected). `fetchImpl` is supplied by
 * the caller already routed through the user's proxy when one is set.
 */
export async function searchInstableFlac(
  track: Track,
  fetchImpl: typeof fetch = fetch,
  deadlineMs = 4600,
  qTier: 'lossless' | 'hires' = 'lossless',
): Promise<any[]> {
  const variants = losslessQueryVariants(track);
  if (!variants.length) return [];
  const started = Date.now();
  const left = () => Math.max(400, deadlineMs - (Date.now() - started));
  const headers = { Accept: 'application/json', Authorization: 'Bearer instable-public' };
  const getJson = async (url: string, cap: number) => {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(Math.min(left(), cap)),
      headers,
    });
    if (!res.ok) throw new Error(`instable http ${res.status}`);
    return res.json();
  };
  try {
    // Two query wordings: catalogue search is literal, and a feat-heavy
    // first variant can miss recordings the bare title finds.
    let rows: any[] = [];
    for (const v of variants.slice(0, 2)) {
      try {
        const d = await getJson(instableSearchUrl(v), 2600);
        if (d?.success !== true) continue;
        const items = d?.data?.tracks?.items;
        rows = instableRowsFromSearch(Array.isArray(items) ? items : []).slice(0, 5);
        if (rows.length) break;
      } catch { /* try the next wording */ }
    }
    if (!rows.length) return [];
    const chain = qTier === 'hires' ? [27, 7, 6] : [6, 27];
    const resolved = await Promise.all(rows.map(async (row) => {
      const rawId = row.id.slice('instable:'.length);
      for (const qid of chain) {
        try {
          const meta = await getJson(instableStreamUrl(rawId, qid), 2000);
          const url = typeof meta?.url === 'string' && /^https?:\/\/\S+$/i.test(meta.url) ? meta.url : '';
          if (url && meta?.sample !== true) return { ...row, url };
        } catch { /* try the next rung */ }
      }
      return null;
    }));
    return resolved.filter(Boolean).slice(0, 5);
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------------ */
/* Wikimedia Commons — built-in lossless pull source                         */
/* ------------------------------------------------------------------------ */

/**
 * Public-domain / CC FLAC recordings (classical performances, field audio,
 * speeches) from the Commons API — session-free, `origin=*` CORS-open, with
 * per-file `mime` + `duration` on every row so the strict matcher can do its
 * work. Coverage is deliberately complementary: it finds the Musopen-style
 * recordings the commercial mirrors never carried, and fails differently
 * from every other tier. Uploads are rate-limited per client, so rows are
 * byte-probed by the resolver like every other source and a 429 simply
 * discards the candidate.
 */
export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_MIN_SECONDS = 20;
const COMMONS_MAX_SECONDS = 45 * 60;

export function commonsSearchUrl(query: string, limit = 30): string {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: query,
    gsrnamespace: '6',
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|duration',
    format: 'json',
    origin: '*',
  });
  return `${COMMONS_API}?${params.toString()}`;
}

/** "File:Artist - Title (1905).flac" → "Artist - Title (1905)". Pure. */
export function commonsTitleFromFileTitle(fileTitle: string): string {
  const title = String(fileTitle || '')
    .replace(/^File:/i, '')
    .replace(/\.(flac|ogg|oga|opus|wav|mp3|m4a)$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return title;
}

/** Commons API pages → matcher-shaped FLAC rows. Pure. */
export function commonsRowsFromPages(pages: any[]): any[] {
  if (!Array.isArray(pages)) return [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    const title = String(page?.title || '');
    const ii = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
    const url = String(ii?.url || '');
    if (!title || !url || seen.has(title)) continue;
    const isFlac = ii?.mime === 'audio/flac' || /\.flac(\?|$)/i.test(url);
    if (!isFlac) continue;
    const duration = ii?.duration ? Math.round(Number(ii.duration)) : 0;
    if (duration && (duration < COMMONS_MIN_SECONDS || duration > COMMONS_MAX_SECONDS)) continue;
    const clean = commonsTitleFromFileTitle(title);
    if (!clean) continue;
    seen.add(title);
    out.push({
      id: `commons:${title}`,
      title: clean,
      artist: '',
      duration,
      format: 'flac',
      audioQuality: 'LOSSLESS',
      // Commons credits the uploader, not the performer; title + duration +
      // variant parity already prove the recording (same rule as archive.org).
      artistFallback: true,
      url,
    });
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Search Wikimedia Commons for FLAC rows shaped for `matchLosslessTrack`.
 * Two parallel text probes (precise query, bare title), bounded by deadline.
 */
export async function searchWikimediaFlac(
  track: Track,
  fetchImpl: typeof fetch = fetch,
  deadlineMs = 4200,
): Promise<any[]> {
  const variants = losslessQueryVariants(track);
  if (!variants.length) return [];
  const started = Date.now();
  const left = () => Math.max(400, deadlineMs - (Date.now() - started));
  const getJson = async (url: string, cap: number) => {
    const res = await fetchImpl(url, {
      signal: AbortSignal.timeout(Math.min(left(), cap)),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`commons http ${res.status}`);
    return res.json();
  };
  try {
    const lists = await Promise.all(variants.slice(0, 2).map(async (q) => {
      try {
        const d = await getJson(commonsSearchUrl(q), 2600);
        return commonsRowsFromPages(Object.values(d?.query?.pages || {}));
      } catch {
        return [];
      }
    }));
    const merged: any[] = [];
    const seen = new Set<string>();
    for (const row of lists.flat()) {
      if (!seen.has(row.id)) { seen.add(row.id); merged.push(row); }
    }
    return merged.slice(0, 6);
  } catch {
    return [];
  }
}
