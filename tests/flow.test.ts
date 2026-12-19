import { describe, it, expect } from 'vitest';
import {
  learnTransitions,
  sessionOf,
  isEarlySkip,
  genreSim,
  energyOf,
  moodSim,
  energyProx,
  cfScore,
  rerankBatch,
  SESSION_GAP_MS,
} from '../src/lib/flow';
import { moodContinuation } from '../src/lib/continueQueue';
import type { Track, HistoryEntry } from '../src/lib/types';

const mk = (id: string, artist: string, title = id, album = '', extra: Partial<Track> = {}): Track => ({
  id, title, artist, album, duration: 200, source: 'youtube', videoId: id, ...extra,
});

let at = 1_000_000;
function entry(trackId: string, opts: Partial<HistoryEntry> = {}): HistoryEntry {
  at += 60_000;
  return { trackId, at, seconds: 120, duration: 200, ...opts };
}
function resetClock() { at = 1_000_000; }

const SETTINGS = { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true };

describe('learnTransitions — item-item CF from this listener’s own sessions', () => {
  it('links consecutive plays inside a 20-minute session', () => {
    resetClock();
    const history = [entry('a'), entry('b'), entry('c')];
    const tr = learnTransitions(history);
    expect(tr.fwd.get('a')?.get('b')).toBe(1);
    expect(tr.fwd.get('b')?.get('c')).toBe(1);
    expect(tr.fwd.get('a')?.get('c')).toBeUndefined(); // only adjacent pairs
  });

  it('cuts the pair when the gap exceeds the session boundary', () => {
    const history: HistoryEntry[] = [
      { trackId: 'a', at: 1_000_000, seconds: 60, duration: 200 },
      { trackId: 'b', at: 1_000_000 + SESSION_GAP_MS + 1, seconds: 60, duration: 200 },
    ];
    const tr = learnTransitions(history);
    expect(tr.fwd.size).toBe(0);
  });

  it('poisons the transition when the target was an early skip', () => {
    resetClock();
    const history = [entry('a'), entry('b', { seconds: 8, skipped: true })];
    const tr = learnTransitions(history);
    expect(tr.fwd.get('a')?.get('b')).toBeCloseTo(0.1, 5);
    expect(tr.skipRate.get('b')).toBe(1);
  });

  it('isEarlySkip uses the duration-scaled 30s rule', () => {
    expect(isEarlySkip({ trackId: 'x', at: 1, seconds: 10, duration: 200, skipped: true })).toBe(true);
    expect(isEarlySkip({ trackId: 'x', at: 1, seconds: 150, duration: 200, skipped: true })).toBe(false);
    expect(isEarlySkip({ trackId: 'x', at: 1, seconds: 10, duration: 200 })).toBe(false);
  });
});

describe('sessionOf — trailing run with ≤20 min gaps (CoSeRNN rule)', () => {
  it('returns only the current session, oldest first', () => {
    resetClock();
    const old = [entry('a'), entry('b')];
    at += SESSION_GAP_MS + 60_000;
    const fresh = [entry('c'), entry('d')];
    const s = sessionOf([...fresh, ...old]); // order in storage irrelevant
    expect(s.map((e) => e.trackId)).toEqual(['c', 'd']);
  });

  it('empty history → empty session', () => {
    expect(sessionOf([])).toEqual([]);
  });
});

describe('content features', () => {
  it('genreSim is a cosine in [0,1] — identical genre hints ≈ 1', () => {
    const a = mk('1', 'A', 'Techno drive one');
    const b = mk('2', 'B', 'Techno drive two');
    const c = mk('3', 'C', 'Classical piano sonata');
    expect(genreSim(a, b)).toBeGreaterThan(0.9);
    expect(genreSim(a, c)).toBe(0);
    expect(genreSim(a, mk('4', 'D', 'zzz qqq'))).toBe(0);
  });

  it('energyOf reads the curated genre energy', () => {
    const e = energyOf(mk('1', 'A', 'Techno warehouse rave'));
    expect(e).not.toBeNull();
    expect(e!).toBeGreaterThan(0.7); // electronic = 0.85 band
    expect(energyOf(mk('2', 'B', 'zzz qqq'))).toBeNull();
  });

  it('energyProx is 1 for equal energy and 0 beyond a 0.4 gap', () => {
    const calm = mk('1', 'A', 'Sleep lullaby white noise');
    const hype = mk('2', 'B', 'Techno warehouse rave drum bass');
    expect(energyProx(calm, calm)).toBe(1);
    expect(energyProx(calm, hype)).toBe(0);
  });

  it('moodSim is Jaccard over the time-of-day buckets', () => {
    const a = mk('1', 'A', 'Morning coffee jazz');
    const b = mk('2', 'B', 'Jazz for the morning');
    const s = moodSim(a, b);
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThanOrEqual(1);
  });
});

describe('cfScore — log-scaled, skip-damped', () => {
  it('prefers the stronger learned habit and damps skipped targets', () => {
    const tr = learnTransitions([
      { trackId: 'a', at: 1, seconds: 100, duration: 200 },
      { trackId: 'b', at: 2, seconds: 100, duration: 200 },
      { trackId: 'a', at: 3 + SESSION_GAP_MS, seconds: 100, duration: 200 },
      { trackId: 'b', at: 4 + SESSION_GAP_MS, seconds: 100, duration: 200 },
      { trackId: 'a', at: 5 + 2 * SESSION_GAP_MS, seconds: 100, duration: 200 },
      { trackId: 'b', at: 6 + 2 * SESSION_GAP_MS, seconds: 100, duration: 200 },
      { trackId: 'a', at: 7 + 3 * SESSION_GAP_MS, seconds: 100, duration: 200 },
      { trackId: 'c', at: 8 + 3 * SESSION_GAP_MS, seconds: 5, duration: 200, skipped: true },
    ]);
    const clean = cfScore(tr, 'a', 'b');
    const poisoned = cfScore(tr, 'a', 'c');
    expect(clean).toBeGreaterThan(poisoned);
    expect(cfScore(tr, 'zz', 'b')).toBe(0); // no edge → 0
  });
});

describe('rerankBatch — the Spotify-style list rules', () => {
  const distinct = (ids: string[]) => ids.map((id, i) => ({ track: mk(id, `Artist ${i}`), score: 0.9 - i * 0.1 }));

  it('never stacks 3 of the same artist in a row', () => {
    const ranked = [
      { track: mk('1', 'Solo'), score: 0.9 },
      { track: mk('2', 'Solo'), score: 0.8 },
      { track: mk('3', 'Solo'), score: 0.7 },
      { track: mk('4', 'Other'), score: 0.6 },
      { track: mk('5', 'Third'), score: 0.5 },
    ];
    const out = rerankBatch({ ranked, limit: 4, seedArtists: [], recentIds: new Set() });
    expect(out.length).toBe(4);
    expect(out[0].artist).toBe('Solo');
    expect(out[1].artist).toBe('Solo');
    expect(out[2].artist).not.toBe('Solo'); // streak capped at 2
  });

  it('cooldown prefers never-recent tracks but still fills when all are recent', () => {
    const ranked = distinct(['a', 'b', 'c']);
    const fresh = rerankBatch({ ranked, limit: 3, seedArtists: [], recentIds: new Set(['c']) });
    expect(fresh.map((t) => t.id)).toEqual(['a', 'b', 'c']); // c last, not dropped
    const allRecent = rerankBatch({ ranked, limit: 3, seedArtists: [], recentIds: new Set(['a', 'b', 'c']) });
    expect(allRecent.length).toBe(3); // relaxation keeps the queue alive
    const noRecent = rerankBatch({ ranked, limit: 3, seedArtists: [], recentIds: new Set(['a']) });
    expect(noRecent[0].id).toBe('b'); // the recent one sinks
  });

  it('exploration slot: every 3rd pick rides the taste half', () => {
    const ranked = distinct(['a', 'b', 'c', 'd', 'e']);
    const taste = (t: Track) => (t.id === 'd' ? 1 : 0.1);
    const out = rerankBatch({ ranked, limit: 4, seedArtists: [], recentIds: new Set(), taste });
    expect(out.map((t) => t.id)).toEqual(['a', 'b', 'd', 'c']); // position 2 = wildcard
    const without = rerankBatch({ ranked, limit: 4, seedArtists: [], recentIds: new Set() });
    expect(without.map((t) => t.id)).toEqual(['a', 'b', 'c', 'd']); // control: score order
  });

  it('keeps the energy trajectory on near-ties', () => {
    const ranked = [
      { track: mk('mid', 'M', 'Indie morning haze'), score: 0.9 }, // energy ≈ 0.5 anchor
      { track: mk('lo', 'Q', 'Sleep lullaby white noise'), score: 0.5 }, // cliff down
      { track: mk('hi', 'P', 'Techno warehouse rave'), score: 0.5 }, // smooth step up
    ];
    const out = rerankBatch({ ranked, limit: 2, seedArtists: [], recentIds: new Set() });
    expect(out.map((t) => t.id)).toEqual(['mid', 'hi']);
  });
});

describe('moodContinuation — Flow Engine ensemble (with history)', () => {
  it('brings in a learned transition even without any base connection', () => {
    resetClock();
    const seed = mk('seed', 'Seed Artist', 'Techno quiet');
    const follower = mk('f1', 'Nobody', 'Qqq wobble turn'); // zero base/genre overlap
    const noise = mk('n1', 'Other', 'zzz qqq plain');
    const history = [entry('seed'), entry('f1')];
    const out = moodContinuation([seed], {
      tracks: [seed, follower, noise],
      exclude: new Set(),
      limit: 5,
      history,
      settings: SETTINGS,
      now: 2_000_000,
    });
    expect(out.map((t) => t.id)).toEqual(['f1']); // transition connects it; noise stays dropped
  });

  it('poisoned transitions rank below clean ones in-class', () => {
    const base = 1_000_000;
    const seed = mk('seed', 'Seed Artist', 'Techno quiet');
    const clean = mk('clean', 'C', 'Qqq wobble turn');
    const skipped = mk('skip', 'S', 'Qqq wobble turn too');
    // session 1: seed → early-skip (poisoned); session 2: seed → clean;
    // session 3: a fresh solo listen so the ACTIVE session contains neither
    // candidate (else the repeat cooldown would sink them both, which is
    // correct behaviour but not what this test is about).
    const history: HistoryEntry[] = [
      { trackId: 'seed', at: base, seconds: 120, duration: 200 },
      { trackId: 'skip', at: base + 60_000, seconds: 5, duration: 200, skipped: true },
      { trackId: 'seed', at: base + SESSION_GAP_MS + 120_000, seconds: 120, duration: 200 },
      { trackId: 'clean', at: base + SESSION_GAP_MS + 180_000, seconds: 120, duration: 200 },
      { trackId: 'seed', at: base + 2 * SESSION_GAP_MS + 240_000, seconds: 120, duration: 200 },
    ];
    const out = moodContinuation([seed], {
      tracks: [seed, clean, skipped],
      exclude: new Set(),
      limit: 5,
      history,
      settings: SETTINGS,
      now: 3_000_000,
    });
    const ids = out.map((t) => t.id);
    expect(ids.indexOf('clean')).toBeLessThan(ids.indexOf('skip'));
  });

  it('cools down tracks from the recent session when alternatives exist', () => {
    resetClock();
    const seed = mk('seed', 'Seed Artist', 'Techno quiet');
    const hot = mk('hot', 'Seed Artist', 'Techno loud'); // same artist + played just now
    const cool = mk('cool', 'Seed Artist', 'Techno deep');
    const history = [entry('hot'), entry('hot')];
    const out = moodContinuation([seed], {
      tracks: [seed, hot, cool],
      exclude: new Set(),
      limit: 2,
      history,
      settings: SETTINGS,
      now: 4_000_000,
    });
    expect(out.map((t) => t.id)).toEqual(['cool', 'hot']); // hot sinks, still fills
  });

  it('stays deterministic for the same history + fixed clock', () => {
    resetClock();
    const seed = mk('seed', 'Seed Artist', 'Techno quiet');
    const pool = [
      mk('a', 'A', 'Techno alpha'),
      mk('b', 'B', 'House beta'),
      mk('c', 'C', 'Techno gamma'),
      mk('d', 'D', 'Acid delta'),
    ];
    const history = [entry('a'), entry('b')];
    const opts = { tracks: pool, exclude: new Set<string>(), limit: 3, history, settings: SETTINGS, now: 5_000_000 };
    const one = moodContinuation([seed], opts);
    const two = moodContinuation([seed], { ...opts, tracks: [...pool].reverse() });
    expect(one.map((t) => t.id)).toEqual(two.map((t) => t.id));
    expect(one.length).toBe(3);
  });

  it('hard-gates explicit even when history loves the track', () => {
    resetClock();
    const seed = mk('seed', 'Seed Artist', 'Techno quiet');
    const loud = mk('loud', 'Seed Artist', 'Techno loud', '', { explicit: true });
    const clean = mk('clean', 'Seed Artist', 'Techno clean');
    const history = [entry('loud'), entry('loud'), entry('loud'), entry('loud')];
    const out = moodContinuation([seed], {
      tracks: [seed, loud, clean],
      exclude: new Set(),
      limit: 5,
      hideExplicit: true,
      history,
      settings: SETTINGS,
      now: 6_000_000,
    });
    expect(out.map((t) => t.id)).not.toContain('loud');
    expect(out.map((t) => t.id)).toContain('clean');
  });

  it('genre twins join the pool even with zero base connection (v1 dropped them)', () => {
    resetClock();
    const seed = mk('seed', 'Seed Artist', 'Techno quiet night');
    const twin = mk('twin', 'Stranger', 'Techno loud day'); // same genre hints, no shared artist/album/mood necessarily
    const out = moodContinuation([seed], { tracks: [seed, twin], exclude: new Set(), limit: 5 });
    expect(out.map((t) => t.id)).toEqual(['twin']);
  });
});
