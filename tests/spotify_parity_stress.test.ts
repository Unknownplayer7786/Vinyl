import { describe, it, expect } from 'vitest';
import { moodContinuation, type ContinuationOpts } from '../src/lib/continueQueue';
import {
  rerankBatch,
  sequenceForFlow,
  buildFlowContext,
  baseConnection,
  genreSim,
  moodSim,
  learnTransitions,
  canonArtist,
  SESSION_GAP_MS,
} from '../src/lib/flow';
import { smartShuffleWant, smartShufflePicks, SMART_SHUFFLE_MIN_TRACKS } from '../src/lib/smartShuffle';
import { buildCategoryQueue } from '../src/lib/categoryQueue';
import { resolveQueueInsert } from '../src/player/controller';
import { evaluateSmart, type SmartPlaylist, type SmartContext } from '../src/lib/smart';
import { diversifyMixTracks } from '../src/lib/recommend';
import { buildTasteProfile, scoreTrackForTaste } from '../src/lib/taste';
import { songFamilyKey, isDerivativeVersion } from '../src/lib/songFamily';
import type { Track, HistoryEntry, PlayStat, Settings } from '../src/lib/types';
import type { LibraryState } from '../src/state/library';

/**
 * Spotify-parity stress for the queue-continuation and playlist engines
 * (docs/ALGORITHM_FLOW.md, ALGORITHM_PLAYLISTS.md). Where the contract tests
 * check specific cases, this suite hammer-tests the same rules at scale with
 * seeded randomness — every run identical, every invariant re-derived from
 * the SPEC (not from the implementation) so drift in either direction fails.
 */

/* ----------------------------- seeded rng ----------------------------- */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(rng: () => number, arr: T[]): T => arr[Math.floor(rng() * arr.length) % arr.length];
const int = (rng: () => number, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));

/* --------------------------- fixture library -------------------------- */
const GENRE_WORDS: [string, string[]][] = [
  ['electronic', ['techno', 'house', 'edm', 'trance']],
  ['rock', ['rock', 'grunge', 'anthem']],
  ['jazz', ['jazz', 'bebop', 'swing']],
  ['hiphop', ['rap', 'trap', 'hip hop']],
  ['pop', ['pop', 'hits', 'charts']],
  ['lofi', ['lofi', 'chillhop', 'study']],
  ['classical', ['piano', 'orchestra', 'symphony']],
  ['chill', ['chill', 'relax', 'mellow']],
];

function makeLibrary(n: number, rng: () => number): Track[] {
  const out: Track[] = [];
  const artistsPerGenre = 4;
  for (let i = 0; i < n; i++) {
    const g = GENRE_WORDS[i % GENRE_WORDS.length];
    const artistIdx = Math.floor(i / GENRE_WORDS.length) % artistsPerGenre;
    const artist = `${g[1][artistIdx % g[1].length].replace(/\b\w/g, (c) => c.toUpperCase())} ${['Wave', 'Crew', 'Trio', 'Unit'][artistIdx]}`;
    const word = g[1][i % g[1].length];
    const album = i % 5 === 0 ? `Compilation ${i % 7}` : `LP ${Math.floor(i / 3)}`;
    out.push({
      id: `t${i}`,
      title: `${word} ${['Drift', 'Nights', 'Signal', 'Echo', 'Pulse'][i % 5]} ${i}`,
      artist,
      album,
      duration: 120 + (i % 180),
      source: 'youtube',
      videoId: `vid${i}`.padEnd(11, 'x'),
      explicit: rng() < 0.15,
    });
  }
  return out;
}

function makeHistory(lib: Track[], rng: () => number): HistoryEntry[] {
  const h: HistoryEntry[] = [];
  let at = 1_700_000_000_000;
  for (let session = 0; session < 3; session++) {
    if (session) at += SESSION_GAP_MS + int(rng, 60_000, 300_000); // >20 min → new session
    for (let k = 0; k < 20; k++) {
      const t = pick(rng, lib);
      at += int(rng, 30_000, 240_000);
      h.push({
        trackId: t.id,
        at,
        seconds: int(rng, 30, 220),
        duration: t.duration,
        completed: rng() < 0.7 ? 1 : 0.3,
        skipped: rng() < 0.2,
      });
    }
  }
  return h;
}

const SETTINGS: Pick<Settings, 'tasteHalfLifeDays' | 'discoveryIntensity' | 'personalization'> = {
  tasteHalfLifeDays: 21,
  discoveryIntensity: 0.5,
  personalization: true,
};

/* --------------------- independent spec mirror ------------------------ */
/** Bucket per ALGORITHM_FLOW: base≥6→3, ≥4→2, ≥1→1, connected→0.5, else drop. */
function specBucket(seeds: Track[], c: Track, history: HistoryEntry[]): number | null {
  let base = 0;
  for (const s of seeds) base = Math.max(base, baseConnection(s, c));
  if (base >= 6) return 3;
  if (base >= 4) return 2;
  if (base >= 1) return 1;
  const transitions = learnTransitions(history);
  for (const s of seeds) {
    if (baseConnection(s, c) > 0) return 0.5;
    if (0.55 * genreSim(s, c) + 0.25 * moodSim(s, c) > 0.05) return 0.5;
    const row = transitions.fwd.get(s.id);
    if (row && (row.get(c.id) || 0) > 0) return 0.5;
  }
  return null; // taste never connects
}

/* ============================ 1. queue protocol ======================= */
describe('queue protocol stress — prioritised / FIFO / append (Spotify add semantics)', () => {
  it('resolveQueueInsert matches the spec formula over 500 random states', () => {
    const rng = mulberry32(0x9a11);
    for (let i = 0; i < 500; i++) {
      const length = int(rng, 1, 60);
      const index = int(rng, 0, length - 1);
      const cursor = rng() < 0.3 ? null : int(rng, 0, length);
      const got = resolveQueueInsert(cursor, index, length);
      // Spec: no cursor (or cursor at/behind the current, or stale) → right
      // after current; otherwise the prioritised cursor wins.
      const want = cursor == null || cursor <= index || cursor > length ? index + 1 : cursor;
      expect(got, `cursor=${cursor} index=${index} len=${length}`).toBe(want);
      if (cursor != null && cursor > index && cursor <= length) {
        expect(got).toBe(cursor); // prioritised lands ahead of everything queued behind
      }
    }
  });

  it('stale cursors never resurrect old positions', () => {
    expect(resolveQueueInsert(9, 2, 5)).toBe(3); // cursor beyond length → after current
    expect(resolveQueueInsert(2, 2, 5)).toBe(3); // cursor == current → after current
    expect(resolveQueueInsert(1, 2, 5)).toBe(3); // cursor behind current → after current
    expect(resolveQueueInsert(4, 2, 5)).toBe(4); // cursor ahead → honoured
  });
});

/* ======================= 2. continuation ensemble ===================== */
describe('queue continuation stress — hierarchy, admission, streaks, exploration', () => {
  const rng = mulberry32(0x5f3a);
  const lib = makeLibrary(180, rng);
  const history = makeHistory(lib, rng);
  const liked = lib.filter((_, i) => i % 7 === 0).map((t) => t.id);
  const stats: Record<string, PlayStat> = {};
  for (const t of lib.slice(0, 40)) stats[t.id] = { trackId: t.id, count: 3, seconds: 400, lastPlayed: 1_700_000_000_000, skips: 1 };

  const baseOpts = (over: Partial<ContinuationOpts> = {}): ContinuationOpts => ({
    tracks: lib,
    exclude: new Set<string>(),
    limit: 12,
    hideExplicit: false,
    history,
    stats,
    liked,
    searchHistory: ['lofi beats'],
    following: [],
    playlists: [],
    settings: SETTINGS,
    now: 1_700_500_000_000,
    ...over,
  });

  it('300 random queries: invariants hold on every response', () => {
    let nonEmpty = 0;
    for (let i = 0; i < 300; i++) {
      const seeds = [pick(rng, lib)];
      if (rng() < 0.3) seeds.push(pick(rng, lib));
      const exclude = new Set<string>();
      for (let k = 0; k < int(rng, 0, 30); k++) exclude.add(pick(rng, lib).id);
      const limit = int(rng, 1, 24);
      const hideExplicit = rng() < 0.4;
      const opts = baseOpts({ exclude, limit, hideExplicit });
      const out = moodContinuation(seeds, opts);
      if (out.length) nonEmpty++;

      // limit + uniqueness + exclusions
      expect(out.length).toBeLessThanOrEqual(limit);
      const ids = out.map((t) => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(exclude.has(id)).toBe(false);
        expect(seeds.some((s) => s.id === id)).toBe(false);
      }
      if (hideExplicit) expect(out.some((t) => t.explicit)).toBe(false);

      // determinism — same input, same queue (stable hash ties)
      const again = moodContinuation(seeds, opts);
      expect(again.map((t) => t.id)).toEqual(ids);

      // admission gate (spec mirror): taste never connects
      for (const t of out) expect(specBucket(seeds, t, history), `${t.id} admitted without connection`).not.toBeNull();

      // class monotonicity at NON-exploration positions (p % 3 !== 2):
      // the chosen track must sit in the strongest remaining ELIGIBLE bucket —
      // ensemble/energy/cooldown may only reorder INSIDE a class, and a
      // streak-blocked artist is not a candidate while the streak is hot.
      // The mirror carries the songFamily gates too: seed-family siblings and
      // derivatives are not in the production pool (songFamily.ts), and a
      // family's non-representative clean member can be dropped only alongside
      // a sibling of the SAME bucket (max score ⇒ max bucket inside a family),
      // so the max-bucket assertion stays exact.
      const seedFamilies = new Set(seeds.map((t) => songFamilyKey(t)));
      const familyGated = lib
        .filter((t) => !exclude.has(t.id) && !seeds.some((s) => s.id === t.id) && !(hideExplicit && t.explicit))
        .filter((t) => !seedFamilies.has(songFamilyKey(t)));
      const cleanGated = familyGated.filter((t) => !isDerivativeVersion(t));
      const remaining = cleanGated.length ? cleanGated : familyGated;
      const chosenSoFar = new Set<string>();
      let prevArtist = canonArtist(seeds[seeds.length - 1]);
      let artistRun = 1; // rerank seeds the run from the last seed artist
      for (let p = 0; p < out.length; p++) {
        const pool = remaining.filter((t) => !chosenSoFar.has(t.id) && specBucket(seeds, t, history) !== null);
        if (!pool.length) break;
        const streakBlocked = artistRun >= 2;
        const eligible = streakBlocked ? pool.filter((t) => canonArtist(t) !== prevArtist) : pool;
        const scope = eligible.length ? eligible : pool; // fallback picks from the full ranked pool
        const maxBucket = Math.max(...scope.map((t) => specBucket(seeds, t, history)!));
        if (p % 3 !== 2) {
          const b = specBucket(seeds, out[p], history)!;
          expect(b, `pos ${p}: bucket ${b} < best eligible ${maxBucket}`).toBe(maxBucket);
        } else {
          // exploration slot may cross classes, but never below admission
          expect(specBucket(seeds, out[p], history)).not.toBeNull();
        }
        const ca = canonArtist(out[p]);
        if (ca === prevArtist) artistRun += 1; else { prevArtist = ca; artistRun = 1; }
        chosenSoFar.add(out[p].id);
      }

      // artist streak: never 3 in a row while ANY alternative candidate is
      // still ranked (seeds count from the last seed). When the ranked pool
      // is exhausted down to one artist the fallback legally plays it out —
      // same as Spotify's tail.
      const seq = [canonArtist(seeds[seeds.length - 1]), ...out.map((t) => canonArtist(t))];
      const rankedRemain = new Set(
        remaining
          .filter((t) => specBucket(seeds, t, history) !== null)
          .map((t) => t.id),
      );
      const pickedInOrder: string[] = [];
      for (let p = 1; p < seq.length; p++) {
        const runHot = seq[p - 1] === seq[p - 2];
        if (runHot) {
          const alternatives = [...rankedRemain].some((id) => canonArtist(lib.find((x) => x.id === id)!) !== seq[p - 1]);
          if (alternatives) {
            expect(seq[p] !== seq[p - 1], `3-run of ${seq[p]} at output ${p - 1} with alternatives available`).toBe(true);
          }
        }
        pickedInOrder.push(seq[p]);
        // keep rankedRemain in sync with what the queue actually consumed
        const consumed = out[p - 1];
        if (consumed) rankedRemain.delete(consumed.id);
      }
    }
    expect(nonEmpty).toBeGreaterThan(250); // the pool must actually produce continuations
  });

  it('taste ranks but never connects — a loved stranger stays out', () => {
    const seed = lib.find((t) => t.title.includes('techno'))!;
    const stranger = lib.find((t) => t.title.includes('jazz') && t.id !== seed.id)!;
    // rich history around the stranger, nothing shared with the seed
    const hist: HistoryEntry[] = [];
    let at = 1_700_000_000_000;
    for (let k = 0; k < 12; k++) {
      at += 120_000;
      hist.push({ trackId: stranger.id, at, seconds: 180, completed: 1 });
    }
    // sanity: the taste model scores the stranger positively
    const profile = buildTasteProfile(
      { tracks: Object.fromEntries(lib.map((t) => [t.id, t])), history: hist, liked: [stranger.id], stats: {}, searchHistory: [], settings: SETTINGS },
      1_700_500_000_000,
    );
    const taste = scoreTrackForTaste(stranger, profile, { recentIds: new Set([stranger.id]), hideExplicit: false, discovery: 0.5 });
    expect(taste).toBeGreaterThan(0);
    // …and the queue still refuses it: zero content/transition connection
    const out = moodContinuation([seed], baseOpts({ history: hist, limit: 40 }));
    expect(out.some((t) => t.id === stranger.id)).toBe(false);
    expect(specBucket([seed], stranger, history)).toBeNull();
  });

  it('same artist > same album > shared mood (connection ladder)', () => {
    const a1 = lib[0];
    const a2 = lib.find((t) => t.artist === a1.artist && t.id !== a1.id)!;
    const comp = lib.find((t) => t.album === a1.album && t.artist !== a1.artist)!;
    const sameGenre = lib.find(
      (t) => t.artist !== a1.artist && t.album !== a1.album && genreSim(a1, t) > 0.5,
    )!;
    const sArtist = baseConnection(a1, a2);
    const sAlbum = baseConnection(a1, comp);
    const sMood = baseConnection(a1, sameGenre);
    expect(sArtist).toBeGreaterThanOrEqual(6);
    expect(sAlbum).toBeGreaterThanOrEqual(4);
    expect(sMood).toBeGreaterThanOrEqual(1);
    expect(sArtist).toBeGreaterThan(sAlbum);
    expect(sAlbum).toBeGreaterThan(sMood);
  });
});

/* ========================== 3. re-rank rules ========================== */
describe('rerankBatch stress — streak cap, cooldown, exploration slot', () => {
  const rng = mulberry32(0x2b7c);
  const lib = makeLibrary(120, rng);

  it('never 3 same-artist in a row; exploration rides taste every 3rd pick', () => {
    for (let round = 0; round < 120; round++) {
      const ranked = lib
        .slice()
        .sort(() => rng() - 0.5)
        .map((t, i) => ({ track: t, score: i / 10 }));
      const limit = int(rng, 4, 20);
      const recentIds = new Set(lib.slice(0, 10).map((t) => t.id));
      const taste = (t: Track) => (t.id.charCodeAt(1) % 2 === 0 ? 0.8 : 0);
      const out = rerankBatch({ ranked, limit, seedArtists: [], recentIds, taste });
      expect(out.length).toBeLessThanOrEqual(limit);
      expect(new Set(out.map((t) => t.id)).size).toBe(out.length);

      const artists = out.map((t) => canonArtist(t));
      for (let p = 2; p < artists.length; p++) {
        // alternatives always exist in a 120-track pool → cap is strict
        expect(artists[p] === artists[p - 1] && artists[p - 1] === artists[p - 2]).toBe(false);
      }
      // determinism
      const again = rerankBatch({ ranked, limit, seedArtists: [], recentIds, taste });
      expect(again.map((t) => t.id)).toEqual(out.map((t) => t.id));
      // exploration positions (2, 5, …) pick taste-strong when any exists
      for (let p = 2; p < out.length; p += 3) {
        if (ranked.some((r) => taste(r.track) > 0)) {
          expect(taste(out[p]), `pos ${p} exploration pick has no taste`).toBeGreaterThan(0);
        }
      }
    }
  });
});

/* ======================== 4. sequenceForFlow ========================== */
describe('algotorial sequencing stress — permutation, hook, anti-clump', () => {
  const rng = mulberry32(0x77c0de);
  const lib = makeLibrary(160, rng);
  const history = makeHistory(lib, rng);
  const taste = (t: Track) => (Number(t.id.slice(1)) % 3 === 0 ? 0.9 : Number(t.id.slice(1)) % 3 === 1 ? 0.4 : 0);

  it('200 random pools: same tracks in, flowing order out, deterministic', () => {
    for (let round = 0; round < 200; round++) {
      const size = int(rng, 0, 60);
      const pool: Track[] = [];
      for (let k = 0; k < size; k++) pool.push(pick(rng, lib));
      // de-dupe like the caller does (mixes are unique sets)
      const uniq = Array.from(new Map(pool.map((t) => [t.id, t])).values());
      const ctx = buildFlowContext({ history }, taste, lib[0]);
      const out = sequenceForFlow(uniq, ctx);

      // permutation integrity — nothing lost, nothing duplicated
      expect(out.length).toBe(uniq.length);
      expect(new Set(out.map((t) => t.id)).size).toBe(out.length);
      expect(new Set(out.map((t) => t.id))).toEqual(new Set(uniq.map((t) => t.id)));

      // determinism
      expect(sequenceForFlow(uniq, ctx).map((t) => t.id)).toEqual(out.map((t) => t.id));

      if (out.length >= 6) {
        // hook: the taste-strongest track opens (ties → input order).
        // Tiny pools (n < 6) can force hook-vs-anti-clump trade-offs; the
        // hard anti-clump wins there by design.
        const maxTaste = Math.max(...uniq.map((t) => taste(t)));
        if (maxTaste > 0) expect(taste(out[0])).toBe(maxTaste);

        // anti-clump: no adjacent same-artist pair when alternating exists
        const counts = new Map<string, number>();
        for (const t of out) counts.set(canonArtist(t), (counts.get(canonArtist(t)) || 0) + 1);
        const cMax = Math.max(...counts.values());
        const n = out.length;
        const artists = out.map((t) => canonArtist(t));
        let adj = 0;
        for (let p = 1; p < n; p++) if (artists[p] === artists[p - 1]) adj++;
        if (cMax <= (n + 1) / 2) {
          expect(adj, `adjacent same-artist pairs: ${adj}`).toBe(0);
        } else {
          expect(adj).toBeLessThanOrEqual(2 * cMax - n - 1); // structural minimum
        }
      }
    }
  });
});

/* ========================= 5. smart shuffle =========================== */
describe('Smart Shuffle stress — Spotify 1-in-3 spec', () => {
  const rng = mulberry32(0x5a17);

  it('want(n) matches the spec exactly for n = 0..120', () => {
    for (let n = 0; n <= 120; n++) {
      const want = smartShuffleWant(n);
      if (n < SMART_SHUFFLE_MIN_TRACKS) expect(want, `n=${n}`).toBe(0);
      else expect(want, `n=${n}`).toBe(Math.min(12, Math.floor(n / 3)));
    }
    expect(smartShuffleWant(15)).toBe(0); // ≤15 stays pure
    expect(smartShuffleWant(16)).toBe(5); // activates at 16
    expect(smartShuffleWant(36)).toBe(12); // cap
    expect(smartShuffleWant(120)).toBe(12);
  });

  it('60 random playlists: membership, explicit gate, taste>0, artist diversity, determinism', () => {
    const lib = makeLibrary(200, rng);
    for (let round = 0; round < 60; round++) {
      const plSize = int(rng, 0, 80);
      const playlist: Track[] = [];
      for (let k = 0; k < plSize; k++) playlist.push(pick(rng, lib));
      const uniqPl = Array.from(new Map(playlist.map((t) => [t.id, t])).values());
      const taste = (t: Track) => (Number(t.id.slice(1)) % 4 === 0 ? 0 : 0.2 + (Number(t.id.slice(1)) % 7) / 10);
      const hideExplicit = rng() < 0.5;
      const want = smartShuffleWant(uniqPl.length);
      const picks = smartShufflePicks(uniqPl, lib, { taste, hideExplicit });

      expect(picks.length).toBeLessThanOrEqual(want);
      const plIds = new Set(uniqPl.map((t) => t.id));
      const seen = new Set<string>();
      const artistCount = new Map<string, number>();
      for (const p of picks) {
        expect(plIds.has(p.id), 'pick already in playlist').toBe(false);
        expect(seen.has(p.id), 'duplicate pick').toBe(false);
        seen.add(p.id);
        if (hideExplicit) expect(p.explicit).toBeFalsy();
        expect(taste(p), 'zero-signal pick').toBeGreaterThan(0);
        const a = canonArtist(p);
        artistCount.set(a, (artistCount.get(a) || 0) + 1);
        expect(artistCount.get(a)! , `artist run ${a}`).toBeLessThanOrEqual(2);
      }
      // determinism
      const again = smartShufflePicks(uniqPl, lib, { taste, hideExplicit });
      expect(again.map((t) => t.id)).toEqual(picks.map((t) => t.id));
      // want is a ceiling, eligible is the floor
      if (want > 0) {
        const eligible = lib.filter((t) => !plIds.has(t.id) && (!hideExplicit || !t.explicit) && taste(t) > 0).length;
        expect(picks.length).toBe(Math.min(want, eligible));
      }
    }
  });
});

/* ===================== 6. smart playlists (rules) ===================== */
describe('smart playlist rules stress — AND semantics over every op', () => {
  const rng = mulberry32(0x511);
  const lib = makeLibrary(90, rng);
  const tracks = Object.fromEntries(lib.map((t) => [t.id, t]));
  const history = makeHistory(lib, rng);
  const ctx: SmartContext = { tracks, stats: {}, liked: lib.slice(0, 10).map((t) => t.id), history, now: 1_700_500_000_000 };

  it('50 random rule sets behave as pure filters (subset + AND)', () => {
    for (let round = 0; round < 50; round++) {
      const nRules = int(rng, 1, 3);
      const rules = [];
      for (let k = 0; k < nRules; k++) {
        if (rng() < 0.4) {
          rules.push({ field: 'durationMin', op: pick(rng, ['gte', 'lte'] as const), value: String(int(rng, 2, 5)) });
        } else {
          rules.push({ field: pick(rng, ['artist', 'album', 'title'] as const), op: pick(rng, ['contains', 'notContains'] as const), value: pick(rng, ['a', 'e', 'o', 'techno', 'zz']) });
        }
      }
      const sp = { id: 'sp1', name: 'stress', color: '#fff', rules, matchAll: true } as unknown as SmartPlaylist;
      const out = evaluateSmart(sp, ctx);
      const ids = new Set(out.map((t) => t.id));
      expect(ids.size).toBe(out.length);
      for (const t of out) expect(tracks[t.id]).toBeDefined(); // subset of the library
      // determinism + order = library order
      expect(evaluateSmart(sp, ctx).map((t) => t.id)).toEqual(out.map((t) => t.id));
      // every rule really holds for every member (AND semantics)
      for (const t of out) {
        for (const r of sp.rules) {
          if (r.field === 'durationMin') {
            const mins = t.duration / 60;
            if (r.op === 'gte') expect(mins).toBeGreaterThanOrEqual(Number(r.value));
            else expect(mins).toBeLessThanOrEqual(Number(r.value));
          } else {
            const v = String((t as unknown as Record<string, unknown>)[r.field] ?? '').toLowerCase();
            const needle = String(r.value).toLowerCase();
            if (r.op === 'contains') expect(v.includes(needle)).toBe(true);
            else expect(v.includes(needle)).toBe(false);
          }
        }
      }
    }
  });
});

/* ==================== 7. mix / playlist builder ======================= */
describe('diversifyMixTracks stress — playlist builder limits', () => {
  const rng = mulberry32(0xd1e5);
  const lib = makeLibrary(160, rng);
  const history = makeHistory(lib, rng);
  const tracks = Object.fromEntries(lib.map((t) => [t.id, t]));
  const profile = buildTasteProfile(
    { tracks, history, liked: lib.slice(0, 12).map((t) => t.id), stats: {}, searchHistory: [], settings: SETTINGS },
    1_700_500_000_000,
  );
  const libState = {
    tracks,
    playlists: [],
    liked: [],
    history,
    stats: {},
    searchHistory: [],
    settings: { ...SETTINGS, hideExplicit: true, discoveryIntensity: 0.5 },
    following: [],
    drops: [],
    sync: {},
    tombstones: {},
    likedAt: {},
  } as unknown as LibraryState;

  it('40 mixes: unique, in-limit, explicit-gated, artist-capped, scoped', () => {
    for (let round = 0; round < 40; round++) {
      const size = int(rng, 40, 160);
      const candidates: Track[] = [];
      for (let k = 0; k < size; k++) candidates.push(pick(rng, lib));
      const uniqC = Array.from(new Map(candidates.map((t) => [t.id, t])).values());
      const limit = int(rng, 6, 24);
      const maxPerArtist = 3;
      const onlyArtists = rng() < 0.3 ? new Set([canonArtist(pick(rng, lib)), canonArtist(pick(rng, lib))]) : undefined;
      const out = diversifyMixTracks(uniqC, profile, libState, { limit, maxPerArtist, onlyArtists, shuffle: false });

      expect(out.length).toBeLessThanOrEqual(limit);
      const ids = out.map((t) => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      const cIds = new Set(uniqC.map((t) => t.id));
      for (const id of ids) expect(cIds.has(id), 'mix invented a track').toBe(true);
      expect(out.some((t) => t.explicit), 'explicit leaked into the mix').toBe(false);
      if (onlyArtists) for (const t of out) expect(onlyArtists.has(canonArtist(t))).toBe(true);

      // artist cap holds when the pool has enough distinct artists (spec:
      // cap relaxes only for tiny pools)
      const distinct = new Set(uniqC.map((t) => canonArtist(t))).size;
      if (distinct >= 6) {
        const counts = new Map<string, number>();
        for (const t of out) counts.set(canonArtist(t), (counts.get(canonArtist(t)) || 0) + 1);
        for (const [, c] of counts) expect(c).toBeLessThanOrEqual(Math.max(maxPerArtist, 4));
      }
    }
  });
});

/* ================ 8. song-family diversification (user report) ============ */
/* A real "Smooth" mood queue screenshot showed ONE composition filling the
   queue through fifteen recordings — vocal, extended remix, Bossa Nova,
   lullabies, Hans instrumental, Spanglish salsa, acoustic, karaoke, Nashville
   mix, "made popular by" instrumental — each by a DIFFERENT artist, so both
   the id-dedupe and the per-artist cap sailed past them. Spotify-grade
   behaviour: at most one recording per composition, no derivative cuts while
   a clean one exists, and never a sibling of a song already playing. */
describe('song-family stress — no version floods (the Blinding Lights report)', () => {
  const flood: [artist: string, title: string][] = [
    ['The Weeknd', 'Blinding Lights'],
    ['Alex Frew (Official Vocal Cover)', 'Blinding Lights (vocal)'],
    ['Weeknd Tribute', 'Blinding Lights'],
    ['The Weeknd x Arctic Monkeys', 'Blinding Lights'],
    ['DJ Raversday', 'Blinding Lights (Extended Raversday Remix)'],
    ['Kane & Lupo', 'Blinding Lights'],
    ['Bossa Nova Covers', 'Blinding Lights'],
    ['Retro Weeknd', 'Blinding Lights'],
    ['Wonderful Lullabies', 'Blinding Lights'],
    ['The Weeknd (Hans Zimmer)', 'Blinding Lights'],
    ['Mestizaje Band', 'Blinding Lights (Spanglish Salsa Version)'],
    ['Acoustic Covers', 'Blinding Lights (Acoustic)'],
    ['Party Tyme Karaoke', 'Blinding Lights (instrumental)'],
    ['Blinding Lights', 'Country Version (Nashville Mix)'],
    ['Party Tyme Karaoke', 'Blinding Lights (Made Popular By The Weeknd) [Instrumental Version]'],
  ];
  const mkv = (i: number, artist: string, title: string): Track => ({
    id: `f${i}`, artist, title, duration: 200_000, source: 'youtube',
    videoId: `vid${i}`.padEnd(11, 'x'), explicit: false,
  });

  it('mood tail: a variant-flooded pool yields at most one clean cut per composition', () => {
    const seed: Track = { id: 'seed', artist: 'The Weeknd', title: 'Starboy', duration: 200_000, source: 'youtube', videoId: 'starboyvid1', explicit: false };
    const tracks = [seed, ...flood.map(([a, t], i) => mkv(i, a, t)),
      ...['The Hills', 'Save Your Tears', 'Out of Time'].map((title, i) => mkv(100 + i, 'The Weeknd', title))];
    const out = moodContinuation([seed], {
      tracks, exclude: new Set([seed.id]), limit: 20, history: [], settings: SETTINGS, now: 1_700_500_000_000,
    });
    expect(out.length).toBeGreaterThan(0);
    const fams = out.map((t) => songFamilyKey(t));
    expect(new Set(fams).size).toBe(fams.length);              // one recording per composition
    expect(fams).not.toContain('starboy');                     // never the seed's own family
    for (const t of out) {
      if (songFamilyKey(t) === 'blinding lights') {
        expect(t.artist).toBe('The Weeknd');                   // the primary cut only
        expect(isDerivativeVersion(t)).toBe(false);
      } else {
        expect(isDerivativeVersion(t), t.title).toBe(false);   // no derivatives anywhere
      }
    }
  });

  it('category top-up: a search chart full of covers collapses to one cut per song', async () => {
    const chip = { id: 'pop', label: 'Pop', seeds: ['pop hits'] } as never;
    const profile = buildTasteProfile(
      { tracks: {}, history: [], liked: [], stats: {}, searchHistory: [], settings: SETTINGS },
      1_700_500_000_000,
    );
    // The network "returns" the cover flood for every seed query.
    const searchFn = async () => flood.map(([a, t], i) => mkv(i, a, t));
    const built = await buildCategoryQueue({
      chip, pool: [], profile, searchFn, target: 15,
    });
    const fams = built.tracks.map((t) => songFamilyKey(t));
    expect(new Set(fams).size).toBe(fams.length); // one recording per composition
    expect(fams.filter((f) => f === 'blinding lights').length).toBeLessThanOrEqual(1);
    for (const t of built.tracks) {
      if (songFamilyKey(t) === 'blinding lights') {
        expect(t.artist).toBe('The Weeknd');
      }
    }
  });
});
