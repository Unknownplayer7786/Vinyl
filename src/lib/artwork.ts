/**
 * Artwork storage off the JSON library (audit V-06).
 *
 * Embedded Base64 artwork was written straight into `track.thumbnail`, so the
 * whole picture rode inside every library JSON: every autosave, every cloud
 * push, every export — a 400 KB cover becomes ~530 KB of Base64 and a thousand
 * of them blow the localStorage quota long before the audio does (the audio
 * already lives in IndexedDB). It also meant the library could not be
 * inspected without decoding images.
 *
 * Now:
 *  - small inline art (≤ 16 KB) stays a data URL — cheaper than a blob round
 *    trip and harmless at that size;
 *  - anything bigger is written to IndexedDB as a Blob under `art:<trackId>`
 *    and the thumbnail becomes `idb:art:<trackId>`;
 *  - if IndexedDB is unavailable the ORIGINAL data URL is kept — falling back
 *    to a memory-only blob would trade a quota problem for silent data loss
 *    (V-05);
 *  - `migrateInlineArtwork()` rewrites oversized data URLs already in the
 *    library, once, on a healthy browser.
 *
 * Consumers never touch IndexedDB directly: `useArtworkSrc()` (React) and
 * `resolveArtworkSrc()` turn `idb:` references into object URLs, cached for
 * the session, with `null` meaning "gone — show the fallback".
 *
 * Cross-device note: a synced `idb:art:` reference is meaningless on another
 * device, exactly like the `idb:` audio URL local tracks already carry —
 * local files were never a cross-device payload.
 */

import { useEffect, useState } from 'react';
import { getFile, putFile, idbHealthy, storageEstimate } from './storage';

/** Data URLs at or below this size stay inline in the JSON. */
export const INLINE_ART_LIMIT = 16 * 1024;
export const ART_PREFIX = 'idb:art:';

export function isIdbArt(src: string | undefined | null): boolean {
  return !!src && src.startsWith(ART_PREFIX);
}

/** Pure rule, table-tested: does this data URL stay inline? */
export function shouldInlineArtwork(dataUrl: string): boolean {
  return dataUrl.length <= INLINE_ART_LIMIT;
}

/**
 * Runtime inline limit. WebKit (iOS Safari / every iOS browser) gives localStorage
 * roughly 5 MB per origin — far below what a real library needs — so once the
 * origin quota is small, ALL artwork goes to IndexedDB and the JSON library
 * keeps only metadata. Set by adaptInlineArtLimit() at boot.
 */
let inlineLimit = INLINE_ART_LIMIT;
export function setInlineArtLimit(bytes: number): void { inlineLimit = bytes; }
export function getInlineArtLimit(): number { return inlineLimit; }
export async function adaptInlineArtLimit(): Promise<number> {
  try {
    const { quota } = await storageEstimate();
    inlineLimit = quota > 0 && quota < 64 * 1024 * 1024 ? 0 : INLINE_ART_LIMIT;
  } catch { inlineLimit = INLINE_ART_LIMIT; }
  return inlineLimit;
}

/** session cache: idb: ref -> object URL (revoked only when the tab dies). */
const urlCache = new Map<string, string>();

/**
 * Store one data-URL artwork. Returns the thumbnail value to keep on the
 * track: `idb:art:<id>` when the bytes made it to IndexedDB, otherwise the
 * original data URL (never a memory-only copy).
 */
export async function storeArtwork(trackId: string, dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) return dataUrl;
  if (dataUrl.length <= inlineLimit) return dataUrl;
  if (!idbHealthy()) return dataUrl; // durable inline beats memory-only blob

  const comma = dataUrl.indexOf(',');
  if (comma < 0) return dataUrl;
  const header = dataUrl.slice(0, comma); // data:image/png;base64
  const mime = /^data:([^;,]+)/.exec(header)?.[1] || 'image/jpeg';
  const b64 = dataUrl.slice(comma + 1);
  let bytes: Uint8Array;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return dataUrl;
  }

  const artId = ART_PREFIX + trackId;
  try {
    // `bytes` was allocated above with an exact-size ArrayBuffer; the cast
    // satisfies TS 5.7's ArrayBufferLike-vs-ArrayBuffer BlobPart narrowing.
    await putFile(artId, new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
  } catch {
    return dataUrl;
  }
  // Trust but verify: putFile swallows failures into the memory map — if the
  // bytes are not actually readable back, keep the inline copy.
  const back = await getFile(artId);
  return back && back.size === bytes.length ? artId : dataUrl;
}

/**
 * Turn a thumbnail value into something an <img src> can use. Non-`idb:`
 * values pass through untouched; `idb:` values resolve to a cached object
 * URL, or `null` when the bytes are not in this browser.
 */
export async function resolveArtworkSrc(src: string | undefined | null): Promise<string | null> {
  if (!src) return null;
  if (!isIdbArt(src)) return src;
  const cached = urlCache.get(src);
  if (cached) return cached;
  const blob = await getFile(src.slice(ART_PREFIX.length));
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  urlCache.set(src, url);
  return url;
}

/**
 * React hook: the resolved src for a thumbnail. Inline/http values are
 * returned synchronously (no flash); `idb:` values arrive async and fall back
 * to `fallback` when the bytes are missing.
 */
export function useArtworkSrc(src: string | undefined | null, fallback = './vinyl.svg'): string {
  const [resolved, setResolved] = useState<string>(() => (src && !isIdbArt(src) ? src : fallback));
  useEffect(() => {
    if (!src) { setResolved(fallback); return; }
    if (!isIdbArt(src)) { setResolved(src); return; }
    const cached = urlCache.get(src);
    if (cached) { setResolved(cached); return; }
    let alive = true;
    resolveArtworkSrc(src).then((u) => {
      if (alive) setResolved(u || fallback);
    });
    return () => { alive = false; };
  }, [src, fallback]);
  return resolved;
}

/**
 * One-shot migration of oversized inline artwork already sitting in the
 * library (audit V-06 "migrate artwork to Blob/IDB references"). Returns the
 * number of tracks rewritten. Safe to call on every boot: after the first
 * successful pass there are no oversized data URLs left, and a browser with
 * broken IndexedDB keeps its inline art untouched.
 */
export async function migrateInlineArtwork(
  getTracks: () => Array<{ id: string; thumbnail?: string }>,
  rewrite: (id: string, thumbnail: string) => void,
): Promise<number> {
  if (!idbHealthy()) return 0;
  let migrated = 0;
  for (const t of getTracks()) {
    const th = t.thumbnail;
    if (!th || !th.startsWith('data:image/') || th.length <= inlineLimit) continue;
    const stored = await storeArtwork(t.id, th);
    if (stored !== th) {
      rewrite(t.id, stored);
      migrated++;
    }
  }
  return migrated;
}
