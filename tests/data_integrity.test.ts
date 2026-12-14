import { describe, expect, it, vi } from 'vitest';
import { mergeBackup } from '../src/lib/merge';
import { inspectBackup, buildBackup } from '../src/lib/storage';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';
import type { BackupData, Track } from '../src/lib/types';

const track = (id: string, patch: Partial<Track> = {}) => ({
  id, title: `Song ${id}`, artist: 'A', duration: 200, source: 'youtube', addedAt: 1000, ...patch,
} as Track);

const backup = (tracks: Track[] = [], extra: Partial<BackupData> = {}): BackupData => ({
  app: 'vinyl', version: 1, exportedAt: 0,
  tracks, playlists: [], liked: [], history: [], stats: [],
  settings: DEFAULT_SETTINGS, tombstones: {}, likedAt: {}, settingsUpdatedAt: 0,
  searchHistory: [], following: [], drops: [], sync: {} as any,
  ...extra,
} as BackupData);

describe('merge precedence uses the edit, not the insertion', () => {
  it('a later edit wins even when the other device added the track first', () => {
    const mine = track('t1', { title: 'Retitled', addedAt: 1000, updatedAt: 9000 });
    const theirs = track('t1', { title: 'Old Name', addedAt: 500, updatedAt: 100 });
    const merged = mergeBackup(backup([mine]), backup([theirs]));
    expect(merged.tracks[0].title).toBe('Retitled');
  });

  it('the same rule holds in the other direction', () => {
    const mine = track('t1', { title: 'Old Name', addedAt: 500, updatedAt: 100 });
    const theirs = track('t1', { title: 'Retitled', addedAt: 1000, updatedAt: 9000 });
    const merged = mergeBackup(backup([mine]), backup([theirs]));
    expect(merged.tracks[0].title).toBe('Retitled');
  });

  it('falls back to addedAt for tracks written by older builds', () => {
    const old = track('t1', { title: 'Legacy', addedAt: 5000 });
    const newer = track('t1', { title: 'Fresh', addedAt: 9000 });
    expect(mergeBackup(backup([old]), backup([newer])).tracks[0].title).toBe('Fresh');
  });

  it('is deterministic: order of arguments does not change the winner', () => {
    const a = track('t1', { title: 'A', updatedAt: 9000 });
    const b = track('t1', { title: 'B', updatedAt: 100 });
    expect(mergeBackup(backup([a]), backup([b])).tracks[0].title)
      .toBe(mergeBackup(backup([b]), backup([a])).tracks[0].title);
  });
});

describe('backup import is validated before it can replace anything', () => {
  it('rejects a file that is not a Vinyl backup', () => {
    expect(() => inspectBackup('{"app":"other","tracks":[]}')).toThrow(/Not a Vinyl backup/);
  });

  it('rejects truncated JSON with a message a person can act on', () => {
    expect(() => inspectBackup('{"app":"vinyl","tracks":[')).toThrow(/truncated or corrupted/);
  });

  it('rejects an empty file', () => {
    expect(() => inspectBackup('   ')).toThrow(/empty/);
  });

  it('refuses an absurdly large file instead of freezing the tab', () => {
    const huge = 'x'.repeat(81 * 1024 * 1024);
    expect(() => inspectBackup(huge)).toThrow(/too large/);
  });

  it('drops unusable entries and says how many', () => {
    const text = JSON.stringify({
      app: 'vinyl', version: 1,
      tracks: [
        { id: 'ok', title: 'Fine', artist: 'A', duration: 200, source: 'youtube' },
        { id: 'no-title' },
        { title: 'no id' },
        null,
        { id: '', title: 'empty id' },
      ],
    });
    const p = inspectBackup(text);
    expect(p.tracks).toBe(1);
    expect(p.skipped).toBe(4);
  });

  it('repairs field types rather than importing undefined', () => {
    const text = JSON.stringify({
      app: 'vinyl', version: 1,
      tracks: [{ id: 'a', title: 'T', artist: 42, duration: 'long', source: 7, addedAt: 'x' }],
    });
    const t = inspectBackup(text).data.tracks[0];
    expect(typeof t.artist).toBe('string');
    expect(t.duration).toBe(0);
    expect(typeof t.addedAt).toBe('number');
  });

  it('warns when the file came from a newer version', () => {
    const text = JSON.stringify({ app: 'vinyl', version: 9, tracks: [] });
    expect(inspectBackup(text).warnings.join(' ')).toMatch(/newer version/);
  });

  it('a real exported backup round-trips through the inspector', () => {
    const built = buildBackup({
      tracks: [track('a'), track('b')],
      playlists: [{ id: 'p1', name: 'Mix', trackIds: ['a'], createdAt: 1, updatedAt: 2 } as any],
      liked: ['a'], history: [], stats: [], searchHistory: [], following: [], drops: [],
      sync: {} as any, tombstones: {}, likedAt: {}, settingsUpdatedAt: 0,
      settings: DEFAULT_SETTINGS,
    } as any);
    const p = inspectBackup(JSON.stringify(built));
    expect(p.tracks).toBe(2);
    expect(p.playlists).toBe(1);
    expect(p.liked).toBe(1);
    expect(p.skipped).toBe(0);
  });
});

describe('route decoding survives hostile hashes', () => {
  const load = async () => {
    vi.resetModules();
    // The parser reads window.location at module load, so stub it first.
    vi.stubGlobal('window', {
      location: { hash: '#/album/%E0%A4%A' },
      addEventListener: () => {},
    });
    return import('../src/state/router');
  };

  it('does not throw on a malformed percent escape (it used to crash the app)', async () => {
    const mod = await load();
    expect(mod.useRoute).toBeTypeOf('function');
  });

  it('keeps the raw segment when it cannot be decoded', async () => {
    const mod = await load();
    // Reading the route must not throw, and the id stays a usable string.
    expect(() => mod.currentRoute()).not.toThrow();
    expect(typeof mod.currentRoute().params.id).toBe('string');
  });

  it('a normal id still decodes correctly', async () => {
    vi.resetModules();
    vi.stubGlobal('window', { location: { hash: '#/album/abc%20def' }, addEventListener: () => {} });
    const mod = await import('../src/state/router');
    expect(mod.currentRoute().params.id).toBe('abc def');
    vi.unstubAllGlobals();
  });
});
