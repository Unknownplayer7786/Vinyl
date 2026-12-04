import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const errors = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

// Seed a taste profile + a followed artist + a mirrored playlist before the app boots.
const NOW = Date.now();
const DAY = 86400000;
const seedTracks = {
  'demo:outfoxing': { id: 'demo:outfoxing', title: 'Outfoxing', artist: 'MDN Demo', duration: 156, source: 'demo', url: 'https://mdn.github.io/webaudio-examples/audio-basics/outfoxing.mp3' },
  'yt1': { id: 'yt1', title: 'Blinding Lights', artist: 'The Weeknd', duration: 202, source: 'youtube', videoId: 'J7p4bzqLvCw', channelId: 'UCF_fIMm2V1s7yXrZ7lWvI8g', addedAt: NOW - DAY },
  'yt2': { id: 'yt2', title: 'Instant Crush', artist: 'Daft Punk', duration: 337, source: 'youtube', videoId: 'khnokW3Mw24', channelId: 'UC_kRDKYrUlrbtrSiyu5Tflg', addedAt: NOW - DAY },
};
const seedHistory = [
  { trackId: 'yt1', at: NOW - DAY, seconds: 200, duration: 202, completed: 0.99, skipped: false },
  { trackId: 'yt1', at: NOW - 2 * DAY, seconds: 202, duration: 202, completed: 1, skipped: false },
  { trackId: 'yt2', at: NOW - 3 * DAY, seconds: 330, duration: 337, completed: 0.98, skipped: false },
  { trackId: 'yt2', at: NOW - 4 * DAY, seconds: 8, duration: 337, completed: 0.02, skipped: true },
];
const seedStats = {
  'yt1': { trackId: 'yt1', count: 2, seconds: 402, lastPlayed: NOW - DAY, skips: 0 },
  'yt2': { trackId: 'yt2', count: 1, seconds: 338, lastPlayed: NOW - 3 * DAY, skips: 1 },
};
await page.addInitScript(({ tracks, history, stats, now, day }) => {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  set('tracks', tracks);
  set('history', history);
  set('stats', stats);
  set('liked', ['yt1']);
  set('searchHistory', ['daft punk', 'the weeknd', 'lofi beats']);
  set('following', [{ id: 'UC_kRDKYrUlrbtrSiyu5Tflg', name: 'Daft Punk', addedAt: now - day, auto: false }]);
  set('playlists', [{ id: 'playlist:remote1', name: 'Remote Mix', trackIds: ['yt1'], createdAt: now - day, updatedAt: now - day, remoteId: 'PLtest123', remoteKind: 'playlist', autoSync: true }]);
  set('sync', { lastAt: 0, running: false, error: null, nextAt: 0, seen: { 'artist:UC_kRDKYrUlrbtrSiyu5Tflg': ['yt2'], 'playlist:PLtest123': ['yt1'] } });
  set('drops', [
    { id: 'drop:1', trackId: 'yt2', sourceKind: 'artist', sourceId: 'UC_kRDKYrUlrbtrSiyu5Tflg', sourceName: 'Daft Punk', at: now - 3600000, seen: false },
    { id: 'drop:2', trackId: 'yt1', sourceKind: 'playlist', sourceId: 'PLtest123', sourceName: 'Remote Mix', at: now - 7200000, seen: false },
  ]);
  // Disable network auto-sync for this deterministic UI test (instances are unreachable in CI).
  set('settings', { autoSync: false, syncOnStart: false, personalization: true });
}, { tracks: seedTracks, history: seedHistory, stats: seedStats, now: NOW, day: DAY });

await page.goto(BASE + '/#/foryou', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.taste-card', { timeout: 15000 });
await page.waitForTimeout(1200);

console.log('PAGE_TITLE', await page.locator('.page-title').first().textContent());
console.log('TASTE_CARD', await page.locator('.taste-card').count());
console.log('CONFIDENCE', (await page.locator('.taste-confidence span').textContent() || '').trim());
console.log('DNA_CHIPS', await page.locator('.dna-chip').count());
console.log('GENRE_BARS', await page.locator('.genre-bar').count());
console.log('ARTIST_LINES', await page.locator('.artist-line').count());
console.log('CLOCK_BARS', await page.locator('.clock-bar').count());
console.log('METERS', await page.locator('.meter').count());

// Release radar drops feed + nav badge
console.log('DROPS_FEED', await page.locator('.drops-feed').count());
console.log('DROP_ROWS', await page.locator('.drop-row').count());
console.log('UNSEEN_DOTS', await page.locator('.drop-row.unseen').count());
console.log('NAV_BADGE', (await page.locator('.nav-item .nav-badge').first().textContent().catch(() => ''))?.trim());
// Mark all drops seen
await page.locator('.drops-feed button[aria-label="Mark all read"]').dispatchEvent('click');
await page.waitForTimeout(500);
console.log('UNSEEN_AFTER_MARK', await page.locator('.drop-row.unseen').count());

// Wait for suggestion cards (local build is synchronous; remote enrichment may add more)
await page.waitForSelector('.suggestion-card', { timeout: 15000 });
await page.waitForTimeout(1500);
const cards = await page.locator('.suggestion-card:not(.skeleton-card)').count();
console.log('SUGGESTION_CARDS', cards);
console.log('FIRST_CARD_TITLE', (await page.locator('.suggestion-title').first().textContent() || '').trim());
console.log('MATCH_BADGES', await page.locator('.match-badge').count());

// Open a suggestion preview modal
await page.locator('.suggestion-card:not(.skeleton-card)').first().click();
await page.waitForTimeout(600);
console.log('PREVIEW_MODAL', await page.locator('.modal').count());
console.log('PREVIEW_TRACKS', await page.locator('.modal .track-row').count());
await page.locator('.modal button[aria-label], .modal .icon-btn').first().click();
await page.waitForTimeout(400);
console.log('MODAL_CLOSED', (await page.locator('.modal-scrim').count()) === 0);

// Save a suggestion to library (flush debounced persist first)
await page.waitForTimeout(400);
const namesBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').map((p) => p.name));
await page.locator('.suggestion-card:not(.skeleton-card)').first().locator('button[aria-label="Save to library"]').dispatchEvent('click');
await page.waitForTimeout(900);
const toastText = await page.locator('.toast').allTextContents().catch(() => []);
console.log('TOAST_AFTER_SAVE', JSON.stringify(toastText));
const namesAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').map((p) => p.name));
console.log('SAVE_SUGGESTION', JSON.stringify(namesBefore), '->', JSON.stringify(namesAfter));
const savedOk = namesAfter.length > namesBefore.length;

// Settings: personalization + sync sections present
await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(700);
const sections = await page.locator('.settings-section h3').allTextContents();
console.log('HAS_PERSONALIZATION', sections.some((s) => /Personalization/i.test(s)));
console.log('HAS_AUTOSYNC', sections.some((s) => /Auto-sync/i.test(s)));
console.log('SETTINGS_SECTIONS', sections.length);

// Mobile viewport: For You nav badge + layout
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(BASE + '/#/foryou', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.taste-card', { timeout: 15000 });
await page.waitForTimeout(800);
console.log('MOBILE_NAV_VISIBLE', await page.locator('.mobile-nav').isVisible());
console.log('MOBILE_FOR_YOU_NAV', await page.locator('.mobile-nav button', { hasText: 'For You' }).count());
await page.screenshot({ path: 'docs/screenshot-foryou-mobile.png', fullPage: false });

// Desktop screenshot of For You
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(500);
await page.screenshot({ path: 'docs/screenshot-foryou.png', fullPage: false });

console.log('CONSOLE_ERRORS', JSON.stringify(errors.slice(0, 12)));
await browser.close();
if (cards < 3) { console.error('FAIL: expected at least 3 suggestion cards'); process.exit(1); }
if (!savedOk) { console.error('FAIL: saving a suggestion did not create a playlist'); process.exit(1); }
console.log('FORYOU_E2E_OK');
