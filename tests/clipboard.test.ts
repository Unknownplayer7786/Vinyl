import { describe, it, expect, afterEach, vi } from 'vitest';
import { copyText } from '../src/lib/clipboard';

/**
 * Regression for the batch-8 matrix finding: on every touch profile the context
 * menu's "Copy link" threw `NotAllowedError: Failed to execute 'writeText' on
 * 'Clipboard': Write permission denied` as an uncaught page error, and the toast
 * still said "Link copied". A denied clipboard is normal (insecure context,
 * sandboxed iframe, mobile Safari); it must fall back, and it must never be
 * reported as success when nothing was copied.
 */

const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const realDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');

const setEnv = (nav: any, doc: any) => {
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
};

/** Minimal DOM good enough for the legacy copy path. */
const fakeDoc = (execResult: boolean, execThrows = false) => {
  const appended: any[] = [];
  const area: any = {
    value: '', style: {}, tagName: 'TEXTAREA', parentNode: null,
    setAttribute() {}, select() {}, setSelectionRange() {},
  };
  const body = {
    appendChild(node: any) { node.parentNode = body; appended.push(node); return node; },
    removeChild(node: any) { node.parentNode = null; appended.splice(appended.indexOf(node), 1); return node; },
  };
  return {
    appended,
    doc: {
      body,
      createElement: () => area,
      execCommand: () => {
        if (execThrows) throw new Error('execCommand blocked');
        return execResult;
      },
    },
  };
};

afterEach(() => {
  if (realNav) Object.defineProperty(globalThis, 'navigator', realNav);
  if (realDoc) Object.defineProperty(globalThis, 'document', realDoc);
  vi.restoreAllMocks();
});

describe('copyText', () => {
  it('uses the async Clipboard API when it is allowed', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setEnv({ clipboard: { writeText } }, fakeDoc(false).doc);
    await expect(copyText('https://example.test/#/playlist/x')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('falls back to execCommand when the Clipboard API is denied', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError: Write permission denied'));
    const { doc, appended } = fakeDoc(true);
    setEnv({ clipboard: { writeText } }, doc);
    await expect(copyText('hello')).resolves.toBe(true);
    // The scratch textarea must not be left behind in the document.
    expect(appended.length).toBe(0);
  });

  it('returns false — never a false success — when every path is denied', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    setEnv({ clipboard: { writeText } }, fakeDoc(false).doc);
    await expect(copyText('hello')).resolves.toBe(false);
  });

  it('survives a navigator with no clipboard at all', async () => {
    setEnv({}, fakeDoc(true).doc);
    await expect(copyText('hello')).resolves.toBe(true);
  });

  it('survives execCommand throwing', async () => {
    setEnv({ clipboard: undefined }, fakeDoc(false, true).doc);
    await expect(copyText('hello')).resolves.toBe(false);
  });

  it('never throws on an empty string', async () => {
    setEnv({ clipboard: { writeText: vi.fn() } }, fakeDoc(true).doc);
    await expect(copyText('')).resolves.toBe(false);
  });
});
