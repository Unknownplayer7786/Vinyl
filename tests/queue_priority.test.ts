import { describe, it, expect } from 'vitest';
import controllerSource from '../src/player/controller.ts?raw';
import { resolveQueueInsert } from '../src/player/controller';
import timeBarSrc from '../src/components/TimeOfDayBar.tsx?raw';
import moodGridSrc from '../src/components/MoodGrid.tsx?raw';
import moodSuggestSrc from '../src/components/MoodSuggestSection.tsx?raw';

const SRC: string = typeof controllerSource === 'string' ? controllerSource : '';

/** Slice one method body out of the raw controller source. */
function methodBody(name: string): string {
  const start = SRC.indexOf(`${name}(`);
  expect(start, `${name} not found in controller source`).toBeGreaterThan(-1);
  // Take a bounded window — enough to cover the whole method.
  return SRC.slice(start, start + 2600);
}

describe('queue priority — where an add lands (user directive: plays right after the current song)', () => {
  it('first add goes directly after the current index', () => {
    // empty cursor → index + 1, regardless of queue length
    expect(resolveQueueInsert(null, 0, 3)).toBe(1);
    expect(resolveQueueInsert(null, 4, 10)).toBe(5);
  });

  it('successive adds walk forward (FIFO: A then B plays A, B)', () => {
    // current=0, queue=3: add A at 1 → cursor 2; add B at 2 → cursor 3
    let cursor: number | null = null;
    let index = 0;
    let length = 3;
    const at1 = resolveQueueInsert(cursor, index, length);
    cursor = at1 + 1;              // A inserted
    length += 1;
    const at2 = resolveQueueInsert(cursor, index, length);
    expect(at1).toBe(1);
    expect(at2).toBe(2);            // B lands after A, still right after the song
    cursor = at2 + 1;
    length += 1;
    expect(resolveQueueInsert(cursor, index, length)).toBe(3); // C after B
  });

  it('re-targets when the cursor would collide with the current song', () => {
    // Queue advanced past the cursor (cursor=1 but now index=1) → back to index+1
    expect(resolveQueueInsert(1, 1, 5)).toBe(2);
    // Cursor points beyond the queue (stale after removals) → re-target
    expect(resolveQueueInsert(9, 2, 4)).toBe(3);
    // Cursor behind the current index (removed tracks ahead) → re-target
    expect(resolveQueueInsert(1, 3, 6)).toBe(4);
  });

  it('keeps the batch contiguous — one splice point for N tracks', () => {
    // The caller inserts the whole batch at the resolved index, then sets the
    // cursor to index + batch length so the next batch follows this one.
    const at = resolveQueueInsert(null, 2, 6);
    const batch = 3;
    expect(at).toBe(3);
    expect(at + batch).toBe(6);     // next add lands right after this batch
  });
});

describe('queue priority — controller wiring (raw-source contract)', () => {
  it('addToQueue splices at the resolved insert point, never appends at the end', () => {
    const body = methodBody('addToQueue');
    expect(body).toContain('resolveQueueInsert(this.queueInsertCursor, this.state.index, q.length)');
    expect(body).toContain('q.splice(at, 0, ...tracks)');
    expect(body).toContain('this.queueInsertCursor = at + tracks.length');
    // The old behaviour was a plain append — make sure it stays gone.
    expect(body).not.toMatch(/q\.push\(\.\.\.tracks\)/);
  });

  it('tells the user the add plays after the current song', () => {
    expect(methodBody('addToQueue')).toContain('plays after this song');
  });

  it('background top-ups append behind the queue (never jump the line)', () => {
    const body = methodBody('addToQueue');
    expect(body).toContain("mode: 'prioritised' | 'append' = 'prioritised'");
    expect(body).toContain("mode === 'append'");
    expect(body).toContain('this.set({ queue: [...this.state.queue, ...tracks] })');
    // The append path must not fire the "plays after this song" toast.
    expect(body).toContain("if (mode !== 'append') toast");
    // Every playCategory dependency provider routes its top-up through append,
    // so a category queue's network fill can never displace the opening list.
    const providers: [string, string][] = [
      ['TimeOfDayBar', String(timeBarSrc)],
      ['MoodGrid', String(moodGridSrc)],
      ['MoodSuggestSection', String(moodSuggestSrc)],
    ];
    for (const [name, src] of providers) {
      expect(src, `${name} must use append mode for playCategory top-ups`)
        .toMatch(/player\.addToQueue\([^)]*'append'\)/);
    }
  });

  it('playNext still inserts immediately after the current song and arms the cursor', () => {
    const body = methodBody('playNext');
    expect(body).toContain('q.splice(this.state.index + 1, 0, ...tracks)');
    expect(body).toContain('this.queueInsertCursor = this.state.index + 1 + tracks.length');
  });

  it('starting a new queue clears the cursor so old pending adds cannot leak', () => {
    expect(methodBody('playTracks')).toContain('this.queueInsertCursor = null');
    expect(methodBody('playCurrent')).toContain('this.queueInsertCursor = null');
  });
});
