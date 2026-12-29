import { describe, it, expect } from 'vitest';
import controllerSource from '../src/player/controller.ts?raw';
import { moodContinuation, continuationScore } from '../src/lib/continueQueue';
import type { Track } from '../src/lib/types';

const SRC: string = typeof controllerSource === 'string' ? controllerSource : '';

const mk = (id: string, artist: string, title = id, album = '', extra: Partial<Track> = {}): Track => ({
  id, title, artist, album, duration: 200, source: 'youtube', videoId: id, ...extra,
});

describe('moodContinuation — a single song continues with its own kind', () => {
  // 'techno' in both titles → both tag electronic (the shared mood bucket);
  // everything else is deliberately neutral so the ranking is unambiguous.
  const seed = mk('s1', 'Xyzzy Artist', 'Techno quiet', 'Alpha LP');
  const sameArtist = mk('c1', 'Xyzzy Artist', 'Other cut');
  const sameAlbum = mk('c2', 'Someone Else', 'Album cut', 'Alpha LP');
  const catMate = mk('c3', 'Nobody Special', 'Techno drive');
  const stranger = mk('c4', 'Zzzyq Person', 'Qqq wobble turn');
  const pool = [stranger, sameAlbum, catMate, sameArtist];

  it('ranks same artist first, then same album, then shared mood category', () => {
    const out = moodContinuation([seed], { tracks: pool, exclude: new Set(), limit: 10 });
    expect(out.map((t) => t.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('drops candidates with no connection at all (no noise padding)', () => {
    const out = moodContinuation([seed], { tracks: [stranger], exclude: new Set(), limit: 10 });
    expect(out).toEqual([]);
    expect(continuationScore(seed, stranger)).toBe(0);
  });

  it('never repeats the seed or anything already queued', () => {
    const out = moodContinuation([seed], { tracks: pool, exclude: new Set(['c1']), limit: 10 });
    expect(out.map((t) => t.id)).toEqual(['c2', 'c3']);
    expect(out.some((t) => t.id === seed.id)).toBe(false);
  });

  it('respects the explicit-content setting', () => {
    const explicitMate = mk('c5', 'Xyzzy Artist', 'Techno loud', '', { explicit: true });
    const out = moodContinuation([seed], { tracks: [explicitMate, sameArtist], exclude: new Set(), limit: 10, hideExplicit: true });
    expect(out.map((t) => t.id)).toEqual(['c1']);
    const allowed = moodContinuation([seed], { tracks: [explicitMate, sameArtist], exclude: new Set(), limit: 10 });
    // c5 matches the artist AND the shared techno bucket — strongest first.
    expect(allowed.map((t) => t.id)).toEqual(['c5', 'c1']);
  });

  it('honours the limit and stays deterministic for the same input', () => {
    const one = moodContinuation([seed], { tracks: pool, exclude: new Set(), limit: 1 });
    expect(one.map((t) => t.id)).toEqual(['c1']);
    const a = moodContinuation([seed], { tracks: pool, exclude: new Set(), limit: 10 });
    const b = moodContinuation([seed], { tracks: [...pool].reverse(), exclude: new Set(), limit: 10 });
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id));
  });

  it('a batch of adds matches the mood of ANY song in the batch', () => {
    const seed2 = mk('s2', 'Zzzyq Person', 'Something else');
    const out = moodContinuation([seed, seed2], { tracks: pool, exclude: new Set(), limit: 10 });
    expect(out.map((t) => t.id)).toContain('c4'); // matched seed2's artist
  });

  it('the seed never scores against itself', () => {
    expect(continuationScore(seed, seed)).toBe(0);
  });
});

/** Slice one method body out of the raw controller source. */
function methodBody(name: string, span = 3200): string {
  const start = SRC.indexOf(`${name}(`);
  expect(start, `${name} not found in controller source`).toBeGreaterThan(-1);
  return SRC.slice(start, start + span);
}

describe('queue continuation — controller wiring (raw-source contract)', () => {
  it('a specific single-song start fills the tail with similar kind', () => {
    const body = methodBody('playTracks');
    expect(body).toContain('if (tracks.length === 1) this.ensureMoodTail([tracks[index]], 8)');
    // prewarm follows the REAL queue head-next, which is now the continuation
    expect(body).toContain('this.prewarmQueueEntry(this.state.queue[index + 1]?.id)');
  });

  it('an add keeps the old protocol and only the tail is topped up', () => {
    const body = methodBody('addToQueue');
    expect(body).toContain("if (mode !== 'append') this.ensureMoodTail(tracks, 6)");
    // background top-ups (append) must never trigger a nested fill — that
    // would recurse and snowball the queue behind the music.
    expect(body).not.toContain("this.ensureMoodTail(tracks, 6);\n    if (mode === 'append')");
  });

  it('play next follows the same mood-tail rule', () => {
    expect(methodBody('playNext')).toContain('this.ensureMoodTail(tracks, 6)');
  });

  it('ensureMoodTail only appends behind the queue, never displaces', () => {
    const start = SRC.indexOf('private ensureMoodTail(');
    expect(start, 'ensureMoodTail not found').toBeGreaterThan(-1);
    // Bound the slice at the NEXT method so neighbouring splice-heavy code
    // (removeFromQueue) can never leak into this contract.
    const end = SRC.indexOf('removeFromQueue(', start);
    const body = SRC.slice(start, end > start ? end : start + 1600);
    expect(body).toContain('if (upcoming >= minUpcoming) return');
    expect(body).toContain("this.addToQueue(batch, 'append')");
    expect(body).toContain('hideExplicit: snap.settings.hideExplicit');
    // append-only: no splice, no unshift, no index changes in the fill path
    expect(body).not.toContain('splice');
    expect(body).not.toContain('unshift');
  });
});
