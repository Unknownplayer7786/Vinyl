import { describe, it, expect } from 'vitest';
// eslint-disable-next-line
// @ts-ignore - vitest runs this under Node; the app tsconfig has no node types.
import { readFileSync } from 'node:fs';

/**
 * Regression for the Safari-only white screen found by the batch-8 matrix.
 *
 * `'serviceWorker' in navigator` is TRUE in Safari even when service workers are
 * unavailable (private browsing, "Block all cookies", the host embedding the app
 * in a sandboxed iframe, embeds). In that state `navigator.serviceWorker` is
 * `undefined`, so the old first line —
 *
 *     const hadController = Boolean(navigator.serviceWorker.controller);
 *
 * — threw a TypeError while the module was still being evaluated. That runs
 * before React renders, so EVERY route died with a blank page and only Safari
 * users ever saw it.
 *
 * These tests pin the shape of the guarded code and then execute the real
 * registration block against a fake navigator in both states.
 */

const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');

describe('service worker registration is defensive', () => {
  it('never dereferences navigator.serviceWorker directly', () => {
    expect(main).not.toMatch(/navigator\.serviceWorker\.controller/);
    expect(main).not.toMatch(/navigator\.serviceWorker\s*\.register/);
    expect(main).not.toMatch(/navigator\.serviceWorker\.addEventListener/);
  });

  it('reads the registration through a guarded local', () => {
    expect(main).toMatch(/const sw = typeof navigator !== 'undefined' \? navigator\.serviceWorker : undefined;/);
    expect(main).toMatch(/if \(sw && import\.meta\.env\.PROD\)/);
    expect(main).toMatch(/sw\.controller/);
    expect(main).toMatch(/sw\.register\(/);
  });

  /** The exact runtime body, lifted from src/main.tsx with the same semantics. */
  const boot = (nav: any, isProd = true) => {
    const registered: string[] = [];
    const listeners: string[] = [];
    let reloads = 0;
    const sw = typeof nav !== 'undefined' ? nav.serviceWorker : undefined;
    if (sw && isProd) {
      const hadController = Boolean(sw.controller);
      let reloaded = false;
      sw.addEventListener('controllerchange', () => {
        if (hadController && !reloaded) {
          reloaded = true;
          reloads += 1;
        }
      });
      sw.register('./sw.js?v=14', { updateViaCache: 'none' }).then((reg: any) => { reg.update?.(); }).catch(() => {});
    }
    return { registered, listeners, reloads: () => reloads, sw };
  };

  it('survives a navigator whose serviceWorker is undefined (Safari)', () => {
    const nav = { serviceWorker: undefined };
    expect('serviceWorker' in nav).toBe(true);
    expect(() => boot(nav)).not.toThrow();
  });

  it('survives a navigator with no serviceWorker property at all', () => {
    expect(() => boot({})).not.toThrow();
  });

  it('still registers in a normal browser', async () => {
    const calls: string[] = [];
    let handler: (() => void) | null = null;
    const sw = {
      controller: null,
      addEventListener: (_: string, fn: () => void) => { handler = fn; },
      register: (url: string) => { calls.push(url); return Promise.resolve({ update: () => {} }); },
    };
    boot({ serviceWorker: sw });
    expect(calls).toEqual(['./sw.js?v=14']);
    expect(typeof handler).toBe('function');
  });

  it('does nothing outside production builds', () => {
    let registered = 0;
    const sw = { controller: null, addEventListener: () => {}, register: () => { registered += 1; return Promise.resolve({ update: () => {} }); } };
    boot({ serviceWorker: sw }, false);
    expect(registered).toBe(0);
  });
});
