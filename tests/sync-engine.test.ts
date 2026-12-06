import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Track } from '../src/lib/types';

// Mutable mock catalog controlled per-test.
const catalog = vi.hoisted(() => ({
  channels: {} as Record<string, { name: string; tracks: any[] }>,
  playlists: {} as Record<string, { title: string; author: string; tracks: any[] }>,
}));

vi.mock('../src/lib/api', () => ({
  channelTracks: vi.fn(async (id: string) => catalog.channels[id] || { name: id, tracks: [] }),
  playlistTracks: vi.fn(async (id: string) => catalog.playlists[id] || { title: id, author: '', tracks: [] }),
  search: vi.fn(async () => []),
  trending: vi.fn(async () => []),
  relatedTracks: vi.fn(async () => []),
  suggestions: vi.fn(async () => []),
  resolveStream: vi.fn(async () => null),
  resolveSaavnStream: vi.fn(async () => null),
  resolveDirectAudio: vi.fn(async () => null),
  directStreamsEnabled: vi.fn(() => true),
  setApiContext: vi.fn(),
  clearApiCache: vi.fn(),
}));
vi.mock('../src/state/toast', () => ({ toast: vi.fn() }));

import { library } from '../src/state/library';
import { runSync, ensureAutoFollows } from '../src/lib/sync';
import { buildTasteProfile } from '../src/lib/taste';

function yt(id: string, title: string, artist: string, channelId?: string): Track {
  return { id, title, artist, duration: 200, source: 'youtube', videoId: id, channelId };
}

beforeEach(() => {
  library.resetAll();
  library.updateSettings({ autoSync: true, syncArtists: true, syncPlaylists: true, syncOnStart: false, syncNotifications: false, personalization: true });
  catalog.channels = {};
  catalog.playlists = {};
});

describe('sync engine — artist releases', () => {
  it('first run seeds a baseline without flooding drops', async () => {
    library.followArtist({ id: 'UC1', name: 'Artist One' });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a1', 'Song A', 'Artist One', 'UC1'), yt('a2', 'Song B', 'Artist One', 'UC1')] };
    const res = await runSync({ force: true, silent: true });
    expect(res.newCount).toBe(0);
    expect(library.getSnapshot().drops.length).toBe(0);
    expect(library.getSnapshot().sync.seen['artist:UC1']).toEqual(['a1', 'a2']);
  });

  it('second run detects newly uploaded tracks as drops', async () => {
    library.followArtist({ id: 'UC1', name: 'Artist One' });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a1', 'Song A', 'Artist One', 'UC1')] };
    await runSync({ force: true, silent: true });
    // Artist uploads a new track
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a3', 'Brand New', 'Artist One', 'UC1'), yt('a1', 'Song A', 'Artist One', 'UC1')] };
    const res = await runSync({ force: true, silent: true });
    expect(res.newCount).toBe(1);
    const drops = library.getSnapshot().drops;
    expect(drops.length).toBe(1);
    expect(drops[0].trackId).toBe('a3');
    expect(drops[0].sourceKind).toBe('artist');
    expect(drops[0].sourceName).toBe('Artist One');
    expect(drops[0].seen).toBe(false);
    // New track is added to the library catalog
    expect(library.getTrack('a3')?.title).toBe('Brand New');
  });

  it('does not re-report the same drop on subsequent runs', async () => {
    library.followArtist({ id: 'UC1', name: 'Artist One' });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a1', 'Song A', 'Artist One', 'UC1')] };
    await runSync({ force: true, silent: true });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a2', 'New', 'Artist One', 'UC1'), yt('a1', 'Song A', 'Artist One', 'UC1')] };
    await runSync({ force: true, silent: true });
    const res = await runSync({ force: true, silent: true });
    expect(res.newCount).toBe(0);
    expect(library.getSnapshot().drops.length).toBe(1);
  });

  it('respects hideExplicit', async () => {
    library.updateSettings({ hideExplicit: true });
    library.followArtist({ id: 'UC1', name: 'Artist One' });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [yt('a1', 'Clean', 'Artist One', 'UC1')] };
    await runSync({ force: true, silent: true });
    catalog.channels['UC1'] = { name: 'Artist One', tracks: [{ ...yt('a2', 'Explicit', 'Artist One', 'UC1'), explicit: true }, yt('a1', 'Clean', 'Artist One', 'UC1')] };
    const res = await runSync({ force: true, silent: true });
    expect(res.newCount).toBe(0);
  });
});

describe('sync engine — mirrored playlists', () => {
  it('uses existing playlist tracks as baseline, then detects additions', async () => {
    const p = library.createPlaylist('Remote Mix', '', ['p1'], { remoteId: 'PL1', remoteKind: 'playlist', autoSync: true });
    library.addTracks([yt('p1', 'Existing', 'Various')]);
    catalog.playlists['PL1'] = { title: 'Remote Mix', author: 'Curator', tracks: [yt('p1', 'Existing', 'Various')] };
    const first = await runSync({ force: true, silent: true });
    expect(first.newCount).toBe(0);
    // Curator adds a track remotely
    catalog.playlists['PL1'] = { title: 'Remote Mix', author: 'Curator', tracks: [yt('p1', 'Existing', 'Various'), yt('p2', 'Added Remotely', 'Various')] };
    const second = await runSync({ force: true, silent: true });
    expect(second.newCount).toBe(1);
    const updated = library.getSnapshot().playlists.find((x) => x.id === p.id)!;
    expect(updated.trackIds).toContain('p2'); // autoSync merges into the playlist
    expect(updated.lastSyncAt).toBeGreaterThan(0);
    expect(library.getSnapshot().drops[0].sourceKind).toBe('playlist');
  });

  it('autoSync off means the playlist is not polled at all', async () => {
    const p = library.createPlaylist('Manual Mix', '', ['p1'], { remoteId: 'PL2', remoteKind: 'playlist', autoSync: false });
    library.addTracks([yt('p1', 'Existing', 'Various')]);
    catalog.playlists['PL2'] = { title: 'Manual Mix', author: '', tracks: [yt('p1', 'Existing', 'Various'), yt('p2', 'New', 'Various')] };
    const res = await runSync({ force: true, silent: true });
    expect(res.sources).toBe(0);
    expect(res.newCount).toBe(0);
    const updated = library.getSnapshot().playlists.find((x) => x.id === p.id)!;
    expect(updated.trackIds).not.toContain('p2');
    expect(library.getSnapshot().drops.length).toBe(0);
  });

  it('skips playlists without autoSync when syncPlaylists disabled', async () => {
    library.updateSettings({ syncPlaylists: false });
    library.createPlaylist('Remote', '', ['p1'], { remoteId: 'PL3', remoteKind: 'playlist', autoSync: true });
    catalog.playlists['PL3'] = { title: 'Remote', author: '', tracks: [yt('p1', 'X', 'V'), yt('p2', 'Y', 'V')] };
    const res = await runSync({ force: true, silent: true });
    expect(res.sources).toBe(0);
    expect(res.newCount).toBe(0);
  });
});

describe('sync engine — controls', () => {
  it('skips when autoSync disabled and not forced', async () => {
    library.updateSettings({ autoSync: false });
    library.followArtist({ id: 'UC1', name: 'A' });
    catalog.channels['UC1'] = { name: 'A', tracks: [yt('a1', 'S', 'A', 'UC1')] };
    const res = await runSync({ silent: true });
    expect(res.skipped).toBe(true);
  });

  it('records sync errors without throwing', async () => {
    library.followArtist({ id: 'UCbad', name: 'Broken' });
    catalog.channels['UCbad'] = undefined as any;
    // channelTracks mock returns empty for unknown id -> no error, but simulate failure:
    const api = await import('../src/lib/api');
    (api.channelTracks as any).mockRejectedValueOnce(new Error('network down'));
    const res = await runSync({ force: true, silent: true });
    expect(res.errors.length).toBeGreaterThan(0);
    expect(library.getSnapshot().sync.error).toBeTruthy();
    expect(library.getSnapshot().sync.running).toBe(false);
  });

  it('auto-follows top taste artists with known channel ids', () => {
    const t = yt('s1', 'Hit', 'Star Artist', 'UCstar');
    library.addTracks([t]);
    const now = Date.now();
    // Simulate repeated plays to make this the top artist
    for (let i = 0; i < 5; i++) library.recordPlay(t, 200, { duration: 200, completed: 1 });
    const profile = buildTasteProfile(library.getSnapshot(), now);
    const added = ensureAutoFollows(profile);
    expect(added).toBeGreaterThanOrEqual(1);
    expect(library.isFollowing('UCstar')).toBe(true);
    expect(library.getSnapshot().following.find((f) => f.id === 'UCstar')?.auto).toBe(true);
  });
});
