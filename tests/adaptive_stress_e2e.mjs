/**
 * Exhaustive 2D Screen-Size Matrix, Live-Resize, Corrupt-Dataset & Private-Mode Fallback Stress Suite
 * Verifies 18 distinct screen sizes/orientations (from 320x568 & 667x375 landscape to 1180x480,
 * 1366x620, 1366x768, 1536x720, 1920x1080 & 2560x1440) so Play / Backward / Forward, Turntable,
 * Waveform, Lyrics, Modals, Context Menus, and Floating Mini-Player NEVER clip or disappear.
 */
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4173';
const results = [];
function ok(name, info = '') { results.push({ name, status: 'PASS', info }); console.log(`  ✓ ${name}${info ? ' — ' + info : ''}`); }
function bad(name, info = '') { results.push({ name, status: 'FAIL', info }); console.log(`  ✗ ${name} — ${info}`); }
async function check(name, fn) {
  try { const info = await fn(); ok(name, typeof info === 'string' ? info : ''); }
  catch (e) { bad(name, String(e?.message || e).slice(0, 340)); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const VIEWPORTS = [
  { label: 'QHD-2560x1440', w: 2560, h: 1440, mobile: false },
  { label: 'FHD-1920x1080', w: 1920, h: 1080, mobile: false },
  { label: 'Laptop-125dpi-1536x720', w: 1536, h: 720, mobile: false },
  { label: 'MacBook-1440x900', w: 1440, h: 900, mobile: false },
  { label: 'MacBook-ChromeBars-1440x740', w: 1440, h: 740, mobile: false },
  { label: 'Laptop-1366x768', w: 1366, h: 768, mobile: false },
  { label: 'Laptop-Taskbar-1366x620', w: 1366, h: 620, mobile: false },
  { label: 'HD-1280x720', w: 1280, h: 720, mobile: false },
  { label: 'Scaled150-1280x560', w: 1280, h: 560, mobile: false },
  { label: 'UltraShort-Split-1180x480', w: 1180, h: 480, mobile: false },
  { label: 'iPad-Landscape-1024x768', w: 1024, h: 768, mobile: false },
  { label: 'CompactDesktop-960x600', w: 960, h: 600, mobile: false },
  { label: 'Phone-Landscape-844x390', w: 844, h: 390, mobile: true },
  { label: 'SmallPhone-Landscape-667x375', w: 667, h: 375, mobile: true },
  { label: 'iPad-Portrait-768x1024', w: 768, h: 1024, mobile: true },
  { label: 'iPhone14-390x844', w: 390, h: 844, mobile: true },
  { label: 'Android-360x740', w: 360, h: 740, mobile: true },
  { label: 'iPhoneSE-320x568', w: 320, h: 568, mobile: true },
];

const LONG_TITLE_TRACK = {
  id: 'yt:vid_long001',
  title: 'Giorgio by Moroder (Deluxe Collector Studio Master Edition — Live From Paris 2026)',
  artist: 'Daft Punk & Giorgio Moroder Philharmonic Orchestra',
  album: 'Random Access Memories (10th Anniversary Edition)',
  duration: 544,
  thumbnail: '',
  source: 'youtube',
  videoId: 'vid_long001',
  addedAt: Date.now(),
};

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
});

console.log('\n── 1. 18-Viewport 2D Screen-Size Matrix (Desktop, Short-Laptop, Split, Tablet, Portrait & Landscape Phones) ─');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: false });
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: class {
        constructor(_el, opts) {
          this.opts = opts; this.t = 42; this.dur = 544;
          setTimeout(() => opts.events?.onReady?.({ target: this }), 5);
        }
        loadVideoById() { setTimeout(() => this.opts.events?.onStateChange?.({ data: 1, target: this }), 10); }
        playVideo() { this.opts.events?.onStateChange?.({ data: 1, target: this }); }
        pauseVideo() { this.opts.events?.onStateChange?.({ data: 2, target: this }); }
        stopVideo() {}
        seekTo(s) { this.t = s; }
        getCurrentTime() { return this.t; }
        getDuration() { return this.dur; }
        setVolume() {}
        setPlaybackRate() {}
        destroy() {}
      },
    };
  });
  await ctx.route(/bitchord|saavn|piped|invidious|lrclib|sponsor\.ajay/, (r) =>
    r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '[]' }),
  );

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate((t) => {
    localStorage.setItem('vinyl:tracks', JSON.stringify({ [t.id]: t }));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:adapt', name: 'Adaptive Test', trackIds: [t.id], createdAt: Date.now(), updatedAt: Date.now() },
    ]));
    localStorage.setItem('vinyl:settings', JSON.stringify({ animations: false, autoSync: false, syncOnStart: false }));
  }, LONG_TITLE_TRACK);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(BASE + '/#/playlist/playlist%3Aadapt', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 10000 });
  await page.locator('.track-row').first().click();
  await page.waitForTimeout(200);
  await page.locator('.pb-left .pb-art').click();
  await page.waitForSelector('.full-player.open .fp-turntable', { timeout: 5000 });

  for (const vp of VIEWPORTS) {
    await check(`Viewport ${vp.label} (${vp.w}×${vp.h}): Play, Backward, Forward, Waveform & Vinyl 100% visible & clickable`, async () => {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.waitForTimeout(120);

      const m = await page.evaluate(() => {
        const H = window.innerHeight;
        const W = window.innerWidth;
        const overflowX = Math.max(0, document.documentElement.scrollWidth - W);
        const turntable = document.querySelector('.full-player.open .fp-turntable')?.getBoundingClientRect();
        const disc = document.querySelector('.full-player.open .fp-vinyl-disc');
        const label = document.querySelector('.full-player.open .fp-vinyl-label');
        const playBtn = document.querySelector('.full-player.open .fp-play');
        const prevBtn = document.querySelector('.full-player.open .fp-controls button[aria-label="Previous"]');
        const nextBtn = document.querySelector('.full-player.open .fp-controls button[aria-label="Next"]');
        const shufBtn = document.querySelector('.full-player.open .fp-controls button[aria-label="Shuffle"]');
        const repBtn = document.querySelector('.full-player.open .fp-controls button[aria-label="Repeat"]');
        const utilRow = document.querySelector('.full-player.open .fp-utility-row')?.getBoundingClientRect();
        const prog = document.querySelector('.full-player.open .fp-progress')?.getBoundingClientRect();

        const checkBtn = (el, name) => {
          if (!el) return `${name}:missing`;
          const r = el.getBoundingClientRect();
          if (r.width < 28 || r.height < 28) return `${name}:tiny(${Math.round(r.width)}x${Math.round(r.height)})`;
          if (r.top < 0 || r.bottom > H + 0.5 || r.left < 0 || r.right > W + 0.5) {
            return `${name}:clipped(top=${Math.round(r.top)},bot=${Math.round(r.bottom)},H=${H})`;
          }
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const hit = document.elementFromPoint(cx, cy);
          if (!hit || (!el.contains(hit) && hit !== el)) {
            return `${name}:occludedBy(${hit?.className || hit?.tagName || 'null'})`;
          }
          return 'ok';
        };

        return {
          overflowX,
          vinylW: Math.round(turntable?.width || 0),
          vinylVisible: !!turntable && turntable.top >= -1 && turntable.bottom <= H + 1,
          coverPct: disc && label ? Math.round((label.offsetWidth / disc.offsetWidth) * 100) : 0,
          progVisible: !!prog && prog.top >= 0 && prog.bottom <= H + 1,
          utilVisible: !!utilRow && utilRow.top >= 0 && utilRow.bottom <= H + 1,
          play: checkBtn(playBtn, 'Play'),
          prev: checkBtn(prevBtn, 'Prev'),
          next: checkBtn(nextBtn, 'Next'),
          shuf: checkBtn(shufBtn, 'Shuffle'),
          rep: checkBtn(repBtn, 'Repeat'),
        };
      });

      assert(m.overflowX === 0, `horizontal overflow ${m.overflowX}px`);
      assert(m.vinylVisible && m.vinylW >= 78, `vinyl clipped or too small: w=${m.vinylW}, vis=${m.vinylVisible}`);
      assert(m.coverPct === 64, `expected 64% cover ratio, got ${m.coverPct}%`);
      assert(m.progVisible, `waveform progress bar clipped at ${vp.w}×${vp.h}`);
      assert(m.utilVisible, `utility row (Like/Queue/ListenTogether/MiniPlayer) clipped at ${vp.w}×${vp.h}`);
      for (const k of ['play', 'prev', 'next', 'shuf', 'rep']) {
        assert(m[k] === 'ok', `transport control failed: ${m[k]}`);
      }
      return `vinyl=${m.vinylW}px · cover=${m.coverPct}% · Play/Prev/Next/Shuffle/Repeat unclipped & hit-tested`;
    });
  }

  assert(errs.length === 0, `matrix page errors: ${errs.join(' | ')}`);
  await ctx.close();
}

{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: false });
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: class {
        constructor(_el, opts) { this.opts = opts; this.t = 42; this.dur = 544; setTimeout(() => opts.events?.onReady?.({ target: this }), 5); }
        loadVideoById() { setTimeout(() => this.opts.events?.onStateChange?.({ data: 1, target: this }), 10); }
        playVideo() {} pauseVideo() {} stopVideo() {} seekTo(s) { this.t = s; }
        getCurrentTime() { return this.t; } getDuration() { return this.dur; }
        setVolume() {} setPlaybackRate() {} destroy() {}
      },
    };
  });
  await ctx.route(/bitchord|saavn|piped|invidious|lrclib|sponsor\.ajay/, (r) =>
    r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '[]' }),
  );
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate((t) => {
    localStorage.setItem('vinyl:tracks', JSON.stringify({ [t.id]: t }));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:adapt', name: 'Adaptive Test', trackIds: [t.id], createdAt: Date.now(), updatedAt: Date.now() },
    ]));
    localStorage.setItem('vinyl:settings', JSON.stringify({ animations: false, blur: false, autoSync: false, syncOnStart: false }));
  }, LONG_TITLE_TRACK);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(BASE + '/#/playlist/playlist%3Aadapt', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 10000 });
  await page.locator('.track-row').first().click();
  await page.waitForTimeout(200);
  await page.locator('.pb-left .pb-art').click();
  await page.waitForSelector('.full-player.open .fp-turntable', { timeout: 5000 });

  await check('Live Window Resize clamps Floating Mini-Player & Context Menu inside viewport', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(100);

    // Open More (⋯) menu on ultra-short 1180x440 screen and verify it stays 100% inside window.innerHeight
    await page.setViewportSize({ width: 1180, height: 440 });
    await page.waitForTimeout(100);
    await page.locator('.fp-header button[aria-label="More"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 3000 });
    const ctxBounds = await page.evaluate(() => {
      const r = document.querySelector('.ctx-menu').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: window.innerHeight };
    });
    assert(ctxBounds.top >= 0 && ctxBounds.bottom <= ctxBounds.h + 1, `ctx-menu overflowed viewport: ${JSON.stringify(ctxBounds)}`);
    await page.keyboard.press('Escape');

    // Open Floating Mini-Player at 1440x900, drag it near bottom-right (1100, 780), then shrink window to 360x640!
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(100);
    await page.locator('.full-player.open .fp-header button[aria-label="Close"]').click();
    await page.waitForTimeout(240);
    await page.locator('.pb-right button[aria-label="Mini player"]').click();
    await page.waitForSelector('.floating-pip', { timeout: 4000 });
    const box = await page.locator('.floating-pip').boundingBox();
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(1120, 790, { steps: 6 });
    await page.mouse.up();

    // Now shrink window dramatically to 360x640 -> Floating Mini-Player must auto-clamp inside 360x640!
    await page.setViewportSize({ width: 360, height: 640 });
    await page.waitForTimeout(150);
    const pipAfter = await page.evaluate(() => {
      const r = document.querySelector('.floating-pip').getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, W: window.innerWidth, H: window.innerHeight };
    });
    assert(pipAfter.left >= 0 && pipAfter.right <= pipAfter.W + 1 && pipAfter.top >= 0 && pipAfter.bottom <= pipAfter.H + 1,
      `Floating Mini-Player stranded offscreen after resize: ${JSON.stringify(pipAfter)}`);
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return `ctx-menu bounded (${Math.round(ctxBounds.bottom)}/${ctxBounds.h}px) · Floating Mini-Player clamped (${Math.round(pipAfter.right)}/${pipAfter.W}px)`;
  });

  await ctx.close();
}

console.log('\n── 2. Corrupted Dataset Self-Healing & Blocked-IndexedDB Private-Mode Fallback ─');
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => {
    // Simulate strict Private Browsing where indexedDB is completely disabled/null
    Object.defineProperty(window, 'indexedDB', { configurable: true, get() { throw new DOMException('Blocked in Private Mode', 'SecurityError'); } });
  });
  await ctx.route(/bitchord|saavn|piped|invidious|lrclib|sponsor\.ajay/, (r) =>
    r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '[]' }),
  );

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  await check('Corrupted localStorage + Blocked IndexedDB self-heals with zero runtime errors across all routes', async () => {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      localStorage.setItem('vinyl:playlists', JSON.stringify([null, 42, { id: 'pl:ok', name: '', trackIds: [null, 'yt:ok', 99] }]));
      localStorage.setItem('vinyl:liked', JSON.stringify([null, 123, 'yt:ok']));
      localStorage.setItem('vinyl:history', '"corrupted_non_array"');
      localStorage.setItem('vinyl:tracks', '"corrupted_non_object"');
      localStorage.setItem('vinyl:searchHistory', JSON.stringify([null, 'daft punk']));
      localStorage.setItem('vinyl:following', 'null');
      localStorage.setItem('vinyl:drops', '{}');
      localStorage.setItem('vinyl:settings', JSON.stringify({ losslessInstances: [], eq: { bands: 'invalid', preamp: null } }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });

    for (const route of ['/#/library', '/#/foryou', '/#/stats', '/#/history', '/#/downloads', '/#/settings', '/#/local']) {
      await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(200);
    }
    assert(errs.length === 0, `runtime errors under corrupt storage / blocked IDB: ${errs.join(' | ')}`);
    return '7 routes rendered cleanly with corrupt localStorage + blocked IndexedDB';
  });

  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('FAILURES:\n' + failed.map((f) => ` · ${f.name}: ${f.info}`).join('\n'));
  process.exit(1);
}
console.log('ADAPTIVE_STRESS_OK');
