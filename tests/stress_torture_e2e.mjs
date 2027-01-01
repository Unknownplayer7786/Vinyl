/**
 * Deep torture pass — scenarios the happy-path sweeps don't cover:
 *   · saved-settings migration strips dead instances (no requests to them)
 *   · US -> IN region migration fires (trending requests use India queries)
 *   · theme cycling through every Settings option + accent ROLL spam
 *   · queue move/remove spam to both extremes (empty-queue state)
 *   · offline reload from the service-worker precache, then recovery
 *   · resize storm across phone/tablet/desktop widths (no h-overflow)
 *   · rapid route hopping (no stuck screens, no page errors)
 *
 * Run: BASE=http://localhost:4175 node tests/stress_torture_e2e.mjs
 */
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';
const results = [];
const pageErrors = [];
let failures = 0;

function check(name, ok, info = '') {
  results.push({ name, ok, info });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ' — ' + info : ''}`);
  if (!ok) failures++;
}

function wirePage(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`[${label}] ${String(e.message).slice(0, 160)}`));
}

const browser = await chromium.launch();

// ---------- 1. Settings migration: dead instances stripped, US -> IN ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    localStorage.setItem('vinyl:settings', JSON.stringify({
      country: 'US',
      saavnInstances: ['https://saavn.sumit.co'],
      losslessInstances: ['https://bitchord-monochrome-addon.onrender.com'],
    }));
  });
  const page = await ctx.newPage();
  wirePage(page, 'migration');
  const urls = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  await page.goto(BASE + '/#/search?q=arijit%20singh', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);
  const deadHits = urls.filter((u) => u.includes('saavn.sumit.co') || u.includes('bitchord-monochrome'));
  check('migration: zero requests to dead instances', deadHits.length === 0, `${deadHits.length} hits`);
  const indiaHits = urls.filter((u) => u.includes('india'));
  check('migration: US default migrated to IN trending queries', indiaHits.length > 0, `${indiaHits.length} india requests`);
  await ctx.close();
}

// ---------- 2. Queue spam: move-to-end extremes, remove-all, empty state ----------
{
  const seed = () => {
    const tracks = {};
    const ids = [];
    for (let n = 1; n <= 12; n++) {
      const nn = String(n).padStart(2, '0');
      const id = `yt:t${nn}`;
      ids.push(id);
      tracks[id] = { id, title: `Track ${nn}`, artist: `Artist ${nn}`, duration: 200, source: 'youtube', videoId: `t${nn}`, thumbnail: '' };
    }
    localStorage.setItem('vinyl:tracks', JSON.stringify(tracks));
    localStorage.setItem('vinyl:queue', JSON.stringify({ ids, index: 0 }));
  };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(seed);
  const page = await ctx.newPage();
  wirePage(page, 'queue');
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  await page.getByRole('button', { name: /queue/i }).first().click();
  await page.waitForSelector('.queue-item', { timeout: 10000 });
  const titles = () => page.evaluate(() => [...document.querySelectorAll('.queue-item .track-title')].map((e) => e.textContent.trim()));
  const before = await titles();
  check('queue spam: seeded 12 items', before.length === 12, before.slice(0, 3).join(', '));
  for (let k = 0; k < 11; k++) {
    await page.evaluate(() => {
      const items = [...document.querySelectorAll('.queue-item')];
      const item = items.find((e) => e.textContent.includes('Track 01'));
      item?.querySelector('button[aria-label^="Move "][aria-label$=" down"]')?.click();
    });
    await page.waitForTimeout(140);
  }
  const after = await titles();
  check('queue spam: first track moved to the end in 11 moves', after[0] === 'Track 02' && after[11] === 'Track 01', `${after[0]} ... ${after[11]}`);
  for (let k = 0; k < 12; k++) {
    await page.evaluate(() => {
      const item = document.querySelector('.queue-item');
      item?.querySelector('button[aria-label="Remove"]')?.click();
    });
    await page.waitForTimeout(110);
  }
  const remaining = await page.locator('.queue-item').count();
  check('queue spam: remove-all reaches empty state cleanly', remaining === 0, `remaining=${remaining}`);
  await ctx.close();
}

// ---------- 3. Theme cycling + accent ROLL spam ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  wirePage(page, 'themes');
  await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  await page.waitForSelector('select', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  const options = await page.evaluate(() => {
    const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'light'));
    return sel ? [...sel.options].map((o) => o.value) : [];
  });
  check('themes: settings theme select found', options.length >= 3, options.join(','));
  for (const value of options) {
    await page.evaluate((v) => {
      const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'light'));
      if (!sel) return;
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await page.waitForTimeout(450);
    const attr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const themeOk = value === 'system' ? (attr === 'light' || attr === 'dark') : attr === value;
    check(`themes: applies "${value}"`, themeOk, `data-theme=${attr}`);
  }
  // Accent ROLL spam (settings accent roller) — must never error or wedge.
  await page.waitForTimeout(600);
  const roll = page.getByRole('button', { name: /^roll$/i }).first();
  if (await roll.count()) {
    for (let k = 0; k < 6; k++) {
      await roll.click().catch(() => {});
      await page.waitForTimeout(160);
    }
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
    check('themes: accent ROLL spam survives', /^#[0-9a-f]{6}$/i.test(accent), `--accent=${accent}`);
  } else {
    check('themes: accent ROLL button present', false, 'not found');
  }
  await ctx.close();
}

// ---------- 4. Offline SW boot + recovery, resize storm, rapid nav ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  wirePage(page, 'offline');
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  const swReady = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return false;
    try {
      await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
      ]);
      return true;
    } catch { return false; }
  });
  check('offline: service worker ready', swReady);
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const offlineKids = await page.evaluate(() => document.querySelector('#root')?.children.length || 0).catch(() => 0);
  check('offline: shell boots from precache with no network', offlineKids > 0, `rootChildren=${offlineKids}`);
  await ctx.setOffline(false);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  check('offline: recovery after reconnect', true);

  // Resize storm on the search route.
  await page.goto(BASE + '/#/search?q=daft%20punk', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);
  let overflowFree = true;
  for (const [w, h] of [[320, 568], [1440, 900], [390, 844], [768, 1024], [1024, 768], [320, 568]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(450);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 1) overflowFree = false;
  }
  check('resize storm: no horizontal overflow at any width', overflowFree);

  // Rapid route hopping.
  for (let round = 0; round < 2; round++) {
    for (const label of ['Search', 'Library', 'Home', 'For You']) {
      await page.getByRole('button', { name: new RegExp(label, 'i') }).first().click().catch(() => {});
      await page.waitForTimeout(90);
    }
  }
  await page.waitForTimeout(2000);
  const mainKids = await page.evaluate(() => document.querySelector('main')?.children.length || 0);
  check('rapid nav: lands on a rendered screen', mainKids > 0, `mainChildren=${mainKids}`);
  await ctx.close();
}

// ---------- 5. Home hero toggle: compact header default, vinyl opt-in ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  wirePage(page, 'hero-toggle');
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('#root > *', { timeout: 30000 });
  await page.waitForTimeout(1500);
  const topCount = await page.locator('.home-top').count();
  const heroCount = await page.locator('.hero').count();
  check('hero toggle: compact header by default, no vinyl block', topCount === 1 && heroCount === 0, `home-top=${topCount} hero=${heroCount}`);
  const greet = await page.locator('.home-top h1').textContent().catch(() => '');
  check('hero toggle: greeting header rendered', /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) (morning|afternoon|evening|night)$/.test((greet || '').trim()), (greet || '').trim());
  await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1200);
  const row = page.locator('.setting-row', { hasText: 'Spinning vinyl hero on Home' });
  check('hero toggle: settings row present', (await row.count()) === 1);
  await row.locator('label.switch').click();
  await page.waitForTimeout(700);
  const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('vinyl:settings') || '{}').showHomeVinyl; } catch { return null; } });
  check('hero toggle: enabling persists to settings', saved === true, `showHomeVinyl=${saved}`);
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.hero-spinner', { timeout: 15000 }).catch(() => {});
  const heroOn = await page.locator('.hero .hero-spinner').count();
  const topOff = await page.locator('.home-top').count();
  check('hero toggle: vinyl block returns when enabled', heroOn === 1 && topOff === 0, `spinner=${heroOn} home-top=${topOff}`);
  await ctx.close();
}

await browser.close();
console.log(`\nTORTURE: ${results.filter((r) => r.ok).length}/${results.length} passed`);
if (pageErrors.length) {
  console.log('PAGE ERRORS:');
  for (const e of pageErrors.slice(0, 10)) console.log(' - ' + e);
} else {
  console.log('PAGE ERRORS: none');
}
console.log(failures === 0 && pageErrors.length === 0 ? 'STRESS_TORTURE_OK' : 'STRESS_TORTURE_FAIL');
process.exit(failures === 0 && pageErrors.length === 0 ? 0 : 1);
