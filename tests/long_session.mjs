/**
 * Realistic long session — the "PC hangs after 15–20 minutes" reproduction.
 *
 * Unlike a synthetic hammer loop, this behaves like a person: it opens a page,
 * presses play, occasionally switches route, opens the player, skips a song, and
 * otherwise *leaves the app alone*. Between actions it measures nothing but the
 * main-thread heartbeat, so any stall is attributable to the app, not the test.
 *
 * Usage: BASE=http://localhost:4173 MINUTES=20 node tests/long_session.mjs
 */
const pw = await import(process.env.PW_MODULE || '/tmp/pwlatest/node_modules/playwright/index.mjs')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINE = (process.env.ENGINE || 'chromium').toLowerCase();
const MINUTES = Number(process.env.MINUTES || 20);
const DEVICE = process.env.DEVICE || 'desktop';
const LIB_SIZE = Number(process.env.LIB_SIZE || 300);

const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  laptop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};

const browser = await pw[ENGINE].launch({
  args: ENGINE === 'chromium' ? ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] : [],
});
const ctx = await browser.newContext({ ...DEVICES[DEVICE], serviceWorkers: 'block' });

await ctx.addInitScript(`
  (() => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    // A library the size a real user accumulates, not a toy fixture.
    const N = ${LIB_SIZE};
    const tracks = Array.from({ length: N }, (_, i) => ({
      id: 'yt:ls' + i, title: 'Long Session ' + i, artist: 'Artist ' + (i % 40),
      album: 'Album ' + (i % 70), duration: 180 + (i % 120), source: 'youtube', videoId: 'ls' + i,
    }));
    const map = {}; tracks.forEach((t) => { map[t.id] = t; });
    set('tracks', map);
    set('playlists', [{ id: 'playlist:ls', name: 'Long', trackIds: tracks.slice(0, 60).map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('history', Array.from({ length: 600 }, (_, i) => ({ trackId: 'yt:ls' + (i % N), at: Date.now() - i * 45000, seconds: 150 })));
    const stats = {}; tracks.slice(0, 200).forEach((t, i) => { stats[t.id] = { plays: i % 7, seconds: 900 * (i % 5), lastAt: Date.now() - i * 1000 }; });
    set('stats', stats);
    set('liked', tracks.slice(0, 40).map((t) => t.id));
    set('queue', { ids: [], index: 0 });
    set('settings', { autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: true, vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true, dynamicTheme: true, autoMiniPlayer: false, swipeToSong: false, perfMode: 'auto', lyricsEnabled: false, lrclibEnabled: false, preferLossless: false, adaptiveQuality: false, lowDataMode: false, losslessInstances: [], saavnInstances: [], pipedInstances: [], invidiousInstances: [], customProxy: '', sponsorblockEnabled: false, translationEnabled: false });
    localStorage.removeItem('vinyl:account'); localStorage.removeItem('vinyl:tasteSync');
    if (window.documentPictureInPicture) window.documentPictureInPicture.requestWindow = async () => { throw new Error('NotAllowedError'); };
    HTMLVideoElement.prototype.requestPictureInPicture = async () => { throw new Error('NotAllowedError'); };
    window.__YT = { decks: [] };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function (el, opts) {
        const api = { state: -1, videoId: opts?.videoId, getPlayerState: () => api.state,
          playVideo() { fire(1); }, pauseVideo() { fire(2); }, stopVideo() {}, seekTo() {},
          setVolume() {}, mute() {}, unMute() {}, setPlaybackRate() {},
          getCurrentTime: () => 40, getDuration: () => 210,
          loadVideoById(id) { api.videoId = id; fire(1); }, cueVideoById() {}, destroy() {},
          getIframe: () => el, addEventListener() {}, removeEventListener() {} };
        const fire = (s) => { api.state = s; try { opts?.events?.onStateChange?.({ data: s, target: api }); } catch { /* ignore */ } };
        window.__YT.decks.push(api);
        setTimeout(() => { try { opts?.events?.onReady?.({ target: api }); } catch { /* ignore */ } fire(1); }, 40);
        return api;
      },
    };
    window.onYouTubeIframeAPIReady?.();
  })();
`);

const page = await ctx.newPage();
const errs = [];
const IGNORE = /yewtu|nadeko|invidious|piped|saavn|jiosaavn|lrclib|audius|jamendo|youtube|googlevideo|ytimg|CORS|access control|Failed to load|ERR_FAILED|NetworkError|Load failed|net::|NS_ERROR|AbortError|not allowed/i;
page.on('pageerror', (e) => { const m = String(e).slice(0, 160); if (!IGNORE.test(m)) errs.push(m); });

// Heartbeat: a 200 ms timer that also records the surface it ran on, so a stall
// can be tied to what the app was showing at the time.
await page.addInitScript(`
  window.__stalls = [];
  (() => {
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const late = now - last - 200;
      last = now;
      if (late > 400) {
        window.__stalls.push({
          ms: Math.round(late),
          at: Math.round(now / 1000),
          route: location.hash || '#/',
          player: Boolean(document.querySelector('.full-player')),
          pip: Boolean(document.querySelector('.floating-pip')),
        });
        if (window.__stalls.length > 200) window.__stalls.shift();
      }
    }, 200);
  })();
`);

const cdp = ENGINE === 'chromium' ? await ctx.newCDPSession(page) : null;
const heap = async () => {
  if (!cdp) return null;
  const m = await cdp.send('Performance.getMetrics');
  return +(m.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value / 1048576 || 0).toFixed(1);
};

await page.goto(BASE + '/#/playlist/playlist%3Als', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.track-row', { timeout: 60000 });
const box = await page.locator('.track-row').first().boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + Math.min(18, box.height / 2));
await page.waitForTimeout(3000);

const started = Date.now();
const deadline = started + MINUTES * 60_000;
let step = 0;
const samples = [];
const ROUTES = ['/library', '/', '/search', '/stats', '/settings', '/playlist/playlist%3Als'];

while (Date.now() < deadline) {
  // One "user action" every ~45 s, then genuinely idle time.
  step++;
  const route = ROUTES[step % ROUTES.length];
  await page.evaluate((r) => { location.hash = r; }, route);
  await page.waitForTimeout(2500);

  if (step % 3 === 0) {
    // open and close the full player
    await page.evaluate(() => { const t = document.querySelector('.pb-left'); if (t) t.click(); });
    await page.waitForTimeout(4000);
    await page.evaluate(() => { const b = document.querySelector('.full-player [aria-label*="Close" i], .full-player [aria-label*="Minimi" i]'); if (b) b.click(); });
    await page.waitForTimeout(1500);
  }
  if (step % 4 === 0) {
    await page.evaluate(() => { const n = document.querySelector('[aria-label="Next"]'); if (n) n.click(); });
    await page.waitForTimeout(1500);
  }
  // Make sure it is still playing (a paused app is not a soak), then idle.
  await page.evaluate(() => {
    const s = window.__vinylPlayerSnapshot?.();
    if (s && !s.playing) { const p = document.querySelector('[aria-label="Play"], .play-btn'); if (p) p.click(); }
  });
  await page.waitForTimeout(Math.min(35000, Math.max(8000, MINUTES * 60_000 / 12)));

  const stalls = await page.evaluate(() => window.__stalls || []);
  const now = Math.round((Date.now() - started) / 60000);
  samples.push({ min: now, heap: await heap(), nodes: await page.evaluate(() => document.getElementsByTagName('*').length), stalls: stalls.length, worst: stalls.reduce((m, s) => Math.max(m, s.ms), 0), playing: await page.evaluate(() => Boolean(window.__vinylPlayerSnapshot?.()?.playing)) });
  const s = samples[samples.length - 1];
  process.stdout.write(`  ${String(s.min).padStart(3)} min  heap ${s.heap ?? '—'} MB · nodes ${s.nodes} · stalls>400ms ${s.stalls} (worst ${Math.round(s.worst)} ms) · playing ${s.playing}\n`);
}

const stalls = await page.evaluate(() => window.__stalls || []);
const first = samples[1] || samples[0];
const last = samples[samples.length - 1];
const heapGrowth = first.heap != null && last.heap != null ? +(last.heap - first.heap).toFixed(1) : null;
const worst = stalls.reduce((m, s) => Math.max(m, s.ms), 0);
const worstSamples = stalls.slice().sort((a, b) => b.ms - a.ms).slice(0, 5);

console.log('\n=== LONG SESSION SUMMARY ===');
console.log(JSON.stringify({ engine: ENGINE, device: DEVICE, minutes: MINUTES, heapGrowthMB: heapGrowth, nodeGrowth: last.nodes - first.nodes, stallsOver400ms: stalls.length, worstStallMs: Math.round(worst), worstSamples, stillPlaying: last.playing, pageErrors: errs.slice(0, 3) }, null, 2));

const fails = [];
if (heapGrowth != null && heapGrowth > 40) fails.push(`heap grew ${heapGrowth} MB`);
if (stalls.length > 12) fails.push(`${stalls.length} stalls over 400 ms`);
if (worst > 2500) fails.push(`worst stall ${Math.round(worst)} ms`);
if (!last.playing) fails.push('playback stopped');
if (errs.length) fails.push(`page errors: ${errs.slice(0, 2).join(' | ')}`);

await browser.close();
if (fails.length) { console.log('LONG_SESSION_FAIL'); fails.forEach((f) => console.log('  · ' + f)); process.exit(1); }
console.log('LONG_SESSION_OK');
