/**
 * Verifies the requested behaviour end to end:
 *   device A builds a taste profile → connects cloud
 *   device B connects the same cloud → home rebuilds around that taste
 * Also asserts the legacy demo library never comes back through sync.
 *
 * Run: GH_TOKEN=<pat> node tests/cloud_home_e2e.mjs
 */
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const TOKEN = process.env.GH_TOKEN;
if (!TOKEN) { console.error('GH_TOKEN required'); process.exit(1); }

const NOW = Date.now();
const DAY = 86400000;
const ARTIST = 'The Weeknd';
const seedTracks = {
  'yt:wk1': { id: 'yt:wk1', title: 'Blinding Lights', artist: ARTIST, album: 'After Hours', duration: 200, source: 'youtube', videoId: '4NRXx6U8ABQ', addedAt: NOW - DAY },
  'yt:wk2': { id: 'yt:wk2', title: 'Save Your Tears', artist: ARTIST, album: 'After Hours', duration: 215, source: 'youtube', videoId: 'XXYlFuWEuKI', addedAt: NOW - DAY },
  'yt:wk3': { id: 'yt:wk3', title: 'Starboy', artist: ARTIST, album: 'Starboy', duration: 230, source: 'youtube', videoId: '34Na4j8AVgA', addedAt: NOW - 2 * DAY },
  'demo:old': { id: 'demo:old', title: 'Outfoxing', artist: 'MDN Web Audio', duration: 62, source: 'demo', url: 'https://example.com/a.mp3' },
};
const seedHistory = [
  { trackId: 'yt:wk1', at: NOW - DAY, seconds: 200, duration: 200, completed: 1, skipped: false },
  { trackId: 'yt:wk1', at: NOW - 2 * DAY, seconds: 198, duration: 200, completed: 0.99, skipped: false },
  { trackId: 'yt:wk2', at: NOW - 3 * DAY, seconds: 210, duration: 215, completed: 0.97, skipped: false },
  { trackId: 'yt:wk3', at: NOW - 4 * DAY, seconds: 228, duration: 230, completed: 0.99, skipped: false },
];
const seedStats = {
  'yt:wk1': { trackId: 'yt:wk1', count: 2, seconds: 398, lastPlayed: NOW - DAY, skips: 0 },
  'yt:wk2': { trackId: 'yt:wk2', count: 1, seconds: 210, lastPlayed: NOW - 3 * DAY, skips: 0 },
  'yt:wk3': { trackId: 'yt:wk3', count: 1, seconds: 228, lastPlayed: NOW - 4 * DAY, skips: 0 },
};

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];

async function device(seed) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(({ tracks, history, stats, now, day, withSeed }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    set('settings', { autoSync: false, syncOnStart: false, syncArtists: false, syncPlaylists: false });
    if (withSeed) {
      set('tracks', tracks); set('history', history); set('stats', stats);
      set('liked', ['yt:wk1', 'yt:wk2']);
      set('likedAt', { 'yt:wk1': now - day, 'yt:wk2': now - 3 * day });
      set('playlists', [{ id: 'playlist:demo', name: 'Vinyl Demo Library', description: '', trackIds: ['demo:old'], createdAt: now - day, updatedAt: now - day }]);
    }
  }, { tracks: seedTracks, history: seedHistory, stats: seedStats, now: NOW, day: DAY, withSeed: seed });
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  return { ctx, page };
}

async function connect(page) {
  await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.locator('input[type=password]').fill(TOKEN);
  await page.getByRole('button', { name: /connect & sync/i }).click();
  await page.waitForTimeout(14000);
  return page.locator('body').innerText();
}

console.log('── Device A: seed taste + connect ──');
const A = await device(true);
const demoBefore = await A.page.evaluate(() => ({
  demoTracks: Object.keys(JSON.parse(localStorage.getItem('vinyl:tracks') || '{}')).filter((k) => k.startsWith('demo:')).length,
  demoPlaylists: JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').filter((p) => p.id === 'playlist:demo').length,
}));
console.log('A_DEMO_PURGED_ON_LOAD', JSON.stringify(demoBefore));
if (demoBefore.demoTracks || demoBefore.demoPlaylists) { console.error('FAIL: demo survived load'); process.exit(1); }
const aBody = await connect(A.page);
console.log('A_CONNECTED', /signed in|connected as|Synced/i.test(aBody));
await A.page.waitForTimeout(6000);

console.log('── Device B: fresh device, same cloud ──');
const B = await device(false);
const bBody = await connect(B.page);
console.log('B_CONNECTED', /signed in|connected as|Synced/i.test(bBody));
await B.page.waitForTimeout(6000);

const pulled = await B.page.evaluate(() => ({
  tracks: Object.keys(JSON.parse(localStorage.getItem('vinyl:tracks') || '{}')).length,
  liked: JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length,
  history: JSON.parse(localStorage.getItem('vinyl:history') || '[]').length,
  demo: Object.keys(JSON.parse(localStorage.getItem('vinyl:tracks') || '{}')).filter((k) => k.startsWith('demo:')).length,
  demoPl: JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').filter((p) => p.id === 'playlist:demo').length,
}));
console.log('B_PULLED', JSON.stringify(pulled));

await B.page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await B.page.waitForTimeout(16000);
const homeText = await B.page.locator('#main-content').innerText();
const railTitles = await B.page.locator('.section-title').allTextContents();
console.log('B_HOME_SECTIONS', JSON.stringify(railTitles));
const personalized = /Because you play|for you|Your daily mix/i.test(homeText);
const artistAware = homeText.includes(ARTIST);
const cloudPill = await B.page.locator('.taste-pill.synced').count();
console.log('B_PERSONALIZED', personalized, '| ARTIST_AWARE', artistAware, '| CLOUD_PILL', cloudPill);
console.log('B_RAILS', await B.page.locator('.rail').count());
await B.page.screenshot({ path: 'docs/cloud-personalized-home.png' });

await A.ctx.close(); await B.ctx.close(); await browser.close();
console.log('PAGE_ERRORS', JSON.stringify(errors.slice(0, 5)));

const pass = pulled.liked >= 2 && pulled.history >= 4 && pulled.demo === 0 && pulled.demoPl === 0
  && personalized && artistAware && cloudPill === 1 && errors.length === 0;
console.log(pass ? 'CLOUD_HOME_OK' : 'CLOUD_HOME_FAILED');
process.exit(pass ? 0 : 1);
