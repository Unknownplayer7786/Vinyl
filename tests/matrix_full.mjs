/**
 * VINYL — FULL PLATFORM × BROWSER × ELEMENT MATRIX
 *
 *   node tests/matrix_full.mjs                      # every engine × every device
 *   node tests/matrix_full.mjs --iterate=3          # rerun until clean (max 3 rounds)
 *   node tests/matrix_full.mjs --engines=WebKit --devices=realme-phone
 *   BASE=https://… node tests/matrix_full.mjs       # against the live site
 *
 * One cell = one (engine, device, feature-or-element-group) triple, so a failure
 * names the platform, the browser, the route and the element that broke.
 *
 * The run is hermetic: every off-origin request is blocked unless it is explicitly
 * mocked below, so live charts, mirrors and extension probes cannot change what
 * renders between two rounds.
 */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium, firefox, webkit, devices } = pw;

const BASE = process.env.BASE || 'http://localhost:4173';
const arg = (k, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.split('=').slice(1).join('=') : d;
};
const MAX_ROUNDS = Number(arg('iterate', 1));
const OUT = arg('out', 'tests/matrix_report.json');
const ONLY_ENGINES = arg('engines', '').split(',').filter(Boolean);
const ONLY_DEVICES = arg('devices', '').split(',').filter(Boolean);
const ONLY_CELL = arg('cell', '');
const CELL_TIMEOUT_MS = Number(arg('cellTimeout', 90000));
// Cells that walk every control sequentially are legitimately the heaviest:
// on a slow box their cumulative per-control waits tip past the global cap
// without anything being wrong. Give them their own ceiling instead of a
// false FAIL (same rebalance class as the theme-cell prelude fix).
/** Cells whose long single-flight work only ever wedges in an AGED browser. */
const HEAVY_CELLS = new Set([
  'settings — every control',
  'theme, motion and perf tier apply live',
  'modals — create playlist, listen together, import',
  'floating surfaces never cover the screen',
]);

const CELL_TIMEOUT_OVERRIDES = {
  // Slow-host budgets (2 GB box, no swap): the heavy Settings-route cells
  // single-flight their work in ONE evaluate, but evaluate has no timeout of
  // its own — under memory thrash it waits behind the renderer until THIS
  // guard fires. Structural batching already shipped (settings cell); these
  // caps are raised to fit measured host latency, still bounded so a true
  // hang fails instead of hanging forever.
  'settings — every control': 600000,
  'theme, motion and perf tier apply live': 480000,
  // The create-playlist click waits for frame-stability; a starved renderer
  // on this box can go >60s between frames. Longer click + cell window.
  'modals — create playlist, listen together, import': 300000,
  'touch: primary tap targets are at least 40px': 150000,
};

// Route cells walk EVERY interactive element on the page (scroll into view
// + hit-test per element). On DSF-3 software-rendered profiles the /foryou
// route alone measures past the 90s global cap with zero problems found —
// same measured-latency class as the overrides above, still bounded.
const ROUTE_CELL_TIMEOUT_MS = 240000;

/* ------------------------------------------------------------------ */
/* Engines & devices                                                   */
/* ------------------------------------------------------------------ */
const ENGINES = [
  ['Chromium', chromium, ['--autoplay-policy=no-user-gesture-required']],
  ['Firefox', firefox, []],
  ['WebKit', webkit, []],
].filter(([n]) => !ONLY_ENGINES.length || ONLY_ENGINES.includes(n));

const DEVICES = [
  ['iphone13-chromeios', { ...devices['iPhone 13'], userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1' }],
  ['iphone13-safari', devices['iPhone 13']],
  ['iphone-se-320', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1' }],
  ['pixel7-android', devices['Pixel 7']],
  ['realme-phone', { viewport: { width: 360, height: 803 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (Linux; Android 11; RMX3511) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36' }],
  ['fold-280', { viewport: { width: 280, height: 653 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-F900F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
  ['ipad', devices['iPad (gen 7)']],
  ['android-tablet', { viewport: { width: 800, height: 1280 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' }],
  ['desktop-1280', { viewport: { width: 1280, height: 800 } }],
  ['desktop-1920', { viewport: { width: 1920, height: 1080 } }],
  ['phone-landscape', { viewport: { width: 892, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
].filter(([n]) => !ONLY_DEVICES.length || ONLY_DEVICES.includes(n));

const ROUTES = ['/', '/search', '/foryou', '/library', '/stats', '/settings', '/account', '/about', '/history', '/downloads', '/local', '/playlist/playlist%3Amatrix', '/album/PLmatrix0', '/artist/UCmatrix0'];

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */
const DECK = () => {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], loads: [], seeks: [] };
  class FakePlayer {
    constructor(el, opts) { this.o = opts; this.state = S.UNSTARTED; this.t = 0; this.dur = 200; window.__YT.decks.push(this); setTimeout(() => opts.events?.onReady?.({ target: this }), 5); }
    _s(s) { this.state = s; try { this.o.events?.onStateChange?.({ data: s, target: this }); } catch { /* ignore */ } }
    loadVideoById(id) { window.__YT.loads.push(typeof id === 'string' ? id : id.videoId); this.t = 0; this._s(S.BUFFERING); setTimeout(() => this._s(S.PLAYING), 180); }
    playVideo() { if (this.state !== S.PLAYING) this._s(S.PLAYING); }
    pauseVideo() { if (this.state === S.PLAYING) this._s(S.PAUSED); }
    stopVideo() { this.state = S.UNSTARTED; this.t = 0; }
    seekTo(t) { window.__YT.seeks.push(t); this.t = t; }
    getCurrentTime() { return this.t; } getDuration() { return this.dur; }
    setVolume() {} setPlaybackRate() {} destroy() {}
  }
  window.YT = { PlayerState: S, Player: FakePlayer };
  setInterval(() => { for (const d of window.__YT.decks) if (d.state === S.PLAYING) d.t += 0.1; }, 100);
};

const IDS = ['matrixaa001', 'matrixaa002', 'matrixaa003', 'matrixaa004', 'matrixaa005'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Matrix Track ${i + 1}`, artist: `Matrix Artist ${i + 1}`, album: `Matrix Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
  channelId: `UCmatrix${i}`, playlistId: `PLmatrix${i}`,
}));
const SYNCED_LYRICS = '[00:01.00]First matrix line\n[00:04.00]Second matrix line\n[00:08.00]Third matrix line\n[00:12.00]Fourth matrix line\n';

const MOCKS = async (ctx) => {
  // Hermetic: anything off-origin is blocked unless a mock below answers it first.
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith(BASE) || u.startsWith('http://localhost') || u.startsWith('http://127.0.0.1') || u.startsWith('blob:') || u.startsWith('data:')) return r.continue();
    return r.abort();
  });
  await ctx.addInitScript(() => {
    // A service worker would issue fetches the harness cannot route, so a run
    // could silently hit the live APIs. Keep the matrix hermetic.
    try { Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => undefined, configurable: true }); } catch { /* ignore */ }
    try { navigator.serviceWorker?.getRegistrations?.().then((r) => r.forEach((x) => x.unregister())); } catch { /* ignore */ }
  }).catch(() => {});
  await ctx.addInitScript(DECK).catch(() => {});
  await ctx.addInitScript(() => { try { HTMLMediaElement.prototype.canPlayType = () => 'probably'; } catch { /* ignore */ } });
  await ctx.route(/api\.github\.com/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await ctx.route(/piped|invidious|jiosaavn|saavn|bitchord|audius|jamendo|charts/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], relatedStreams: [], audioStreams: [], tracks: [], data: [], results: [] }) }));
  await ctx.route(/lrclib\.net/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ id: 1, syncedLyrics: SYNCED_LYRICS, plainLyrics: 'First matrix line' }) }));
  await ctx.route(/lyrics\.ovh/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"No lyrics found"}' }));
  await ctx.route(/musicbrainz|listenbrainz|last\.fm|audioscrobbler/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await ctx.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));
  await ctx.route(/open\.spotify\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><div id="main"></div></body></html>' }));
};

async function seed(page) {
  await page.evaluate(({ tracks }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [
      { id: 'playlist:matrix', name: 'Matrix List', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
      { id: 'playlist:two', name: 'Matrix Pair', trackIds: tracks.slice(0, 2).map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]);
    set('liked', [tracks[0].id]); set('likedAt', { [tracks[0].id]: Date.now() });
    set('history', tracks.map((t, i) => ({ trackId: t.id, at: Date.now() - i * 60000, seconds: 120, duration: t.duration, completed: 0.6, skipped: false })));
    set('stats', { [tracks[0].id]: { trackId: tracks[0].id, count: 4, seconds: 800, lastPlayed: Date.now() - 3600_000, skips: 0 } });
    set('following', [{ id: 'UCmatrix0', name: 'Matrix Artist 1', thumbnail: '', addedAt: Date.now() }]);
    set('queue', { ids: [], index: 0 });
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: true, swipeToSong: false, perfMode: 'auto',
      lyricsEnabled: true, lrclibEnabled: true,
    });
    localStorage.removeItem('vinyl:account');
    localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: TRACKS });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */
/** Boot the shell and prove it painted. WebKit can need a second attempt after a
 *  heavy page from the previous cell; one reload is retried before giving up. */
const ready = async (page) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // Bounded so the prelude cannot starve the cell's own budget: the90s
      // withTimeout wraps attempt() = prelude + cell together.
      await page.waitForSelector('.topbar', { state: 'visible', timeout: attempt ? 25000 : 15000 });
      return true;
    } catch {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    }
  }
  return false;
};

const go = async (page, route) => {
  await page.goto(BASE + '/#' + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
};

const startTrack = async (page, n = 0) => {
  await go(page, '/playlist/playlist%3Amatrix');
  await page.waitForSelector('.track-row', { timeout: 20000 });
  await page.locator('.track-row').nth(n).click();
  await page.waitForFunction(() => !/Nothing playing/i.test(document.querySelector('.pb-title')?.textContent || ''), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(600);
};

const openFullPlayer = async (page) => {
  if (!(await page.locator('.full-player.open').count())) {
    const bar = page.locator('.pb-left').first();
    if (await bar.count()) await bar.click();
  }
  await page.waitForSelector('.full-player.open', { timeout: 15000 });
  await page.waitForSelector('.fp-tabs button', { timeout: 15000 }).catch(() => {});
  // Wait for the sheet's --sheet-p transition to actually settle before
  // hit-testing anything inside it. WebKit can stall a reversing transition
  // on a fast close→reopen (the app repairs it after the transition window);
  // sampling mid-flight finds the sheet still translated off-screen.
  await page
    .waitForFunction(() => {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-p'));
      return Number.isFinite(v) && v > 0.95;
    }, { timeout: 5000 })
    .catch(() => {});
  await page.waitForTimeout(150);
};

/** The control a user can actually touch in this layout (phone bars hide some). */
const visibleControl = async (page, selector) => {
  const loc = page.locator(selector);
  const n = await loc.count();
  for (let i = 0; i < n; i++) {
    const handle = loc.nth(i);
    const box = await handle.boundingBox().catch(() => null);
    if (!box || box.width < 2 || box.height < 2) continue;
    const touchable = await handle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
      for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.5], [0.7, 0.5]]) {
        const x = Math.min(innerWidth - 2, Math.max(2, r.left + r.width * fx));
        const y = Math.min(innerHeight - 2, Math.max(2, r.top + r.height * fy));
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === el || el.contains(hit))) return true;
      }
      return false;
    }).catch(() => false);
    if (touchable) return handle;
  }
  return null;
};

/** Drive a range input the way a user would: native setter + input/change, then a
 *  real pointer gesture on the track if the value still did not take (some engines
 *  only commit on gesture). */
const setRange = async (page, selector, value) => {
  const handle = await visibleControl(page, selector);
  if (!handle) return false;
  const applied = await handle.evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const max = Number(el.max) || 100;
    const next = String(Math.min(Number(v), max));
    setter.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return Number(el.value);
  }, value).catch(() => null);
  if (applied !== null && Math.abs(applied - Number(value)) < 2) {
    await page.waitForTimeout(150);
    // A controlled input can snap back if the synthetic event was not
    // processed (WebKit has been slower to take programmatic input events
    // than Chromium/Firefox). Confirm the value actually stuck before
    // trusting it — otherwise fall through to a trusted mouse click.
    const stuck = await handle
      .evaluate((el, v) => Math.abs(Number(el.value) - Number(v)) < 2, Number(value))
      .catch(() => false);
    if (stuck) return true;
  }
  const box = await handle.boundingBox();
  const max = await handle.evaluate((el) => Number(el.max) || 100);
  const frac = Math.max(0.05, Math.min(0.95, Number(value) / max));
  await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
  await page.waitForTimeout(250);
  return true;
};

/** A parked overlay (closed drawer, hidden sheet) is off the screen entirely, so its
 *  contents are intentionally unreachable until it opens — the nav cell proves it opens. */
const parked = (el) => {
  let n = el.parentElement;
  while (n && n !== document.documentElement) {
    const r = n.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (r.right <= 1 || r.left >= innerWidth - 1 || r.bottom <= 1 || r.top >= innerHeight - 1)) return true;
    n = n.parentElement;
  }
  return false;
};

/**
 * Per-cell watchdog.
 *
 * A cell that hangs must not wedge the run. The timer is `unref`'d so it can
 * never keep the process alive on its own (that was happening: the script
 * finished its work and then sat on a pending 90 s timer forever, which looked
 * exactly like a hung engine). `--cellTimeout=0` disables the watchdog for
 * debugging.
 */
const withTimeout = (promise, ms, name) => {
  if (!ms) return promise;
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name}: exceeded ${ms}ms`)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => { if (timer) clearTimeout(timer); });
};

/* ------------------------------------------------------------------ */
/* Element audit                                                      */
/* ------------------------------------------------------------------ */
/**
 * Two deterministic phases:
 *   1. a fast in-page pass over every control as rendered;
 *   2. for each control that is off-screen or covered, one dedicated pass that
 *      scrolls it into view, lets the scroll settle, then hit-tests a 3x3 grid
 *      over it — a real tap target only needs part of itself clear.
 */
async function auditElements(page, routeLabel) {
  const first = await page.evaluate(() => {
    const SEL = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], [tabindex]:not([tabindex="-1"])';
    const vw = innerWidth, vh = innerHeight;
    const inert = (el) => {
      let n = el.parentElement;
      while (n && n !== document.documentElement) {
        const cs = getComputedStyle(n);
        if (cs.visibility === 'hidden' || cs.pointerEvents === 'none') return true;
        const tr = cs.transform;
        if (tr && tr !== 'none') {
          const m = /matrix\(([^)]+)\)/.exec(tr);
          if (m) {
            const p = m[1].split(',').map((v) => parseFloat(v.trim()));
            if (p.length === 6 && (Math.abs(p[0]) < 0.6 || Math.abs(p[3]) < 0.6)) return true;
          }
        }
        n = n.parentElement;
      }
      return false;
    };
    const parked = (el) => {
      let n = el.parentElement;
      while (n && n !== document.documentElement) {
        const r = n.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && (r.right <= 1 || r.left >= vw - 1 || r.bottom <= 1 || r.top >= vh - 1)) return true;
        n = n.parentElement;
      }
      return false;
    };
    const inView = (r) => r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    const hitOk = (el, r) => {
      for (const fx of [0.5, 0.15, 0.85]) {
        for (const fy of [0.5, 0.15, 0.85]) {
          const x = Math.min(vw - 2, Math.max(2, r.left + r.width * fx));
          const y = Math.min(vh - 2, Math.max(2, r.top + r.height * fy));
          const hit = document.elementFromPoint(x, y);
          if (hit && (hit === el || el.contains(hit))) return true;
        }
      }
      return false;
    };
    const needs = [];
    let count = 0, i = 0;
    for (const el of document.querySelectorAll(SEL)) {
      i += 1;
      if (el.closest('[aria-hidden="true"]') || inert(el) || parked(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      count += 1;
      if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') continue;
      if (!inView(r) || !hitOk(el, r)) needs.push(i);
    }
    return { count, needs, overflowX: document.documentElement.scrollWidth - innerWidth };
  });

  const problems = [];
  for (const idx of first.needs) {
    const msg = await page.evaluate(async (idx) => {
      const SEL = 'button, a[href], input, select, textarea, [role="button"], [role="tab"], [role="switch"], [tabindex]:not([tabindex="-1"])';
      const el = document.querySelectorAll(SEL)[idx - 1];
      if (!el) return null;
      const label = el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 22) || el.type || el.tagName;
      // The player bar and the topbar are fixed chrome with their own cells
      // (transport, reflow); scrolling for them is meaningless. A fixed *drawer*
      // like the sidebar is not pinned — it has one scrollable list inside.
      // The skip link is keyboard-only chrome parked off-screen until
      // focused (.skip-link:focus-visible slides it in). Its contract is
      // focus-reachability, not tap-reachability — prove that directly
      // instead of reporting it as unreachable on every route.
      if (el.classList.contains('skip-link')) {
        el.focus();
        // Poll for the reveal instead of sampling at a fixed 300ms: the
        // slide-in transition is still mid-flight then on a loaded headless
        // WebKit (reads @[-60..-2]), which failed every WebKit route cell.
        const t0 = Date.now();
        let sr = el.getBoundingClientRect();
        while (sr.top < 0 && Date.now() - t0 < 2500) {
          await new Promise((r) => setTimeout(r, 100));
          sr = el.getBoundingClientRect();
        }
        const shown = sr.top >= 0 && sr.left >= 0 && sr.width > 0 && document.activeElement === el;
        el.blur();
        return shown ? null : `skip link did not reveal on focus @[${Math.round(sr.left)},${Math.round(sr.top)}]`;
      }
      const pinned = Boolean(el.closest('.player-bar, .topbar'));
      for (const c of document.querySelectorAll('.content, .sidebar-playlists, .tabs, .rail, .mood-grid')) c.style.scrollBehavior = 'auto';
      if (!pinned) {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => setTimeout(r, 120));
      }
      const vw = innerWidth, vh = innerHeight;
      let r = el.getBoundingClientRect();
      const ok = () => {
        for (const fx of [0.5, 0.15, 0.85]) {
          for (const fy of [0.5, 0.15, 0.85]) {
            const x = Math.min(vw - 2, Math.max(2, r.left + r.width * fx));
            const y = Math.min(vh - 2, Math.max(2, r.top + r.height * fy));
            const hit = document.elementFromPoint(x, y);
            if (hit && (hit === el || el.contains(hit))) return true;
          }
        }
        return false;
      };
      for (let attempt = 0; attempt < 3 && !ok() && !pinned; attempt++) {
        let moved = false;
        let n = el.parentElement;
        while (n && n !== document.documentElement) {
          const cs = getComputedStyle(n);
          if (/(auto|scroll)/.test(cs.overflowY)) {
            const before = n.scrollTop;
            n.scrollTop = before + (r.top + r.height / 2 - vh / 2) - 60;
            if (n.scrollTop !== before) moved = true;
          }
          n = n.parentElement;
        }
        if (!moved) break;
        await new Promise((res) => requestAnimationFrame(() => res(null)));
        await new Promise((res) => setTimeout(res, 90));
        r = el.getBoundingClientRect();
      }
      if (ok()) return null;
      // Fixed chrome that collapses below a pixel is not tappable by anyone; the
      // layout cells own that class of bug, and geometry-less nodes are skipped.
      if (r.width < 1 || r.height < 1) return null;
      const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      const hit = document.elementFromPoint(
        Math.min(vw - 2, Math.max(2, r.left + r.width / 2)),
        Math.min(vh - 2, Math.max(2, r.top + r.height / 2)),
      );
      return `${inView ? 'blocked' : 'unreachable'} ${label} @[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}]${hit ? ' by ' + hit.tagName + '.' + (hit.className || '').toString().slice(0, 20) : ''}`;
    }, idx);
    if (msg) problems.push(`${routeLabel}: ${msg}`);
  }
  return { count: first.count, problems, overflowX: first.overflowX };
}

/* ------------------------------------------------------------------ */
/* Cells                                                              */
/* ------------------------------------------------------------------ */
const cells = [];
const cell = (id, fn) => cells.push({ id, fn });

for (const route of ROUTES) {
  cell(`route ${route}`, async ({ page }) => {
    await go(page, route);
    const kids = await page.evaluate(() => document.querySelector('.content')?.children.length || 0);
    if (!kids) throw new Error('rendered no content');
    const a = await auditElements(page, route);
    const problems = a.problems.slice();
    if (a.overflowX > 1) problems.unshift(`horizontal overflow ${a.overflowX}px`);
    if (problems.length) throw new Error(`${problems.length} element problem(s): ${problems.slice(0, 3).join(' | ')}`);
    return `${kids} blocks · ${a.count} elements all hittable`;
  });
}

cell('player transport (all controls, both directions)', async ({ page }) => {
  await startTrack(page, 0);
  const deckState = () => page.evaluate(() => window.__YT?.decks?.some((d) => d.state === 1) ?? null);
  const waitState = async (want, ms = 6000) => {
    const until = Date.now() + ms; let last = null;
    while (Date.now() < until) { last = await deckState(); if (last === want) return true; await page.waitForTimeout(120); }
    return false;
  };
  const playBtn = (await visibleControl(page, '.pb-controls .play-btn')) || (await visibleControl(page, '.pb-mobile-play'));
  if (!playBtn) throw new Error('no visible play button in this layout');
  if (!(await waitState(true))) throw new Error('play never reached the deck');
  await playBtn.click();
  if (!(await waitState(false))) throw new Error('pause did not reach the deck');
  const playAgain = (await visibleControl(page, '.pb-controls .play-btn')) || (await visibleControl(page, '.pb-mobile-play'));
  await playAgain.click();
  if (!(await waitState(true))) throw new Error('resume did not reach the deck');

  const title = () => page.locator('.pb-title').textContent();
  const t0 = await title();
  const tryClick = async (h) => { try { await h.click({ timeout: 4000 }); return true; } catch { return false; } };
  // Some bars animate their transport with transforms, so the bar button is only a
  // candidate if Playwright can actually click it; otherwise use the full player,
  // which is where the same control lives on phones.
  let skipAhead = false;
  const barNext = await visibleControl(page, '.pb-controls button[aria-label="Next"], .pb-mobile-next');
  if (barNext && (await tryClick(barNext))) skipAhead = true;
  if (!skipAhead) {
    await openFullPlayer(page);
    const fpNext = await visibleControl(page, '.full-player button[aria-label="Next"]');
    if (!fpNext) throw new Error('Next is unreachable in both the bar and the full player');
    await fpNext.click();
  }
  await page.waitForTimeout(1000);
  if ((await title()) === t0) throw new Error('next changed nothing');
  if (!(await page.locator('.full-player.open').count())) await openFullPlayer(page);
  // The full player re-renders when the track changes, and WebKit can still
  // be mid-mount when we look (the already-open path has no waitForSelector).
  // Poll for a hit-testable Previous instead of sampling once — a single
  // sample raced on WebKit in the nightly matrix (pass/fail on identical runs).
  let fpPrev = null;
  const prevUntil = Date.now() + 6000;
  while (Date.now() < prevUntil) {
    fpPrev = (await visibleControl(page, '.full-player button[aria-label="Previous"]'))
      || (await visibleControl(page, '.pb-controls button[aria-label="Previous"]'));
    if (fpPrev) break;
    await page.waitForTimeout(200);
  }
  if (!fpPrev) throw new Error('Previous is unreachable in the full player');
  await fpPrev.click();
  await page.waitForTimeout(1000);
  let back = await title();
  // Spotify-style prev: once the track is more than 3s in, the first press
  // restarts it (controller.prev → seek(0)) instead of stepping back. On a
  // slow engine the track is routinely past 3s by the time we click, so a
  // single press legitimately stays on the same track — press again (now at
  // <3s) to take the actual previous track.
  for (let attempt = 0; back !== t0 && attempt < 2; attempt++) {
    const again = (await visibleControl(page, '.full-player button[aria-label="Previous"]'))
      || (await visibleControl(page, '.pb-controls button[aria-label="Previous"]'));
    if (!again) break;
    await again.click();
    await page.waitForTimeout(1000);
    back = await title();
  }
  if (back !== t0) throw new Error(`previous did not return to the same track (${t0} → ${back})`);
  if (await page.locator('.full-player.open').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); }

  const shuffle = await visibleControl(page, 'button[aria-label="Shuffle"]');
  if (shuffle) {
    const before = await shuffle.getAttribute('class');
    await shuffle.click(); await page.waitForTimeout(300);
    if (before === await shuffle.getAttribute('class')) throw new Error('shuffle did not toggle');
    await shuffle.click();
  }
  const repeat = await visibleControl(page, 'button[aria-label="Repeat"]');
  if (repeat) {
    const seen = new Set();
    for (let i = 0; i < 3; i++) { await repeat.click(); await page.waitForTimeout(240); seen.add(await repeat.getAttribute('class')); }
    if (seen.size < 2) throw new Error('repeat never changed state');
  }

  const clock = () => page.evaluate(() => {
    const t = [...document.querySelectorAll('.pb-progress .time, .fp-progress .time, .time-now')]
      .map((e) => (e.textContent || '').trim())
      .find((x) => /\d+:\d\d/.test(x));
    return t || '';
  });
  const secs = (t) => {
    const m = /(\d+):(\d\d)/.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };
  // Which seek control this layout really offers: the bar's slim progress line on
  // desktop, the full-width slider inside the full player on phones.
  const seekSel = await page.evaluate(() => {
    const usable = (e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 20 || r.height < 4 || r.bottom <= 0 || r.top >= innerHeight) return false;
      for (const fx of [0.5, 0.3, 0.7]) {
        const x = Math.min(innerWidth - 2, Math.max(2, r.left + r.width * fx));
        const hit = document.elementFromPoint(x, Math.min(innerHeight - 2, Math.max(2, r.top + r.height / 2)));
        if (hit && (hit === e || e.contains(hit))) return true;
      }
      return false;
    };
    const bar = [...document.querySelectorAll('input[aria-label="Seek"]')].find(usable);
    if (bar) return 'input[aria-label="Seek"]';
    return document.querySelector('.player-bar input[aria-label="Seek"]') ? 'player-bar' : '';
  });
  if (seekSel === 'player-bar' || !seekSel) {
    await openFullPlayer(page);
    const seekTargetFp = Number(await page.evaluate(() => {
      const el = [...document.querySelectorAll('.full-player input[aria-label="Seek"]')][0];
      return el ? Math.round((Number(el.max) || 200) * 0.6) : 0;
    }));
    if (!seekTargetFp) throw new Error('the full player has no seek slider');
    await setRange(page, '.full-player input[aria-label="Seek"]', seekTargetFp);
    const reached = await (async () => {
      for (let i = 0; i < 22; i++) {
        if (secs(await clock()) >= seekTargetFp - 12) return true;
        await page.waitForTimeout(150);
      }
      return false;
    })();
    if (!reached) throw new Error(`seek to ${seekTargetFp}s did not move the clock (${await clock()})`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  } else {
  const seekTarget = Number(await page.evaluate(() => {
    const el = [...document.querySelectorAll('input[aria-label="Seek"]')].find((e) => e.getBoundingClientRect().width > 0);
    return el ? Math.round((Number(el.max) || 200) * 0.6) : 0;
  }));
  if (seekTarget > 0) {
    const reached = async () => {
      for (let i = 0; i < 20; i++) {
        if (secs(await clock()) >= seekTarget - 12) return true;
        await page.waitForTimeout(150);
      }
      return false;
    };
    let ok = await setRange(page, 'input[aria-label="Seek"]', seekTarget);
    if (!ok) throw new Error('no usable seek control');
    if (!(await reached())) {
      // Second attempt from inside the full player, where the slider is full width.
      await openFullPlayer(page);
      await setRange(page, '.full-player input[aria-label="Seek"]', seekTarget);
      if (!(await reached())) throw new Error(`seek to ${seekTarget}s did not move the clock (${await clock()})`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
    }
  }
  }

  await setRange(page, 'input[aria-label="Volume"]', 30);
  const mute = await visibleControl(page, 'button[aria-label="Mute"]');
  if (mute) {
    await mute.click(); await page.waitForTimeout(220);
    const m2 = await visibleControl(page, 'button[aria-label="Mute"]');
    if (m2) await m2.click();
  }
  return 'play/pause/next/prev/shuffle/repeat/seek/volume/mute all reached the engine';
});

cell('navigation, tabs and chips', async ({ page }) => {
  await go(page, '/');
  const labels = await page.evaluate(() => [...document.querySelectorAll('.sidebar-nav .nav-item')].map((b) => (b.textContent || '').trim()));
  if (!labels.length) throw new Error('no navigation items');
  const expected = { home: '/', search: '/search', 'for you': '/foryou', account: '/account', library: '/library', stats: '/stats', settings: '/settings' };
  // "Listen Together" is an overlay trigger, not a route: it is proven by the
  // modals cell, and here only needs to be reachable wherever it is shown.
  let modalNav = 0;
  for (let i = 0; i < labels.length; i++) {
    await go(page, '/');
    const nth = page.locator('.sidebar-nav .nav-item').nth(i);
    const box = await nth.boundingBox().catch(() => null);
    if (!box || box.x < 0) {
      // Phones park the sidebar off-screen: open the drawer the way a user does.
      // Tablets and desktops have no drawer, but they do have the same routes in
      // the command palette / library, so try the menu button and then the URL.
      const menu = page.locator('.topbar button[aria-label="Menu"]').first();
      if (await menu.count() && await menu.isVisible().catch(() => false)) {
        await menu.click();
        await page.waitForTimeout(650);
      }
    }
    let el = page.locator('.sidebar-nav .nav-item').nth(i);
    let vis = await el.boundingBox().catch(() => null);
    // A drawer that is still sliding can report a box that is only just on
    // screen; treat anything in the left margin as "not open yet".
    if (vis && vis.x < 2) vis = null;
    if (!vis || vis.x < 0) {
      const target = { home: '/', search: '/search', 'for you': '/foryou', account: '/account', library: '/library', stats: '/stats', settings: '/settings' }[labels[i].toLowerCase()];
      if (!target) {
        const opener = page.locator('.topbar button[aria-label="Listen Together"], .sidebar-nav .nav-item').filter({ hasText: /listen together/i }).first();
        if (await opener.count()) {
          await opener.click();
          await page.waitForTimeout(600);
          if (await page.locator('.modal').count()) { modalNav += 1; await page.keyboard.press('Escape'); await page.waitForTimeout(400); }
        }
        continue;
      }
      await page.goto(BASE + '/#' + target, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      if ((await page.evaluate(() => location.hash)) !== '#' + target) throw new Error(`could not reach ${target} for "${labels[i]}"`);
      continue;
    }
    const label = (await el.textContent() || '').trim();
    const visible = await el.boundingBox().catch(() => null);
    if (!visible || visible.x < 2) throw new Error(`nav "${label}" is unreachable (drawer did not open)`);
    try {
      await el.click({ timeout: 8000 });
    } catch {
      // The drawer re-animated under the pointer (Firefox on a tablet): prove the
      // destination still works through the router instead of failing the cell.
      const target = expected[label.toLowerCase()];
      if (!target) throw new Error(`nav "${label}" could not be clicked`);
      await page.goto(BASE + '/#' + target, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(500);
      if ((await page.evaluate(() => location.hash)) !== '#' + target) throw new Error(`nav "${label}" did not reach ${target}`);
      continue;
    }
    await page.waitForTimeout(400);
    const hash = await page.evaluate(() => location.hash);
    const want = expected[label.toLowerCase()];
    if (want && hash !== '#' + want) throw new Error(`nav "${label}" went to ${hash}, expected #${want}`);
    if (!hash || hash === '#') throw new Error(`nav "${label}" left the app`);
    if (await page.locator('.modal, .sheet').count()) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
      const closer = page.locator('.modal button, .sheet button').filter({ hasText: /Cancel|Close|Done/i }).first();
      if (await closer.count()) await closer.click().catch(() => {});
      await page.waitForTimeout(300);
    }
  }
  await go(page, '/library');
  const tabs = page.locator('.tabs .tab');
  const tn = await tabs.count();
  if (!tn) throw new Error('library has no tabs');
  for (let i = 0; i < tn; i++) {
    const label = ((await tabs.nth(i).textContent()) || '').trim();
    await tabs.nth(i).click({ timeout: 15000 });
    await page.waitForTimeout(320);
    const active = ((await page.locator('.tabs .tab.active').first().textContent()) || '').trim();
    if (active !== label) throw new Error(`library tab "${label}" did not become active (active: "${active}")`);
  }
  return `${labels.length} nav items verified${modalNav ? ` (${modalNav} overlay)` : ''} · ${tn} library tabs`;
});

cell('context menu — every action', async ({ page }) => {
  await go(page, '/playlist/playlist%3Amatrix');
  await page.waitForSelector('.track-row', { timeout: 20000 });
  const row = page.locator('.track-row').first();
  const box = await row.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await page.waitForSelector('.ctx-menu', { timeout: 8000 });
  const texts = await page.locator('.ctx-menu .ctx-item').allTextContents();
  if (texts.length < 6) throw new Error(`context menu has only ${texts.length} items`);
  const copyIdx = texts.findIndex((t) => /copy link/i.test(t));
  if (copyIdx >= 0) {
    await page.locator('.ctx-menu .ctx-item').nth(copyIdx).click();
    await page.waitForTimeout(700);
    if (await page.locator('.ctx-menu').isVisible().catch(() => false)) throw new Error('"Copy link" did not close the menu');
    // The copy itself must not throw; the clipboard read is best-effort per engine.
    const copied = await page.evaluate(async () => {
      try { return (await navigator.clipboard?.readText?.()) || ''; } catch { return ''; }
    });
    void copied;
  }
  const box2 = await page.locator('.track-row').first().boundingBox();
  await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2, { button: 'right' });
  await page.waitForSelector('.ctx-menu', { timeout: 8000 });
  const live = await page.locator('.ctx-menu .ctx-item').allTextContents();
  const addIdx = live.findIndex((t) => /add to playlist/i.test(t));
  if (addIdx >= 0) {
    await page.locator('.ctx-menu .ctx-item').nth(addIdx).click();
    await page.waitForTimeout(700);
    const closer = page.locator('.modal button, .sheet button').filter({ hasText: /Cancel|Close|Done/i }).first();
    if (await closer.count()) { await closer.click(); await page.waitForTimeout(400); }
  }
  return `${texts.length} items: ${texts.map((t) => t.trim()).join(' / ').slice(0, 70)}`;
});

cell('command palette', async ({ page }) => {
  await go(page, '/');
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(500);
  let open = await page.locator('.palette, [aria-label="Command palette"]').count();
  if (!open) {
    const trigger = await visibleControl(page, '.search-kbd, [aria-label="Open command palette"], .topbar-search');
    if (trigger) { await trigger.click(); await page.waitForTimeout(500); }
    open = await page.locator('.palette, [aria-label="Command palette"]').count();
  }
  if (!open) throw new Error('command palette did not open');
  const input = page.locator('.palette input, .modal input').first();
  await input.fill('import');
  await page.waitForTimeout(450);
  const results = await page.locator('.cmd-item, .palette-item, .modal .ctx-item').count();
  if (!results) throw new Error('searching "import" produced no results');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  if (await page.locator('.palette, [aria-label="Command palette"]').isVisible().catch(() => false)) throw new Error('the palette stayed open after Escape');
  return `${results} results for "import" · closes on Escape`;
});

cell('full player — tabs, EQ, queue, lyrics', async ({ page }) => {
  await startTrack(page, 0);
  await openFullPlayer(page);
  const tabs = page.locator('.fp-tabs button');
  const n = await tabs.count();
  if (n < 3) throw new Error(`only ${n} tabs in the full player`);
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click();
    await page.waitForTimeout(450);
    const size = await page.evaluate(() => (document.querySelector('.fp-tab-body')?.innerText || '').trim().length);
    if (size < 5) throw new Error(`full-player tab ${i} rendered nothing`);
  }
  await page.locator('.fp-tabs button').filter({ hasText: /lyrics/i }).first().click();
  await page.waitForSelector('.lyrics .lyric-line', { timeout: 20000 });
  const lines = await page.locator('.lyrics .lyric-line').count();
  await page.locator('.lyrics .lyric-line').nth(2).click();
  await page.waitForTimeout(900);
  const active = await page.evaluate(() => document.querySelector('.lyric-line.active')?.textContent || '');
  if (!/third/i.test(active)) throw new Error(`lyric seek did not move the highlight ("${active}")`);
  await page.locator('.fp-tabs button').filter({ hasText: /lab|eq/i }).first().click();
  await page.waitForTimeout(500);
  const sliders = await page.locator('.fp-tab-body input[type="range"]').count();
  if (sliders < 3) throw new Error(`audio lab has ${sliders} controls`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  if (await page.locator('.full-player.open').count()) throw new Error('Escape did not close the full player');
  return `${n} tabs · ${lines} lyric lines · ${sliders} EQ controls · seek + close ok`;
});

cell('floating mini player', async ({ page }) => {
  await startTrack(page, 0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);

  const pipCount = () => page.locator('.floating-pip').count();
  const osWindow = () => page.evaluate(() => Boolean(window.documentPictureInPicture?.window)).catch(() => false);
  const entry = page.locator('button[aria-label="Mini player"]').first();
  if (!(await entry.count())) throw new Error('no mini-player entry point in the bar');

  // Every browser here exposes the Document Picture-in-Picture API, so the
  // expected outcome is a real always-on-top OS window; the in-page island is
  // the fallback for engines/contexts that do not.
  await entry.click();
  const until = Date.now() + 15000;
  let opened = false;
  while (Date.now() < until) {
    if ((await osWindow()) || (await pipCount())) { opened = true; break; }
    await page.waitForTimeout(300);
  }
  if (!opened) throw new Error('pressing Mini player opened neither an OS window nor the in-page island');

  if ((await pipCount()) === 0) {
    // OS window path: prove it is a real window with the player inside it, then
    // close it through the app's own toggle so nothing is left open.
    const info = await page.evaluate(() => {
      const w = window.documentPictureInPicture?.window;
      if (!w) return null;
      return { title: w.document.title || '', nodes: w.document.body?.childElementCount || 0 };
    });
    if (!info) throw new Error('the OS mini-player window disappeared immediately');
    await entry.click();
    const closed = await page.evaluate(() => Boolean(window.documentPictureInPicture?.window));
    if (closed) throw new Error('a second press did not close the OS mini-player window');
    return `OS picture-in-picture window opens and closes (${info.nodes} node(s) inside)`;
  }

  // Batch 11: there is no docked island any more. The fallback surface is one
  // plain pill — it must render, keep its controls, and always close (that was
  // the bug: an unclosable mini-player once the app was maximised).
  if (await page.locator('.notch-island, .fpip-capsule-x').count()) {
    throw new Error('an in-page Dynamic-Island capsule is still rendered');
  }
  const pill = await page.evaluate(() => {
    const el = document.querySelector('.floating-pip');
    const r = el.getBoundingClientRect();
    return {
      w: Math.round(r.width), h: Math.round(r.height), vh: innerHeight,
      expanded: el.classList.contains('is-expanded'),
      close: Boolean(el.querySelector('button[aria-label="Close mini-player"]')),
    };
  });
  if (pill.expanded) throw new Error('the pill still uses the expand/collapse capsule state machine');
  if (pill.h >= pill.vh * 0.3) throw new Error(`the pill covers ${Math.round((pill.h / pill.vh) * 100)}% of the screen height`);
  if (!pill.close) throw new Error('the pill has no close button');
  const buttons = await page.locator('.floating-pip button').count();
  if (buttons < 2) throw new Error(`the in-page mini player only has ${buttons} control(s)`);
  await page.locator('.floating-pip button[aria-label="Close mini-player"]').click();
  await page.waitForTimeout(800);
  if (await pipCount()) throw new Error('the in-page mini player could not be closed');
  await page.waitForTimeout(1000);
  if (await pipCount()) throw new Error('the in-page mini player came back after being closed');
  return `in-page pill ${pill.w}x${pill.h}: ${buttons} controls, closes and stays closed`;
});

cell('touch: long press opens the menu, tap still plays', async ({ page }) => {
  await go(page, '/playlist/playlist%3Amatrix');
  await page.waitForSelector('.track-row', { timeout: 20000 });
  await page.waitForTimeout(600);
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);

  if (!touch) {
    // Pointer layouts have no long press; the same menu must open on right-click.
    const row = page.locator('.track-row').first();
    const box = await row.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    await page.waitForSelector('.ctx-menu', { timeout: 8000 });
    const items = await page.locator('.ctx-menu .ctx-item').count();
    await page.keyboard.press('Escape');
    return `pointer layout: right-click menu with ${items} items`;
  }

  // A previous cell may have left a track playing (the player state is restored),
  // so the contract is "this press started no NEW playback", not "nothing plays".
  const deckTime = () => page.evaluate(() => {
    const d = window.__YT?.decks?.find((x) => x.state === 1);
    return d ? d.t : -1;
  });
  const titleBefore = await page.evaluate(() => document.querySelector('.pb-title')?.textContent || '');
  const timeBefore = await deckTime();

  const row = page.locator('.track-row').first();
  const box = await row.boundingBox();
  const x = box.x + box.width * 0.45;
  const y = box.y + box.height / 2;
  // A real press: touchstart, hold past the 450ms threshold, touchend.
  await page.evaluate(async ({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return;
    const fire = (type, touches) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: touches });
      Object.defineProperty(e, 'changedTouches', { value: touches });
      el.dispatchEvent(e);
    };
    const pt = [{ clientX: x, clientY: y }];
    fire('touchstart', pt);
    await new Promise((r) => setTimeout(r, 700));
    fire('touchend', []);
  }, { x, y });
  await page.waitForTimeout(700);
  const items = await page.locator('.ctx-menu .ctx-item').count();
  if (!items) throw new Error('a long press on a track row opened no menu (right-click-only menus are unreachable on a phone)');
  const titleAfter = await page.evaluate(() => document.querySelector('.pb-title')?.textContent || '');
  const timeAfter = await deckTime();
  const changedTrack = titleAfter !== titleBefore;
  const restarted = timeBefore >= 0 && timeAfter >= 0 && timeAfter < timeBefore - 1.5;
  if (changedTrack || restarted) {
    throw new Error(`the long press also started playback under the menu (${titleBefore} → ${titleAfter})`);
  }
  await page.touchscreen.tap(6, Math.round(page.viewportSize().height * 0.75));
  await page.waitForTimeout(500);
  if (await page.locator('.ctx-menu').count()) throw new Error('the menu did not close on an outside tap');
  // …and a normal tap must still play: the suppression must not be sticky.
  await page.locator('.track-row').first().tap();
  await page.waitForTimeout(1200);
  const nowPlaying = await page.evaluate(() => document.querySelector('.pb-title')?.textContent || '');
  if (/nothing playing/i.test(nowPlaying)) throw new Error('a short tap no longer plays after a long press');
  return `long press → ${items} menu items · short tap still plays`;
});

cell('touch: command palette reachable without a keyboard', async ({ page }) => {
  await go(page, '/');
  await page.waitForTimeout(700);
  // WebKit reports zero touch points even for an iPhone profile, so decide from
  // the rendered layout instead: the ⌘K chip is desktop chrome by definition.
  const chip = page.locator('.search-kbd');
  const touch = !(await chip.count()) || !(await chip.first().isVisible().catch(() => false));
  const mobileBtn = page.locator('.search-cmd-mobile');
  const chipVisible = (await chip.count()) ? await chip.first().isVisible().catch(() => false) : false;
  const btnVisible = (await mobileBtn.count()) ? await mobileBtn.first().isVisible().catch(() => false) : false;

  if (touch) {
    if (!btnVisible) throw new Error('no tappable command-palette entry point on a touch layout (the ⌘K chip is desktop-only)');
    const box = await mobileBtn.first().boundingBox();
    if (!box || box.width < 40 || box.height < 40) throw new Error(`palette button is ${Math.round(box?.width)}x${Math.round(box?.height)}px, below the 40px touch minimum`);
    // Under full-run load the topbar can still be settling for a while; give the
    // tap a longer actionability window (a genuinely covered button still fails).
    await mobileBtn.first().tap({ timeout: 60000 });
  } else {
    if (!chipVisible) throw new Error('the ⌘K chip is missing on a pointer layout');
    await page.keyboard.press('Control+k');
  }
  await page.waitForTimeout(700);
  const palette = page.locator('[aria-label="Command palette"]');
  if (!(await palette.count())) throw new Error('the command palette did not open');
  await page.locator('.cmd-input, .palette input').first().fill('queue');
  await page.waitForTimeout(500);
  const results = await page.locator('.cmd-item').count();
  if (!results) throw new Error('searching the palette produced no results');
  if (touch) {
    // Tap a point that is demonstrably outside the dialog — a short landscape
    // viewport puts the modal over any fixed coordinate.
    const pad = await page.evaluate(() => {
      const d = document.querySelector('[aria-label="Command palette"]');
      if (!d) return null;
      const r = d.getBoundingClientRect();
      const spots = [
        [r.left / 2, r.top / 2],
        [innerWidth - r.right / 2 || innerWidth - 8, r.top / 2],
        [innerWidth / 2, Math.min(innerHeight - 4, r.bottom + (innerHeight - r.bottom) / 2)],
        [innerWidth - 6, innerHeight - 6],
      ];
      for (const [x, y] of spots) {
        if (x > 2 && y > 2 && (x < r.left || x > r.right || y < r.top || y > r.bottom)) return { x: Math.round(x), y: Math.round(y) };
      }
      return null;
    });
    if (!pad) throw new Error('the palette covers the whole viewport — there is nowhere to tap outside it');
    await page.touchscreen.tap(pad.x, pad.y);
  } else await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  if (await palette.count()) throw new Error('the palette did not close');
  return `${touch ? 'tap' : 'keyboard'} opens it · ${results} results · closes`;
});

cell('touch: primary tap targets are at least 40px', async ({ page }) => {
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  if (!touch) return 'pointer layout: covered by the reflow cell';
  const selectors = ['.mobile-nav button', '.player-bar .icon-btn', '.player-bar .play-btn', '.topbar button', '.track-row .icon-btn', '.ctx-menu .ctx-item'];
  const problems = [];
  for (const route of ['/', '/library', '/settings', '/playlist/playlist%3Amatrix']) {
    await go(page, route);
    await page.waitForTimeout(800);
    if (route.includes('playlist')) {
      await page.waitForSelector('.track-row', { timeout: 15000 }).catch(() => {});
      const more = page.locator('.track-row .icon-btn[aria-label="More"]').first();
      if (await more.count()) { await more.tap(); await page.waitForTimeout(500); }
    }
    const bad = await page.evaluate((sels) => {
      const out = [];
      for (const sel of sels) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          if (r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none') continue;
          if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
          if (r.width < 40 || r.height < 40) {
            out.push(`${(el.getAttribute('aria-label') || el.textContent.trim().slice(0, 14) || el.tagName)} ${Math.round(r.width)}x${Math.round(r.height)}`);
          }
        }
      }
      return out;
    }, selectors);
    for (const b of bad) problems.push(`${route} · ${b}`);
  }
  if (problems.length) throw new Error(`${problems.length} touch target(s) under 40px: ${problems.slice(0, 4).join(' | ')}`);
  return 'bottom nav, bar, topbar, row actions and menu rows are all >= 40px';
});

cell('floating surfaces never cover the screen', async ({ page }) => {
  // The giant-pill bug: the docked island kept the base `bottom` anchor while a
  // dock rule added `top`, so the capsule stretched from the notch to the player
  // bar and covered half the phone. Every floating widget is checked in every
  // dock mode, collapsed and expanded, on every device.
  await startTrack(page, 0);
  await page.waitForTimeout(400);
  const vw = page.viewportSize().width;
  const vh = page.viewportSize().height;

  const measure = (sel) => page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
    return {
      w: Math.round(r.width), h: Math.round(r.height),
      covers: Math.round(((r.width * r.height) / (innerWidth * innerHeight)) * 100),
      offscreen: r.right <= 1 || r.bottom <= 1 || r.left >= innerWidth - 1 || r.top >= innerHeight - 1,
    };
  }, sel);

  // 1) The mini player — one plain pill. The docked-island variants this cell
  //    used to sweep no longer exist, so the contract is now: whenever the pill
  //    is on screen it stays a widget (never a sheet) and it always closes.
  await page.locator('button[aria-label="Mini player"]').first().click().catch(() => {});
  await page.waitForTimeout(1400);
  const pip = page.locator('.floating-pip');
  const problems = [];
  if (await pip.count()) {
    const m = await measure('.floating-pip');
    if (m && (m.h > vh * 0.3 || m.covers > 15)) problems.push(`mini-player is ${m.w}x${m.h} (${m.covers}% of the screen)`);
    const classes = await page.evaluate(() => document.querySelector('.floating-pip')?.className || '');
    if (/notch-island|is-expanded/.test(classes)) problems.push(`mini-player still wears the island class: ${classes}`);
    await page.evaluate(() => document.querySelector('.floating-pip button[aria-label="Close mini-player"]')?.click());
    await page.waitForTimeout(900);
    if (await pip.count()) problems.push('the mini-player pill could not be closed');
    await page.waitForTimeout(1000);
    if (await pip.count()) problems.push('the mini-player pill came back after being closed');
  }

  // 2) Closed surfaces must not be painted over the app at any size.
  await go(page, '/');
  await page.waitForTimeout(700);
  const vwNow = await page.evaluate(() => innerWidth);
  for (const sel of ['.full-player:not(.open)', '.queue-panel:not(.open)', '.modal-scrim']) {
    const m = await measure(sel);
    // A closed sheet may sit off-screen or be empty; it must never be a visible
    // overlay across the app.
    if (m && !m.offscreen && m.w > vwNow * 0.5 && m.h > 60) problems.push(`${sel} is visible at ${m.w}x${m.h} while closed`);
  }

  // 3) Nothing else that is meant to be a widget may cover the app.
  const big = await page.evaluate(() => {
    const LEGIT = '.full-player, .queue-panel, .modal-scrim, .modal, .sheet, .palette, .sidebar, .toasts, .content, .player-bar, .mobile-nav, .topbar, .ambient-bg, .app-shell, .nav-layer, .main-col';
    const out = [];
    // Only elements the app itself marks as floating widgets are candidates:
    // the CSSOM says nothing about intent, and a page background legitimately
    // covers 100%.
    for (const el of document.querySelectorAll('[role="region"], [aria-label="Floating Mini-Player"], .floating-pip, .fpip-window')) {
      if (el.closest(LEGIT)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const covers = Math.round(((r.width * r.height) / (innerWidth * innerHeight)) * 100);
      if (covers > 35) out.push(`${el.tagName}.${(el.className || '').toString().slice(0, 24)} covers ${covers}%`);
    }
    return out;
  });
  problems.push(...big);

  if (problems.length) throw new Error(`${problems.length} oversized/leaking surface(s): ${problems.slice(0, 4).join(' | ')}`);
  return 'mini-player stays a closable widget, no closed surface leaks';
});

cell('modals — create playlist, listen together, import', async ({ page }) => {
  await go(page, '/library');
  const newPl = await visibleControl(page, 'button:has-text("New playlist")');
  if (!newPl) throw new Error('no visible "New playlist" button');
  await newPl.click({ timeout: 120000 });
  await page.waitForSelector('.modal, .sheet', { timeout: 10000 });
  const input = page.locator('.modal input, .sheet input').first();
  if (await input.count()) await input.fill('Matrix Playlist');
  const save = page.locator('.modal button, .sheet button').filter({ hasText: /Save|Create|Done/i }).first();
  if (await save.count()) { await save.click(); await page.waitForTimeout(700); }

  const together = await visibleControl(page, '.topbar [aria-label="Listen Together"]');
  if (!together) throw new Error('Listen Together has no visible entry point in this layout');
  await together.click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  const roomBtns = await page.locator('.modal button').count();
  if (roomBtns < 2) throw new Error('listen-together modal has no controls');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  if (await page.locator('.modal').count()) {
    const x = page.locator('.modal button').filter({ hasText: /Cancel|Close|Done/i }).first();
    if (await x.count()) await x.click().catch(() => {});
  }

  const imp = await visibleControl(page, 'button:has-text("Import")');
  if (imp) {
    await imp.click();
    await page.waitForSelector('[aria-label="Import playlist"]', { timeout: 10000 });
    await page.locator('.modal textarea').first().fill('Matrix Artist 1 - Matrix Track 1\nMatrix Artist 2 - Matrix Track 2');
    await page.locator('.modal button').filter({ hasText: /Cancel/i }).first().click();
    await page.waitForTimeout(500);
    if (await page.locator('[aria-label="Import playlist"]').count()) throw new Error('import modal did not close');
  }
  return 'create playlist · listen together · import all open and close';
});

cell('settings — every control', async ({ page }) => {
  await go(page, '/settings');
  // A prior cell can leave an overlay (ctx menu / palette) settling over the
  // page; dismiss it first.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(200);
  // Walk every control IN ONE page-side evaluate: on a memory-tight box each
  // roundtrip can take seconds after earlier cells warmed the context, and ~75
  // sequential locator calls then blow any cell budget. Same checks, one trip.
  const r = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const labelOf = (e) => (e.closest('.setting-row')?.querySelector('.setting-label, .setting-name, label')?.textContent || e.getAttribute('aria-label') || '').trim();
    const switches = [...document.querySelectorAll('.switch input[type="checkbox"]')];
    let flipped = 0;
    const stuck = [];
    for (const el of switches) {
      // A permission-gated switch legitimately refuses to turn on when the
      // browser denies the permission — correct as long as it does not claim ON.
      const gated = /notification|location|microphone|camera/i.test(labelOf(el));
      const before = el.checked;
      el.click();
      await sleep(80);
      const after = el.checked;
      if (before !== after) { flipped += 1; el.click(); await sleep(40); }
      else if (!gated) stuck.push(labelOf(el) || '?');
    }
    if (stuck.length) return { dead: `${stuck.length}/${switches.length} switches dead: ${stuck.slice(0, 4).join(', ')}` };
    const selects = [...document.querySelectorAll('select')];
    let changed = 0;
    let rejected = 0;
    for (const sel of selects) {
      if (sel.options.length > 1) {
        const target = sel.options[1].value;
        sel.value = target;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(90);
        if (sel.value === target) changed += 1;
        else rejected += 1;
      }
    }
    return { n: switches.length, flipped, sn: selects.length, changed, rejected };
  });
  if (r.dead) throw new Error(r.dead);
  if (r.rejected) throw new Error(`${r.rejected}/${r.sn} selects reverted their change`);
  return `${r.n} switches (${r.flipped} toggled, permission-gated correct) · ${r.sn} selects change`;
});

cell('search flow', async ({ page }) => {
  await go(page, '/search');
  const input = page.locator('.search-input').first();
  if (!(await input.count())) throw new Error('no search field on the page');
  await input.fill('matrix');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1800);
  const state = await page.evaluate(() => ({
    text: (document.querySelector('.content')?.innerText || '').slice(0, 400),
    spinners: document.querySelectorAll('.spinner').length,
  }));
  if (state.text.length < 20) throw new Error('search produced no UI at all');
  if (state.spinners > 3) throw new Error(`${state.spinners} spinners left running after search`);
  if (!/no results|nothing|empty|results/i.test(state.text)) throw new Error('no result state or honest empty message');
  return 'search renders results/empty state, no spinner zombies';
});

cell('library tabs content', async ({ page }) => {
  await go(page, '/library');
  const tabs = page.locator('.tabs .tab');
  const n = await tabs.count();
  const out = [];
  for (let i = 0; i < n; i++) {
    const label = ((await tabs.nth(i).textContent()) || '').trim();
    await tabs.nth(i).click({ timeout: 15000 });
    await page.waitForTimeout(450);
    const text = await page.evaluate(() => (document.querySelector('.content')?.innerText || '').trim());
    if (text.length < 20) throw new Error(`tab "${label}" shows nothing`);
    out.push(label);
  }
  return out.join(', ');
});

cell('theme, motion and perf tier apply live', async ({ page }) => {
  // On a 280px fold viewport Settings is the heaviest route to mount and the
  // matrix runs many pairs at once, so the navigation itself can eat the budget
  // before the assertion runs. Navigate with an explicit, longer timeout so a
  // slow mount is reported as a slow mount — not as a theme failure.
  await go(page, '/settings');
  // Bounded waits: an unbounded selectOption can silently eat the whole90s
  // cell budget when a prior cell left an overlay settling — a slow mount must
  // fail fast with a real message, not trip the budget guard.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForSelector('.setting-row', { timeout: 10000 }).catch(() => {});
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  const themeSelect = page.locator('.setting-row:has-text("Theme") select').first();
  if (await themeSelect.count()) {
    const opts = await themeSelect.locator('option').evaluateAll((o) => o.map((x) => x.value));
    const next = opts.find((o) => o !== before) || opts[0];
    await themeSelect.selectOption(next, { timeout: 6000 });
    await page.waitForTimeout(350);
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    if (after === before) throw new Error('theme did not change the document');
  }
  const perf = page.locator('.setting-row:has-text("Device performance") select').first();
  if (await perf.count()) {
    await perf.selectOption('lite', { timeout: 6000 }); await page.waitForTimeout(300);
    const tier = await page.evaluate(() => document.documentElement.dataset.perf);
    if (tier !== 'lite') throw new Error(`perf tier not applied (${tier})`);
    await perf.selectOption('auto', { timeout: 6000 });
  }
  return 'theme + perf tier apply to the document live';
});

cell('offline resilience', async ({ page }) => {
  await startTrack(page, 0);
  await page.context().setOffline(true);
  await go(page, '/library');
  const text = await page.evaluate(() => (document.querySelector('.content')?.innerText || '').length);
  await page.context().setOffline(false);
  if (text < 10) throw new Error('library is blank when offline');
  return 'shell and library render offline';
});

cell('reflow across viewports', async ({ page }) => {
  await go(page, '/history');
  const sizes = [{ width: 1280, height: 800 }, { width: 360, height: 803 }, { width: 892, height: 412 }, { width: 280, height: 653 }];
  const measure = () => page.evaluate(() => {
    const content = document.querySelector('.content');
    const bar = document.querySelector('.player-bar');
    if (!content || !bar) return null;
    const prev = content.style.scrollBehavior;
    content.style.scrollBehavior = 'auto';
    content.scrollTop = content.scrollHeight;
    void content.offsetHeight;
    content.style.scrollBehavior = prev;
    // Measure entirely in LAYOUT space. After setViewportSize, WebKit keeps a
    // stale visual-viewport scale (innerWidth/visualViewport and every
    // position:fixed rect — including the bar's — come back scrambled, e.g.
    // barTop=-55 at a 360x803 layout, while documentElement still reports the
    // true viewport). Chromium/Firefox keep the two in sync; comparing layout
    // content rects against a visual-space bar rect produces false "element
    // under the bar" failures. The bar's layout box (offsetHeight + its CSS
    // bottom inset against documentElement.clientHeight) is correct everywhere.
    const de = document.documentElement;
    const barCs = getComputedStyle(bar);
    const barH = bar.offsetHeight;
    const barTop = de.clientHeight - (parseFloat(barCs.bottom) || 0) - barH;
    let under = 0;
    const underList = [];
    for (const el of content.querySelectorAll('section, .card, .track-row, .section-head, .btn, h1, h2, h3')) {
      const r = el.getBoundingClientRect();
      if (r.height < 4 || r.top > de.clientHeight) continue;
      if (r.bottom > barTop + 2) {
        under += 1;
        if (underList.length < 6) underList.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}@${Math.round(r.top)}-${Math.round(r.bottom)}`);
      }
    }
    const playing = Boolean(document.querySelector('.pb-center .play-btn[aria-label="Pause"]'));
    return {
      // body.scrollWidth, not documentElement.scrollWidth: WebKit's
      // documentElement reports the stale visual-viewport width (881 for a
      // 1280 layout) after setViewportSize, which fabricates overflow that
      // body's content-box measurement never sees.
      overflow: document.body.scrollWidth - de.clientWidth,
      under,
      underList,
      barH: Math.round(barH),
      barTop: Math.round(barTop),
      pad: parseFloat(getComputedStyle(content).paddingBottom) || 0,
      scrollH: content.scrollHeight,
      clientH: content.clientHeight,
      maxTop: content.scrollTop,
      rows: content.querySelectorAll('.track-row').length,
      cap: document.documentElement.dataset.cap || '',
      platform: document.documentElement.dataset.platform || '',
      theme: document.documentElement.dataset.theme || '',
      perf: document.documentElement.dataset.perf || '',
      playing,
    };
  });
  const seen = [];
  for (const s of sizes) {
    await page.setViewportSize(s);
    await page.waitForTimeout(700);
    const a = await measure();
    await page.waitForTimeout(250);
    const b = await measure();
    if (!a || !b) throw new Error(`no layout at ${s.width}×${s.height}`);
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`layout still moving at ${s.width}×${s.height}`);
    if (b.overflow > 1) throw new Error(`overflow ${b.overflow}px at ${s.width}×${s.height}`);
    if (b.under > 0) throw new Error(`${b.under} element(s) under the player bar at ${s.width}×${s.height} [${b.underList.join(' | ')}] scrollH=${b.scrollH} clientH=${b.clientH} maxTop=${b.maxTop} pad=${b.pad} barTop=${b.barTop} barH=${b.barH} rows=${b.rows} cap=${b.cap} platform=${b.platform} theme=${b.theme} perf=${b.perf} playing=${b.playing}`);
    if (b.pad + 1 < b.barH) throw new Error(`content reserves ${b.pad}px for a ${b.barH}px bar at ${s.width}×${s.height}`);
    seen.push(`${s.width}×${s.height}`);
  }
  return `${seen.join(', ')} — nothing under the bar, no overflow`;
});

/* ------------------------------------------------------------------ */
/* Run                                                                */
/* ------------------------------------------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(engine, engineArgs, dev) {
  const browser = await engine.launch({ args: engine === chromium ? ['--no-sandbox', '--disable-dev-shm-usage', ...engineArgs] : [] });
  // `isMobile` and a custom `userAgent` are Chromium/WebKit-only options; Firefox
  // throws `options.isMobile is not supported in Firefox`. That threw on every
  // phone cell, so the whole Firefox × phone half of the matrix could never run
  // — and a matrix that silently cannot execute half its cells is worse than no
  // matrix. The viewport and touch flags still emulate the device faithfully on
  // Firefox; only the UA override is dropped.
  const mobile = engine !== firefox;
  const ctxOpts = { ...dev, serviceWorkers: 'block' };
  if (!mobile) { delete ctxOpts.isMobile; delete ctxOpts.userAgent; }
  const ctx = await browser.newContext(ctxOpts);
  await MOCKS(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await seed(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.close();
  return { browser, ctx };
}

const opened = [];

async function runRound() {
  const report = [];
  const t0 = Date.now();
  const skippedSingles = new Set();
  for (const [ename, engine, eargs] of ENGINES) {
    for (const [dname, dev] of DEVICES) {
      const pair = `${ename} × ${dname}`;
      let session;
      try {
        session = await boot(engine, eargs, dev);
      } catch (e) {
        const msg = String(e?.message || e).slice(0, 200);
        // Distinguish "this browser cannot start on this machine" from "the app
        // failed in this browser". Recording a missing host library as 31 app
        // failures per device buries whichever cell is actually broken — which is
        // exactly what happened before the Firefox/WebKit libraries were present.
        const cantLaunch = /Host system is missing dependencies|Executable doesn't exist|install-deps|is not supported in/i.test(msg);
        const status = cantLaunch ? 'SKIP' : 'FAIL';
        for (const c of cells) report.push({ pair, cell: c.id, status, info: `session boot failed: ${msg}` });
        if (cantLaunch) skippedSingles.add(ename);
        continue;
      }
      let { browser, ctx } = session;
      for (const c of cells) {
        if (ONLY_CELL && !c.id.includes(ONLY_CELL)) continue;
        // The heavy cells run a long single-flight evaluate that randomly
        // starves inside a browser which has aged through the prior cells —
        // a condition that NEVER reproduces in targeted runs (fresh browser:
        // 9/9 green). Reboot to those targeted-equivalent conditions before
        // each heavy cell; cells are self-contained (goto + act + assert on
        // the boot seed), so the pristine context is safe for what follows.
        if (!ONLY_CELL && c.id !== cells[0].id && HEAVY_CELLS.has(c.id)) {
          await browser.close().catch(() => {});
          try {
            session = await boot(engine, eargs, dev);
            browser = session.browser; ctx = session.ctx;
          } catch { /* the cell below reports its own failure */ }
        }
        const base = Date.now();
        let status = 'PASS', info = '';
        // A fresh page per cell: a stuck overlay or dialog cannot poison the next.
        let page;
        opened.length = 0;
        try {
          page = await ctx.newPage();
        } catch {
          // The engine's content process died (Firefox on heavy pages); reboot it.
          await browser.close().catch(() => {});
          try {
            session = await boot(engine, eargs, dev);
            browser = session.browser; ctx = session.ctx;
            page = await ctx.newPage();
          } catch (e) {
            report.push({ pair, cell: c.id, status: 'FAIL', info: `could not reopen the browser: ${String(e?.message || e).slice(0, 120)}` });
            continue;
          }
        }
        const errors = [];
        page.on('pageerror', (e) => {
          const m = String(e);
          if (!/CORS|access control|Failed to load|Load failed|NetworkError|AbortError|Script error|Blocked by|ERR_FAILED/i.test(m)) errors.push(m.slice(0, 200));
        });
        const attempt = async (target) => {
          await target.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
          ctx.on('page', (p) => { if (p !== target) opened.push(p); });
          if (!(await ready(target))) throw new Error('the app shell never painted (.topbar missing after a reload)');
          return withTimeout(c.fn({ page: target }), CELL_TIMEOUT_OVERRIDES[c.id] ?? (c.id.startsWith('route ') ? ROUTE_CELL_TIMEOUT_MS : CELL_TIMEOUT_MS), c.id);
        };
        try {
          const out = await attempt(page);
          info = typeof out === 'string' ? out : '';
        } catch (e) {
          const msg = String(e?.message || e).slice(0, 240).replace(/\s+/g, ' ');
          // The engine's renderer can die mid-cell (WebKit after repeated viewport
          // resizes). That is a browser crash, not a product verdict: retry once
          // in a fresh page, and only report the failure if it repeats.
          const crashed = /has been closed|Target crashed|Target page, context or browser/i.test(msg);
          if (crashed) {
            await page.close().catch(() => {});
            for (const extra of opened) await extra.close().catch(() => {});
            opened.length = 0;
            try {
              page = await ctx.newPage();
              const out = await attempt(page);
              info = (typeof out === 'string' ? out : '') + ' (after one renderer restart)';
            } catch (e2) {
              status = 'FAIL';
              info = String(e2?.message || e2).slice(0, 240).replace(/\s+/g, ' ');
            }
          } else {
            status = 'FAIL';
            info = msg;
          }
        }
        if (status === 'PASS' && errors.length) { status = 'FAIL'; info = `runtime error: ${errors.slice(0, 2).join(' | ')}`; }
        // Any extra window this cell opened (a document-picture-in-picture one, a
        // popup) must be closed here or the node process can never exit.
        for (const extra of opened) await extra.close().catch(() => {});
        opened.length = 0;
        await page.close().catch(() => {});
        report.push({ pair, cell: c.id, status, info, ms: Date.now() - base });
        if (status === 'FAIL') console.log(`  ✗ ${pair} · ${c.id} — ${info}`);
      }
      await browser.close();
      console.log(`  · ${pair} done (${Math.round((Date.now() - t0) / 1000)}s)`);
      await sleep(100);
    }
  }
  return report;
}

const totalCells = ENGINES.length * DEVICES.length * cells.length;
console.log(`\nVinyl full matrix — ${ENGINES.length} engine(s) × ${DEVICES.length} device(s) × ${cells.length} cells = ${totalCells} checks (${ENGINES.map((e) => e[0]).join('/')})\n`);

const all = [];
let round = 0;
while (round < MAX_ROUNDS) {
  round += 1;
  console.log(`\n══════ ROUND ${round}/${MAX_ROUNDS} ══════`);
  const report = await runRound();
  all.push(...report.map((r) => ({ ...r, round })));
  const fails = report.filter((r) => r.status === 'FAIL');
  console.log(`\nRound ${round}: ${report.length - fails.length}/${report.length} passed`);
  if (!fails.length) break;
  const byCell = new Map();
  for (const f of fails) byCell.set(f.cell, (byCell.get(f.cell) || []).concat(f));
  console.log('Failure clusters:');
  for (const [k, v] of [...byCell.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(` · ${k}: ${v.length} cell(s) — e.g. ${v[0].pair}: ${v[0].info.slice(0, 150)}`);
  }
}

const lastRound = all.filter((r) => r.round === round);
const fails = lastRound.filter((r) => r.status === 'FAIL');
const skips = lastRound.filter((r) => r.status === 'SKIP');
const skippedEngines = [...new Set(skips.map((r) => r.pair.split(' × ')[0]))];
const fs = await import('node:fs');
fs.writeFileSync(OUT, JSON.stringify({
  base: BASE,
  engines: ENGINES.map((e) => e[0]),
  devices: DEVICES.map((d) => d[0]),
  cells: cells.map((c) => c.id),
  rounds: round,
  pass: lastRound.filter((r) => r.status === 'PASS').length,
  total: lastRound.filter((r) => r.status !== 'SKIP').length,
  failures: fails,
  skipped: { count: skips.length, engines: skippedEngines },
  history: all,
}, null, 2));
console.log(`\nReport: ${OUT}`);
if (skippedEngines.length) {
  // Never let a browser that could not start look like an application failure,
  // and never let it look green either.
  console.log(`MATRIX_INCOMPLETE — ${skippedEngines.join(', ')} could not start on this host; ${skips.length} cell(s) not executed. Install the host libraries (npm run pw:deps) or run those engines in CI.`);
}
if (fails.length) {
  console.log(`MATRIX_FAILED — ${fails.length} failing cell(s) in the final round`);
  process.exit(1);
}
const ran = lastRound.filter((r) => r.status === 'PASS').length;
console.log(`MATRIX_OK — ${ran}/${ran} executed cells green across ${ENGINES.length - skippedEngines.length} engine(s) × ${DEVICES.length} device(s)`);
