// Task 35 smoothness probe — local performance evidence, not a CI gate.
//
// Measures the three things the "outperform" pass exists for:
//   1. Display-rate lyric scroll: frame-time percentiles while the lyrics
//      tab is open and the song is "playing" (the rAF clock must actually
//      drive frames — report-only, because this container renders on CPU).
//   2. Skip latency: Next click -> player-bar title swap.
//   3. Transport stability across a rapid skip chain: how often the loading
//      spinner flashes (the 300ms debounce should keep a quick chain
//      spinner-free).
//
// Harness mirrors features_e2e's deterministic environment: seeded fixture
// playlist, upstream mirrors mocked, fake YT deck — so results do not depend
// on this host's upstream rate limits. The lyrics themselves come from the
// REAL LRCLIB (track 1 is a real song) because that is what is being measured.
//
// Usage: BASE=http://localhost:4175 node tests/smoothness_probe.mjs
// Exit 0 = within budgets (SMOOTHNESS_OK); hard failures exit 1.
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4175';

const DECK = () => {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], loads: [] };
  class FakePlayer {
    constructor(el, opts) { this.o = opts; this.state = S.UNSTARTED; this.t = 0; this.dur = 200; window.__YT.decks.push(this); setTimeout(() => opts.events.onReady && opts.events.onReady({ target: this }), 5); }
    _s(s) { this.state = s; try { this.o.events.onStateChange && this.o.events.onStateChange({ data: s, target: this }); } catch { /* ignore */ } }
    loadVideoById(id) { window.__YT.loads.push(typeof id === 'string' ? id : id.videoId); this.t = 0; this._s(S.BUFFERING); setTimeout(() => this._s(S.PLAYING), 250); }
    playVideo() { if (this.state !== S.PLAYING) this._s(S.PLAYING); }
    pauseVideo() { if (this.state === S.PLAYING) this._s(S.PAUSED); }
    stopVideo() { this.state = S.UNSTARTED; this.t = 0; }
    seekTo(t) { this.t = t; }
    getCurrentTime() { return this.t; } getDuration() { return this.dur; }
    setVolume() {} setPlaybackRate() {} destroy() {}
  }
  window.YT = { PlayerState: S, Player: FakePlayer };
  setInterval(() => { for (const d of window.__YT.decks) if (d.state === S.PLAYING) d.t += 0.1; }, 100);
};

// Track 1 is a real recording so the real LRCLIB returns word-timed lyrics;
// the rest are queue filler (fake 11-char ids with a digit, as e2e requires).
const TRACKS = [
  { id: 'yt:smooth0001', title: 'Bohemian Rhapsody', artist: 'Queen', album: 'A Night at the Opera', duration: 225, thumbnail: '', source: 'youtube', videoId: 'smooth0001', addedAt: 1 },
  { id: 'yt:smooth0002', title: 'Smoothness Probe 2', artist: 'Vinyl Tests', album: 'Probe', duration: 200, thumbnail: '', source: 'youtube', videoId: 'smooth0002', addedAt: 2 },
  { id: 'yt:smooth0003', title: 'Smoothness Probe 3', artist: 'Vinyl Tests', album: 'Probe', duration: 201, thumbnail: '', source: 'youtube', videoId: 'smooth0003', addedAt: 3 },
  { id: 'yt:smooth0004', title: 'Smoothness Probe 4', artist: 'Vinyl Tests', album: 'Probe', duration: 202, thumbnail: '', source: 'youtube', videoId: 'smooth0004', addedAt: 4 },
];

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const failures = [];
const report = {};

try {
  await page.addInitScript(DECK);
  await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
  await page.route(/gdstudio|commons\.wikimedia\.org|instable\.arcod\.xyz/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{}' }));
  await page.route(/api\.github\.com/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.route(/piped|invidious|jiosaavn|saavn|bitchord|audius|jamendo/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], relatedStreams: [], audioStreams: [], tracks: [], data: [] }) }));
  await page.route(/musicbrainz|listenbrainz|last\.fm|audioscrobbler/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.evaluate(({ tracks }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [
      { id: 'playlist:feat', name: 'Feature List', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]);
    set('liked', []); set('likedAt', {}); set('history', []); set('stats', {});
    set('queue', { ids: [], index: 0 });
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 6, automix: false, prefetch: true,
      vinylMode: false, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: false, autoMiniPlayer: false, swipeToSong: false, perfMode: 'auto',
      lyricsEnabled: true, lrclibEnabled: true,
    });
    localStorage.removeItem('vinyl:account'); localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.goto(BASE + '/#/playlist/playlist%3Afeat', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 30000 });

  // --- start playback (fixture playlist row 0) ---
  await page.locator('.track-row').nth(0).click();
  await page.waitForFunction(() => {
    const el = document.querySelector('.pb-title');
    return el && el.textContent && /Bohemian/i.test(el.textContent);
  }, null, { timeout: 20000 });
  await page.waitForTimeout(600);

  // --- 1) lyric frame times (real LRCLIB lyrics on track 1) ---
  await page.locator('.pb-left').first().click();
  await page.waitForSelector('.full-player.open', { timeout: 10000 });
  await page.locator('.fp-tab', { hasText: 'Lyrics' }).click();
  await page.waitForSelector('.lyric-line', { timeout: 20000 }).catch(() => {});
  const hasLyrics = await page.locator('.lyric-line').count();
  if (!hasLyrics) {
    report.frames = 'skipped (LRCLIB returned no lyrics this run)';
  } else {
    const frames = await page.evaluate(() => new Promise((resolve) => {
      const deltas = [];
      let last = performance.now();
      let longTasks = 0;
      const stopAt = performance.now() + 3000;
      const po = new PerformanceObserver((list) => { longTasks += list.getEntries().length; });
      try { po.observe({ entryTypes: ['longtask'] }); } catch { /* not supported */ }
      const tick = (ts) => {
        deltas.push(ts - last);
        last = ts;
        if (ts < stopAt) requestAnimationFrame(tick);
        else { po.disconnect(); resolve({ deltas, longTasks }); }
      };
      requestAnimationFrame(tick);
    }));
    const sorted = [...frames.deltas].sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
    report.frames = {
      count: sorted.length,
      avgMs: +(sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1)).toFixed(2),
      p95Ms: +pct(0.95).toFixed(2),
      maxMs: +pct(1).toFixed(2),
      longTasks3s: frames.longTasks,
      note: 'report-only: CPU-rendered container, numbers are evidence not a gate',
    };
  }

  await page.keyboard.press('Escape');
  await page.waitForSelector('.full-player:not(.open)', { timeout: 10000 });

  // --- 2) skip latency: Next -> new title ---
  const prevTitle = (await page.locator('.pb-title').first().textContent()) || '';
  const t0 = Date.now();
  await page.locator('.pb-controls .icon-btn[aria-label="Next"]').first().click({ timeout: 5000 });
  let skipMs = -1;
  for (let waited = 0; waited < 15000; waited += 250) {
    await page.waitForTimeout(250);
    const now = (await page.locator('.pb-title').first().textContent()) || '';
    if (now.trim() && now.trim() !== prevTitle.trim()) { skipMs = Date.now() - t0; break; }
  }
  if (skipMs < 0) {
    const diag = await page.evaluate(() => ({
      title: document.querySelector('.pb-title')?.textContent,
      fpOpen: !!document.querySelector('.full-player.open'),
      nextVisible: (() => { const b = document.querySelector('.pb-controls .icon-btn[aria-label="Next"]'); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; })(),
      loading: document.querySelector('.play-btn .vinyl-spin') ? 'spin' : 'no-spin',
    }));
    failures.push(`skip did not change title within 15s (${JSON.stringify(diag)})`);
  } else {
    report.skipLatencyMs = skipMs;
    if (skipMs > 4000) failures.push(`skip latency ${skipMs}ms > 4000ms`);
  }

  // --- 3) rapid skip chain: spinner sightings (debounce should hide it) ---
  let spinnerSightings = 0;
  const sampler = setInterval(async () => {
    try {
      const has = await page.evaluate(() => !!document.querySelector('.play-btn .vinyl-spin'));
      if (has) spinnerSightings += 1;
    } catch { /* page navigating */ }
  }, 60);
  for (let i = 0; i < 3; i++) {
    await page.locator('.pb-controls .icon-btn[aria-label="Next"]').first().click({ force: true });
    await page.waitForTimeout(220);
  }
  await page.waitForTimeout(1600);
  clearInterval(sampler);
  report.rapidSkipSpinnerSightings = spinnerSightings;
  // Debounce is 300ms; a sighting per skip would mean ~3+. Two is the budget
  // for one legitimately slow load during the chain.
  if (spinnerSightings > 2) failures.push(`spinner flashed ${spinnerSightings}x during rapid skips (debounce not effective)`);
} catch (e) {
  failures.push(String(e));
} finally {
  await browser.close();
}

console.log('SMOOTHNESS_REPORT', JSON.stringify(report, null, 2));
if (failures.length) {
  console.error('SMOOTHNESS_FAIL', failures.join(' | '));
  process.exit(1);
}
console.log('SMOOTHNESS_OK');
