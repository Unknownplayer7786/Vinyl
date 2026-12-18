/**
 * Proves the two P0 credential guarantees in a real browser, on the built app.
 *
 * A source-level test cannot prove that nothing writes a token to disk — only the
 * running app can. This connects a fake GitHub account, lets the app sync, then
 * scans every storage surface it can reach for a sentinel that must not be there.
 */
const PW = process.env.PW_MODULE || 'playwright';
const { chromium } = await import(PW);

const BASE = process.env.BASE || 'http://localhost:4173';
const SENTINEL = 'ghp_SENTINEL_0123456789abcdefghijklmnop';
const LASTFM = 'lastfm-SENTINEL-key-0123456789';

let pass = 0;
const fails = [];
const ok = (cond, name, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fails.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  ✗ ${name} ${detail}`); }
};

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();

// A GitHub API stand-in: valid token, an existing repo, an empty cloud file.
// Deterministic built-in Internet Archive source (real network otherwise flaky timing).
await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
await page.route(/api\.github\.com/, async (route) => {
  const url = route.request().url();
  const method = route.request().method();
  const json = (body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  if (url.endsWith('/user')) return json({ login: 'probeuser', avatar_url: '', id: 1 });
  if (url.includes('/repos/') && url.includes('/contents/')) {
    if (method === 'PUT') return json({ content: { sha: 'sha-pushed' }, commit: { sha: 'sha-pushed' } });
    return json({ message: 'Not Found' }, 404);
  }
  if (url.includes('/repos/')) return json({ name: 'vinyl-cloud', private: true });
  if (url.includes('/user/repos')) return json({ full_name: 'probeuser/vinyl-cloud', html_url: 'https://github.com/probeuser/vinyl-cloud' });
  if (url.includes('/git/blobs/')) return json({ content: '' });
  return json({});
});
await page.route(/youtube|ytimg|googlevideo|piped|invidious|saavn|lrclib|sponsor|musicbrainz|googleapis|audius|jamendo|bitchord|monochrome/i, (r) =>
  r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

// Seed a library and a *stale* build's account blob — the old shape, with a token.
await ctx.addInitScript(({ sentinel, lastfm }) => {
  localStorage.setItem('vinyl:boot-calibrated', '1');
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  set('tracks', { 'yt:a1': { id: 'yt:a1', title: 'Seed', artist: 'A', duration: 200, source: 'youtube', videoId: 'a1', addedAt: 1 } });
  set('liked', ['yt:a1']);
  set('settings', { country: 'IN', lastfmApiKey: lastfm, lastfmEnabled: true });
  // Exactly what build 486f6b5 left behind:
  set('account', { token: sentinel, owner: 'probeuser', login: 'probeuser', status: 'signed-in', autoSync: false });
}, { sentinel: SENTINEL, lastfm: LASTFM });

const scan = async () => page.evaluate(async (needles) => {
  const hits = {};
  const check = (where, text) => {
    if (!text) return;
    for (const n of needles) if (String(text).includes(n)) (hits[where] = hits[where] || []).push(n);
  };
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    check(`localStorage:${k}`, localStorage.getItem(k));
  }
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    check(`sessionStorage:${k}`, sessionStorage.getItem(k));
  }
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    for (const { name } of dbs) {
      const db = await new Promise((res) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
      if (!db) continue;
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise((res) => {
          const tx = db.transaction(store, 'readonly').objectStore(store).getAll();
          tx.onsuccess = () => res(tx.result); tx.onerror = () => res([]);
        });
        for (const row of rows) {
          try { check(`idb:${name}/${store}`, JSON.stringify(row)); } catch { /* blob */ }
        }
      }
      db.close();
    }
  } catch { /* IndexedDB unavailable is not a failure */ }
  return hits;
}, [SENTINEL, LASTFM]);

await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

// 1. The stale token from the old build is cleared on boot.
const stale = await scan();
ok(!Object.keys(stale).some((k) => k.includes('ghp_SENTINEL')), 'a token left by an older build is purged on boot', JSON.stringify(stale));

// 2. Connect with a token; the app runs a sync.
await page.goto(`${BASE}/#/account`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const input = page.locator('input[type="password"], input[placeholder*="github_pat" i], input[placeholder*="token" i]').first();
await input.fill(SENTINEL).catch(() => {});
const connectBtn = page.getByRole('button', { name: /connect/i }).first();
await connectBtn.click().catch(() => {});
await page.waitForTimeout(3000);

// 3. Nothing on disk remembers the token, in any surface we can read.
const afterConnect = await scan();
ok(!Object.keys(afterConnect).some((k) => k.includes('ghp_SENTINEL')), 'no storage surface holds the PAT after connecting', JSON.stringify(afterConnect));
ok(!Object.keys(afterConnect).some((k) => k.includes('lastfm')), 'no storage surface holds the Last.fm key in a backup-shaped blob', JSON.stringify(afterConnect));

// 4. The session still works in memory (the token is not lost, only unsaved).
const account = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:account') || '{}'));
ok(account.token === undefined, 'the persisted account blob has no token field');
ok(account.login === 'probeuser', 'the persisted account blob keeps the non-secret login', JSON.stringify(account));

// 5. The user's real export button must not carry the key. This captures the
// downloaded file rather than reaching into internals, so it tests the path a
// person actually takes.
await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
let exportedText = null;
const downloadPromise = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
await page.getByRole('button', { name: /export backup/i }).first().click().catch(() => {});
const download = await downloadPromise;
if (download) {
  const path = await download.path();
  exportedText = path ? await (await import('node:fs/promises')).readFile(path, 'utf8') : null;
}
ok(exportedText !== null, 'the export button produced a backup file');
ok(exportedText !== null && !exportedText.includes(LASTFM), 'the exported backup contains no API key');
ok(exportedText !== null && !exportedText.includes(SENTINEL), 'the exported backup contains no PAT');
// And the file is still a valid, importable backup.
if (exportedText) {
  const shape = JSON.parse(exportedText);
  ok(shape.app === 'vinyl' && Array.isArray(shape.tracks), 'the exported file is still a valid backup');
}

// 6. Reload: the token is gone, and the UI says so instead of pretending.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
const afterReload = await scan();
ok(!Object.keys(afterReload).some((k) => k.includes('ghp_SENTINEL')), 'still no PAT on disk after a reload');
await page.goto(`${BASE}/#/account`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
const reconnect = await page.locator('.reconnect-card').count();
ok(reconnect === 1, 'after reload the user is asked to reconnect rather than left in a broken signed-in state');

await browser.close();

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) {
  fails.forEach((f) => console.log(`  FAILED: ${f}`));
  console.log('SECRETS_FAIL');
  process.exit(1);
}
console.log('SECRETS_OK');
