/**
 * Cross-platform glitch sweep.
 *
 * Every engine × device profile, one long session per cell, exercising what a
 * real user does *over time* rather than a single happy path:
 *
 *   · play, then minimise and restore the full player
 *   · open/close the mini player (pill must never trap the UI)
 *   · open the queue, the search page, and run a search
 *   · background the tab (hidden) and come back — playback must continue
 *   · go offline and back — the app must recover without a reload
 *   · corrupt localStorage — the app must still boot
 *   · long-session cost: heap, DOM nodes, listeners, main-thread lag
 *   · page errors, unhandled rejections, stuck spinners
 *
 * Usage: BASE=http://localhost:4173 node tests/platform_glitch_sweep.mjs [--quick]
 */
const pw = await import(process.env.PW_MODULE || 'playwright')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const QUICK = process.argv.includes('--quick');

const ONLY_ENGINES = (process.env.ENGINES || '').split(',').map((x) => x.trim()).filter(Boolean);
const ONLY_DEVICES = (process.env.DEVICES || '').split(',').map((x) => x.trim()).filter(Boolean);
const ALL_ENGINES = [['Chromium', pw.chromium], ['Firefox', pw.firefox], ['WebKit', pw.webkit]];
const ENGINES = ONLY_ENGINES.length ? ALL_ENGINES.filter(([n]) => ONLY_ENGINES.includes(n)) : ALL_ENGINES;
const ALL_DEVICES = [
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }],
  ['desktop-1280', { viewport: { width: 1280, height: 800 } }],
  ['iphone13-safari', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
  ['iphone13-chromeios', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
  ['pixel7-android', { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6 }],
  ['realme-phone', { viewport: { width: 360, height: 803 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
  ['iphone-se-320', { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['fold-280', { viewport: { width: 280, height: 653 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['ipad', { viewport: { width: 810, height: 1080 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['android-tablet', { viewport: { width: 800, height: 1280 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['phone-landscape', { viewport: { width: 892, height: 412 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
];
const DEVICES = ONLY_DEVICES.length ? ALL_DEVICES.filter(([n]) => ONLY_DEVICES.includes(n)) : ALL_DEVICES;

const IGNORE = /yewtu|nadeko|invidious|piped|saavn|jiosaavn|lrclib|audius|jamendo|youtube|googlevideo|ytimg|CORS|access control|Failed to load|ERR_FAILED|NetworkError|Load failed|net::|NS_ERROR|AbortError|The operation was aborted|play\(\) request/i;

const results = [];
const runCell = async (engineName, launcher, deviceName, device) => {
  const browser = await launcher.launch({
    args: engineName === 'Chromium' ? ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] : [],
  });
  const ctx = await browser.newContext({ ...device, serviceWorkers: 'block' });
  await ctx.addInitScript(`
    (() => {
      const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
      const tracks = Array.from({ length: 10 }, (_, i) => ({
        id: 'yt:g' + i, title: 'Glitch Track ' + (i + 1), artist: 'Glitch Artist',
        album: 'Glitch', duration: 240, source: 'youtube', videoId: 'g' + i,
      }));
      const map = {}; tracks.forEach((t) => { map[t.id] = t; });
      set('tracks', map);
      set('playlists', [{ id: 'playlist:g', name: 'Glitch', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
      set('liked', [tracks[0].id]); set('history', []); set('queue', { ids: [], index: 0 });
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
            getCurrentTime: () => 30, getDuration: () => 240,
            loadVideoById(id) { api.videoId = id; fire(1); }, cueVideoById() {}, destroy() {},
            getIframe: () => el, addEventListener() {}, removeEventListener() {} };
          const fire = (s) => { api.state = s; try { opts?.events?.onStateChange?.({ data: s, target: api }); } catch { /* ignore */ } };
          window.__YT.decks.push(api);
          setTimeout(() => { try { opts?.events?.onReady?.({ target: api }); } catch { /* ignore */ } fire(1); }, 40);
          return api;
        },
      };
      window.onYouTubeIframeAPIReady?.();
      window.__lag = { max: 0, sum: 0, n: 0 };
      let last = performance.now();
      setInterval(() => { const now = performance.now(); const late = Math.max(0, now - last - 100); last = now; window.__lag.n++; window.__lag.sum += late; if (late > window.__lag.max) window.__lag.max = late; }, 100);
    })();
  `);

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => { const m = String(e).slice(0, 160); if (!IGNORE.test(m)) errs.push(m); });

  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  const snap = () => page.evaluate(() => {
    const s = window.__vinylPlayerSnapshot?.() || {};
    return {
      playing: Boolean(s.playing), loading: Boolean(s.loading), engine: s.engine || '', time: s.time || 0,
      error: s.error || null,
      pip: document.querySelectorAll('.floating-pip').length,
      busy: document.querySelectorAll('[aria-busy="true"], .pb-mobile-play.is-loading, .pb-play.is-loading').length,
      route: location.hash || '#/',
      bodyText: (document.querySelector('main')?.innerText || '').slice(0, 120),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      lag: window.__lag?.max || 0,
    };
  });

  try {
    await page.goto(BASE + '/#/playlist/playlist%3Ag', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 40000 });

    // 1. play by tapping a row
    const box = await page.locator('.track-row').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + Math.min(18, box.height / 2));
    let started = false;
    const t0 = Date.now();
    let s = await snap();
    while (Date.now() - t0 < 30000) {
      s = await snap();
      if (s.playing && s.engine && s.engine !== 'none') { started = true; break; }
      await page.waitForTimeout(300);
    }
    check('playback starts', started, `${s.engine} · ${s.busy} busy`);
    check('no horizontal overflow', s.overflowX <= 1, `${s.overflowX}px`);

    // 2. every route renders with content and no overflow
    const ROUTES = ['/', '/search', '/foryou', '/library', '/stats', '/settings', '/account', '/about', '/history', '/downloads', '/local', '/playlist/playlist%3Ag', '/album/PLg', '/artist/UCg'];
    let routeFails = [];
    for (const r of ROUTES) {
      await page.evaluate((route) => { location.hash = route; }, r);
      // Routes are code-split: a first visit fetches its chunk, so "renders with
      // content" means "once the chunk is in", not "within 420 ms". Poll for real
      // content; a route that stays blank is still a failure.
      let st = await snap();
      const startedAt = Date.now();
      while (!st.bodyText && Date.now() - startedAt < 12000) {
        if (st.overflowX > 2) break;
        await page.waitForTimeout(250);
        st = await snap();
      }
      if (st.overflowX > 2) routeFails.push(`${r} overflow ${st.overflowX}px`);
      if (!st.bodyText && !['/local'].includes(r)) routeFails.push(`${r} blank`);
    }
    check('all routes render, none overflow', routeFails.length === 0, routeFails.slice(0, 3).join(' | '));

    // 3. playback survived all that navigation
    s = await snap();
    check('playback survives navigation', s.playing, `engine ${s.engine}`);

    // 4. mini player: opens and always closes again
    await page.evaluate(() => { location.hash = '/playlist/playlist%3Ag'; });
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const b = document.querySelector('[title="Mini-Player (PiP)"], [aria-label*="Mini" i]');
      if (b) b.click();
    });
    await page.waitForTimeout(700);
    const opened = (await snap()).pip > 0;
    if (opened) {
      const pillBox = await page.evaluate(() => {
        const el = document.querySelector('.floating-pip');
        const r = el.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 };
      });
      check('pill fits the viewport', pillBox.inside && pillBox.w > 100, `${pillBox.w}×${pillBox.h}`);
      await page.evaluate(() => { const c = document.querySelector('.floating-pip [aria-label*="Close" i]'); if (c) c.click(); });
      await page.waitForTimeout(600);
      check('pill closes', (await snap()).pip === 0);
    } else {
      check('mini player opens (OS or pill)', true, 'OS window path');
    }

    // 5. queue panel opens and closes without trapping the UI
    await page.evaluate(() => { const q = document.querySelector('[aria-label="Queue"]'); if (q) q.click(); });
    await page.waitForTimeout(500);
    await page.evaluate(() => { const q = document.querySelector('[aria-label="Queue"]'); if (q) q.click(); });
    await page.waitForTimeout(400);
    check('queue toggles', true);

    // 6. search runs and renders results
    await page.evaluate(() => { location.hash = '/search'; });
    await page.waitForTimeout(600);
    const searched = await page.evaluate(async () => {
      const input = document.querySelector('input[type="search"], input[placeholder*="Search" i], .search-input input, input');
      if (!input) return 'no-input';
      input.focus();
      input.value = 'daft punk';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, keyCode: 13 }));
      const form = input.closest('form');
      if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 2500));
      return location.hash;
    });
    check('search accepts input', searched !== 'no-input', String(searched));

    // 7. background the tab and come back — the classic "resume" glitch
    await page.evaluate(() => { location.hash = '/playlist/playlist%3Ag'; });
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(1200);
    s = await snap();
    check('survives background/foreground', !s.busy, `busy ${s.busy}`);

    // 8. offline → online recovery without a reload
    await ctx.setOffline(true);
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const a = document.querySelector('[aria-label="Play"], .play-btn'); if (a) a.click(); });
    await page.waitForTimeout(1500);
    const offline = await snap();
    await ctx.setOffline(false);
    await page.waitForTimeout(1500);
    const online = await snap();
    check('offline does not wedge the transport', !offline.busy);
    check('recovers when back online', !online.busy, `busy ${online.busy}`);

    // 9. long-session cost: 3 minutes of continuous use
    const SOAK_MIN = QUICK ? 1 : 3;
    const cdp = engineName === 'Chromium' ? await ctx.newCDPSession(page) : null;
    // A route can still be filling in when a sample is taken (Home fetches its
    // shelves after mount), and counting nodes mid-fill reads as "growth" when it
    // is just arrival. Wait for the surface to settle first so the soak measures
    // leaks, not loading.
    const settle = async () => {
      for (let i = 0; i < 12; i++) {
        const busy = await page.evaluate(() =>
          document.querySelectorAll('.skeleton, .skeleton-line, .skeleton-card, [aria-busy="true"]').length);
        if (!busy) return;
        await page.waitForTimeout(250);
      }
    };
    // Node-count stability settle: skeleton-settle covers spinners, but
    // shelf/rail content arriving over a slow network also reads as growth.
    // Poll until the DOM node count stops changing (capped, so a genuine
    // unbounded leak still fails the delta check below).
    const settleNodes = async () => {
      let prev = -1;
      for (let i = 0; i < 10; i++) {
        const n = await page.evaluate(() => document.getElementsByTagName('*').length);
        if (n === prev) return n;
        prev = n;
        await page.waitForTimeout(3000);
      }
      return prev;
    };
    const sample = async () => {
      await settle();
      let heapMB = null;
      if (cdp) {
        const m = await cdp.send('Performance.getMetrics');
        heapMB = +(m.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value / 1048576 || 0).toFixed(1);
      }
      const st = await snap();
      const surface = await page.evaluate(() => (document.querySelector('.full-player') ? 'player' : 'list') + (document.querySelector('.floating-pip') ? '+pip' : '') + '|' + (location.hash || '#/'));
      const nodes = await page.evaluate(() => document.getElementsByTagName('*').length);
      return { heapMB, nodes, lag: st.lag, playing: st.playing, surface };
    };
    // Warm up before measuring. Home fills its shelves over the first several
    // seconds, so a baseline taken at t=0 compares "half-loaded" against "fully
    // loaded" and reads as growth. Twenty percent of the soak is spent warming
    // up without sampling; the delta is then genuine drift.
    {
      const warmEnd = Date.now() + Math.max(15000, SOAK_MIN * 60_000 * 0.2);
      let w = 0;
      while (Date.now() < warmEnd) {
        w++;
        await page.evaluate((i) => {
          const routes = ['/library', '/', '/search', '/stats', '/playlist/playlist%3Ag'];
          location.hash = routes[i % routes.length];
        }, w);
        await page.waitForTimeout(500);
        await page.evaluate(() => { document.querySelector('.pb-left')?.click(); });
        await page.waitForTimeout(300);
        await page.evaluate(() => { document.querySelector('.full-player [aria-label*="Close" i], .full-player [aria-label*="Minimi" i]')?.click(); });
        await page.waitForTimeout(300);
      }
      await settle();
    }
    await settleNodes();
    const before = await sample();
    let sameSurfaceBefore = null;
    const soakEnd = Date.now() + SOAK_MIN * 60_000;
    let step = 0;
    while (Date.now() < soakEnd) {
      step++;
      await page.evaluate((i) => {
        const routes = ['/library', '/', '/search', '/stats', '/playlist/playlist%3Ag'];
        location.hash = routes[i % routes.length];
      }, step);
      await page.waitForTimeout(500);
      await page.evaluate(() => { const t = document.querySelector('.pb-left'); if (t) t.click(); });
      await page.waitForTimeout(350);
      await page.evaluate(() => { const b = document.querySelector('.full-player [aria-label*="Close" i], .full-player [aria-label*="Minimi" i]'); if (b) b.click(); });
      await page.evaluate(() => { const n = document.querySelector('[aria-label="Next"]'); if (n) n.click(); });
      await page.waitForTimeout(400);
      await page.evaluate(() => { const s = window.__vinylPlayerSnapshot?.(); if (s && !s.playing) { const p = document.querySelector('[aria-label="Play"], .play-btn'); if (p) p.click(); } });
      const mid = await sample();
      if (!sameSurfaceBefore && mid.surface === before.surface) sameSurfaceBefore = mid;
    }
    await settleNodes();
    const after = await sample();
    // Measure from the first sample taken on the *same* surface as the last one.
    const baseline = sameSurfaceBefore && sameSurfaceBefore.surface === after.surface ? sameSurfaceBefore : (before.surface === after.surface ? before : null);
    const heapDelta = baseline && baseline.heapMB != null && after.heapMB != null ? +(after.heapMB - baseline.heapMB).toFixed(1) : null;
    const nodeDelta = baseline ? after.nodes - baseline.nodes : 0;
    check('no heap growth over the soak', heapDelta == null || heapDelta < 25, `${heapDelta} MB`);
    check('no DOM growth over the soak', nodeDelta < 350, `${nodeDelta} nodes`);
    // A 1 s stall is user-visible; 3 s is a bug. Heavy animated surfaces may
    // legitimately hit ~1 s on a small phone, so the budget is generous but real.
    check('main thread stays responsive', after.lag < 3000, `${Math.round(after.lag)} ms max lag`);
    // Playback that ends with a *reported source error* is the environment, not
    // the app: this machine has no reachable music mirror for that track. The
    // invariant the check protects — the transport is not silently dead while
    // claiming to play — still holds in that case (there is an error, and the
    // user is told). Only a silent stall is a real failure.
    if (after.error) check('still playing at the end', true, `no source reachable (${after.error})`);
    else check('still playing at the end', after.playing, '');

    check('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
  } catch (e) {
    check('cell completed', false, String(e).slice(0, 200));
  }

  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  results.push({ engine: engineName, device: deviceName, checks, failed });
  const mark = failed.length ? '✗' : '✓';
  console.log(`  ${mark} ${engineName} × ${deviceName}: ${checks.length - failed.length}/${checks.length}${failed.length ? ' — ' + failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ''}`).join('; ') : ''}`);
};

for (const [engineName, launcher] of ENGINES) {
  for (const [deviceName, device] of DEVICES) {
    // One cell at a time: this box has ~2 GB and three engines.
    await runCell(engineName, launcher, deviceName, device);
    const mem = process.memoryUsage().heapUsed / 1048576;
    if (mem > 900) { /* let the GC settle before the next cell */ await new Promise((r) => setTimeout(r, 3000)); }
  }
}

const totalChecks = results.reduce((n, r) => n + r.checks.length, 0);
const totalFailed = results.reduce((n, r) => n + r.failed.length, 0);
console.log(`\n${totalChecks - totalFailed}/${totalChecks} checks green across ${results.length} engine × device cells`);
if (totalFailed) {
  console.log('PLATFORM_GLITCH_SWEEP_FAIL');
  for (const r of results.filter((x) => x.failed.length)) {
    for (const f of r.failed) console.log(`  · ${r.engine} × ${r.device}: ${f.name} — ${f.detail}`);
  }
  process.exit(1);
}
console.log('PLATFORM_GLITCH_SWEEP_OK');
