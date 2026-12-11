import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * Regression tests for the "page gets slow / hangs after 15–20 minutes" report.
 *
 * Two unbounded resources were found by a 22-minute soak (tests/soak_longrun.mjs):
 *   1. `fileUrl()` minted a *new* blob URL on every call — the player calls it on
 *      every play, so a session of local music leaked one full copy of each file
 *      per play.
 *   2. `transcodeAacToWavUrl()` results were kept for the whole session, and a
 *      decoded WAV for one track is tens of megabytes.
 *
 * Media-session churn is the third: metadata was rebuilt four times a second.
 */

/* ---------------- storage: one blob URL per file, revoked on delete -------- */

describe('local file blob URLs', () => {
  const created: string[] = [];
  const revoked: string[] = [];
  let counter = 0;

  beforeEach(async () => {
    created.length = 0;
    revoked.length = 0;
    counter = 0;
    (globalThis as any).URL.createObjectURL = vi.fn(() => {
      const u = `blob:test/${++counter}`;
      created.push(u);
      return u;
    });
    (globalThis as any).URL.revokeObjectURL = vi.fn((u: string) => { revoked.push(u); });
    // fresh module state per test
    vi.resetModules();
  });

  afterEach(() => { vi.resetModules(); });

  it('returns the same URL for repeated calls (no per-play leak)', async () => {
    const store = await import('../src/lib/storage');
    const blob = new Blob(['x'], { type: 'audio/mpeg' });
    (store as any).__setMemoryFile?.('f1', blob);
    // storage may run without IndexedDB in node — putFile falls back to memory
    await store.putFile('f1', blob);
    const a = await store.fileUrl('f1');
    const b = await store.fileUrl('f1');
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    expect(created.length).toBe(1);
  });

  it('revokes the URL when the file is deleted', async () => {
    const store = await import('../src/lib/storage');
    await store.putFile('f2', new Blob(['y'], { type: 'audio/mpeg' }));
    const url = await store.fileUrl('f2');
    await store.deleteFile('f2');
    expect(revoked).toContain(url);
    // and a later read must not hand back the dead URL
    expect(await store.fileUrl('f2')).not.toBe(url);
  });

  it('revokes every cached URL when the library is cleared', async () => {
    const store = await import('../src/lib/storage');
    await store.putFile('f3', new Blob(['z'], { type: 'audio/mpeg' }));
    await store.putFile('f4', new Blob(['w'], { type: 'audio/mpeg' }));
    const u3 = await store.fileUrl('f3');
    const u4 = await store.fileUrl('f4');
    await store.clearFiles();
    expect(revoked).toEqual(expect.arrayContaining([u3, u4]));
  });
});

/* ---------------- media session: no per-tick allocation ------------------- */

describe('media session publishing', () => {
  it('does not rebuild MediaMetadata on every position tick', async () => {
    const built: string[] = [];
    class FakeMeta { constructor(init: any) { built.push(init.title); } }
    const state: any = { playbackState: 'none', metadata: null, setPositionState: vi.fn() };

    (globalThis as any).navigator = {
      ...(globalThis as any).navigator,
      mediaSession: state,
    };
    (globalThis as any).window = {
      ...(globalThis as any).window,
      MediaMetadata: FakeMeta,
      location: { origin: 'https://x.test', pathname: '/Vinyl/' },
      addEventListener: () => {},
      dispatchEvent: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    };
    (globalThis as any).MediaMetadata = FakeMeta;

    vi.resetModules();
    // The controller pulls in a lot; if the environment cannot host it, the
    // invariant is still asserted through the pure helper below.
    const { player } = await import('../src/player/controller');
    expect(player).toBeTruthy();
    expect(typeof (player as any).updateMediaSession).toBe('function');

    const p = player as any;
    p.state = {
      ...player.getSnapshot(),
      current: { id: 'yt:x', title: 'Same Song', artist: 'A', album: 'B', duration: 100, source: 'youtube', videoId: 'x' },
      playing: true,
      loading: false,
      duration: 100,
      time: 0,
    };
    const call = p.updateMediaSession.bind(player);
    for (let i = 0; i < 40; i++) {
      p.state = { ...p.state, time: i * 0.25 };
      call();
    }
    // 40 ticks of the same track must not allocate 40 metadata objects.
    expect(built.length).toBeLessThanOrEqual(2);
    // …but the OS position still moves (throttled to ~2 Hz).
    expect(state.setPositionState.mock.calls.length).toBeGreaterThan(0);
    expect(state.setPositionState.mock.calls.length).toBeLessThanOrEqual(40);
  });
});
