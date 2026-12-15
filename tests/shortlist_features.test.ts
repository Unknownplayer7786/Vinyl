import { describe, it, expect } from 'vitest';
import { parseSearchOperators, hasOperators, matchesOperators, operatorChips } from '../src/lib/searchOperators';
import { evaluateSmart, summarizeRule, type SmartPlaylist } from '../src/lib/smart';
import { buildWrapped } from '../src/lib/wrapped';
import type { Track, HistoryEntry, PlayStat } from '../src/lib/types';

const t = (id: string, over: Partial<Track> = {}): Track =>
  ({ id, title: `T${id}`, artist: 'Aeris', album: 'Vault', duration: 180, ...over } as Track);

describe('search operators (competitor research: Spotify web player)', () => {
  it('parses artist: and album: quoted operators and strips them from the provider query', () => {
    const p = parseSearchOperators('artist:"the beatles" hey jude');
    expect(p.artist).toBe('the beatles');
    expect(p.providerQuery).toBe('hey jude');
    expect(hasOperators(p)).toBe(true);
  });

  it('parses an exact-phrase quoted query', () => {
    const p = parseSearchOperators('"stairway to heaven"');
    expect(p.exact).toBe('stairway to heaven');
    expect(p.providerQuery).toBe('stairway to heaven');
  });

  it('leaves a plain query untouched', () => {
    const p = parseSearchOperators('radiohead');
    expect(hasOperators(p)).toBe(false);
    expect(p.providerQuery).toBe('radiohead');
  });

  it('filters results by artist / album / exact phrase', () => {
    const ops = parseSearchOperators('artist:"aeris" album:"vault"');
    expect(matchesOperators(t('1'), ops)).toBe(true);
    expect(matchesOperators(t('2', { artist: 'Other' }), ops)).toBe(false);
    expect(matchesOperators(t('3', { album: 'Elsewhere' }), ops)).toBe(false);
  });

  it('builds human-readable chips', () => {
    const chips = operatorChips(parseSearchOperators('artist:"x" "y"'));
    expect(chips).toEqual(['artist "x"', 'exact "y"']);
  });
});

describe('smart playlists (competitor research: Navidrome / Octave / Echofy)', () => {
  const ctx = {
    tracks: {
      a: t('a', { artist: 'Nova', duration: 300 }),
      b: t('b', { artist: 'Kite', duration: 120 }),
      c: t('c', { artist: 'Nova' }),
    } as Record<string, Track>,
    stats: {
      a: { trackId: 'a', count: 9, seconds: 900, lastPlayed: Date.now() - 1 * 86400000, skips: 0 } as PlayStat,
      b: { trackId: 'b', count: 2, seconds: 200, lastPlayed: Date.now() - 40 * 86400000, skips: 5 } as PlayStat,
    } as Record<string, PlayStat>,
    liked: ['a', 'c'],
    history: [] as HistoryEntry[],
  };

  const sp = (rules: SmartPlaylist['rules'], over: Partial<SmartPlaylist> = {}): SmartPlaylist =>
    ({ id: 'x', name: 'X', rules, limit: 0, sort: 'title', createdAt: 0, ...over });

  it('ANDs rules over text and numeric fields', () => {
    const out = evaluateSmart(sp([
      { field: 'artist', op: 'contains', value: 'nova' },
      { field: 'liked', op: 'gte', value: '1' },
    ]), ctx);
    expect(out.map((x) => x.id).sort()).toEqual(['a', 'c']);
  });

  it('supports recency windows (played within N days)', () => {
    const out = evaluateSmart(sp([{ field: 'withinDays', op: 'gte', value: '7' }]), ctx);
    expect(out.map((x) => x.id)).toEqual(['a']);
  });

  it('supports skip thresholds and sorting by plays with a limit', () => {
    const out = evaluateSmart(sp(
      [{ field: 'skips', op: 'gte', value: '3' }],
      { sort: 'plays', limit: 10 },
    ), ctx);
    expect(out.map((x) => x.id)).toEqual(['b']);
  });

  it('ignores unfinished (empty-value) rules and summarizes them', () => {
    const out = evaluateSmart(sp([{ field: 'title', op: 'contains', value: '' }]), ctx);
    expect(out).toHaveLength(3);
    expect(summarizeRule({ field: 'plays', op: 'gte', value: '5' })).toBe('Play count ≥ 5');
  });
});

describe('monthly recap (competitor research: Apple Music Replay)', () => {
  const history: HistoryEntry[] = [
    { trackId: 'a', at: new Date(2026, 0, 5, 12).getTime(), seconds: 180 },   // Jan
    { trackId: 'a', at: new Date(2026, 0, 6, 12).getTime(), seconds: 180 },   // Jan
    { trackId: 'b', at: new Date(2026, 5, 5, 12).getTime(), seconds: 120 },   // Jun
  ];
  const tracks = { a: t('a'), b: t('b') } as Record<string, Track>;

  it('narrows the year window to a single month', () => {
    const jan = buildWrapped(history, tracks, 2026, 0);
    expect(jan.periodLabel).toBe('January 2026');
    expect(jan.plays).toBe(2);
    const jun = buildWrapped(history, tracks, 2026, 5);
    expect(jun.plays).toBe(1);
    const year = buildWrapped(history, tracks, 2026);
    expect(year.periodLabel).toBe('2026');
    expect(year.plays).toBe(3);
  });

  it('returns an empty period without throwing', () => {
    const dec = buildWrapped([], tracks, 2026, 11);
    expect(dec.isEmpty).toBe(true);
    expect(dec.periodLabel).toBe('December 2026');
  });
});
