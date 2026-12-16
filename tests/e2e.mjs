// Functional end-to-end test. Visual capture lives in tests/design_shots.mjs
// and tests/responsive_audit.mjs; this container's headless GPU stack reports
// command-buffer failures, so raster-heavy captures are kept out of the
// functional path.
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4173';
const errors = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.hero', { timeout: 15000 });
console.log('TITLE', await page.title());

// Play a real trending track. The hero's primary button plays the trending
// fallback directly — the first .card on Home is now a mood-mix card, whose
// click goes through a network search queue instead of starting playback.
await page.waitForSelector('.card', { timeout: 25000 });
await page.locator('.hero-actions .btn').first().click();
await page.waitForTimeout(9000);
const pbTitle = await page.locator('.pb-title').first().textContent();
console.log('NOW_PLAYING', pbTitle);
const playing = await page.evaluate(() => {
  const audios = Array.from(document.querySelectorAll('audio'));
  return audios.map(a => ({ src: (a.currentSrc||'').slice(0,60), paused: a.paused, time: a.currentTime, ready: a.readyState }));
});
console.log('AUDIO', JSON.stringify(playing));

// Open full player
await page.locator('.pb-left').first().click();
await page.waitForSelector('.full-player.open', { timeout: 10000 });
await page.waitForTimeout(700);
console.log('FULL_PLAYER_OPEN', await page.locator('.full-player.open').count());

// Lyrics tab
await page.locator('.fp-tab', { hasText: 'Lyrics' }).click();
await page.waitForTimeout(1500);
console.log('LYRICS_PANEL', (await page.locator('.fp-tab-body').textContent() || '').slice(0, 120));

// Queue tab
await page.locator('.fp-tab', { hasText: 'Queue' }).click();
await page.waitForTimeout(1400);
console.log('QUEUE_ITEMS', await page.locator('.queue-item').count());

// Close full player, mobile viewport
await page.keyboard.press('Escape');
// Let the sheet's close transition finish before re-laying out at a new size;
// resizing mid-transition stresses this container's software rasteriser.
await page.waitForSelector('.full-player:not(.open)', { timeout: 10000 });
await page.waitForTimeout(1000);
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(900);
console.log('MOBILE_NAV_VISIBLE', await page.locator('.mobile-nav').isVisible());

// Search page (network may fail; just ensure it renders)
await page.goto(BASE + '/#/search?q=daft%20punk', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
console.log('SEARCH_RESULTS', await page.locator('.track-row').count());

// Settings page
await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(800);
console.log('SETTINGS_SECTIONS', await page.locator('.settings-section').count());

// Separate our own failures from upstream noise. YouTube's embedded player
// emits ad-telemetry CORS errors and report-only CSP notices from inside its
// own frame; they are not actionable here and would bury a real regression.
const host = new URL(BASE).host;
const ours = errors.filter((t) => {
  if (/^\[Report Only\]/.test(t)) return false;
  if (/^Failed to load resource/.test(t)) return false;
  if (/Permissions policy violation/.test(t)) return false;
  const urls = t.match(/https?:\/\/[^\s'"]+/g) || [];
  if (urls.length && !urls[0].includes(host)) return false;
  return true;
});
console.log('UPSTREAM_NOISE', errors.length - ours.length);
console.log('CONSOLE_ERRORS', JSON.stringify(ours.slice(0, 8).map((t) => t.slice(0, 200))));
await browser.close();
if (!pbTitle || pbTitle === 'Nothing playing') { console.error('FAIL: chart playback did not start'); process.exit(1); }
console.log('E2E_OK');
