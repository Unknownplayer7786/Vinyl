import { describe, it, expect } from 'vitest';
import { buildTasteProfile, scoreTrackForTaste } from '../src/lib/taste';
import { equalPowerCurve } from '../src/lib/fadeCurve';
import { sequenceForFlow, buildFlowContext, canonArtist } from '../src/lib/flow';
import type { Track, HistoryEntry } from '../src/lib/types';

const mk = (id: string, artist: string, title = id, extra: Partial<Track> = {}): Track => ({
  id, title, artist, duration: 200, source: 'youtube', videoId: id, ...extra,
});

const SETTINGS = { tasteHalfLifeDays: 21, discoveryIntensity: 0.5, personalization: true };

function input(history: HistoryEntry[], tracks: Track[]) {
  const map: Record<string, Track> = {};
  for (const t of tracks) map[t.id] = t;
  return {
    tracks: map,
    history,
    liked: [] as string[],
    stats: {},
    searchHistory: [] as string[],
    settings: SETTINGS,
  };
}

describe('taste model — Spotify fast/slow interest blend', () => {
  const now = 1_700_000_000_000;
  const fresh = mk('fresh', 'Fresh Artist', 'Fresh Song');
  const stale = mk('stale', 'Old Artist', 'Old Song');
  const both = [fresh, stale];

  it('a listen from today beats the same listen from six months ago', () => {
    const profile = buildTasteProfile(
      input(
        [
          { trackId: 'fresh', at: now - 3_600_000, seconds: 180, duration: 200, completed: 1 },
          { trackId: 'stale', at: now - 180 * 86_400_000, seconds: 180, duration: 200, completed: 1 },
        ],
        both,
      ),
      now,
    );
    const freshScore = scoreTrackForTaste(fresh, profile, { discovery: 0.5 });
    const staleScore = scoreTrackForTaste(stale, profile, { discovery: 0.5 });
    expect(freshScore).toBeGreaterThan(staleScore);
  });

  it('decay is strictly monotonic in age (no blend inversions)', () => {
    const ages = [0, 1, 7, 30, 90, 180, 400].map((d) => d * 86_400_000);
    const history = ages.map((age, i) => ({
      trackId: `t${i}`,
      at: now - age,
      seconds: 180,
      duration: 200,
      completed: 1,
    }));
    const tracks = ages.map((_, i) => mk(`t${i}`, `Artist ${i}`));
    const profile = buildTasteProfile(input(history, tracks), now);
    // Same evidence, strictly older → strictly weaker artist score.
    for (let i = 1; i < tracks.length; i++) {
      const prev = profile.artistIndex[tracks[i - 1].artist.toLowerCase()];
      const cur = profile.artistIndex[tracks[i].artist.toLowerCase()];
      expect(prev, `artist ${i - 1}`).toBeDefined();
      expect(cur, `artist ${i}`).toBeDefined();
      expect(prev!.score).toBeGreaterThan(cur!.score);
    }
  });
});

describe('mixing — equal-power fade curves', () => {
  it('fade-in starts at 0, ends at 1; fade-out mirrors it', () => {
    const up = equalPowerCurve(true, 25);
    const down = equalPowerCurve(false, 25);
    expect(up[0]).toBeCloseTo(0, 5);
    expect(up[24]).toBeCloseTo(1, 5);
    expect(down[0]).toBeCloseTo(1, 5);
    expect(down[24]).toBeCloseTo(0, 5);
  });

  it('holds constant POWER at every sample (no −3 dB mid-fade dip)', () => {
    const up = equalPowerCurve(true, 64);
    const down = equalPowerCurve(false, 64);
    for (let i = 0; i < 64; i++) {
      expect(up[i] * up[i] + down[i] * down[i]).toBeCloseTo(1, 4);
    }
  });

  it('scale lets a fade-out start from the current gain', () => {
    const scaled = equalPowerCurve(false, 9, 0.5);
    expect(scaled[0]).toBeCloseTo(0.5, 5);
    expect(scaled[8]).toBeCloseTo(0, 5);
  });
});

describe('mix sequencing — algotorial "order that flows"', () => {
  const pool = [
    mk('a', 'Alpha Band', 'Morning light'),
    mk('b', 'Beta Crew', 'Evening drive'),
    mk('c', 'Alpha Band', 'Night shift'), // same artist as a
    mk('d', 'Gamma', 'Quiet rain'),
    mk('e', 'Delta', 'Deep focus'),
  ];

  const ctx = (history: HistoryEntry[] = []) =>
    buildFlowContext({ history }, () => 0);

  it('never emits back-to-back same-artist tracks when avoidable', () => {
    const out = sequenceForFlow(pool, ctx());
    expect(out.length).toBe(pool.length);
    const ids = out.map((t) => t.id).sort();
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'e']);
    const artists = out.map(canonArtist);
    for (let i = 1; i < artists.length; i++) {
      expect(artists[i], `position ${i}`).not.toBe(artists[i - 1]);
    }
  });

  it('is deterministic and preserves membership exactly', () => {
    const one = sequenceForFlow(pool, ctx()).map((t) => t.id);
    const two = sequenceForFlow(pool, ctx()).map((t) => t.id);
    expect(one).toEqual(two);
    expect([...one].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('opens with the taste-strongest track (the hook)', () => {
    const taste = (t: Track) => (t.id === 'd' ? 1 : 0.1);
    const out = sequenceForFlow(pool, buildFlowContext({ history: [] }, taste));
    expect(out[0].id).toBe('d');
  });

  it('short pools pass through untouched', () => {
    expect(sequenceForFlow(pool.slice(0, 2), ctx()).map((t) => t.id)).toEqual(['a', 'b']);
  });
});
