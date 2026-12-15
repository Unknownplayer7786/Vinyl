import type { Track } from './types';

/**
 * Search operators, ported from the Spotify web-player research notes:
 *
 *   artist:"the beatles"   → only tracks by that artist (substring)
 *   album:"abbey road"     → only tracks from that album (substring)
 *   "exact phrase"         → the phrase must appear in title or artist
 *
 * The provider only ever sees the cleaned query — operators filter the
 * results locally so they work across every source (catalog, saavn, …).
 */
export interface ParsedSearch {
  /** What we actually send to the provider. */
  providerQuery: string;
  artist?: string;
  album?: string;
  exact?: string;
}

export function parseSearchOperators(raw: string): ParsedSearch {
  const artist = /artist:"([^"]+)"/i.exec(raw)?.[1]?.trim();
  const album = /album:"([^"]+)"/i.exec(raw)?.[1]?.trim();
  let rest = raw
    .replace(/(artist|album):"[^"]*"/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let exact: string | undefined;
  const quoted = /"([^"]+)"/.exec(rest);
  if (quoted) {
    exact = quoted[1].trim();
    rest = rest.replace(/"[^"]+"/, ' ').replace(/\s+/g, ' ').trim();
  }
  const providerQuery = rest || exact || raw.trim();
  return { providerQuery, artist, album, exact };
}

export function hasOperators(p: ParsedSearch): boolean {
  return !!(p.artist || p.album || p.exact);
}

/** Local post-filter applied to every result that carries a track. */
export function matchesOperators(t: Track, p: ParsedSearch): boolean {
  const hay = (s: string | undefined) => (s || '').toLowerCase();
  if (p.artist) {
    const a = p.artist.toLowerCase();
    if (!hay(t.artist).includes(a)) return false;
  }
  if (p.album && !hay(t.album).includes(p.album)) return false;
  if (p.exact) {
    const e = p.exact.toLowerCase();
    if (!hay(t.title).includes(e) && !hay(t.artist).includes(e)) return false;
  }
  return true;
}

/** Human-readable chips for the hint row under the search box. */
export function operatorChips(p: ParsedSearch): string[] {
  const chips: string[] = [];
  if (p.artist) chips.push(`artist "${p.artist}"`);
  if (p.album) chips.push(`album "${p.album}"`);
  if (p.exact) chips.push(`exact "${p.exact}"`);
  return chips;
}
