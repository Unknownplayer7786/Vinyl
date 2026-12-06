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
 * Uses the open BitChord / EchoMusic Monochrome Lossless gateway (`/c`), which
 * sends `Access-Control-Allow-Origin: *` for browser search/stream resolution
 * and resolves direct unencrypted FLAC streams (`tracks.monochrome.st`, etc.).
 * Users can also add self-hosted `lossless-extension` / `flac-relay` URLs or
 * direct Monochrome servers in Settings -> Network & sources.
 */
export const DEFAULT_LOSSLESS_INSTANCES = [
  'https://bitchord-lossless-extension.vercel.app',
  'https://bitchord-lossless-extension.vercel.app/c',
];

export interface LosslessCandidateMatch {
  id: string;
  title: string;
  artist: string;
  duration: number;
  score: number;
  directUrl?: string;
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
    if (!best || score > best.score) {
      best = {
        id,
        title: rawTitle,
        artist: gotArtists.join(', '),
        duration: rawDur,
        score,
        directUrl,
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
  } catch { /* ignore */ }
  return false;
}
