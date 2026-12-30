// Keyboard + focus audit (better-accessibility): skip link is first and
// lands focus on <main>; route changes set document.title; modal dialogs
// trap Tab and restore focus to the trigger on close; queue reorder has a
// button alternative to drag (WCAG 2.5.7); 320px reflow has no x-overflow.
import { chromium } from 'playwright';
import fs from 'node:fs';

const say = (m) => fs.writeSync(1, m + '\n');
const BASE = process.env.BASE || 'http://localhost:4175';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok });
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const seed = () => {
  const tracks = {
    'yt:aaa': { id: 'yt:aaa', title: 'Alpha Song', artist: 'Artist A', duration: 200, source: 'youtube', videoId: 'aaa', thumbnail: '' },
    'yt:bbb': { id: 'yt:bbb', title: 'Beta Song', artist: 'Artist B', duration: 210, source: 'youtube', videoId: 'bbb', thumbnail: '' },
    'yt:ccc': { id: 'yt:ccc', title: 'Gamma Song', artist: 'Artist C', duration: 220, source: 'youtube', videoId: 'ccc', thumbnail: '' },
  };
  localStorage.setItem('vinyl:tracks', JSON.stringify(tracks));
  localStorage.setItem('vinyl:queue', JSON.stringify({ ids: ['yt:aaa', 'yt:bbb', 'yt:ccc'], index: 0 }));
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(seed);
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 160)));

// 1. Skip link is the first focusable element and lands focus on <main>.
await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1300);
await page.keyboard.press('Tab');
const firstFocus = await page.evaluate(() => document.activeElement?.className || '');
check('skip link is first focusable element', String(firstFocus).includes('skip-link'), `active=${firstFocus}`);
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
const afterSkip = await page.evaluate(() => document.activeElement?.id || '');
check('skip link moves focus to main landmark', afterSkip === 'main-content', `active=${afterSkip}`);

// 2. Route titles update on navigation.
await page.locator('.sidebar-nav').getByText('Search', { exact: true }).first().click().catch(() => {});
await page.waitForTimeout(500);
check('route title: Search', (await page.title()) === 'Search · Vinyl', await page.title());
await page.keyboard.press('Tab'); // focus somewhere harmless

// 3. PlaylistEditor dialog: traps Tab, Escape closes, focus restored.
await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1300);
const newBtn = page.locator('button[aria-label="New playlist"]').first();
await newBtn.focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
const dialog = page.locator('.modal[aria-label="Playlist details"]');
check('playlist dialog opens from keyboard', await dialog.isVisible().catch(() => false));
const focusInside = await page.evaluate(() => {
  const d = document.querySelector('.modal[aria-label="Playlist details"]');
  return !!d && d.contains(document.activeElement);
});
check('focus moved inside dialog on open', focusInside);
let trapped = true;
for (let i = 0; i < 14; i++) {
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => {
    const d = document.querySelector('.modal[aria-label="Playlist details"]');
    return !!d && d.contains(document.activeElement);
  });
  if (!inside) { trapped = false; break; }
}
check('Tab cycles inside dialog (focus trap)', trapped);
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
const dialogGone = await page.locator('.modal[aria-label="Playlist details"]').count() === 0;
check('Escape closes dialog', dialogGone);
const restored = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '');
check('focus restored to trigger on close', restored === 'New playlist', `active=${restored}`);

// 4. Queue: move buttons exist and actually reorder (drag alternative).
await page.locator('button[aria-label="Queue"]').first().click().catch(() => {});
await page.waitForTimeout(600);
const firstTitle = async () => page.evaluate(() => document.querySelector('.queue-item .track-title')?.textContent || '');
const before = await firstTitle();
const moved = await page.evaluate(() => {
  const item = document.querySelector('.queue-item');
  const btn = item?.querySelector('button[aria-label^="Move "][aria-label$=" down"]');
  if (!btn || btn.disabled) return false;
  btn.click();
  return true;
});
await page.waitForTimeout(300);
const after = await firstTitle();
check('queue Move-down button reorders without drag', moved && before !== after && after === 'Beta Song', `${before} -> ${after}`);

// 5. 320px reflow: no horizontal overflow on any screen.
const ctx320 = await browser.newContext({ viewport: { width: 320, height: 640 } });
const page320 = await ctx320.newPage();
const ROUTES = ['/', '/search', '/library', '/foryou', '/stats', '/settings', '/account', '/radio', '/history', '/downloads', '/local', '/about'];
const overflowRoutes = [];
for (const route of ROUTES) {
  await page320.goto(BASE + '/#' + route, { waitUntil: 'domcontentloaded' });
  await page320.waitForTimeout(900);
  const overflow = await page320.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) overflowRoutes.push(`${route}:${overflow}px`);
}
check('no x-overflow at 320px on all screens', overflowRoutes.length === 0, overflowRoutes.join(', ') || 'all 12 clean');
await ctx320.close();

check('no page errors during walk', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
await browser.close();

const failed = results.filter((r) => !r.ok);
say(`\nKEYBOARD_WALK: ${results.length - failed.length}/${results.length} passed`);
say(failed.length ? 'KEYBOARD_WALK_FAIL' : 'KEYBOARD_WALK_OK');
process.exit(failed.length ? 1 : 0);
