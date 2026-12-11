/**
 * Long-run soak test — the "page hangs after 15–20 minutes" bug.
 *
 * It plays audio through the fake deck while exercising the surfaces a real
 * user touches (routes, full player, mini player, queue, next/prev), then
 * samples, every 30 s:
 *
 *   · JS heap and DOM node count        (unbounded growth = leak)
 *   · live event listeners              (re-adding without removing = leak)
 *   · event-loop lag                    (the actual "page hangs" symptom)
 *   · inflated WebGL/canvas contexts is not checked — Vinyl has none
 *
 * Usage: BASE=http://localhost:4173 MINUTES=20 node tests/soak_longrun.mjs
 */
const pw = await import(process.env.PW_MODULE || '/tmp/pwlatest/node_modules/playwright/index.mjs')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINE = (process.env.ENGINE || 'chromium').toLowerCase();
const MINUTES = Number(process.env.MINUTES || 20);
const DEVICE = process.env.DEVICE || 'desktop';

const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};

const browser = await pw[ENGINE].launch({
  args: ENGINE === 'chromium' ? ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] : [],
});
const ctx = await browser.newContext({ ...DEVICES[DEVICE], serviceWorkers: 'block' });

await ctx.addInitScript(`
  (() => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const tracks = Array.from({ length: 8 }, (_, i) => ({
      id: 'yt:soak' + i, title: 'Soak Track ' + (i + 1), artist: 'Soak Artist',
      album: 'Soak', duration: 240, source: 'youtube', videoId: 'soak' + i,
    }));
    const map = {}; tracks.forEach((t) => { map[t.id] = t; });
    set('tracks', map);
    set('playlists', [{ id: 'playlist:soak', name: 'Soak', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('liked', [tracks[0].id]); set('history', []); set('queue', { ids: [], index: 0 });
    set('settings', { autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: true, vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true, dynamicTheme: true, autoMiniPlayer: false, swipeToSong: false, perfMode: 'auto', lyricsEnabled: false, lrclibEnabled: false, preferLossless: false, adaptiveQuality: false, lowDataMode: false, losslessInstances: [], saavnInstances: [], pipedInstances: [], invidiousInstances: [], customProxy: '', sponsorblockEnabled: false, translationEnabled: false });
    localStorage.removeItem('vinyl:account'); localStorage.removeItem('vinyl:tasteSync');
    // Headless has no OS PiP window: make the app take its own pill path.
    if (window.documentPictureInPicture) window.documentPictureInPicture.requestWindow = async () => { throw new Error('NotAllowedError'); };
    HTMLVideoElement.prototype.requestPictureInPicture = async () => { throw new Error('NotAllowedError'); };
    window.__YT = { decks: [] };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function (el, opts) {
        const api = {
          state: -1, videoId: opts?.videoId,
          getPlayerState: () => api.state,
          playVideo() { fire(1); }, pauseVideo() { fire(2); }, stopVideo() {}, seekTo() {},
          setVolume() {}, mute() {}, unMute() {}, setPlaybackRate() {},
          getCurrentTime: () => 42.5, getDuration: () => 240,
          loadVideoById(id) { api.videoId = id; fire(1); }, cueVideoById() {}, destroy() {},
          getIframe: () => el, addEventListener() {}, removeEventListener() {},
        };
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
const pageErrors = [];
const IGNORE = /yewtu|nadeko|invidious|piped|saavn|jiosaavn|lrclib|audius|jamendo|youtube|googlevideo|CORS|access control|Failed to load|ERR_FAILED|NetworkError|Load failed|net::/i;
page.on('pageerror', (e) => { const m = String(e).slice(0, 200); if (!IGNORE.test(m)) pageErrors.push(m); });

const cdp = await ctx.newCDPSession(page);

// Event-loop lag: a 50 ms timer should fire ~50 ms after it is set. Whatever it
// is late by is time the main thread spent blocked — exactly what "hangs" means.
await page.addInitScript(`
  (() => {
    window.__longTasks = [];
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration), name: (e.attribution?.[0]?.name || e.name || '').slice(0, 80) });
        }
        if (window.__longTasks.length > 60) window.__longTasks.splice(0, window.__longTasks.length - 60);
      }).observe({ entryTypes: ['longtask'] });
    } catch { /* unsupported */ }
    window.__lag = { max: 0, samples: 0, sum: 0 };
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      const late = Math.max(0, now - last - 50);
      last = now;
      window.__lag.samples++;
      window.__lag.sum += late;
      if (late > window.__lag.max) window.__lag.max = late;
    }, 50);
  })();
`);

const snapshot = async () => {
  const metrics = await cdp.send('Performance.getMetrics');
  const get = (n) => metrics.metrics.find((m) => m.name === n)?.value || 0;
  const dom = await page.evaluate(() => ({
    nodes: document.getElementsByTagName('*').length,
    lag: window.__lag?.max || 0,
    lagAvg: window.__lag?.samples ? window.__lag.sum / window.__lag.samples : 0,
    longTasks: (window.__longTasks || []).slice(-6),
    session: navigator.mediaSession?.playbackState || '',
    playing: Boolean(window.__vinylPlayerSnapshot?.()?.playing),
    pip: document.querySelectorAll('.floating-pip').length,
    surface: (document.querySelector('.full-player') ? 'player' : 'list') + (document.querySelector('.floating-pip') ? '+pip' : '') + '|' + (location.hash || '#/'),
  }));
  let listeners = 0;
  try {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
    const { listeners: ls } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    listeners = ls.length;
  } catch { /* older engines */ }
  return {
    heapMB: +(get('JSHeapUsedSize') / 1048576).toFixed(1),
    nodes: dom.nodes,
    listeners,
    lagMax: Math.round(dom.lag),
    lagAvg: +dom.lagAvg.toFixed(1),
    playing: dom.playing,
    session: dom.session,
    pip: dom.pip,
    surface: dom.surface,
    longTasks: dom.longTasks,
    documents: get('Documents'),
  };
};

await page.goto(BASE + '/#/playlist/playlist%3Asoak', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.track-row', { timeout: 45000 });
const box = await page.locator('.track-row').first().boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));
await page.waitForTimeout(3000);

const samples = [];
const started = Date.now();
const ROUTES = ['/#/library', '/#/search', '/#/foryou', '/#/stats', '/#/settings', '/#/history', '/#/downloads', '/#/about', '/#/playlist/playlist%3Asoak'];
let step = 0;

while (Date.now() - started < MINUTES * 60_000) {
  step++;
  // A "usage" cycle: navigate, open/close the full player, toggle the pill,
  // open the queue, skip tracks. Each of these is where leaks hid before.
  const route = ROUTES[step % ROUTES.length];
  await page.evaluate((r) => { location.hash = r.replace(/^#/, ''); }, route);
  await page.waitForTimeout(700);

  // Open and close the full player (the surface with the heaviest DOM).
  await page.evaluate(() => {
    const t = document.querySelector('.pb-left');
    if (t) t.click();
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const open = document.querySelector('.full-player, [data-full-player]');
    if (!open) return;
    const btn = open.querySelector('[aria-label*="Close" i], [aria-label*="Minimi" i], [aria-label*="Collapse" i]');
    if (btn) btn.click();
  });
  await page.waitForTimeout(300);

  // mini player on/off
  await page.evaluate(() => {
    const b = document.querySelector('[title="Mini-Player (PiP)"], [aria-label*="Mini" i]');
    if (b) b.click();
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const c = document.querySelector('.floating-pip [aria-label*="Close" i]');
    if (c) c.click();
  });

  // transport
  await page.evaluate(() => {
    const n = document.querySelector('[aria-label="Next"]');
    if (n) n.click();
  });
  await page.waitForTimeout(600);

  // If the deck paused (headless autoplay, a stubbed media error), resume so the
  // soak keeps exercising the playing state — that is where the cost lives.
  await page.evaluate(() => {
    const s = window.__vinylPlayerSnapshot?.();
    if (!s?.playing) {
      const play = document.querySelector('[aria-label="Play"], .play-btn');
      if (play) play.click();
    }
  });

  if (step % 4 === 0) {
    const s = await snapshot();
    s.min = +((Date.now() - started) / 60000).toFixed(1);
    samples.push(s);
    if (s.longTasks?.length) console.log('    long tasks:', JSON.stringify(s.longTasks.slice(-3)));
    console.log(`  ${String(s.min).padStart(5)} min  heap ${String(s.heapMB).padStart(6)} MB · nodes ${String(s.nodes).padStart(5)} · listeners ${String(s.listeners).padStart(4)} · lag max ${String(s.lagMax).padStart(5)} ms · playing ${s.playing} · ${s.session}`);
  }
}

// Compare like with like: the full player and the pill add hundreds of nodes, so
// a raw first-vs-last comparison measures which screen you happened to sample.
const sameSurface = (a) => samples.filter((s) => s.surface === a.surface);
const group = sameSurface(samples[samples.length - 1].surface);
const first = (group.length > 1 ? group[0] : samples[0]);
const last = (group.length > 1 ? group[group.length - 1] : samples[samples.length - 1]);
const heapGrowth = +(last.heapMB - first.heapMB).toFixed(1);
const nodeGrowth = last.nodes - first.nodes;
const listenerGrowth = last.listeners - first.listeners;
const maxLag = Math.max(...samples.map((s) => s.lagMax));

console.log('\n=== SOAK SUMMARY ===');
console.log(JSON.stringify({ minutes: MINUTES, engine: ENGINE, device: DEVICE, heapGrowthMB: heapGrowth, nodeGrowth, listenerGrowth, maxLagMs: maxLag, stoppedPlaying: samples.some((s) => !s.playing), stillPlaying: last.playing, pageErrors: pageErrors.slice(0, 3) }, null, 2));

const fails = [];
if (heapGrowth > 40) fails.push(`heap grew ${heapGrowth} MB (limit 40)`);
if (nodeGrowth > 400) fails.push(`DOM grew by ${nodeGrowth} nodes (limit 400)`);
if (listenerGrowth > 250) fails.push(`${listenerGrowth} listeners leaked (limit 250)`);
if (maxLag > 1500) fails.push(`main thread blocked for ${maxLag} ms (limit 1500)`);
if (!last.playing) fails.push('playback stopped during the soak');
if (pageErrors.length) fails.push(`page errors: ${pageErrors.slice(0, 2).join(' | ')}`);

await browser.close();
if (fails.length) { console.log('SOAK_FAIL'); fails.forEach((f) => console.log('  · ' + f)); process.exit(1); }
console.log('SOAK_OK');
