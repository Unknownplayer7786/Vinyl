import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ListenTracker, MAX_TICK_GAP } from '../src/player/listen';
import type { Track } from '../src/lib/types';

vi.mock('../src/state/toast', () => ({ toast: vi.fn() }));
import { library } from '../src/state/library';

const T = (id: string, artist = 'Artist'): Track => ({
  id, title: `Song ${id}`, artist, duration: 200, source: 'youtube', videoId: id,
});

describe('ListenTracker — wall-clock accounting', () => {
  it('credits real time at a normal poll cadence', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    for (let i = 1; i <= 40; i++) t.tick(1_000_000 + i * 250, true, i * 0.25);
    expect(t.snapshot().seconds).toBeCloseTo(10, 5);
  });

  it('credits the same listening when the tab throttles the timer to once a minute', () => {
    // This is the Edge / background-tab case: four polls instead of forty.
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    for (let i = 1; i <= 4; i++) t.tick(1_000_000 + i * 60_000, true, i * 60);
    expect(t.snapshot().seconds).toBeCloseTo(240, 5);
  });

  it('does not credit a pause', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_010_000, true, 10);
    t.pause(1_010_000, 10);
    t.tick(1_070_000, false, 10);
    t.resume(1_070_000, 10);
    t.tick(1_075_000, true, 15);
    expect(t.snapshot().seconds).toBeCloseTo(15, 5);
  });

  it('does not credit hours of silence after the machine sleeps', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_005_000, true, 5);
    // An hour passes but the media clock never moved.
    t.tick(4_605_000, true, 5);
    expect(t.snapshot().seconds).toBeLessThan(6);
  });

  it('caps an unconfirmed gap even when the engine has no clock', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_000_000 + 3_600_000, true, null);
    expect(t.snapshot().seconds).toBeLessThanOrEqual(MAX_TICK_GAP);
    expect(t.snapshot().seconds).toBeLessThan(3);
  });

  it('a seek does not inflate listening', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_010_000, true, 10);
    t.rebase(1_010_000, 150);          // jumped forward two minutes
    t.tick(1_015_000, true, 155);
    expect(t.snapshot().seconds).toBeCloseTo(15, 5);
  });

  it('keeps a stable session id so checkpoints update one entry', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_010_000, true, 10);
    const a = t.snapshot();
    t.tick(1_020_000, true, 20);
    const b = t.snapshot();
    expect(a.at).toBe(b.at);
    expect(b.seconds).toBeGreaterThan(a.seconds);
  });

  it('a new session resets the total', () => {
    const t = new ListenTracker();
    t.start(1_000_000, 0);
    t.tick(1_010_000, true, 10);
    t.clear();
    t.start(2_000_000, 0);
    expect(t.snapshot()).toEqual({ at: 2_000_000, seconds: 0 });
  });
});

describe('library.recordListen — one entry per session', () => {
  let now = Date.now();
  beforeEach(() => { library.resetAll(); now = Date.now(); });

  it('upserts instead of stacking duplicates', () => {
    const t = T('a');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 30, duration: 200, completed: 0.15 });
    library.recordListen(t, { at: now, seconds: 60, duration: 200, completed: 0.3 });
    library.recordListen(t, { at: now, seconds: 200, duration: 200, completed: 1 });
    const s = library.getSnapshot();
    expect(s.history.length).toBe(1);
    expect(s.history[0].seconds).toBe(200);
    expect(s.stats['a'].count).toBe(1);
    expect(s.stats['a'].seconds).toBe(200);
  });

  it('counts separate sessions separately', () => {
    const t = T('b');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 200, duration: 200, completed: 1 });
    library.recordListen(t, { at: now + 60000, seconds: 200, duration: 200, completed: 1 });
    const s = library.getSnapshot();
    expect(s.history.length).toBe(2);
    expect(s.stats['b'].count).toBe(2);
    expect(s.stats['b'].seconds).toBe(400);
  });

  it('a skip does not count as a play', () => {
    const t = T('c');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 6, duration: 200, completed: 0.03, skipped: true });
    const s = library.getSnapshot();
    expect(s.stats['c'].count).toBe(0);
    expect(s.stats['c'].skips).toBe(1);
    expect(s.history[0].skipped).toBe(true);
  });

  it('promoting a checkpoint to a skip adjusts the counters once', () => {
    const t = T('d');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 30, duration: 200, completed: 0.15 });
    library.recordListen(t, { at: now, seconds: 32, duration: 200, completed: 0.16, skipped: true });
    const s = library.getSnapshot();
    expect(s.history.length).toBe(1);
    expect(s.stats['d'].skips).toBe(1);
    expect(s.stats['d'].count).toBe(1);
    expect(s.stats['d'].seconds).toBe(32);
  });

  it('ignores a write that changes nothing', () => {
    const t = T('e');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 40, duration: 200, completed: 0.2 });
    let notifications = 0;
    const un = library.subscribe(() => notifications++);
    library.recordListen(t, { at: now, seconds: 40, duration: 200, completed: 0.2 });
    un();
    expect(notifications).toBe(0);
  });

  it('does not resurrect a session that was running when history was cleared', () => {
    const t = T('g');
    library.addTracks([t]);
    const at = Date.now() - 30000;
    library.recordListen(t, { at, seconds: 30, duration: 200, completed: 0.15 });
    library.clearHistory();
    library.recordListen(t, { at, seconds: 45, duration: 200, completed: 0.22 });
    expect(library.getSnapshot().history.length).toBe(0);
  });

  it('records a fresh session normally after a clear', () => {
    const t = T('h');
    library.addTracks([t]);
    library.clearHistory();
    library.recordListen(t, { at: Date.now() + 5, seconds: 40, duration: 200, completed: 0.2 });
    expect(library.getSnapshot().history.length).toBe(1);
  });

  it('rejects sub-second noise', () => {
    const t = T('f');
    library.addTracks([t]);
    library.recordListen(t, { at: now, seconds: 0.4, duration: 200 });
    expect(library.getSnapshot().history.length).toBe(0);
  });
});

describe('library.addTracks — silent when nothing changed', () => {
  beforeEach(() => { library.resetAll(); });

  it('does not notify for an identical re-add (this broke the sync loop)', () => {
    const tracks = [T('x'), T('y')];
    library.addTracks(tracks);
    let notifications = 0;
    const un = library.subscribe(() => notifications++);
    library.addTracks(tracks);
    library.addTracks(tracks.map((t) => ({ ...t })));
    un();
    expect(notifications).toBe(0);
  });

  it('still notifies for a genuinely new or changed track', () => {
    library.addTracks([T('x')]);
    let notifications = 0;
    const un = library.subscribe(() => notifications++);
    library.addTracks([T('z')]);
    library.addTracks([{ ...T('x'), title: 'Renamed' }]);
    un();
    expect(notifications).toBe(2);
  });

  it('preserves the original addedAt so cloud merges stay stable', () => {
    const first = { ...T('x'), addedAt: 1000 };
    library.addTracks([first]);
    library.addTracks([{ ...T('x'), addedAt: 9999 }]);
    expect(library.getSnapshot().tracks['x'].addedAt).toBe(1000);
  });

  it('an empty add is a no-op', () => {
    let notifications = 0;
    const un = library.subscribe(() => notifications++);
    library.addTracks([]);
    un();
    expect(notifications).toBe(0);
  });
});
