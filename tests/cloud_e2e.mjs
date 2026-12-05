import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const TOKEN = process.env.GH_TOKEN || '';
if (!TOKEN) { console.log('SKIP: GH_TOKEN not set'); process.exit(0); }

const NOW = Date.now();
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];

function attach(page) {
  page.on('pageerror', (e) => errors.push(String(e)));
}

async function seed(page, data) {
  await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
  await page.evaluate((d) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    set('tracks', d.tracks); set('playlists', d.playlists); set('liked', d.liked);
    set('likedAt', d.likedAt); set('history', d.history); set('settings', { autoSync: false, syncOnStart: false });
    localStorage.removeItem('vinyl:account');
  }, data);
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function connect(page) {
  await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="password"]', { timeout: 15000 });
  await page.fill('input[type="password"]', TOKEN);
  await page.getByRole('button', { name: /Connect & sync/i }).click();
  await page.waitForSelector('.cloud-login', { timeout: 30000 });
  // wait for first push to complete
  await page.waitForFunction(() => {
    try { return JSON.parse(localStorage.getItem('vinyl:account') || '{}').lastPushAt > 0; } catch { return false; }
  }, { timeout: 30000 });
}

const readState = (page) => page.evaluate(() => ({
  playlists: JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').map((p) => p.name),
  liked: JSON.parse(localStorage.getItem('vinyl:liked') || '[]'),
  account: JSON.parse(localStorage.getItem('vinyl:account') || '{}'),
}));

const tracks = {
  yt1: { id: 'yt1', title: 'Blinding Lights', artist: 'The Weeknd', duration: 202, source: 'youtube', videoId: 'J7p4bzqLvCw', addedAt: NOW },
  yt2: { id: 'yt2', title: 'Instant Crush', artist: 'Daft Punk', duration: 337, source: 'youtube', videoId: 'khnokW3Mw24', addedAt: NOW },
};

// ---- Device A ----
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const A = await ctxA.newPage(); attach(A);
await seed(A, {
  tracks,
  playlists: [{ id: 'playlist:amix', name: 'A Mix', trackIds: ['yt1'], createdAt: NOW, updatedAt: NOW }],
  liked: ['yt1'], likedAt: { yt1: NOW },
  history: [{ trackId: 'yt1', at: NOW, seconds: 200, duration: 202, completed: 1, skipped: false }],
});
await connect(A);
const aState = await readState(A);
console.log('A_LOGIN', aState.account.login);
console.log('A_PUSHED', aState.account.lastPushAt > 0);
console.log('A_PLAYLISTS', JSON.stringify(aState.playlists));

// ---- Device B (fresh device) ----
const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
const B = await ctxB.newPage(); attach(B);
await seed(B, {
  tracks,
  playlists: [{ id: 'playlist:bmix', name: 'B Mix', trackIds: ['yt2'], createdAt: NOW, updatedAt: NOW }],
  liked: ['yt2'], likedAt: { yt2: NOW },
  history: [{ trackId: 'yt2', at: NOW, seconds: 300, duration: 337, completed: 1, skipped: false }],
});
await connect(B);
const bState = await readState(B);
console.log('B_PLAYLISTS_AFTER_CONNECT', JSON.stringify(bState.playlists));
console.log('B_LIKED_AFTER_CONNECT', JSON.stringify(bState.liked));
const bHasBoth = bState.playlists.includes('A Mix') && bState.playlists.includes('B Mix');
const bLikedBoth = bState.liked.includes('yt1') && bState.liked.includes('yt2');
console.log('B_MERGED_PLAYLISTS', bHasBoth, 'B_MERGED_LIKES', bLikedBoth);

// ---- Device A syncs again -> should receive B Mix ----
await A.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
await A.getByRole('button', { name: /Sync now/i }).click();
await A.waitForTimeout(4000);
const aState2 = await readState(A);
console.log('A_PLAYLISTS_AFTER_SYNC', JSON.stringify(aState2.playlists));
const aHasBoth = aState2.playlists.includes('A Mix') && aState2.playlists.includes('B Mix');
console.log('A_MERGED_PLAYLISTS', aHasBoth);

// ---- Deletion propagation: A deletes A Mix, syncs; B syncs -> A Mix gone ----
await A.evaluate(() => {
  const pls = JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').filter((p) => p.name !== 'A Mix');
  localStorage.setItem('vinyl:playlists', JSON.stringify(pls));
  const tomb = JSON.parse(localStorage.getItem('vinyl:tombstones') || '{}');
  const amix = JSON.parse(localStorage.getItem('vinyl:playlists') || '[]');
  tomb['playlist:playlist:amix'] = Date.now();
  localStorage.setItem('vinyl:tombstones', JSON.stringify(tomb));
});
await A.reload({ waitUntil: 'domcontentloaded' });
await A.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
await A.getByRole('button', { name: /Sync now/i }).click();
await A.waitForTimeout(3500);
await B.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
await B.getByRole('button', { name: /Sync now/i }).click();
await B.waitForTimeout(3500);
const bState2 = await readState(B);
console.log('B_PLAYLISTS_AFTER_DELETE_SYNC', JSON.stringify(bState2.playlists));
const deletionPropagated = !bState2.playlists.includes('A Mix');
console.log('DELETION_PROPAGATED', deletionPropagated);

await A.screenshot({ path: 'docs/screenshot-account.png', fullPage: false });
console.log('PAGE_ERRORS', JSON.stringify(errors.slice(0, 8)));
await browser.close();

if (!aState.account.login) { console.error('FAIL: device A did not connect'); process.exit(1); }
if (!bHasBoth || !bLikedBoth) { console.error('FAIL: cross-device merge incomplete'); process.exit(1); }
if (!aHasBoth) { console.error('FAIL: device A did not receive B Mix'); process.exit(1); }
if (!deletionPropagated) { console.error('FAIL: deletion did not propagate'); process.exit(1); }
console.log('CLOUD_E2E_OK');
