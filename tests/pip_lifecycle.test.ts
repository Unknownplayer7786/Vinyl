import { describe, expect, it, vi, afterEach } from 'vitest';
// @ts-ignore - vitest runs under Node; the app tsconfig has no node types.
import { readFileSync } from 'node:fs';
// @ts-ignore
import { join } from 'node:path';
// @ts-ignore
import { fileURLToPath } from 'node:url';

/**
 * Audit V-16: PiP anonymous listener lifecycle.
 *
 * The defect was structural — `startPipWatch()` registered anonymous
 * visibility/focus callbacks that `closeMiniPlayer()` could never remove, and
 * `initAutoMiniPlayer()` registered an anonymous `vinyl:mini-player-closed`
 * callback its disposer never touched. Every open/close cycle leaked listeners
 * for the life of the tab.
 *
 * The behavioural test models real add/remove semantics: removing a function
 * reference that was never added is a NO-OP (as in the DOM), so a cleanup that
 * removes "something of the right type" but the wrong reference still shows up
 * as an unbalanced add.
 */

function makeTarget() {
  const live = new Map<string, Function[]>();
  const stray: string[] = [];
  return {
    stray,
    addEventListener(type: string, fn: Function) {
      if (!live.has(type)) live.set(type, []);
      live.get(type)!.push(fn);
    },
    removeEventListener(type: string, fn: Function) {
      const arr = live.get(type) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
      else stray.push(type); // wrong reference: DOM would no-op here
    },
    dispatchEvent: () => true,
    count(type: string) { return (live.get(type) || []).length; },
    total() { let n = 0; for (const a of live.values()) n += a.length; return n; },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('PiP listener lifecycle (V-16)', () => {
  it('three init/dispose cycles leave zero document and window listeners', async () => {
    // Import FIRST with no document: the player's AudioEngine constructs at
    // module load and correctly takes its no-DOM path when document is absent.
    // The DOM stubs exist only for the lifecycle calls under test.
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('indexedDB', undefined);
    const pip = await import('../src/lib/pip');

    const doc = makeTarget();
    const win = makeTarget();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);

    for (let cycle = 1; cycle <= 3; cycle++) {
      const dispose = pip.initAutoMiniPlayer();
      expect(doc.count('visibilitychange'), `cycle ${cycle} visibilitychange bound`).toBe(1);
      expect(win.count('vinyl:auto-pip'), `cycle ${cycle} auto-pip bound`).toBe(1);
      expect(win.count('vinyl:mini-player-closed'), `cycle ${cycle} closed-callback bound`).toBe(1);

      dispose();
      expect(doc.count('visibilitychange'), `cycle ${cycle} visibilitychange leaked`).toBe(0);
      expect(win.count('vinyl:auto-pip'), `cycle ${cycle} auto-pip leaked`).toBe(0);
      expect(win.count('vinyl:mini-player-closed'), `cycle ${cycle} closed-callback leaked (the V-16 bug)`).toBe(0);
    }

    // A wrong-reference remove would have been recorded as a stray no-op.
    expect(doc.stray, 'removed a listener reference that was never added').toEqual([]);
    expect(win.stray, 'removed a listener reference that was never added').toEqual([]);

    // Closing after teardown must not bind or throw.
    pip.closeMiniPlayer();
    expect(doc.total()).toBe(0);
    expect(win.total()).toBe(0);
  });

  it('source has no anonymous visibilitychange registration and pairs closed-callback add/remove', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const src = readFileSync(join(root, 'src', 'lib', 'pip.ts'), 'utf8');

    // The original defect, in source form: an inline arrow handed to
    // addEventListener can never be removed later.
    expect(src).not.toMatch(/addEventListener\('visibilitychange',\s*\(\)\s*=>/);
    expect(src).not.toMatch(/addEventListener\('focus',\s*\(\)\s*=>/);

    // The closed-callback must be registered exactly once and removed exactly
    // once — via the same named reference.
    expect((src.match(/addEventListener\('vinyl:mini-player-closed'/g) || []).length).toBe(1);
    expect((src.match(/removeEventListener\('vinyl:mini-player-closed'/g) || []).length).toBe(1);

    // Both teardown paths go through the symmetric stopper.
    expect((src.match(/stopPipWatch\(\)/g) || []).length).toBeGreaterThanOrEqual(3);
  });
});
