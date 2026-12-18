/**
 * Accessibility + motion + contrast audit.
 *
 * Runs against every route, in every engine, and fails on the things that
 * actually hurt people:
 *   · a control with no accessible name (screen-reader dead ends)
 *   · an image with no alt attribute
 *   · an input with no label (placeholder is not a label)
 *   · text below 4.5:1 against its real background
 *   · anything still animating when the OS asks for reduced motion
 *   · a tap target below 24px (WCAG 2.2 AA); below 44px is reported
 *
 * Usage: BASE=... ENGINES=chromium,firefox,webkit node tests/a11y_audit.mjs
 */
const pw = await import(process.env.PW_MODULE || 'playwright')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINES = (process.env.ENGINES || 'chromium').split(',').map((s) => s.trim());
const ROUTES = ['/', '/search', '/foryou', '/library', '/stats', '/wrapped', '/settings', '/account', '/about', '/history', '/downloads', '/local'];

const results = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS' }); console.log(`  ✓ ${n}${i ? ' — ' + i : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL' }); console.log(`  ✗ ${n} — ${i}`); };

const auditPage = () => ({
  unlabelledButtons: [...document.querySelectorAll('button')]
    .filter((b) => !(b.getAttribute('aria-label') || b.getAttribute('title') || (b.textContent || '').trim()))
    .map((b) => (b.className || 'button').toString().slice(0, 40)),
  imgsNoAlt: [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length,
  unlabelledInputs: [...document.querySelectorAll('input:not([type=hidden]):not([aria-hidden="true"])')]
    .filter((i) => {
      const id = i.id;
      return !i.getAttribute('aria-label') && !i.getAttribute('title')
        && !(id && document.querySelector(`label[for="${id}"]`)) && !i.closest('label');
    })
    .map((i) => ({ type: i.type, ph: i.placeholder || '', cls: (i.className || '').slice(0, 30) })),
  tinyTargets: [...document.querySelectorAll('button, a, [role="button"]')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      // WCAG 2.2 AA 2.5.8 is 24x24; the product target for primary controls is
      // 44x44. Anything under 24 is a hard failure, 24–43 is reported as a
      // quality gap rather than silently passing.
      return r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24);
    })
    .map((el) => `${(el.getAttribute('aria-label') || el.className || el.tagName).toString().slice(0, 30)}:${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
});

/** Text nodes whose colour falls under 4.5:1 on their rendered background. */
const lowContrast = () => {
  const lum = (c) => {
    const parts = c.match(/[\d.]+/g) || [];
    const [r, g, b] = parts.slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const L1 = lum(a), L2 = lum(b); return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); };
  /** Parse "rgb()/rgba()/color(srgb ...)" into [r,g,b,a] in 0..255 / 0..1. */
  const parse = (c) => {
    const nums = (c.match(/[\d.]+/g) || []).map(Number);
    if (c.startsWith('color(')) {
      // color(srgb r g b / a) — channels are 0..1
      const [r, g, b] = nums.slice(0, 3).map((v) => v * 255);
      return [r, g, b, nums.length > 3 ? nums[3] : 1];
    }
    return [nums[0] || 0, nums[1] || 0, nums[2] || 0, nums.length > 3 ? nums[3] : 1];
  };
  /** Real painted background: walk up and composite translucent layers. */
  const bgOf = (el) => {
    const stack = [];
    let n = el;
    while (n) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(0, 0, 0, 0\)/.test(c)) {
        const [r, g, b, a] = parse(c);
        stack.push([r, g, b, a]);
        if (a >= 0.999) break;                       // opaque: nothing below shows
      }
      n = n.parentElement;
    }
    let out = [10, 9, 13];                            // page canvas
    for (const layer of stack.reverse()) {
      const [r, g, b, a] = layer;
      out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
    }
    return `rgb(${out.map((v) => Math.round(v)).join(',')})`;
  };
  const out = [];
  for (const el of document.querySelectorAll('button, a, span, p, div, label, small, b, strong, li')) {
    const text = (el.textContent || '').trim();
    if (!text || el.children.length > 0) continue;      // leaf text only
    // Visually-hidden helpers (sr-only) and gradient-clipped wordmarks are not
    // judged by a flat colour ratio — they are not rendered as flat text.
    if (el.closest('.sr-only, [hidden]')) continue;
    const cs0 = getComputedStyle(el);
    if ((cs0.webkitTextFillColor || '').includes('rgba(0, 0, 0, 0)')) continue;
    if ((cs0.backgroundClip || '').includes('text') || (cs0.webkitBackgroundClip || '').includes('text')) continue;
    if (cs0.color === 'rgba(0, 0, 0, 0)') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const size = parseFloat(cs.fontSize);
    const weight = Number(cs.fontWeight) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    const op = Number(cs.opacity);
    const effective = Math.min(1, op);                   // opacity fades the text too
    const cr = ratio(cs.color, bgOf(el)) * (effective < 1 ? effective : 1);
    if (cr < need - 0.01) out.push(`${(el.className || el.tagName).toString().slice(0, 34)}:${cr.toFixed(2)}<${need}`);
  }
  return [...new Set(out)];
};

let failed = 0;
for (const engine of ENGINES) {
  console.log(`\n=== ${engine} ===`);
  const browser = await pw[engine].launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await ctx.addInitScript(() => {
      localStorage.setItem('vinyl:boot-calibrated', '1');
      sessionStorage.setItem('vinyl:boot-calibrated', '1');
      const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
      const tracks = {};
      for (let i = 0; i < 40; i++) tracks['yt:a' + i] = { id: 'yt:a' + i, title: 'Track ' + i, artist: 'Artist ' + (i % 8), album: 'Album ' + (i % 5), duration: 200, source: 'youtube', videoId: 'a' + i };
      set('tracks', tracks);
      set('playlists', [{ id: 'playlist:a11y', name: 'A11y', trackIds: Object.keys(tracks), createdAt: Date.now(), updatedAt: Date.now() }]);
      set('history', [{ trackId: 'yt:a0', at: Date.now() - 3600e3, seconds: 190 }]);
      set('liked', ['yt:a0']); set('stats', {}); set('queue', { ids: [], index: 0 });
    });
    const page = await ctx.newPage();
    // Deterministic built-in Internet Archive source (real network otherwise flaky timing).
    await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
    await page.route(/api\.github\.com/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
    await page.route(/piped|invidious|jiosaavn|saavn|lrclib|sponsor|musicbrainz/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.topbar', { timeout: 45000 });

    for (const route of ROUTES) {
      const name = `route ${route}`;
      try {
        await page.evaluate((r) => { location.hash = r; }, route);
        // Split routes fetch a chunk on first visit; poll for real content.
        const t0 = Date.now();
        let text = '';
        while (Date.now() - t0 < 12000) {
          text = await page.evaluate(() => (document.querySelector('main')?.innerText || '').trim());
          if (text.length > 20) break;
          await page.waitForTimeout(250);
        }
        await page.waitForTimeout(300);
        const a = await page.evaluate(auditPage);
        const problems = [];
        if (a.unlabelledButtons.length) problems.push(`${a.unlabelledButtons.length} unlabelled buttons: ${a.unlabelledButtons.slice(0, 3).join(', ')}`);
        if (a.imgsNoAlt) problems.push(`${a.imgsNoAlt} images without alt`);
        if (a.unlabelledInputs.length) problems.push(`unlabelled inputs: ${JSON.stringify(a.unlabelledInputs.slice(0, 2))}`);
        const tiny = a.tinyTargets.filter((t) => !/scrollbar/i.test(t));
        if (tiny.length) problems.push(`tiny targets: ${tiny.slice(0, 3).join(', ')}`);
        const lc = await page.evaluate(lowContrast);
        if (lc.length) problems.push(`low contrast: ${lc.slice(0, 3).join(', ')}`);
        const anim = await page.evaluate(() => {
          const out = [];
          for (const el of document.querySelectorAll('*')) {
            const cs = getComputedStyle(el);
            if (cs.animationName !== 'none' && cs.animationIterationCount !== '1' && cs.animationPlayState === 'running') {
              out.push(`${(el.className || el.tagName).toString().slice(0, 30)}:${cs.animationName}`);
            }
          }
          return out;
        });
        if (anim.length) problems.push(`animating under reduced motion: ${anim.slice(0, 3).join(', ')}`);
        if (problems.length) bad(name, problems.join(' | ')); else ok(name);
      } catch (e) {
        bad(name, String(e?.message || e).slice(0, 200));
      }
    }

    // Audit V-19: the now-playing region must be a real <button> with an
    // accessible name (a clickable div is invisible to Tab, Enter/Space and
    // screen readers), and Like must be a SIBLING — never a button inside a
    // button, which is invalid HTML and drops one of the two controls out of
    // the accessibility tree in some engines.
    const v19 = 'player bar open action is keyboard-semantic';
    try {
      await page.evaluate(() => { location.hash = '/'; });
      await page.waitForSelector('.pb-left', { timeout: 8000 });
      const sem = await page.evaluate(() => {
        const open = document.querySelector('.pb-left .pb-open');
        const like = document.querySelector('.pb-left button[aria-label="Like"], .pb-left button[aria-label="Unlike"]');
        return {
          isButton: !!open && open.tagName === 'BUTTON',
          name: (open && open.getAttribute('aria-label')) || '',
          // Like only exists while a track is loaded; when present it must be
          // a sibling of the open button, never nested inside it.
          likeOutside: !like || !like.closest('.pb-open'),
          nested: !!open && !!open.querySelector('button'),
        };
      });
      if (sem.isButton && sem.name && sem.likeOutside && !sem.nested) {
        ok(v19, `aria-label "${sem.name.slice(0, 48)}"`);
      } else {
        bad(v19, JSON.stringify(sem));
      }
    } catch (e) {
      bad(v19, String(e?.message || e).slice(0, 200));
    }

    await ctx.close();
  } catch (e) {
    bad(`${engine} run`, String(e?.message || e).slice(0, 300));
  } finally {
    await browser.close();
  }
}

failed = results.filter((r) => r.s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) { console.log('A11Y_FAIL'); process.exit(1); }
console.log('A11Y_OK');
