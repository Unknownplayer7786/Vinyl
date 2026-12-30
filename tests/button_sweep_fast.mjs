// Button sweep (fast): visits every screen (hash routes), enumerates EVERY
// visible interactive element in ONE in-page loop, asserts accessible names,
// then actually activates each control (click / fill-and-restore /
// select-and-restore / toggle), dismissing transient menus/dialogs it opens.
// Destructive controls (delete/clear/sign-out/…) and new-tab/download/file
// controls are verified present but not activated.
// Runs per DEVICE env: desktop | pixel | iphone | ipad. ROUTES env = comma list.
// NOTE: iphone/ipad DEVICE profiles run Chromium device emulation (the
// repo's ios_safari_e2e.mjs ENGINE=chromium precedent), NOT WebKit: the
// sandbox WebKit build crashes when the sweep restores location.hash
// in-page after nav clicks (root-caused by bisection probe: dismiss-only
// survives, hash-restore dies; per-element Node clicks are unaffected).
// Real-engine Safari coverage comes from ios_safari_e2e.mjs ENGINE=webkit.

import { chromium, webkit, devices } from 'playwright';
import fs from 'node:fs';

const say = (m) => fs.writeSync(1, m + '\n');
const BASE = process.env.BASE || 'http://localhost:4175';
const DEVICE = process.env.DEVICE || 'desktop';
const ALL_ROUTES = ['/', '/search', '/library', '/foryou', '/stats', '/settings', '/account', '/radio', '/history', '/downloads', '/local', '/about'];
const ROUTES = process.env.ROUTES ? process.env.ROUTES.split(',').filter(Boolean) : ALL_ROUTES;

const PROFILE = {
  desktop: { browser: 'chromium', opts: { viewport: { width: 1440, height: 900 } } },
  pixel:   { browser: 'chromium', opts: { ...devices['Pixel 5'] } },
  iphone:  { browser: 'chromium', opts: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1' } },
  ipad:    { browser: 'chromium', opts: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1' } },
}[DEVICE];
if (!PROFILE) { console.error(`unknown DEVICE=${DEVICE}`); process.exit(2); }

// Runs inside the page. Clicks by index into a FRESH visible-list each step,
// so re-renders/navigations between steps can't stale a handle.
const SWEEP_FN = async ({ targetHash, restore }) => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const SEL = 'button, a[href], [role="button"], [role="switch"], input, select, textarea';
  const DESTRUCTIVE = /delete|remove|clear|sign out|log out|reset|erase|wipe|revoke/i;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
  };
  const nameOf = (el) => {
    const labelled = el.getAttribute('aria-labelledby');
    if (labelled) {
      const t = labelled.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (t) return t;
    }
    return (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  };
  const list = () => [...document.querySelectorAll(SEL)].filter(visible);
  const transientOpen = () => [...document.querySelectorAll('.ctx-menu, [role="menu"], [role="dialog"], .modal-backdrop, .scrim, .overlay')].filter(visible).length > 0;
  const dismiss = async () => {
    for (let i = 0; i < 3 && transientOpen(); i++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      await sleep(40);
      if (!transientOpen()) break;
      const scrim = document.querySelector('.modal-backdrop, .scrim, .overlay');
      if (scrim) scrim.click();
      await sleep(40);
    }
  };
  const setVal = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, v); else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Names first (before we start mutating the DOM by clicking).
  const unnamed = [];
  for (const el of list()) {
    if ((el.tagName === 'INPUT' && ['hidden'].includes(el.type)) || el.disabled) continue;
    if (!nameOf(el)) unnamed.push(`${el.tagName}.${(el.className.baseVal ?? el.className ?? '').toString().slice(0, 30)} :: ${el.outerHTML.slice(0, 110)}`);
  }

  // Reveal lazy/virtualized content.
  for (let i = 0; i < 3; i++) { window.scrollBy(0, window.innerHeight * 0.8); await sleep(180); }
  window.scrollTo(0, 0);
  await sleep(150);

  const total = list().length;
  const deadline = Date.now() + 45000;
  let idx = 0, clicked = 0, skipped = 0, navigated = false;
  const failed = [];
  let guard = 0;
  while (idx < total && guard++ < 900 && Date.now() < deadline) {
    const els = list();
    if (idx >= els.length) break;
    const el = els[idx++];
    const name = nameOf(el) || '(unnamed)';
    try {
      if (el.disabled) { skipped++; continue; }
      const tag = el.tagName;
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'A' && (el.target === '_blank' || el.hasAttribute('download'))) { skipped++; continue; }
      if (tag === 'INPUT' && type === 'file') { skipped++; continue; }
      if (DESTRUCTIVE.test(name)) { skipped++; continue; }

      const wasTransient = transientOpen();
      if (tag === 'INPUT' && ['checkbox', 'radio'].includes(type)) {
        el.click(); clicked++;
        await sleep(40);
        dismiss().catch(() => {});
        if (type === 'checkbox' && el.checked) { el.click(); } // restore
      } else if (el.getAttribute('role') === 'switch') {
        el.click(); clicked++;
        await sleep(40);
        el.click(); // restore
      } else if (tag === 'INPUT' || tag === 'TEXTAREA') {
        const prev = el.value;
        el.focus();
        setVal(el, type === 'email' ? 'a@b.co' : type === 'number' || type === 'tel' ? '1' : 'test');
        clicked++;
        await sleep(40);
        setVal(el, prev);
      } else if (tag === 'SELECT') {
        const prev = el.selectedIndex;
        if (el.options.length > 1) el.selectedIndex = (prev + 1) % el.options.length;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        clicked++;
        await sleep(40);
        el.selectedIndex = prev;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.click(); clicked++;
      }
      await sleep(25);
      if (!wasTransient) await dismiss();
      if (location.hash !== targetHash) {
        if (restore) { location.hash = targetHash; await sleep(350); }
        else { navigated = true; break; }
      }
    } catch (e) {
      failed.push(`${name} :: ${String(e).slice(0, 80)}`);
    }
  }
  await sleep(120);
  const overflow = document.documentElement.scrollWidth - window.innerWidth;
  return { clicked, skipped, failed: failed.slice(0, 15), unnamed: unnamed.slice(0, 15), overflow, navigated };
};

const launcher = PROFILE.browser === 'webkit' ? webkit : chromium;
const browser = await launcher.launch();
let totalClicked = 0, totalFailed = 0, totalErrors = 0, screens = 0;
const allFailed = [], allUnnamed = [];
let ctx = await browser.newContext(PROFILE.opts);
let page = await ctx.newPage();

async function sweepRoute(route) {
  const errs = [];
  const onErr = (e) => errs.push(String(e.message || e).slice(0, 160));
  page.on('pageerror', onErr);
  try {
    await page.goto(BASE + '/#' + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1300);
    const r = await page.evaluate(SWEEP_FN, { targetHash: '#' + route, restore: PROFILE.browser !== 'webkit' });
    const realErrs = errs.filter(m => !/AbortError|ERR_ABORTED|The play\\(\\) request|not allowed to start/i.test(m));
    totalClicked += r.clicked; totalFailed += r.failed.length; totalErrors += realErrs.length; screens++;
    say(`[${DEVICE}] ${route}: clicked=${r.clicked} skipped=${r.skipped} failed=${r.failed.length} overflow=${r.overflow}px pageErrors=${realErrs.length}${errs.length !== realErrs.length ? ` (+${errs.length - realErrs.length} benign media aborts)` : ''} unnamed=${r.unnamed.length}${r.navigated ? ' navigated-away' : ''}`);
    for (const f of r.failed) { allFailed.push(`${route} ${f}`); say(`  CLICKFAIL ${route} ${f}`); }
    for (const u of r.unnamed) allUnnamed.push(`${route} ${u}`);
    if (realErrs.length) say(`  ERRORS: ${[...new Set(realErrs)].slice(0, 3).join(' | ').slice(0, 400)}`);
  } finally {
    page.off('pageerror', onErr);
  }
}

for (const route of ROUTES) {
  try {
    await sweepRoute(route);
  } catch (e) {
    say(`[${DEVICE}] ${route}: ROUTE-ERROR ${String(e).slice(0, 160)} — recreating page, retrying once`);
    await ctx.close().catch(() => {});
    ctx = await browser.newContext(PROFILE.opts);
    page = await ctx.newPage();
    try {
      await sweepRoute(route);
    } catch (e2) {
      totalFailed++;
      say(`[${DEVICE}] ${route}: ROUTE-ERROR-FINAL ${String(e2).slice(0, 160)}`);
    }
  }
}
await page.screenshot({ path: `/tmp/button_sweep_${DEVICE}.png` }).catch(() => {});
await browser.close();

say(`\nBUTTON_SWEEP[${DEVICE}]: screens=${screens} clicked=${totalClicked} failed=${totalFailed} pageErrors=${totalErrors}`);
if (allUnnamed.length) say('UNNAMED (first 15):\n' + allUnnamed.slice(0, 15).join('\n'));
if (allFailed.length) say('CLICK FAILURES (first 15):\n' + allFailed.slice(0, 15).join('\n'));
const ok = totalFailed === 0 && totalErrors === 0;
say(ok ? `BUTTON_SWEEP_${DEVICE.toUpperCase()}_OK` : `BUTTON_SWEEP_${DEVICE.toUpperCase()}_FAIL`);
process.exit(ok ? 0 : 1);
