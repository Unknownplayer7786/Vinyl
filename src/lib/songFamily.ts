/* ------------------------------------------------------------------------- */
/* Song families — one composition, many recordings.                          */
/*                                                                            */
/* The bug this exists for: a "Smooth" mood queue opened with eleven different */
/* recordings of *Blinding Lights* (vocal, acoustic, karaoke, salsa, country, */
/* lullaby…), each by a different "artist", so id-dedupe and the per-artist   */
/* cap both sailed straight past them. Spotify never does this: covers,        */
/* karaoke, instrumentals and remixes of a song you are already hearing are   */
/* not continuation material, and at most ONE recording of a composition      */
/* lives in a queue at a time.                                                */
/*                                                                            */
/* Two questions, one module:                                                 */
/*   · songFamilyKey(t)  — is this THE SAME SONG as that one?                 */
/*   · isDerivative(t)   — is this recording a cover/karaoke/remix/instru-     */
/*                         mental of something, rather than a primary cut?    */
/* Pure functions, no network, deterministic — shared by the category queue,  */
/* the mood top-up, Smart Shuffle and the Flow continuation tail.             */
/* ------------------------------------------------------------------------- */
import type { Track } from './types';

/** Words that make a recording a derivative of another recording. Matched
 *  against the RAW title (before parenthetical stripping) and the artist. */
const TITLE_DERIVATIVE =
  /\b(remix|rmx|extended|acoustic|instrumental|karaoke|cover|covers|vocal|vocals|spanglish|salsa|nashville|lullab\w*|made popular|made famous|popularized|tribute|rework|bootleg|flip|edit)\b/;
const ARTIST_DERIVATIVE =
  /\b(karaoke|lullab\w*|covers?|instrumental|tribute|made popular|made famous|orchestra|philharmonic|symphony)\b/;

/** Bare marker words removed from the family key so "(Remix)" and the plain
 *  cut collapse into one family. Applied after parentheticals are gone. */
const BARE_MARKERS =
  /\b(remix|rmx|extended|acoustic|instrumental|karaoke|covers?|vocals?|rework|bootleg|flip)\b/g;

/** Strip feat./ft. credit clauses: "Song (feat. X)" → "Song"; also the bare
 *  "feat. X" form some sources emit without parens. */
function stripFeat(s: string): string {
  return s.replace(/\((?:feat|ft|featuring)\.[^)]*\)/gi, ' ').replace(/\b(?:feat|ft|featuring)\.\s+[^,([]+/gi, ' ');
}

/**
 * The canonical identity of the COMPOSITION: lowercase, parentheticals and
 * brackets removed (they carry the version tags), feat-cases stripped, bare
 * marker words dropped, punctuation collapsed. "Blinding Lights (vocal)" and
 * "Blinding Lights" → "blinding lights".
 */
export function canonSongTitle(title: string): string {
  let s = String(title || '').toLowerCase();
  s = stripFeat(s);
  s = s.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  s = s.replace(BARE_MARKERS, ' ');
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();
  // collapse whitespace
  return s.replace(/\s+/g, ' ');
}

/** Family key for queue-level dedupe: the canonical title alone. Two *different*
 *  songs that happen to share a title collapse together — rare, and far
 *  better than eleven "Blinding Lights" in one queue. */
export function songFamilyKey(t: Track): string {
  return canonSongTitle(t.title);
}

/** True when this recording is a cover / karaoke / instrumental / remix /
 *  alternate-language cut rather than the primary release. */
export function isDerivativeVersion(t: Track): boolean {
  const title = String(t.title || '').toLowerCase();
  const artist = String(t.artist || '').toLowerCase();
  if (ARTIST_DERIVATIVE.test(artist)) return true;
  return TITLE_DERIVATIVE.test(title);
}

/**
 * Family-cap a ranked list: ONE recording per composition — the first
 *  occurrence keeps its position, and a clean cut always replaces a
 *  derivative sibling. Derivatives are only kept when nothing else claims
 *  that family — a library of remixes still plays itself.
 */
export function familyCap(list: Track[]): Track[] {
  const chosen = new Map<string, Track>();
  const order: string[] = [];
  for (const t of list) {
    const key = songFamilyKey(t);
    if (!key) continue;
    const cur = chosen.get(key);
    if (!cur) {
      chosen.set(key, t);
      order.push(key);
    } else if (isDerivativeVersion(cur) && !isDerivativeVersion(t)) {
      chosen.set(key, t); // a clean cut always replaces a derivative
    }
  }
  return order.map((k) => chosen.get(k)!);
}
