import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const errors = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.hero', { timeout: 15000 });
console.log('TITLE', await page.title());

// Play demo library
await page.getByRole('button', { name: /Play demo library/i }).click();
await page.waitForTimeout(3500);
const pbTitle = await page.locator('.pb-title').first().textContent();
console.log('NOW_PLAYING', pbTitle);
const playing = await page.evaluate(() => {
  const audios = Array.from(document.querySelectorAll('audio'));
  return audios.map(a => ({ src: (a.currentSrc||'').slice(0,60), paused: a.paused, time: a.currentTime, ready: a.readyState }));
});
console.log('AUDIO', JSON.stringify(playing));

// Open full player
await page.locator('.pb-left').first().click();
await page.waitForTimeout(800);
console.log('FULL_PLAYER_OPEN', await page.locator('.full-player.open').count());
await page.screenshot({ path: 'docs/screenshot-desktop.png', fullPage: false });

// Lyrics tab
await page.getByRole('button', { name: 'Lyrics', exact: true }).click();
await page.waitForTimeout(1500);
console.log('LYRICS_PANEL', (await page.locator('.fp-tab-body').textContent() || '').slice(0, 120));

// Queue tab
await page.getByRole('button', { name: 'Queue', exact: true }).click();
await page.waitForTimeout(400);
console.log('QUEUE_ITEMS', await page.locator('.queue-item').count());

// Close full player, mobile viewport
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(600);
await page.screenshot({ path: 'docs/screenshot-mobile.png', fullPage: false });
console.log('MOBILE_NAV_VISIBLE', await page.locator('.mobile-nav').isVisible());

// Search page (network may fail; just ensure it renders)
await page.goto(BASE + '/#/search?q=daft%20punk', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
console.log('SEARCH_RESULTS', await page.locator('.track-row').count());

// Settings page
await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
console.log('SETTINGS_SECTIONS', await page.locator('.settings-section').count());

console.log('CONSOLE_ERRORS', JSON.stringify(errors.slice(0, 12)));
await browser.close();
if (!pbTitle || pbTitle === 'Nothing playing') { console.error('FAIL: demo playback did not start'); process.exit(1); }
console.log('E2E_OK');
