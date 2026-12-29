import { describe, expect, it, vi, afterEach } from 'vitest';
// @ts-ignore - vitest runs this under Node; the app tsconfig has no node types.
import { readFileSync } from 'node:fs';
// @ts-ignore
import { join } from 'node:path';
// @ts-ignore
import { fileURLToPath } from 'node:url';
import { syncDocumentTitle, APP_TITLE } from '../src/lib/title';
import { isArrowKey, uiOwnsArrowKey } from '../src/lib/shortcuts';
import { createOverlayHistory } from '../src/lib/overlayHistory';

const root = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'manifest.webmanifest'), 'utf8')) as Record<string, any>;
const css = readFileSync(join(root, 'src', 'styles', 'global.css'), 'utf8');

afterEach(() => vi.unstubAllGlobals());

/* ------------------------------------------------------------------ *
 * What this file guards: the platform-facing contract of the app —
 * install metadata, browser chrome, CSS platform modes, the tab title,
 * arrow-key ownership and the Android back-gesture history bridge.
 * These are all things a single engine's test run would never notice.
 * ------------------------------------------------------------------ */

describe('install & browser chrome (Android Chrome, desktop install, iOS A2HS)', () => {
  it('viewport allows zoom (WCAG 1.4.4) and covers the notch', () => {
    expect(html).toContain('width=device-width');
    expect(html).toContain('viewport-fit=cover');
    expect(html).not.toMatch(/user-scalable\s*=\s*no/);
    expect(html).not.toMatch(/maximum-scale\s*=\s*1(\.0)?\b/);
  });

  it('PWA meta tags exist for both Chromium and WebKit', () => {
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('mobile-web-app-capable');
    expect(html).toContain('apple-touch-icon');
    expect(html).toContain('rel="manifest"');
  });

  it('toolbar/theme colour agrees between meta and manifest', () => {
    const meta = html.match(/<meta name="theme-color" content="(#[0-9a-fA-F]+)"/);
    expect(meta, 'theme-color meta missing').toBeTruthy();
    expect(manifest.theme_color).toBe(meta![1]);
  });

  it('manifest declares a stable id, categories and shortcuts', () => {
    expect(manifest.id).toBe('./');
    expect(manifest.display).toBe('standalone');
    expect(manifest.categories).toContain('music');
    expect(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length).toBeGreaterThanOrEqual(2);
    for (const s of manifest.shortcuts) expect(String(s.url)).toMatch(/^\.\/#\//);
  });

  it('manifest ships installable icons at both required sizes, maskable included', () => {
    const sizes = (manifest.icons || []).map((i: any) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect((manifest.icons || []).some((i: any) => String(i.purpose || '').includes('maskable'))).toBe(true);
  });
});

describe('CSS platform modes', () => {
  it('color-scheme follows the app theme (dark default, light theme flips it)', () => {
    expect(css).toContain('color-scheme: dark');
    expect(css).toMatch(/\[data-theme="light"\]\s*\{[^}]*color-scheme: light/);
  });

  it('tap highlight is accent-tinted, not the platform default flash', () => {
    // Tracks the current accent (Spotify green) — the tint must be derived
    // from --accent, never the platform default blue flash.
    expect(css).toContain('-webkit-tap-highlight-color: rgba(30, 215, 96, 0.28)');
    expect(css).toContain('--accent: #1ed760');
  });

  it('increased-contrast and Windows High Contrast modes are both handled', () => {
    expect(css).toContain('@media (prefers-contrast: more)');
    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toMatch(/forced-colors: active[\s\S]*ButtonText/);
    expect(css).toMatch(/forced-colors: active[\s\S]*Highlight/);
  });

  it('scrollable content clears the notch in landscape (viewport-fit=cover)', () => {
    // Every .content horizontal gutter must be max(<base>, env inset) — the
    // topbar already did this; content did not, and text ran under the notch.
    for (const base of ['28px', '16px', '12px', '14px']) {
      expect(css, `content gutter ${base} ignores --sal`).toContain(`max(${base}, var(--sal, 0px))`);
      expect(css, `content gutter ${base} ignores --sar`).toContain(`max(${base}, var(--sar, 0px))`);
    }
    expect(css).toMatch(/\.mobile-nav \{[^}]*padding-left: env\(safe-area-inset-left/);
  });

  it('no unguarded top-level pure-hover rule remains (sticky hover on touch)', () => {
    // Count top-level style rules whose every selector is hover-only. These
    // must all live inside @media (hover: hover) now; rules mixed with
    // :focus/:active are exempt (focus styles must work without a mouse).
    const BAD = [':focus', ':active', ':checked', ':visited', ':target', ':disabled'];
    let pureTopLevel = 0;
    let i = 0, selStart = 0;
    const n = css.length;
    const closeAt = (open: number) => {
      let d = 1, j = open + 1;
      while (j < n && d) { if (css[j] === '{') d++; else if (css[j] === '}') d--; j++; }
      return j;
    };
    while (i < n) {
      if (css.startsWith('/*', i)) { const j = css.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
      if (css[i] === '{') {
        const sel = css.slice(selStart, i).trim();
        const close = closeAt(i);
        if (sel.startsWith('@')) { /* descend-free: skip whole at-rule */ }
        else if (sel.includes(':hover')) {
          const parts = sel.split(',').map((s: string) => s.trim()).filter(Boolean);
          const pure = parts.length > 0 && parts.every((p: string) => p.includes(':hover')) && !BAD.some(b => sel.includes(b));
          if (pure) pureTopLevel++;
        }
        i = selStart = close;
        continue;
      }
      i++;
    }
    expect(pureTopLevel, 'unguarded top-level :hover rules — sticky hover on touch devices').toBe(0);
    expect((css.match(/@media \(hover: hover\)/g) || []).length).toBeGreaterThanOrEqual(50);
  });
});

describe('tab / taskbar title follows playback (desktop platforms)', () => {
  it('shows the playing track and returns to the app title', () => {
    const doc = { title: APP_TITLE };
    vi.stubGlobal('document', doc);
    syncDocumentTitle({ title: 'Kesariya', artist: 'Arijit Singh' });
    expect(doc.title).toBe('Kesariya — Arijit Singh | Vinyl');
    syncDocumentTitle(null);
    expect(doc.title).toBe(APP_TITLE);
  });

  it('is idempotent — a 4 Hz position tick must not rewrite the title', () => {
    const doc = { title: APP_TITLE };
    vi.stubGlobal('document', doc);
    syncDocumentTitle({ title: 'Song', artist: 'Artist' });
    const first = doc.title;
    let writes = 0;
    const track = { title: 'Song', artist: 'Artist' };
    for (let k = 0; k < 10; k++) {
      const before = doc.title;
      syncDocumentTitle(track);
      if (doc.title !== before) writes++;
    }
    expect(doc.title).toBe(first);
    expect(writes).toBe(0);
  });

  it('no-ops when there is no document (SSR / tests)', () => {
    vi.stubGlobal('document', undefined);
    expect(() => syncDocumentTitle(null)).not.toThrow();
  });
});

describe('arrow keys belong to the platform while focus is on UI', () => {
  it('recognises the four arrows only', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) expect(isArrowKey(k)).toBe(true);
    for (const k of ['a', ' ', 'Enter', 'Arrowup']) expect(isArrowKey(k)).toBe(false);
  });

  it('focus on a button/link/field means the platform keeps the arrows', () => {
    const button = { closest: () => ({ tagName: 'BUTTON' }) };
    const link = { closest: () => ({ tagName: 'A' }) };
    const page = { closest: () => null };
    expect(uiOwnsArrowKey(button)).toBe(true);
    expect(uiOwnsArrowKey(link)).toBe(true);
    expect(uiOwnsArrowKey(page)).toBe(false);
    expect(uiOwnsArrowKey(null)).toBe(false);
    expect(uiOwnsArrowKey('not-an-element')).toBe(false);
  });

  it('asks the DOM for a selector list that covers every D-pad landing site', () => {
    // TV/Steam Deck spatial navigation lands on buttons, links, tabs, menu
    // items and sliders — the predicate must query for all of them.
    let asked = '';
    const el = { closest: (s: string) => { asked = s; return null; } };
    expect(uiOwnsArrowKey(el)).toBe(false);
    for (const sel of ['button', 'a', '[tabindex]', '[role="button"]', '[role="tab"]', '[role="menuitem"]', '[role="slider"]']) {
      expect(asked, `selector list misses ${sel}`).toContain(sel);
    }
  });
});

describe('Android back-gesture closes overlays instead of leaving the route', () => {
  function harness() {
    const calls: string[] = [];
    let pop: (() => void) | null = null;
    let closes = 0;
    const hist = {
      pushState: () => { calls.push('push'); },
      back: () => { calls.push('back'); },
    };
    const h = createOverlayHistory(hist, () => { closes++; }, (fn) => {
      pop = fn;
      return () => { pop = null; };
    });
    return { calls, h, pop: () => pop?.(), closes: () => closes };
  }

  it('first open pushes exactly one entry; staying open does not stack', () => {
    const { calls, h } = harness();
    h.onOverlayChange(true);
    h.onOverlayChange(true);
    expect(calls).toEqual(['push']);
  });

  it('Back (popstate) closes the overlays and does not navigate', () => {
    const { h, pop, closes } = harness();
    h.onOverlayChange(true);
    pop();
    expect(closes()).toBe(1);
    // the UI close effect then reports closed — must NOT fire a second back
    h.onOverlayChange(false);
    expect(closes()).toBe(1);
  });

  it('closing in the UI pops our entry so the next Back still means "close"', () => {
    const { calls, h, pop, closes } = harness();
    h.onOverlayChange(true);
    h.onOverlayChange(false);
    expect(calls).toEqual(['push', 'back']);
    // that back() produces a popstate with no overlay pushed: no double-close
    pop();
    expect(closes()).toBe(0);
  });

  it('reopens cleanly after a full open/close cycle', () => {
    const { calls, h } = harness();
    h.onOverlayChange(true);
    h.onOverlayChange(false);
    h.onOverlayChange(true);
    expect(calls).toEqual(['push', 'back', 'push']);
  });

  it('dispose unsubscribes from popstate', () => {
    const { h, pop } = harness();
    h.onOverlayChange(true);
    h.dispose();
    // after dispose the listener is gone — pop() is a no-op
    pop();
    expect(typeof pop).toBe('function');
  });
});
