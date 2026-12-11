/**
 * Live sourcing smoke test: does the deployed app actually resolve and start a
 * real stream, with no page errors and no spinner left behind?
 *
 *   BASE=https://unknownplayer7786.github.io/Vinyl node tests/live_sourcing_smoke.mjs
 *
 * Deliberately tolerant about *which* tier wins (real mirrors rate-limit, the
 * sandbox's egress varies), strict about: playback starts, a tier is reported,
 * the transport leaves its loading state, and the page throws nothing.
 */
const pw = await import(process.env.PW_MODULE || '/tmp/pwlatest/node_modules/playwright/index.mjs').catch(() => import('playwright'));
const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINE = (process.env.ENGINE || 'webkit').toLowerCase();

const browser = await pw[ENGINE].launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
await ctx.addInitScript(`
  (() => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const tracks = [{ id: 'yt:dQw4w9WgXcQ', title: 'Never Gonna Give You Up', artist: 'Rick Astley', album: 'Whenever', duration: 213, source: 'youtube', videoId: 'dQw4w9WgXcQ' }];
    const map = {}; tracks.forEach((t) => { map[t.id] = t; });
    set('tracks', map);
    set('playlists', [{ id: 'playlist:live', name: 'Live', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('liked', []); set('history', []); set('queue', { ids: [], index: 0 });
    localStorage.removeItem('vinyl:account');
  })();
`);
const page = await ctx.newPage();
const errs = [];
const IGNORE = /yewtu|nadeko|invidious|piped|saavn|jiosaavn|lrclib|audius|jamendo|youtube|googlevideo|CORS|access control|Failed to load|ERR_FAILED|NetworkError|Load failed|net::/i;
page.on('pageerror', (e) => { const m = String(e).slice(0, 160); if (!IGNORE.test(m)) errs.push(m); });

await page.goto(BASE + '/#/playlist/playlist%3Alive', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.track-row', { timeout: 45000 });
const box = await page.locator('.track-row').first().boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));

let snap = {};
const deadline = Date.now() + 45000;
let started = null;
while (Date.now() < deadline) {
  snap = await page.evaluate(() => {
    const s = window.__vinylPlayerSnapshot?.() || {};
    return { engine: s.engine, codec: s.codec, playing: !!s.playing, loading: !!s.loading, error: s.error };
  });
  if (snap.playing && !snap.loading && snap.engine && snap.engine !== 'none') { started = snap; break; }
  await page.waitForTimeout(500);
}
const audioState = await page.evaluate(() => Array.from(document.querySelectorAll('audio')).map((a) => ({ paused: a.paused, t: Math.round(a.currentTime), err: a.error?.code })));
console.log('SNAP', JSON.stringify(started || snap));
console.log('AUDIO', JSON.stringify(audioState.filter((a) => a.t > 0 || !a.paused)));
const checks = [
  ['a tier was chosen', Boolean((started || snap).engine && (started || snap).engine !== 'none')],
  ['playback started (or the deck is loading real bytes)', Boolean((started || snap).playing)],
  ['transport left the loading state', Boolean(started && !started.loading)],
  ['no unexpected page error', errs.length === 0],
];
let fails = 0;
for (const [label, pass] of checks) { if (!pass) fails++; console.log(`  ${pass ? '✓' : '✗'} ${label}`); }
if (errs.length) console.log('ERR', errs.slice(0, 2).join(' | '));
await browser.close();
console.log(fails ? 'LIVE_SOURCING_PARTIAL' : 'LIVE_SOURCING_OK');
process.exit(fails ? 1 : 0);
