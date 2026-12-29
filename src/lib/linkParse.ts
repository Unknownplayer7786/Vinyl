/**
 * Paste-a-link search (inspired by Mornye/SpotiFLAC's link ingestion):
 * a pasted streaming link resolves into something we can play or search for,
 * instead of being fed to the catalog as a literal query.
 *
 * Pure module — no network, no DOM. Unit-tested in tests/link_parse.test.ts.
 */

export type MusicLink =
  /** Direct YouTube video id — resolve metadata and play it. */
  | { type: 'youtube'; id: string; original: string }
  /** Page metadata (oEmbed) → derive a title → search our catalog. */
  | { type: 'oembed'; url: string; original: string }
  /** Already-readable words (slug) — search the catalog with them. */
  | { type: 'search'; q: string; original: string };

const YT_HOSTS = /(^|\.)((music|www|m)\.)?youtube\.com$|(^|\.)youtu\.be$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function ytIdFrom(href: string): string | null {
  try {
    const u = new URL(href);
    if (!YT_HOSTS.test(u.hostname)) return null;
    if (u.hostname.includes('youtu.be')) {
      const seg = u.pathname.split('/').filter(Boolean)[0] || '';
      return YT_ID.test(seg) ? seg : null;
    }
    const v = u.searchParams.get('v');
    if (v && YT_ID.test(v)) return v;
    const m = u.pathname.match(/\/(shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[2];
    return null;
  } catch {
    return null;
  }
}

/** URL path slug → searchable words: "blinding-lights-1" → "blinding lights 1". */
function slugToQuery(slug: string): string {
  return decodeURIComponent(slug)
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[-_+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Last path segment that reads like a title (JioSaavn is /song/<slug>/<id> —
 * the tail is an opaque id, the readable slug sits one slot earlier).
 */
function readableSlug(pathname: string): string {
  const segs = pathname.split('/').filter(Boolean);
  for (let i = segs.length - 1; i >= 0; i--) {
    const words = slugToQuery(segs[i]);
    if (!words) continue;
    if (words.includes(' ') || (segs[i].includes('-') && words.length >= 2)) return words;
  }
  return '';
}

/**
 * Returns null when the input is an ordinary query — the caller then runs the
 * normal catalog search untouched.
 */
export function parseMusicLink(raw: string): MusicLink | null {
  const q = (raw || '').trim();
  if (!q) return null;

  // Explicit id syntax (power-user + tests): yt:dQw4w9WgXcQ
  if (/^yt:[A-Za-z0-9_-]{11}$/.test(q)) {
    return { type: 'youtube', id: q.slice(3), original: q };
  }

  const looksUrl = /^https?:\/\//i.test(q) || /^www\./i.test(q);
  if (looksUrl) {
    const href = /^www\./i.test(q) ? `https://${q}` : q;
    const yt = ytIdFrom(href);
    if (yt) return { type: 'youtube', id: yt, original: q };
    let host = '';
    let pathname = '';
    try {
      const u = new URL(href);
      host = u.hostname.toLowerCase();
      pathname = u.pathname;
    } catch {
      return null;
    }
    // JioSaavn song pages carry a readable slug we can search for.
    if (/(^|\.)jiosaavn\.com$/.test(host)) {
      const words = readableSlug(pathname);
      if (words) return { type: 'search', q: words, original: q };
    }
    // Spotify: opaque ids in the path — page title via oEmbed instead.
    if (/(^|\.)spotify\.com$/.test(host)) {
      return { type: 'oembed', url: href, original: q };
    }
    // Apple Music / iTunes: readable "-joined" title slugs.
    if (/(^|\.)music\.apple\.com$/.test(host)) {
      const words = readableSlug(pathname);
      if (words) return { type: 'search', q: words, original: q };
    }
    // Unknown hosts are not mined: path segments there are usually opaque
    // ids, and searching them would return nonsense. Fall through to null so
    // the literal query path stays honest.
    return null;
  }

  // Bare video id — require a digit/separator so an ordinary 11-letter word
  // ("blindinglig") is never mistaken for an id.
  if (YT_ID.test(q) && /[\d_-]/.test(q)) {
    return { type: 'youtube', id: q, original: q };
  }
  return null;
}

/** oEmbed endpoint for hosts whose titles we borrow before searching. */
export function oEmbedUrlFor(href: string): string | null {
  try {
    const u = new URL(/^www\./i.test(href) ? `https://${href}` : href);
    if (/(^|\.)spotify\.com$/.test(u.hostname)) {
      return `https://open.spotify.com/oembed?url=${encodeURIComponent(u.toString())}`;
    }
  } catch { /* not a URL */ }
  return null;
}
