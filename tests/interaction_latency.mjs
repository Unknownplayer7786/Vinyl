/**
 * Interaction latency probe — "everything feels laggy, response time is high".
 *
 * Measures what a user actually feels: the delay between a click and the next
 * painted frame, for every control that gets used constantly. Also records the
 * perf class the app settled on, because a downshift changes both the visuals
 * and the amount of work per frame.
 *
 * Usage: BASE=http://localhost:4173 node tests/interaction_latency.mjs [--cpu=4]
 */
const pw = await import(process.env.PW_MODULE || '/tmp/pwlatest/node_modules/playwright/index.mjs')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const CPU = Number((process.argv.find((a) => a.startsWith('--cpu=')) || '').split('=')[1] || 0);
const ENGINE = (process.env.ENGINE || 'chromium').toLowerCase();

const browser = await pw[ENGINE].launch({
  args: ENGINE === 'chromium' ? ['--autoplay-policy=no-user-gesture-required'] : [],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
if (CPU) {
  const cdp = await ctx.newCDPSession(await ctx.newPage());
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU }).catch(() => {});
}

await ctx.addInitScript(`
  (() => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const tracks = Array.from({ length: 400 }, (_, i) => ({
      id: 'yt:lat' + i, title: 'Latency ' + i, artist: 'Artist ' + (i % 30),
      album: 'Album ' + (i % 50), duration: 200, source: 'youtube', videoId: 'lat' + i,
    }));
    const map = {}; tracks.forEach((t) => { map[t.id] = t; });
    set('tracks', map);
    set('playlists', [{ id: 'playlist:lat', name: 'Latency', trackIds: tracks.slice(0, 50).map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('history', Array.from({ length: 400 }, (_, i) => ({ trackId: 'yt:lat' + (i % 400), at: Date.now() - i * 30000, seconds: 120 })));
    set('liked', tracks.slice(0, 30).map((t) => t.id));
    set('queue', { ids: [], index: 0 });
    if (window.documentPictureInPicture) window.documentPictureInPicture.requestWindow = async () => { throw new Error('NotAllowedError'); };
    HTMLVideoElement.prototype.requestPictureInPicture = async () => { throw new Error('NotAllowedError'); };
    window.__YT = { decks: [] };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function (el, opts) {
        const api = { state: -1, videoId: opts?.videoId, getPlayerState: () => api.state,
          playVideo() { fire(1); }, pauseVideo() { fire(2); }, stopVideo() {}, seekTo() {},
          setVolume() {}, mute() {}, unMute() {}, setPlaybackRate() {},
          getCurrentTime: () => 42, getDuration: () => 200,
          loadVideoById(id) { api.videoId = id; fire(1); }, cueVideoById() {}, destroy() {},
          getIframe: () => el, addEventListener() {}, removeEventListener() {} };
        const fire = (s) => { api.state = s; try { opts?.events?.onStateChange?.({ data: s, target: api }); } catch { /* ignore */ } };
        window.__YT.decks.push(api);
        setTimeout(() => { try { opts?.events?.onReady?.({ target: api }); } catch { /* ignore */ } fire(1); }, 30);
        return api;
      },
    };
    window.onYouTubeIframeAPIReady?.();

    // click → next-paint latency
    window.__lat = [];
    window.__markClick = () => { window.__clickAt = performance.now(); };
    window.__readLatency = () => {
      const start = window.__clickAt;
      if (!start) return null;
      window.__clickAt = 0;
      return new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round(performance.now() - start))));
      });
    };
  })();
`);

const page = await ctx.newPage();
await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.topbar', { timeout: 45000 });
await page.waitForTimeout(2500);

const measure = async (label, action) => {
  const samples = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.__markClick());
    await action();
    const ms = await page.evaluate(() => window.__readLatency());
    if (ms != null) samples.push(ms);
    await page.waitForTimeout(180);
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  const worst = samples[samples.length - 1];
  console.log(`  ${label.padEnd(30)} median ${String(median).padStart(4)} ms   worst ${String(worst).padStart(4)} ms`);
  return { label, median, worst };
};

const results = [];
results.push(await measure('nav → Library', async () => {
  await page.evaluate(() => { document.querySelector('a[href="#/library"], [data-route="/library"]')?.click(); location.hash = '/library'; });
}));
results.push(await measure('nav → Home', async () => {
  await page.evaluate(() => { location.hash = '/'; });
}));
results.push(await measure('nav → Search', async () => {
  await page.evaluate(() => { location.hash = '/search'; });
}));
results.push(await measure('nav → Settings', async () => {
  await page.evaluate(() => { location.hash = '/settings'; });
}));
// The player can only open once something is playing (an empty deck deliberately
// ignores the request), so put a real track on the deck first and let the
// fixture settle — otherwise this measures the settle timer, not the tap.
await page.evaluate(() => { location.hash = '/playlist/playlist%3Alat'; });
await page.waitForSelector('.track-row', { timeout: 20000 });
{
  const r = await page.locator('.track-row').first().boundingBox();
  await page.mouse.click(r.x + r.width / 2, r.y + 10);
}
await page.waitForFunction(() => document.querySelector('.full-player') && document.querySelector('.pb-title')?.textContent?.trim(), null, { timeout: 20000 });
await page.waitForTimeout(1800);
results.push(await measure('open full player', async () => {
  await page.evaluate(() => { document.querySelector('.pb-left')?.click(); });
}));
results.push(await measure('close full player', async () => {
  await page.evaluate(() => { document.querySelector('.full-player [aria-label*="Close" i]')?.click(); });
}));
results.push(await measure('queue open/close', async () => {
  await page.evaluate(() => { document.querySelector('[aria-label="Queue"]')?.click(); });
  await page.waitForTimeout(120);
  await page.evaluate(() => { document.querySelector('[aria-label="Queue"]')?.click(); });
}));

const state = await page.evaluate(() => ({
  perf: document.documentElement.dataset.perf,
  platform: document.documentElement.dataset.platform,
  nodes: document.getElementsByTagName('*').length,
  cssFiles: document.styleSheets.length,
  rules: (() => { try { return [...document.styleSheets].reduce((n, s) => n + (s.cssRules?.length || 0), 0); } catch { return -1; } })(),
}));
console.log('\n  state:', JSON.stringify(state));

const overall = results.reduce((n, r) => n + r.median, 0) / results.length;
console.log(`  average median latency: ${overall.toFixed(0)} ms`);
await browser.close();

const budget = Number(process.env.BUDGET_MS || 120);
if (overall > budget) { console.log(`LATENCY_SLOW (budget ${budget} ms)`); process.exit(1); }
console.log('LATENCY_OK');
