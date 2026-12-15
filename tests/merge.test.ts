import { describe, it, expect } from 'vitest';
import { mergeBackup, mergeTombstones } from '../src/lib/merge';
import { utf8ToBase64, base64ToUtf8 } from '../src/lib/cloud';
import type { BackupData } from '../src/lib/types';

const NOW = 1_700_000_000_000;

function backup(over: Partial<BackupData> = {}): BackupData {
  return {
    app: 'vinyl', version: 1, exportedAt: NOW,
    settings: {} as any, tracks: [], playlists: [], liked: [], history: [], stats: [], searchHistory: [],
    ...over,
  };
}
const track = (id: string, addedAt = NOW) => ({ id, title: id, artist: 'A', duration: 100, source: 'youtube' as const, addedAt });
const pl = (id: string, updatedAt = NOW, trackIds: string[] = []) => ({ id, name: id, trackIds, createdAt: updatedAt, updatedAt });

describe('base64 utf8 round-trip', () => {
  it('handles unicode and large strings', () => {
    const s = 'héllo wörld 🎵 '.repeat(5000);
    expect(base64ToUtf8(utf8ToBase64(s))).toBe(s);
  });
  it('handles empty', () => {
    expect(base64ToUtf8(utf8ToBase64(''))).toBe('');
  });
});

describe('mergeTombstones', () => {
  it('keeps newest deletion per key', () => {
    const m = mergeTombstones({ 'track:a': NOW - 1000 }, { 'track:a': NOW - 200, 'track:b': NOW - 500 }, NOW);
    expect(m['track:a']).toBe(NOW - 200);
    expect(m['track:b']).toBe(NOW - 500);
  });
  it('keeps deletions for 180 days (N-02: a 120-day-offline device must not resurrect), prunes beyond', () => {
    const m = mergeTombstones({
      'track:offline120d': NOW - 120 * 86400000, // survives: was pruned at 90d before N-02
      'track:expired': NOW - 200 * 86400000,     // beyond the documented 180-day window
      'track:new': NOW - 86400000,
    }, {}, NOW);
    expect(m['track:offline120d']).toBeTruthy();
    expect(m['track:expired']).toBeUndefined();
    expect(m['track:new']).toBeTruthy();
  });
});

describe('mergeBackup — collections', () => {
  it('unions tracks by id', () => {
    const m = mergeBackup(backup({ tracks: [track('a'), track('b')] }), backup({ tracks: [track('b'), track('c')] }), NOW);
    expect(m.tracks.map((t) => t.id).sort()).toEqual(['a', 'b', 'c']);
  });
  it('newer track addedAt wins', () => {
    const m = mergeBackup(backup({ tracks: [{ ...track('a', NOW - 100), title: 'old' }] }), backup({ tracks: [{ ...track('a', NOW), title: 'new' }] }), NOW);
    expect(m.tracks[0].title).toBe('new');
  });
  it('unions playlists, newer updatedAt wins', () => {
    const m = mergeBackup(
      backup({ playlists: [pl('p1', NOW - 100, ['x'])] }),
      backup({ playlists: [pl('p1', NOW, ['x', 'y']), pl('p2', NOW)] }), NOW);
    expect(m.playlists.length).toBe(2);
    expect(m.playlists.find((p) => p.id === 'p1')!.trackIds).toEqual(['x', 'y']);
  });
  it('dedupes history by trackId+at and sorts desc', () => {
    const h = (trackId: string, at: number) => ({ trackId, at, seconds: 10 });
    const m = mergeBackup(backup({ history: [h('a', 100), h('b', 300)] }), backup({ history: [h('a', 100), h('c', 200)] }), NOW);
    expect(m.history.map((x) => x.at)).toEqual([300, 200, 100]);
  });
  it('stats take the most advanced device', () => {
    const m = mergeBackup(
      backup({ stats: [{ trackId: 'a', count: 2, seconds: 100, lastPlayed: NOW - 100, skips: 0 }] }),
      backup({ stats: [{ trackId: 'a', count: 5, seconds: 300, lastPlayed: NOW, skips: 1 }] }), NOW);
    expect(m.stats[0].count).toBe(5);
  });
  it('unions following and drops', () => {
    const m = mergeBackup(
      backup({ following: [{ id: 'f1', name: 'A', addedAt: NOW }], drops: [{ id: 'd1', trackId: 't', sourceKind: 'artist', sourceId: 's', sourceName: 'S', at: NOW, seen: false }] }),
      backup({ following: [{ id: 'f2', name: 'B', addedAt: NOW }], drops: [{ id: 'd1', trackId: 't', sourceKind: 'artist', sourceId: 's', sourceName: 'S', at: NOW, seen: true }] }), NOW);
    expect(m.following!.map((f) => f.id).sort()).toEqual(['f1', 'f2']);
    expect(m.drops![0].seen).toBe(true); // seen on either device
  });
  it('settings take the newest edit', () => {
    const m = mergeBackup(
      backup({ settings: { accent: 'local' } as any, settingsUpdatedAt: NOW - 100 }),
      backup({ settings: { accent: 'remote' } as any, settingsUpdatedAt: NOW }), NOW);
    expect((m.settings as any).accent).toBe('remote');
  });
});

describe('mergeBackup — tombstones propagate deletions', () => {
  it('deleted track stays deleted', () => {
    const m = mergeBackup(
      backup({ tracks: [track('a', NOW - 500)], tombstones: { 'track:a': NOW } }),
      backup({ tracks: [track('a', NOW - 500)] }), NOW);
    expect(m.tracks.find((t) => t.id === 'a')).toBeUndefined();
  });
  it('re-added track after deletion survives (newer addedAt)', () => {
    const m = mergeBackup(
      backup({ tracks: [track('a', NOW + 100)] }),
      backup({ tracks: [track('a', NOW - 500)], tombstones: { 'track:a': NOW } }), NOW);
    expect(m.tracks.find((t) => t.id === 'a')).toBeTruthy();
  });
  it('unlike propagates via like tombstone', () => {
    const m = mergeBackup(
      backup({ liked: ['a'], likedAt: { a: NOW - 500 }, tombstones: { 'like:a': NOW } }),
      backup({ liked: ['a'], likedAt: { a: NOW - 500 } }), NOW);
    expect(m.liked).not.toContain('a');
  });
  it('re-like after unlike survives', () => {
    const m = mergeBackup(
      backup({ liked: ['a'], likedAt: { a: NOW + 100 } }),
      backup({ liked: ['a'], likedAt: { a: NOW - 500 }, tombstones: { 'like:a': NOW } }), NOW);
    expect(m.liked).toContain('a');
  });
  it('deleted playlist stays deleted', () => {
    const m = mergeBackup(
      backup({ playlists: [], tombstones: { 'playlist:p1': NOW } }),
      backup({ playlists: [pl('p1', NOW - 500)] }), NOW);
    expect(m.playlists.find((p) => p.id === 'p1')).toBeUndefined();
  });
  it('unfollow propagates', () => {
    const m = mergeBackup(
      backup({ following: [], tombstones: { 'follow:f1': NOW } }),
      backup({ following: [{ id: 'f1', name: 'A', addedAt: NOW - 500 }] }), NOW);
    expect(m.following!.find((f) => f.id === 'f1')).toBeUndefined();
  });
});

describe('mergeBackup — symmetry & idempotence', () => {
  it('merge(a,b) and merge(b,a) yield same collections', () => {
    const a = backup({ tracks: [track('a'), track('b')], liked: ['a'], likedAt: { a: NOW } });
    const b = backup({ tracks: [track('c')], liked: ['b'], likedAt: { b: NOW } });
    const ab = mergeBackup(a, b, NOW);
    const ba = mergeBackup(b, a, NOW);
    expect(ab.tracks.map((t) => t.id).sort()).toEqual(ba.tracks.map((t) => t.id).sort());
    expect([...ab.liked].sort()).toEqual([...ba.liked].sort());
  });
  it('merging identical snapshots is idempotent', () => {
    const a = backup({ tracks: [track('a')], playlists: [pl('p1')], liked: ['a'], likedAt: { a: NOW } });
    const m = mergeBackup(a, a, NOW);
    expect(m.tracks.length).toBe(1);
    expect(m.playlists.length).toBe(1);
    expect(m.liked).toEqual(['a']);
  });
});
