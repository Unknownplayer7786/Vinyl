import { useEffect, useSyncExternalStore } from 'react';
import type { Track } from './types';
import { buildFlowContext, sequenceForFlow, type FlowContext } from './flow';
import { library, type LibraryState } from '../state/library';
import { player } from '../player/controller';
import { toast } from '../state/toast';
import { search, trending, relatedTracks, musicCharts } from './api';
import { audiusSearch, audiusTrending, jamendoTrending } from './openmusic';
import { splitArtistCredits } from './saavn';
import { loadJSON, saveJSON } from './storage';
import { uid, clamp } from './format';
import {
  buildTasteProfile, rankTracks, tasteMatch, trackGenres, GENRE_BY_ID, SLOT_LABEL, normalizeText,
  cleanArtistName, scoreTrackForTaste,
  tasteSignature, hasTasteSignal,
  type TasteProfile, type ScoreOpts, type DaySlot,
} from './taste';
import { mapLimit } from './syncUtils';

export type SuggestionKind = 'daily' | 'genre' | 'discover' | 'slot' | 'rediscover' | 'starter' | 'fresh';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  title: string;
  description: string;
  trackIds: string[];
  match: number;
  hue: number;
  cover: string;
  collage?: string[];
  artistCount?: number;
  createdAt: number;
  remote: boolean;
  seedArtist?: string;
  seedGenre?: string;
  seedSlot?: DaySlot;
}

export interface SuggestionState {
  suggestions: Suggestion[];
  loading: boolean;
  enriching: boolean;
  generatedAt: number;
  disabled: boolean;
}

/** Curated multi-artist sonic peers per genre so mixes span diverse artists like Spotify Daily Mixes. */
const SONIC_PEERS: Record<string, string[]> = {
  pop: ['Dua Lipa', 'The Weeknd', 'Billie Eilish', 'Sabrina Carpenter', 'Taylor Swift', 'Charli xcx'],
  rock: ['Arctic Monkeys', 'The Strokes', 'Foo Fighters', 'Queen', 'Nirvana', 'Radiohead'],
  indie: ['Tame Impala', 'Beach House', 'Cigarettes After Sex', 'MGMT', 'Mac DeMarco', 'Phoebe Bridgers'],
  hiphop: ['Kendrick Lamar', 'Travis Scott', 'Metro Boomin', 'J. Cole', 'Drake', 'Tyler, The Creator'],
  rnb: ['SZA', 'Frank Ocean', 'Daniel Caesar', 'Brent Faiyaz', 'Steve Lacy', 'Kali Uchis'],
  electronic: ['Daft Punk', 'Disclosure', 'Fred again..', 'Justice', 'RÜFÜS DU SOL', 'ODESZA'],
  dnb: ['Sub Focus', 'Wilkinson', 'Pendulum', 'Chase & Status', 'Netsky'],
  dubstep: ['Skrillex', 'Zeds Dead', 'Subtronics', 'Virtual Riot'],
  lofi: ['Nujabes', 'Jinsang', 'Idealism', 'Kupla', 'potsu'],
  chill: ['Bonobo', 'Tycho', 'Khruangbin', 'FKJ', 'Tom Misch'],
  ambient: ['Brian Eno', 'Nils Frahm', 'Ólafur Arnalds', 'Hammock'],
  jazz: ['Miles Davis', 'Kamasi Washington', 'Norah Jones', 'Robert Glasper', 'Chet Baker'],
  classical: ['Ludovico Einaudi', 'Max Richter', 'Hans Zimmer', 'Joe Hisaishi'],
  latin: ['Bad Bunny', 'Rauw Alejandro', 'Karol G', 'Feid', 'Rosalía'],
  afrobeats: ['Burna Boy', 'Wizkid', 'Tems', 'Rema', 'Ayra Starr'],
  kpop: ['NewJeans', 'LE SSERAFIM', 'BTS', 'BLACKPINK', 'aespa'],
  jpop: ['YOASOBI', 'Fujii Kaze', 'Kenshi Yonezu', 'Ado', 'Official HIGE DANdism'],
  indian: ['Arijit Singh', 'Pritam', 'AR Rahman', 'Diljit Dosanjh', 'Shreya Ghoshal', 'Anuv Jain'],
  synthwave: ['The Midnight', 'Kavinsky', 'FM-84', 'Gunship', 'Timecop1983'],
  funk: ['Parcels', 'Anderson .Paak', 'Bruno Mars', 'Jungle', 'Jamiroquai'],
};

let state: SuggestionState = { suggestions: [], loading: false, enriching: false, generatedAt: 0, disabled: false };
const listeners = new Set<() => void>();
let ensuring: Promise<void> | null = null;

function set(patch: Partial<SuggestionState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
export function subscribeSuggestions(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }
export function getSuggestionState(): SuggestionState { return state; }

/**
 * Editorial procedural cover (item #13).
 *
 * Text is NEVER baked into the artwork: the collage/caption used to fight the
 * card's own title, the "DAILY MIX" pill and the CSS kind badge, which is what
 * made the mix grid look cluttered. The badge, title and subtitle are rendered
 * in HTML on top of this cover instead.
 */
export function coverFor(hue: number, label: string, _subBadge = 'MIX'): string {
  const h2 = (hue + 48) % 360;
  const h3 = (hue + 310) % 360;
  const orbX = 60 + (Math.abs(hue * 7 + label.length * 13) % 26);
  const orbY = 40 + (Math.abs(hue * 11 + label.length * 5) % 30);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="hsl(${hue},78%,46%)"/>
        <stop offset="55%" stop-color="hsl(${h2},70%,26%)"/>
        <stop offset="100%" stop-color="#0d0b14"/>
      </linearGradient>
      <radialGradient id="orb" cx="78%" cy="24%" r="60%">
        <stop offset="0%" stop-color="hsl(${h3},88%,64%)" stop-opacity="0.65"/>
        <stop offset="100%" stop-color="hsl(${h3},88%,64%)" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#08070d" stop-opacity="0"/>
        <stop offset="100%" stop-color="#08070d" stop-opacity="0.72"/>
      </linearGradient>
    </defs>
    <rect width="320" height="320" fill="url(#bg)"/>
    <rect width="320" height="320" fill="url(#orb)"/>
    <circle cx="${orbX * 3.2}" cy="${orbY * 3.2}" r="118" fill="rgba(10,8,16,0.30)" stroke="rgba(255,255,255,0.20)" stroke-width="2"/>
    <circle cx="${orbX * 3.2}" cy="${orbY * 3.2}" r="86" fill="none" stroke="rgba(255,255,255,0.13)" stroke-width="1.8"/>
    <circle cx="${orbX * 3.2}" cy="${orbY * 3.2}" r="58" fill="none" stroke="rgba(255,255,255,0.10)" stroke-width="1.4"/>
    <circle cx="${orbX * 3.2}" cy="${orbY * 3.2}" r="34" fill="hsl(${hue},85%,62%)"/>
    <circle cx="${orbX * 3.2}" cy="${orbY * 3.2}" r="8" fill="#0d0b14"/>
    <g opacity="0.55" fill="hsl(${h3},90%,72%)">
      <rect x="26" y="252" width="${18 + (hue % 9) * 6}" height="8" rx="4"/>
      <rect x="26" y="268" width="${46 + (hue % 7) * 9}" height="8" rx="4"/>
      <rect x="26" y="284" width="${24 + (hue % 5) * 12}" height="8" rx="4"/>
    </g>
    <rect x="0" y="240" width="320" height="80" fill="url(#fade)"/>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

export function canonicalArtist(track: Track): string {
  const primary = splitArtistCredits(track.artist || '')[0];
  return primary || normalizeText(track.artist || '') || 'unknown';
}

function cleanArtistDisplay(raw: string): string {
  return (raw || '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .trim();
}

function buildCollage(tracks: Track[]): string[] {
  const seenArtists = new Set<string>();
  const seenUrls = new Set<string>();
  const art: string[] = [];
  for (const t of tracks) {
    if (!t.thumbnail) continue;
    const ak = canonicalArtist(t);
    if (seenArtists.has(ak) || seenUrls.has(t.thumbnail)) continue;
    seenArtists.add(ak);
    seenUrls.add(t.thumbnail);
    art.push(t.thumbnail);
    if (art.length === 4) return art;
  }
  for (const t of tracks) {
    if (!t.thumbnail || seenUrls.has(t.thumbnail)) continue;
    seenUrls.add(t.thumbnail);
    art.push(t.thumbnail);
    if (art.length === 4) break;
  }
  return art.length === 4 ? art : [];
}

function describeLineup(tracks: Track[], fallbackDesc: string): { desc: string; artistCount: number } {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const t of tracks) {
    const key = canonicalArtist(t);
    if (!key || key === 'unknown' || seen.has(key)) continue;
    seen.add(key);
    const label = cleanArtistDisplay(t.artist);
    if (label) names.push(label);
  }
  if (names.length < 2) return { desc: fallbackDesc, artistCount: Math.max(1, names.length) };
  const head = names.slice(0, 3).join(', ');
  const rem = names.length - 3;
  return {
    desc: rem > 0 ? `Featuring ${head} & ${rem} more artists` : `Featuring ${names.join(', ')}`,
    artistCount: names.length,
  };
}

/**
 * Spotify-style multi-artist diversification & interleaving:
 *  1. Caps tracks per artist (`maxPerArtist`) and per source playlist (`maxPerPlaylist`)
 *     so no single playlist or artist monopolizes a mix.
 *  2. Deprioritizes tracks already placed in sibling mixes (`usedAcrossMixes`).
 *  3. Interleaves tracks so the same artist never plays back-to-back when other
 *     artists are available.
 */
export function diversifyMixTracks(
  candidates: Track[],
  profile: TasteProfile,
  lib: LibraryState,
  opts: {
    limit?: number;
    maxPerArtist?: number;
    noveltyBias?: number;
    usedAcrossMixes?: Set<string>;
    playlistMembership?: Map<string, string>;
    /** Re-shuffle ties so a mix is not the same order on every rebuild. */
    shuffle?: boolean;
    /** Keep only these artists (personalised mixes must not drift). */
    onlyArtists?: Set<string>;
  } = {},
): Track[] {
  const limit = opts.limit ?? 24;
  const maxPerArtist = opts.maxPerArtist ?? 3;
  const scoped = opts.onlyArtists?.size
    ? candidates.filter((t) => opts.onlyArtists!.has(canonicalArtist(t)) || opts.onlyArtists!.has(normalizeText(t.artist)))
    : candidates;
  const clean = scoped.filter((t) => !(lib.settings.hideExplicit && t.explicit));
  const uniqueById = Array.from(new Map(clean.map((t) => [t.id, t])).values());
  if (uniqueById.length <= 3) return uniqueById;

  let ranked = rankTracks(uniqueById, profile, scoreOpts(lib, { noveltyBias: opts.noveltyBias }));
  if (opts.shuffle !== false && ranked.length > 3) {
    // Banded shuffle: keep taste quality, break the "always the same 20 songs
    // in the same order" problem. Songs in the same 10% score band interleave.
    const scored = uniqueById
      .map((t) => ({ t, s: scoreTrackForTaste(t, profile, scoreOpts(lib, { noveltyBias: opts.noveltyBias })) }))
      .sort((a, b) => b.s - a.s);
    const band = Math.max(0.5, Math.abs(scored[0]?.s - scored[scored.length - 1]?.s || 1) / 10);
    const out: Track[] = [];
    let i = 0;
    while (i < scored.length) {
      const group = [scored[i]];
      i += 1;
      while (i < scored.length && Math.abs(scored[i].s - group[0].s) <= band) { group.push(scored[i]); i += 1; }
      for (let k = group.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        [group[k], group[j]] = [group[j], group[k]];
      }
      out.push(...group.map((x) => x.t));
    }
    ranked = out;
  }

  // Determine how many distinct artists exist in the pool; only relax cap if pool is tiny
  const distinctArtists = new Set(ranked.map(canonicalArtist)).size;
  const effectiveArtistCap = distinctArtists >= 6 ? maxPerArtist : distinctArtists >= 3 ? Math.max(maxPerArtist, 4) : limit;

  // Map tracks to user playlist IDs so one saved playlist doesn't swallow the whole mix
  const plMap = opts.playlistMembership || buildPlaylistMembership(lib);
  const distinctSources = new Set(ranked.map((t) => plMap.get(t.id) || `remote:${canonicalArtist(t)}`)).size;
  const maxPerSource = distinctSources >= 4 ? Math.max(6, Math.ceil(limit * 0.45)) : limit;

  const freshPass: Track[] = [];
  const overflowPass: Track[] = [];
  const artistCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();

  // Put tracks not yet used in sibling mixes ahead of already-used ones (soft penalty)
  const ordered = opts.usedAcrossMixes?.size
    ? [
        ...ranked.filter((t) => !opts.usedAcrossMixes!.has(t.id)),
        ...ranked.filter((t) => opts.usedAcrossMixes!.has(t.id)),
      ]
    : ranked;

  for (const t of ordered) {
    const ak = canonicalArtist(t);
    const sk = plMap.get(t.id) || '';
    const ac = artistCounts.get(ak) || 0;
    const sc = sk ? (sourceCounts.get(sk) || 0) : 0;
    if (ac < effectiveArtistCap && (!sk || sc < maxPerSource)) {
      freshPass.push(t);
      artistCounts.set(ak, ac + 1);
      if (sk) sourceCounts.set(sk, sc + 1);
      if (freshPass.length >= limit) break;
    } else {
      overflowPass.push(t);
    }
  }

  // Only top up from overflow if we have fewer than 8 tracks total
  while (freshPass.length < Math.min(8, ordered.length) && overflowPass.length > 0) {
    freshPass.push(overflowPass.shift()!);
  }

  // Anti-clumping pass: prevent back-to-back tracks by the same artist.
  // Prefer picking from artists with more remaining tracks first so a single
  // artist's tracks never stranded together at the tail, followed by swap cleanup.
  const interleaved: Track[] = [];
  const remaining = [...freshPass];
  const remCounts = new Map<string, number>();
  for (const t of remaining) {
    const k = canonicalArtist(t);
    remCounts.set(k, (remCounts.get(k) || 0) + 1);
  }
  while (remaining.length > 0) {
    const prevArtist = interleaved.length ? canonicalArtist(interleaved[interleaved.length - 1]) : '';
    let bestIdx = -1;
    let bestRem = -1;
    for (let i = 0; i < remaining.length; i++) {
      const k = canonicalArtist(remaining[i]);
      if (k === prevArtist) continue;
      const rc = remCounts.get(k) || 0;
      if (rc > bestRem) { bestRem = rc; bestIdx = i; }
    }
    if (bestIdx < 0) bestIdx = 0;
    const picked = remaining.splice(bestIdx, 1)[0];
    const pk = canonicalArtist(picked);
    remCounts.set(pk, Math.max(0, (remCounts.get(pk) || 1) - 1));
    interleaved.push(picked);
  }

  for (let i = 1; i < interleaved.length; i++) {
    const curA = canonicalArtist(interleaved[i]);
    if (curA !== canonicalArtist(interleaved[i - 1])) continue;
    for (let j = 0; j < interleaved.length; j++) {
      if (j === i || j === i - 1) continue;
      const candA = canonicalArtist(interleaved[j]);
      if (candA === curA) continue;
      const prevI = canonicalArtist(interleaved[i - 1]);
      const nextI = i + 1 < interleaved.length ? canonicalArtist(interleaved[i + 1]) : '';
      const prevJ = j > 0 ? canonicalArtist(interleaved[j - 1]) : '';
      const nextJ = j + 1 < interleaved.length ? canonicalArtist(interleaved[j + 1]) : '';
      if (candA !== prevI && candA !== nextI && curA !== prevJ && curA !== nextJ) {
        const tmp = interleaved[i];
        interleaved[i] = interleaved[j];
        interleaved[j] = tmp;
        break;
      }
    }
  }
  // Spotify's algotorial step: selection is done — now ORDER it to flow.
  // The greedy path opens with the taste-strongest track and walks the
  // ensemble (content flow + learned transitions + taste), keeping the
  // anti-clump guarantee as a hard rule inside the walk.
  return sequenceForFlow(interleaved.slice(0, limit), mixFlowContext(lib, profile));
}

/** Flow context for sequencing a generated mix (taste from the given profile). */
function mixFlowContext(lib: LibraryState, profile: TasteProfile): FlowContext {
  const history = lib.history || [];
  const last = history.length ? history.reduce((a, b) => (b.at > a.at ? b : a)) : undefined;
  const previous = last ? lib.tracks[last.trackId] : undefined;
  const taste = (t: Track) => {
    const s = scoreTrackForTaste(t, profile, {
      hideExplicit: lib.settings.hideExplicit,
      discovery: lib.settings.discoveryIntensity,
      noveltyBias: 1,
    });
    return s <= 0 ? 0 : Math.min(1, s / 8);
  };
  return buildFlowContext({ history, stats: lib.stats }, taste, previous);
}

function buildPlaylistMembership(lib: LibraryState): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of lib.playlists) {
    for (const tid of p.trackIds) {
      if (!m.has(tid)) m.set(tid, p.id);
    }
  }
  return m;
}

function hueForTracks(tracks: Track[], fallback = 265): number {
  for (const t of tracks) {
    const g = trackGenres(t)[0];
    if (g) return GENRE_BY_ID.get(g.id)?.hue ?? fallback;
  }
  return fallback;
}

function scoreOpts(lib: LibraryState, extra: Partial<ScoreOpts> = {}): ScoreOpts {
  return {
    recentIds: new Set(lib.history.slice(0, 60).map((h) => h.trackId)),
    discovery: lib.settings.discoveryIntensity,
    hideExplicit: lib.settings.hideExplicit,
    knownArtists: new Set(Object.values(lib.tracks).map((t) => canonicalArtist(t))),
    ...extra,
  };
}

function makeSuggestion(
  id: string,
  kind: SuggestionKind,
  title: string,
  fallbackDesc: string,
  tracks: Track[],
  profile: TasteProfile,
  lib: LibraryState,
  hue?: number,
  seeds: Partial<Suggestion> = {},
  usedAcrossMixes?: Set<string>,
  playlistMembership?: Map<string, string>,
  scope?: { onlyArtists?: Set<string> },
): Suggestion | null {
  const maxPerArtist = kind === 'discover' || kind === 'fresh' || kind === 'starter' ? 2 : 3;
  const noveltyBias = kind === 'discover' || kind === 'fresh' ? 1.65 : kind === 'daily' ? 1.15 : 1.0;
  const diversified = diversifyMixTracks(tracks, profile, lib, {
    limit: 24,
    maxPerArtist,
    noveltyBias,
    usedAcrossMixes,
    playlistMembership,
    shuffle: true,
    onlyArtists: scope?.onlyArtists,
  });
  if (diversified.length < 3) return null;
  if (usedAcrossMixes) {
    for (const t of diversified.slice(0, 12)) usedAcrossMixes.add(t.id);
  }
  const h = hue ?? hueForTracks(diversified);
  const collage = buildCollage(diversified);
  const lineup = describeLineup(diversified, fallbackDesc);
  return {
    id,
    kind,
    title,
    description: lineup.artistCount >= 3 ? lineup.desc : fallbackDesc,
    trackIds: diversified.map((t) => t.id),
    match: tasteMatch(diversified, profile),
    hue: h,
    cover: collage[0] || coverFor(h, title),
    collage: collage.length === 4 ? collage : undefined,
    artistCount: lineup.artistCount,
    createdAt: Date.now(),
    remote: false,
    ...seeds,
  };
}

const SLOT_ENERGY: Record<DaySlot, number> = { morning: 0.55, afternoon: 0.65, evening: 0.45, night: 0.25 };
const SLOT_QUERY: Record<DaySlot, string> = {
  morning: 'morning indie acoustic pop',
  afternoon: 'upbeat groove indie electronic',
  evening: 'evening chill r&b soul',
  night: 'late night synth ambient lo-fi',
};

/** Artists the listener genuinely owns: enough signal to be "theirs". */
function ownedArtists(profile: TasteProfile, lib: LibraryState): Set<string> {
  const set = new Set<string>();
  const muted = new Set((lib.settings.tasteMutes || []).map((m) => m.toLowerCase()));
  for (const a of profile.artists) {
    if (muted.has(a.key)) continue;
    const plays = a.plays || 0;
    const likes = a.likes || 0;
    const skippedOut = a.skips > plays && a.skips >= 2;
    if (skippedOut) continue;
    if (plays >= 2 || likes >= 1 || a.score >= 0.32) set.add(a.key);
  }
  for (const f of lib.following || []) {
    const k = normalizeText(cleanArtistName(f.name)).toLowerCase();
    if (k && !muted.has(k)) set.add(k);
  }
  for (const id of lib.liked) {
    const t = lib.tracks[id];
    if (t) set.add(normalizeText(t.artist).toLowerCase());
  }
  return set;
}

/**
 * The artist universe a personalised mix is allowed to touch: the listener's own
 * artists plus genuinely kindred artists that share a genre with them. Random
 * library filler is never pulled in, and faded-out artists are excluded.
 */
function personalScope(profile: TasteProfile, lib: LibraryState, pool: Track[]): Set<string> {
  const owned = ownedArtists(profile, lib);
  const scope = new Set(owned);
  const ownedGenres = new Set<string>();
  for (const t of pool) {
    if (!owned.has(normalizeText(t.artist).toLowerCase())) continue;
    for (const g of trackGenres(t)) ownedGenres.add(g.id);
  }
  if (ownedGenres.size) {
    for (const t of pool) {
      const key = normalizeText(t.artist).toLowerCase();
      if (scope.has(key)) continue;
      if (trackGenres(t).some((g) => ownedGenres.has(g.id))) scope.add(key);
    }
  }
  const muted = new Set((lib.settings.tasteMutes || []).map((m) => m.toLowerCase()));
  for (const m of muted) scope.delete(m);
  // Thin rotation (new listener, small library): widen with the best-scoring
  // neighbours so a personal mix still has enough to play — never random filler.
  if (scope.size < 5 && pool.length) {
    const ranked = rankTracks(pool, profile, scoreOpts(lib));
    for (const t of ranked) {
      if (scope.size >= 6) break;
      const key = canonicalArtist(t);
      if (muted.has(key)) continue;
      scope.add(key);
    }
  }
  return scope;
}

/** Rotates the top artists by day so the shelf changes instead of freezing. */
function rotateAnchors<T>(list: T[], count: number): T[] {
  if (list.length <= count) return list;
  const day = Math.floor(Date.now() / 86_400_000);
  const offset = (day + Math.floor(Math.random() * Math.max(1, list.length - count + 1))) % list.length;
  const rotated = [...list.slice(offset), ...list.slice(0, offset)];
  return rotated.slice(0, count);
}

export function buildLocalSuggestions(profile: TasteProfile, lib: LibraryState): Suggestion[] {
  const out: Suggestion[] = [];
  const pool = Object.values(lib.tracks).filter((t) => !(lib.settings.hideExplicit && t.explicit));
  const recent = new Set(lib.history.slice(0, 60).map((h) => h.trackId));
  const usedAcrossMixes = new Set<string>();
  const plMembership = buildPlaylistMembership(lib);

  const ownedArtistKeys = ownedArtists(profile, lib);
  const mixScope = personalScope(profile, lib, pool);

  // 1. Time-of-day multi-artist mix
  const slot = profile.currentSlot;
  const target = SLOT_ENERGY[slot];
  const slotGenres = profile.genres
    .map((g) => ({ g, def: GENRE_BY_ID.get(g.key) }))
    .filter((x) => x.def && Math.abs(x.def.energy - target) < 0.4)
    .slice(0, 3)
    .map((x) => x.g.key);
  const slotTracks = pool.filter((t) => trackGenres(t).some((g) => slotGenres.includes(g.id)));
  const slotCandidatePool = slotTracks.length >= 8 ? [...slotTracks, ...pool.slice(0, 20)] : pool;
  const slotMix = makeSuggestion(
    `slot:${slot}`,
    'slot',
    `${SLOT_LABEL[slot]} ${target > 0.6 ? 'energy' : 'wind-down'}`,
    `Matched to your ${SLOT_LABEL[slot].toLowerCase()} listening across artists.`,
    slotCandidatePool,
    profile,
    lib,
    undefined,
    { seedSlot: slot },
    usedAcrossMixes,
    plMembership,
    { onlyArtists: mixScope },
  );
  if (slotMix) out.push(slotMix);

  // 2. Personalised Daily Mixes — strictly the artists this listener actually
  //    plays (faded-out artists are dropped), with a rotating anchor so the
  //    same three names do not own the shelf forever.
  const anchorOrder = rotateAnchors(profile.artists.filter((a) => ownedArtistKeys.has(a.key)), 3);
  for (let i = 0; i < Math.min(3, anchorOrder.length); i++) {
    const a = anchorOrder[i];
    const anchorTracks = pool.filter((t) => canonicalArtist(t) === normalizeText(a.label) || t.artist.toLowerCase() === a.key);
    const anchorGenres = new Set<string>();
    for (const t of anchorTracks) for (const g of trackGenres(t)) anchorGenres.add(g.id);
    // Peers stay inside the listener's own rotation (plus kindred artists that
    // share a genre with it), with the closest sounds first.
    const poolPeers = pool.filter((t) => {
      const ak = canonicalArtist(t);
      if (ak === normalizeText(a.label) || t.artist.toLowerCase() === a.key) return false;
      return mixScope.has(ak);
    });
    const peerTracks = anchorGenres.size
      ? [
          ...poolPeers.filter((t) => trackGenres(t).some((g) => anchorGenres.has(g.id))),
          ...poolPeers.filter((t) => !trackGenres(t).some((g) => anchorGenres.has(g.id))),
        ]
      : poolPeers;
    const blended = [...anchorTracks, ...peerTracks];
    const s = makeSuggestion(
      `daily:${a.key}`,
      'daily',
      `Daily Mix ${i + 1} · ${a.label}`,
      `${a.label} with the rest of your rotation.`,
      blended,
      profile,
      lib,
      undefined,
      { seedArtist: a.label },
      usedAcrossMixes,
      plMembership,
      { onlyArtists: mixScope },
    );
    if (s) out.push(s);
  }

  // 3. Genre currents (multi-artist genre blends)
  for (const g of profile.genres.slice(0, 2)) {
    const def = GENRE_BY_ID.get(g.key);
    const genreTracks = pool.filter((t) => trackGenres(t).some((x) => x.id === g.key));
    const s = makeSuggestion(
      `genre:${g.key}`,
      'genre',
      `${g.label} Mix`,
      `Essential & emerging ${g.label.toLowerCase()} across artists.`,
      genreTracks.length >= 6 ? genreTracks : [...genreTracks, ...pool],
      profile,
      lib,
      def?.hue,
      { seedGenre: g.key },
      usedAcrossMixes,
      plMembership,
    );
    if (s) out.push(s);
  }

  // 4. Back in rotation (favorites across different artists not heard recently)
  const favIds = Array.from(new Set([...lib.liked, ...profile.tracks.map((t) => t.key)]));
  const favs = favIds.map((id) => lib.tracks[id]).filter((t): t is Track => !!t && !recent.has(t.id));
  const redis = makeSuggestion(
    'rediscover',
    'rediscover',
    'On Repeat & Rewind',
    'Favorites from across your artists resurfaced for you.',
    favs,
    profile,
    lib,
    300,
    {},
    usedAcrossMixes,
    plMembership,
    { onlyArtists: mixScope },
  );
  if (redis) out.push(redis);

  // 5. Discover Weekly (high novelty, multi-artist)
  const discover = makeSuggestion(
    'discover',
    'discover',
    'Discover Weekly',
    'Fresh artists and deep cuts aligned with your taste DNA.',
    pool,
    profile,
    lib,
    190,
    {},
    usedAcrossMixes,
    plMembership,
  );
  if (discover) out.push(discover);

  // 6. Warm-up / Fresh Finds
  if (profile.confidence < 0.25 || out.length < 4) {
    const starter = makeSuggestion(
      'starter',
      'starter',
      'Starter Groove',
      'A multi-artist intro — play, like and skip to sharpen your taste.',
      pool,
      profile,
      lib,
      25,
      {},
      usedAcrossMixes,
      plMembership,
    );
    if (starter) out.push(starter);
    const fresh = makeSuggestion(
      'fresh',
      'fresh',
      'Fresh Finds & Indie Radar',
      'Trending songs and creator releases across genres.',
      pool,
      profile,
      lib,
      140,
      {},
      usedAcrossMixes,
      plMembership,
    );
    if (fresh) out.push(fresh);
  }

  while (out.length < 3) {
    const s = makeSuggestion(
      `starter:${out.length}`,
      'starter',
      `Mix ${out.length + 1}`,
      'A multi-artist starting point — your taste profile sharpens as you listen.',
      pool,
      profile,
      lib,
      200 + out.length * 40,
    );
    if (!s) break;
    out.push(s);
  }
  return out.slice(0, 8);
}

/**
 * Multi-artist, multi-source candidate fetcher (Spotify-style fan-out):
 * combines collaborative `relatedTracks` graphs, sonic peer artists from
 * different playlists/genres, and open Audius/Jamendo creator releases so
 * mixes NEVER collapse to a single playlist or single artist.
 */
async function candidatesFor(s: Suggestion, profile: TasteProfile, lib: LibraryState): Promise<Track[]> {
  const queries: string[] = [];
  const relatedSeeds: Track[] = [];
  const allLocal = Object.values(lib.tracks);
  const topGenreId = s.seedGenre || profile.genres[0]?.key || 'pop';
  const peers = SONIC_PEERS[topGenreId] || SONIC_PEERS.pop;

  // Pick a distinct peer artist that is NOT the seed artist
  const distinctPeers = peers.filter((p) => p.toLowerCase() !== (s.seedArtist || '').toLowerCase());
  const otherUserArtists = profile.artists
    .map((a) => a.label)
    .filter((name) => name.toLowerCase() !== (s.seedArtist || '').toLowerCase());

  switch (s.kind) {
    case 'daily': {
      if (s.seedArtist) {
        const seedTrack = allLocal.find((t) => t.videoId && t.artist.toLowerCase().includes(s.seedArtist!.toLowerCase()));
        if (seedTrack) relatedSeeds.push(seedTrack);
        queries.push(s.seedArtist);
      }
      if (otherUserArtists[0]) queries.push(otherUserArtists[0]);
      if (distinctPeers[0]) queries.push(distinctPeers[0]);
      if (distinctPeers[1]) queries.push(distinctPeers[1]);
      break;
    }
    case 'genre': {
      const gDef = GENRE_BY_ID.get(topGenreId);
      if (gDef) queries.push(gDef.query);
      for (const peer of distinctPeers.slice(0, 3)) queries.push(peer);
      break;
    }
    case 'slot': {
      queries.push(SLOT_QUERY[s.seedSlot || profile.currentSlot]);
      for (const peer of distinctPeers.slice(0, 2)) queries.push(peer);
      if (otherUserArtists[0]) queries.push(otherUserArtists[0]);
      break;
    }
    case 'rediscover': {
      for (const a of profile.artists.slice(0, 3)) queries.push(a.label);
      if (distinctPeers[0]) queries.push(distinctPeers[0]);
      break;
    }
    case 'discover': {
      // Seed related-streams graph from up to 2 favorite tracks by DIFFERENT artists
      const seenA = new Set<string>();
      for (const id of [...lib.liked, ...profile.tracks.map((t) => t.key)]) {
        const tr = lib.tracks[id];
        if (tr?.videoId && !seenA.has(canonicalArtist(tr))) {
          seenA.add(canonicalArtist(tr));
          relatedSeeds.push(tr);
          if (relatedSeeds.length >= 2) break;
        }
      }
      for (const peer of distinctPeers.slice(0, 3)) queries.push(peer);
      break;
    }
    case 'fresh':
    case 'starter': {
      for (const peer of distinctPeers.slice(0, 2)) queries.push(peer);
      queries.push(GENRE_BY_ID.get(topGenreId)?.query || 'popular songs');
      break;
    }
  }

  const jobs: Promise<Track[]>[] = [];
  for (const seed of relatedSeeds.slice(0, 2)) {
    jobs.push(relatedTracks(seed.videoId!, `${seed.artist} ${seed.title}`).catch(() => []));
  }
  for (const q of Array.from(new Set(queries)).slice(0, 4)) {
    jobs.push(search(q, 'songs').then((res) => res.map((r) => r.track!).filter(Boolean)).catch(() => []));
  }
  if (s.kind === 'fresh' || s.kind === 'starter') {
    jobs.push(trending().then((res) => res.map((r) => r.track!).filter(Boolean)).catch(() => []));
  }
  if (lib.settings.audiusEnabled && (s.kind === 'discover' || s.kind === 'fresh' || topGenreId === 'electronic' || topGenreId === 'lofi' || topGenreId === 'indie')) {
    jobs.push((s.kind === 'fresh' ? audiusTrending(8) : audiusSearch(GENRE_BY_ID.get(topGenreId)?.label || 'electronic', 8)).catch(() => []));
  }
  if (lib.settings.jamendoEnabled && s.kind === 'fresh') {
    jobs.push(jamendoTrending(6, lib.settings.jamendoClientId, lib.settings.lowDataMode).catch(() => []));
  }

  const results = await Promise.allSettled(jobs);
  const tracks: Track[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') tracks.push(...r.value);
  }
  return tracks;
}

async function enrichRemote(suggestions: Suggestion[], profile: TasteProfile, lib: LibraryState) {
  set({ enriching: true });
  const usedAcrossMixes = new Set<string>();
  const plMembership = buildPlaylistMembership(lib);

  await mapLimit(suggestions, 2, async (s) => {
    try {
      const remote = await candidatesFor(s, profile, lib);
      if (!remote.length) return;
      const existing = library.getTracks(s.trackIds);
      const snap = library.getSnapshot();
      // Blend remote multi-artist discoveries ahead of single-playlist repeats
      const maxPerArtist = s.kind === 'discover' || s.kind === 'fresh' ? 2 : 3;
      const noveltyBias = s.kind === 'discover' || s.kind === 'fresh' ? 1.85 : s.kind === 'daily' ? 1.25 : 1.1;
      const diversified = diversifyMixTracks([...remote, ...existing], profile, snap, {
        limit: 24,
        maxPerArtist,
        noveltyBias,
        usedAcrossMixes,
        playlistMembership: plMembership,
      });
      if (diversified.length < 3) return;
      for (const t of diversified.slice(0, 12)) usedAcrossMixes.add(t.id);
      library.addTracks(diversified);
      const collage = buildCollage(diversified);
      const lineup = describeLineup(diversified, s.description);
      const updated: Suggestion = {
        ...s,
        trackIds: diversified.map((t) => t.id),
        description: lineup.artistCount >= 3 ? lineup.desc : s.description,
        cover: collage[0] || s.cover,
        collage: collage.length === 4 ? collage : s.collage,
        artistCount: lineup.artistCount,
        remote: true,
        match: tasteMatch(diversified, profile),
      };
      set({ suggestions: state.suggestions.map((x) => (x.id === s.id ? updated : x)) });
    } catch { /* keep local */ }
  });
  set({ enriching: false });
  persistSuggestions();
}

let lastTasteSig = '';
let liveRecomputeTimer: any = null;
let liveWatcherBound = false;

function persistSuggestions(sig?: string) {
  const signature = sig ?? tasteSignature(library.getSnapshot());
  lastTasteSig = signature;
  saveJSON('suggestions', {
    version: 3,
    date: new Date().toDateString(),
    signature,
    generatedAt: state.generatedAt,
    items: state.suggestions,
  });
}

function bindLiveTasteWatcher() {
  if (liveWatcherBound) return;
  liveWatcherBound = true;
  let refreshTimer: any = null;

  const schedulePeriodicRefresh = () => {
    clearTimeout(refreshTimer);
    const s = library.getSnapshot().settings;
    if (!s.personalization) return;
    const ms = Math.max(1, s.mixRefreshMinutes || 1) * 60_000;
    refreshTimer = setTimeout(() => {
      if (hasTasteSignal(library.getSnapshot())) {
        void ensureSuggestions(true);
      }
      schedulePeriodicRefresh();
    }, ms);
  };

  schedulePeriodicRefresh();

  library.subscribe(() => {
    const snap = library.getSnapshot();
    if (!snap.settings.personalization) return;
    const sig = tasteSignature(snap);
    if (sig === lastTasteSig) return;
    clearTimeout(liveRecomputeTimer);
    liveRecomputeTimer = setTimeout(() => {
      if (tasteSignature(library.getSnapshot()) !== lastTasteSig) {
        void ensureSuggestions(true);
      }
    }, 1200);
  });
}

export async function ensureSuggestions(force = false): Promise<void> {
  bindLiveTasteWatcher();
  if (ensuring) return ensuring;
  const lib = library.getSnapshot();
  if (!lib.settings.personalization) {
    set({ disabled: true, suggestions: [], loading: false, enriching: false });
    return;
  }
  set({ disabled: false });
  const currentSig = tasteSignature(lib);
  const maxAgeMs = Math.max(1, lib.settings.mixRefreshMinutes || 1) * 60_000;
  const cached = loadJSON<{ version?: number; date: string; signature?: string; generatedAt: number; items: Suggestion[] }>('suggestions', { date: '', generatedAt: 0, items: [] });
  if (
    !force &&
    cached.version === 3 &&
    cached.signature === currentSig &&
    Date.now() - (cached.generatedAt || 0) < maxAgeMs &&
    cached.items?.length
  ) {
    const items = cached.items
      .map((s) => ({ ...s, trackIds: s.trackIds.filter((id) => lib.tracks[id]) }))
      .filter((s) => s.trackIds.length >= 3);
    if (items.length) {
      lastTasteSig = currentSig;
      set({ suggestions: items, generatedAt: cached.generatedAt || Date.now(), loading: false });
      return;
    }
  }

  ensuring = (async () => {
    set({ loading: true });
    if (Object.keys(library.getSnapshot().tracks).length < 10) {
      try {
        const charts = await musicCharts(library.getSnapshot().settings.country);
        if (charts.length) library.addTracks(charts);
      } catch { /* offline: fall through to whatever is local */ }
    }
    const snapNow = library.getSnapshot();
    const profile = buildTasteProfile(snapNow);
    const local = buildLocalSuggestions(profile, snapNow);
    set({ suggestions: local, generatedAt: Date.now(), loading: false });
    persistSuggestions(tasteSignature(snapNow));
    await enrichRemote(local, profile, snapNow);
  })();
  try { await ensuring; } finally { ensuring = null; }
}

export function refreshSuggestions() { return ensureSuggestions(true); }

export function useSuggestions(): SuggestionState {
  const s = useSyncExternalStore(subscribeSuggestions, getSuggestionState, getSuggestionState);
  useEffect(() => { ensureSuggestions(); }, []);
  return s;
}

export function saveSuggestion(s: Suggestion) {
  const tracks = library.getTracks(s.trackIds);
  const p = library.createPlaylist(s.title, s.description, tracks.map((t) => t.id));
  library.updatePlaylist(p.id, { cover: tracks[0]?.thumbnail || s.cover, tags: ['vinyl-suggestion', s.kind] });
  toast(`Saved “${s.title}” to your library`, 'success');
  return p;
}

async function lookupMusicBrainzGenreId(artist: string): Promise<string | null> {
  const clean = cleanArtistDisplay(artist).split(/,|&|\bfeat\.?\b/i)[0]?.trim();
  if (!clean) return null;
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 1800);
  try {
    const r = await fetch(
      `https://musicbrainz.org/ws/2/artist/?query=artist:${encodeURIComponent(clean)}&fmt=json&limit=1`,
      { signal: c.signal, headers: { Accept: 'application/json' } },
    );
    if (!r.ok) return null;
    const d = await r.json();
    const tags: { name?: string; count?: number }[] = d?.artists?.[0]?.tags || [];
    const sorted = tags.slice().sort((a, b) => (b.count || 0) - (a.count || 0));
    for (const tag of sorted) {
      const n = (tag.name || '').toLowerCase();
      for (const gKey of Object.keys(SONIC_PEERS)) {
        if (n.includes(gKey) || (gKey === 'hiphop' && /hip[\s-]?hop|rap/.test(n)) || (gKey === 'rnb' && /r&b|soul/.test(n))) {
          return gKey;
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function startSongRadio(track: Track) {
  const lib = library.getSnapshot();
  const profile = buildTasteProfile(lib);
  toast(`Building song radio · ${track.title}`, 'info');
  const candidates: Track[] = [];
  const genres = trackGenres(track);
  let primaryGenre = genres[0]?.id || '';
  if (!primaryGenre) {
    primaryGenre = (await lookupMusicBrainzGenreId(track.artist)) || 'pop';
  }
  const peerArtists = (SONIC_PEERS[primaryGenre] || SONIC_PEERS.pop)
    .filter((p) => p.toLowerCase() !== track.artist.toLowerCase())
    .slice(0, 2);
  try {
    const jobs: Promise<Track[]>[] = [
      relatedTracks(track.videoId || '', `${track.artist} ${track.title}`).catch(() => []),
      search(track.artist, 'songs').then((r) => r.map((x) => x.track!).filter(Boolean)).catch(() => []),
      ...peerArtists.map((pa) => search(pa, 'songs').then((r) => r.map((x) => x.track!).filter(Boolean)).catch(() => [])),
    ];
    const settled = await Promise.allSettled(jobs);
    for (const s of settled) if (s.status === 'fulfilled') candidates.push(...s.value);
  } catch { /* ignore */ }
  if (candidates.length < 6) {
    const gs = new Set(genres.map((g) => g.id));
    candidates.push(...Object.values(lib.tracks).filter((t) => t.id !== track.id && (t.artist === track.artist || trackGenres(t).some((g) => gs.has(g.id)))));
  }
  const pool = candidates.filter((t) => t.id !== track.id);
  const diversified = diversifyMixTracks(pool, profile, lib, { limit: 24, maxPerArtist: 3, noveltyBias: 1.25 });
  const queue = [track, ...diversified];
  library.addTracks(queue);
  await player.playTracks(queue);
  toast(`Song radio · ${queue.length} tracks`, 'success');
}

export function suggestionConfidenceLabel(profile: TasteProfile): string {
  if (profile.confidence < 0.15) return 'Warming up — play a few tracks to personalize';
  if (profile.confidence < 0.5) return 'Learning your taste';
  if (profile.confidence < 0.85) return 'Taste profile is solid';
  return 'Taste profile is dialed in';
}

export function clampMatch(n: number): number { return clamp(n, 0, 100); }
export function newSuggestionId(): string { return uid('sug:'); }
