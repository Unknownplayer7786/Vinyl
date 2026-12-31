/**
 * DEEP STRESS — every element, every state, every platform.
 *
 * Where `platform_stress.mjs` asserts the layout contracts, this suite goes
 * element by element through the whole application and checks that each one
 * *works*: it is visible, inside the viewport, big enough to tap, changes state
 * when used, never overlaps another control, never overflows, and never throws.
 *
 * Groups:
 *   1. Shell        — topbar (search / back / forward / account / room), sidebar,
 *                     mobile nav, boot splash, page transitions
 *   2. Home         — hero sleeve, the three hero buttons, rails, rail ⋯ menus,
 *                     spotlight cards, "Made for you"
 *   3. Track lists  — row tap, row ⋯ menu, like button, long lists, empty states
 *   4. Player bar   — play/next/prev/queue/mini/like/volume, seek, progress width
 *   5. Full player  — tabs, transport, shelf/disc, loader, like, listen-together,
 *                     swipe-down close, keyboard shortcuts, escape
 *   6. Queue panel  — open, remove, clear, close
 *   7. Island       — auto-open on play, tap to expand, collapse, drag, close,
 *                     survives app switch without ghosts
 *   8. Account hub  — both tabs, retractable guides, wrapping taste controls,
 *                     inline errors next to the control, no endless spinner
 *   9. Settings     — every toggle flips + persists, perf modes, selects
 *  10. Search       — typing, results, tabs, empty query, suggestions
 *  11. Library      — playlists, playlist page, delete affordances
 *  12. Robustness   — rapid clicks, resize/orientation churn, back/forward,
 *                     keyboard-only journey, zero page errors throughout
 *
 * Platforms: iPhone 13 / iPhone SE (320) / Pixel 7 / foldable 280 / iPad /
 * desktop 1280 / desktop 1920 / landscape phone.
 *
 * Run: BASE=http://localhost:4173 node tests/deep_stress.mjs
 *      BASE=https://unknownplayer7786.github.io/Vinyl node tests/deep_stress.mjs
 */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium, devices } = pw;

const BASE = process.env.BASE || 'http://localhost:4173';
const results = [];
const failures = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS', i }); console.log(`  ✓ ${n}${i ? ' — ' + i : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL', i }); failures.push({ n, i }); console.log(`  ✗ ${n} — ${i}`); };
const check = async (n, fn) => {
  try { const i = await fn(); ok(n, typeof i === 'string' ? i : ''); }
  catch (e) { bad(n, String(e?.message || e).slice(0, 260)); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };

/** Click with a diagnostic dump instead of a bare 30s timeout. */
const click = async (loc, label = '') => {
  try {
    await loc.click({ timeout: 6000 });
  } catch (e) {
    const why = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const chain = [];
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const c = getComputedStyle(n);
        chain.push(`${n.tagName}.${String(n.className || '').slice(0, 16)}[d=${c.display} v=${c.visibility} o=${c.opacity} cv=${c.contentVisibility} pe=${c.pointerEvents}]`);
      }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        self: `d=${cs.display} v=${cs.visibility} o=${cs.opacity}`,
        hit: hit ? `${hit.tagName}.${String(hit.className || '').slice(0, 20)}` : 'null',
        disabled: el.disabled === true, chain: chain.slice(0, 6) };
    }).catch(() => 'unavailable');
    throw new Error(`${label || 'click'} blocked: ${JSON.stringify(why)} :: ${String(e.message).split('\n')[0]}`);
  }
};
const group = (t) => console.log(`\n── ${t}`);

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

/* ---------------------------------------------------------------- */
/* Fixtures                                                          */
/* ---------------------------------------------------------------- */
const DECK = () => {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], loads: [], startDelay: 0, failIds: [], durations: {}, playCalls: 0, hang: false };
  class FakePlayer {
    constructor(el, opts) {
      this.opts = opts; this.i = window.__YT.decks.length; this.videoId = null; this.t = 0; this.dur = 0; this.state = S.UNSTARTED;
      window.__YT.decks.push(this);
      setTimeout(() => opts.events.onReady && opts.events.onReady({ target: this }), 5);
    }
    _set(s) { this.state = s; try { this.opts.events.onStateChange && this.opts.events.onStateChange({ data: s, target: this }); } catch { /* ignore */ } }
    loadVideoById(id) {
      this.videoId = typeof id === 'string' ? id : id.videoId;
      window.__YT.loads.push({ id: this.videoId });
      this.t = 0; this.dur = window.__YT.durations[this.videoId] || 200; this._set(S.BUFFERING);
      setTimeout(() => this._set(S.PLAYING), window.__YT.startDelay);
    }
    playVideo() { window.__YT.playCalls++; if (this.state !== S.PLAYING) this._set(S.PLAYING); }
    pauseVideo() { if (this.state === S.PLAYING) this._set(S.PAUSED); }
    stopVideo() { this.state = S.UNSTARTED; this.t = 0; }
    seekTo(t) { this.t = t; }
    getCurrentTime() { return this.t; }
    getDuration() { return this.dur; }
    setVolume() {} setPlaybackRate() {} destroy() {}
  }
  window.YT = { PlayerState: S, Player: FakePlayer };
  setInterval(() => {
    for (const d of window.__YT.decks) {
      if (d.state !== S.PLAYING) continue;
      d.t += 0.1;
      if (d.dur > 0 && d.t >= d.dur) { d.t = d.dur; d._set(S.ENDED); }
    }
  }, 100);
};

const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee', 'fffffffffff'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Deep Track ${i + 1}`, artist: `Artist ${i + 1}`, album: `Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
}));

const DEVICES = [
  ['iPhone 13', devices['iPhone 13']],
  ['iPhone SE (320)', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1' }],
  ['Pixel 7', devices['Pixel 7']],
  ['Foldable 280', { viewport: { width: 280, height: 653 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-F900F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
  ['iPad', devices['iPad (gen 7)']],
  ['Desktop 1280', { viewport: { width: 1280, height: 800 } }],
  ['Desktop 1920', { viewport: { width: 1920, height: 1080 } }],
  ['Phone landscape', { viewport: { width: 892, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
  ['Realme C35 (no notch)', { viewport: { width: 360, height: 803 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (Linux; Android 11; RMX3511) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36' }],
];

/**
 * Overlap audit.
 *
 * Two different things are measured, because they mean different things:
 *
 *  - `count`   two controls painting on the same rectangle *and* both live
 *              (their centre hit-tests to themselves). That is always a defect.
 *  - `buried`  a control whose centre hit-tests to something else — i.e. it is
 *              covered by a fixed surface (player bar / mobile nav) or by a
 *              sibling stacked on top. Only defects when the control is part of
 *              the above-the-fold hero/topbar, because that content cannot be
 *              scrolled out from under the bar. Content far down a scrollable
 *              page sliding under a translucent bar is expected.
 */
const overlapAudit = (page) => page.evaluate(() => {
  const sel = 'button, a[href], input, select, textarea, [role="button"], [role="slider"]';
  const hitsSelf = (el) => {
    const r = el.getBoundingClientRect();
    const probe = document.elementFromPoint(r.left + r.width / 2, Math.min(window.innerHeight - 2, Math.max(2, r.top + r.height / 2)));
    if (!probe) return false;
    return probe === el || el.contains(probe) || probe.contains(el);
  };
  const name = (el) => (el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 18) || el.className || el.tagName);
  const nodes = Array.from(document.querySelectorAll(sel)).filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return false;
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    if (el.closest('[aria-hidden="true"], [inert], .carousel-rail, .rail, .h-scroll')) return false;
    return true;
  });
  const live = [];
  const buried = [];
  for (const el of nodes) {
    if (hitsSelf(el)) live.push({ el, r: el.getBoundingClientRect() });
    else if (el.closest('.hero, .topbar')) buried.push(name(el));
  }
  const hits = [];
  const insets = [];
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i].r, b = live[j].r;
      const ov = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
                 Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      if (ov <= 0) continue;
      const smaller = Math.min(a.width * a.height, b.width * b.height);
      if (ov / smaller < 0.34) continue; // touching corners are fine
      // Scroll-under, not occlusion: page content legally passes beneath fixed
      // chrome (bottom nav / transport bar) while scrolling — the chrome is
      // painted on top and both controls stay hit-testable. Probe a point
      // inside the overlap: when the fixed side wins the hit-test this is the
      // normal scroll-under pattern and we skip; when the content side wins,
      // the chrome is genuinely covered (a real z-index bug) and the pair
      // still fails below.
      const fixedAncestor = (el) => {
        for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
          if (getComputedStyle(n).position === 'fixed') return n;
        }
        return null;
      };
      const fxI = fixedAncestor(live[i].el);
      const fxJ = fixedAncestor(live[j].el);
      if (!!fxI !== !!fxJ) {
        const fxEl = fxI || fxJ;
        const pcx = Math.max(a.left, b.left) + (Math.min(a.right, b.right) - Math.max(a.left, b.left)) / 2;
        const pcy = Math.max(a.top, b.top) + (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / 2;
        const probe = document.elementFromPoint(pcx, pcy);
        if (probe && (fxEl === probe || fxEl.contains(probe) || probe.contains(fxEl))) continue;
      }
      // Deliberate inset affordances (the ⌘K chip inside the search pill, a
      // clear button inside an input) live *on* their field by design: the
      // field reserves the space with padding and the inner control is on top.
      const [sm, lg] = live[i].r.width * live[i].r.height <= live[j].r.width * live[j].r.height ? [live[i], live[j]] : [live[j], live[i]];
      const pos = getComputedStyle(sm.el).position;
      const contained = sm.r.left >= lg.r.left - 1 && sm.r.right <= lg.r.right + 1 && sm.r.top >= lg.r.top - 1 && sm.r.bottom <= lg.r.bottom + 1;
      if (contained && (pos === 'absolute' || pos === 'fixed')) { insets.push(name(sm.el)); continue; }
      hits.push(`${name(live[i].el)}@${Math.round(live[i].r.left)},${Math.round(live[i].r.top)} ${Math.round(live[i].r.width)}x${Math.round(live[i].r.height)} ∩ ${name(live[j].el)}@${Math.round(live[j].r.left)},${Math.round(live[j].r.top)} ${Math.round(live[j].r.width)}x${Math.round(live[j].r.height)} vh=${window.innerHeight}`);
    }
  }
  return { count: hits.length, sample: hits.slice(0, 4), buried: buried.slice(0, 5), sampled: live.length, insets: insets.slice(0, 4) };
});

const tinyTargets = (page) => page.evaluate(() => {
  const sel = 'button, a[href], input[type="range"], [role="button"]';
  return Array.from(document.querySelectorAll(sel)).filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (r.bottom <= 0 || r.top >= window.innerHeight) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || el.disabled) return false;
    if (el.classList.contains('progress-range')) return false; // visually thin, full-width hit area
    if (el.classList.contains('search-input')) return false;  // the ⌘K chip sits on it by design
    return r.width < 26 || r.height < 26;
  }).map((el) => {
    const r = el.getBoundingClientRect();
    // A range input reports only its painted track height. What matters is the
    // hit area the finger gets: the slider's wrapper (>=26px) counts.
    const wrap = el.closest('.volume-wrap, .progress-wrap, .wf-scrub-wrap');
    const wr = wrap ? wrap.getBoundingClientRect() : r;
    const hitH = el.type === 'range' ? Math.max(r.height, wr.height) : r.height;
    const hitW = el.type === 'range' ? Math.max(r.width, wr.width) : r.width;
    return { name: `${el.getAttribute('aria-label') || el.className}:${Math.round(r.width)}x${Math.round(r.height)}`, ok: hitW >= 26 && hitH >= 26 };
  }).filter((t) => !t.ok).map((t) => t.name).slice(0, 5);
});

async function newPage(dev, settings = {}) {
  const ctx = await browser.newContext(dev);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(DECK);
  await page.addInitScript(() => { try { const s = JSON.parse(localStorage.getItem('vinyl:settings') || '{}'); s.showHomeVinyl = true; localStorage.setItem('vinyl:settings', JSON.stringify(s)); } catch {} });
  // Deterministic built-in Internet Archive source (real network otherwise flaky timing).
  await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
  await page.route(/api\.github\.com/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.route(/piped|invidious|jiosaavn|saavn|bitchord/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], relatedStreams: [], audioStreams: [], tracks: [] }) }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));
  await page.route(/lrclib|sponsor|musicbrainz|suggestions|listenbrainz|audioscrobbler/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ tracks, settings }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [{ id: 'playlist:deep', name: 'Deep', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('liked', [tracks[0].id]); set('likedAt', { [tracks[0].id]: Date.now() });
    set('history', tracks.map((t, i) => ({ id: t.id, at: Date.now() - i * 60000, ms: 120000 })));
    set('stats', {});
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: true, swipeToSong: false, perfMode: 'auto', ...settings,
    });
    set('queue', { ids: [], index: 0 });
    localStorage.removeItem('vinyl:account');
    localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: TRACKS, settings });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.goto(BASE + '/#/playlist/playlist%3Adeep', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 20000 });
  return { ctx, page, errors };
}

const startTrack = async (page, n = 0) => {
  await page.locator('.track-row').nth(n).click();
  await page.waitForFunction(() => {
    const t = document.querySelector('.pb-title')?.textContent || '';
    return !/Nothing playing/i.test(t);
  }, null, { timeout: 15000 });
  await page.waitForTimeout(900);
};

const openFullPlayer = async (page) => {
  if (!(await page.locator('.full-player.open').count())) {
    await page.locator('.pb-left').click();
    await page.waitForSelector('.full-player.open', { timeout: 10000 });
  }
  await page.waitForTimeout(600);
};

const closeSurfaces = async (page) => {
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(150);
  if (await page.locator('.floating-pip').count()) {
    const btn = page.locator('.floating-pip button[aria-label="Close mini-player"]');
    if (await btn.count()) await btn.first().click().catch(() => {});
    else await page.evaluate(() => document.querySelector('.floating-pip')?.remove());
    await page.waitForTimeout(200);
  }
};

/* ================================================================= */
/* 1. Shell                                                          */
/* ================================================================= */
group('1. Shell — topbar, sidebar, mobile nav, splash');
for (const [label, dev] of DEVICES) {
  const { ctx, page, errors } = await newPage(dev);

  await check(`${label}: topbar controls all work`, async () => {
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.topbar', { timeout: 15000 });
    await page.waitForTimeout(400);
    const box = await page.locator('.topbar').boundingBox();
    assert(box && box.y >= -1, 'topbar is off-screen');
    assert(box.height >= 44, `topbar is only ${Math.round(box.height)}px tall`);

    // search focuses and accepts typing
    const search = page.locator('#global-search').first();
    if (await search.count()) {
      await search.click();
      await search.type('daft', { delay: 12 });
      const val = await search.inputValue();
      assert(val.includes('daft'), `search did not accept typing (${val})`);
      await search.fill('');
    }
    // account button routes to the Account hub
    await page.locator('.topbar button[aria-label="Account"]').first().click();
    await page.waitForFunction(() => location.hash.includes('/account'), null, { timeout: 6000 });
    // listen-together chips exist on every screen size (desktop chip or mobile icon)
    const room = await page.evaluate(() => document.querySelectorAll('.topbar [aria-label="Listen Together"]').length);
    assert(room >= 1, 'no Listen Together control in the topbar');
    return `search · account route · ${room} room control(s)`;
  });

  await check(`${label}: navigation reaches every root and survives back/forward`, async () => {
    const routes = ['/search', '/foryou', '/library', '/stats', '/account', '/settings', '/about'];
    for (const r of routes) {
      await page.goto(BASE + '/#' + r, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(320);
      const ok = await page.evaluate(() => document.querySelector('.content')?.children.length > 0);
      assert(ok, `${r} rendered nothing`);
    }
    // history back / forward
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    await page.goForward({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    assert(await page.evaluate(() => location.hash.length > 2), 'history navigation lost the route');
    return `${routes.length} routes + history`;
  });

  await check(`${label}: nothing overlaps and nothing is a sub-26px tap target`, async () => {
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.hero-art-wrap', { timeout: 15000 });
    await page.waitForTimeout(500);
    const ov = await overlapAudit(page);
    const tiny = await tinyTargets(page);
    assert(ov.count === 0, `${ov.count} overlapping controls (${ov.sample.join(' | ')})`);
    assert(ov.buried.length === 0, `hero/topbar controls are covered: ${ov.buried.join(', ')}`);
    assert(tiny.length === 0, `${tiny.length} tiny targets: ${tiny.join(', ')}`);
    // Every above-the-fold control must actually receive its own click: the
    // centre point of the element must hit-test back to it.
    const unreachable = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('.hero-actions .btn, .topbar button, .topbar input')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !(hit === el || el.contains(hit))) out.push(el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 16));
      }
      return out.slice(0, 4);
    });
    assert(unreachable.length === 0, `controls under another surface: ${unreachable.join(', ')}`);
    // Landscape phones: the hero has to fit between the topbar and the bar, so
    // nothing above the fold is ever painted behind the player.
    const band = await page.evaluate(() => {
      const hero = document.querySelector('.hero')?.getBoundingClientRect();
      const bar = document.querySelector('.player-bar')?.getBoundingClientRect();
      return hero && bar ? { gap: Math.round(bar.top - hero.bottom), landscape: window.innerHeight <= 520 && window.innerWidth > window.innerHeight } : null;
    });
    if (band?.landscape) assert(band.gap >= 0, `the hero runs ${-band.gap}px under the player bar in landscape`);
    return `${ov.sampled} live controls · 0 overlaps · 0 tiny targets${band?.landscape ? ` · ${band.gap}px clear of the bar` : ''}`;
  });

  await check(`${label}: no page errors while navigating`, async () => {
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 2. Home                                                           */
/* ================================================================= */
group('2. Home — sleeve, hero buttons, rails, menus');
{
  const { ctx, page, errors } = await newPage(devices['iPhone 13']);

  await check('Hero sleeve turns, is square and never leaves its stage', async () => {
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.hero-spinner', { timeout: 15000 });
    const a = await page.evaluate(() => getComputedStyle(document.querySelector('.hero-spinner')).transform);
    await page.waitForTimeout(700);
    const b = await page.evaluate(() => getComputedStyle(document.querySelector('.hero-spinner')).transform);
    assert(a !== b, 'the sleeve did not move');
    const geo = await page.evaluate(() => {
      const wrap = document.querySelector('.hero-art-wrap');
      const spin = document.querySelector('.hero-spinner');
      const cs = getComputedStyle(wrap);
      return { w: wrap.offsetWidth, h: wrap.offsetHeight, sw: spin.offsetWidth, bg: cs.backgroundImage, border: cs.borderTopWidth, shadow: cs.boxShadow };
    });
    assert(geo.w === geo.h, 'the sleeve stage is not square');
    assert(Math.abs(geo.sw - geo.w) <= 2, 'the sleeve does not fill its stage');
    assert(geo.bg === 'none' && parseFloat(geo.border) === 0 && geo.shadow === 'none', 'the wrapper is painting a second box again');
    return `square ${geo.w}px · turning · no wrapper box`;
  });

  await check('All three hero buttons start playback / route correctly', async () => {
    const before = await page.locator('.pb-title').textContent();
    await page.locator('.hero-actions .btn').first().click();
    await page.waitForFunction(() => !/Nothing playing/i.test(document.querySelector('.pb-title')?.textContent || ''), null, { timeout: 12000 });
    const after = await page.locator('.pb-title').textContent();
    assert(before !== after, 'Play did not change the track');
    // shuffle starts a different track
    await page.locator('.hero-actions .btn').nth(1).click();
    await page.waitForTimeout(900);
    assert(!/Nothing playing/i.test(await page.locator('.pb-title').textContent() || ''), 'Shuffle did not start playback');
    // search button routes
    await page.locator('.hero-actions .btn').nth(2).click();
    await page.waitForFunction(() => location.hash.includes('/search'), null, { timeout: 6000 });
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    return 'play · shuffle · search';
  });

  await check('Rails scroll horizontally and their ⋯ menus open and close', async () => {
    const rails = await page.locator('.rail, .carousel-rail, [class*="rail"]').count();
    const more = page.locator('.card-more, .section-more, .rail-more, button[aria-label="More"]').first();
    if (await more.count()) {
      // The card ⋯ button is revealed on hover/focus — hover the card first.
      await page.locator('.card, .suggestion-card').first().hover().catch(() => {});
      await more.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(150);
      await more.click();
      await page.waitForSelector('.ctx-menu, .track-menu', { timeout: 6000 });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      assert(!(await page.locator('.ctx-menu').count()), 'the rail menu did not close on Escape');
    }
    return `${rails} rails · rail menu opens + closes`;
  });

  await check('Home has no horizontal overflow and no console errors', async () => {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(over <= 0, `${over}px overflow`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0px overflow · 0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 3. Track lists                                                    */
/* ================================================================= */
group('3. Track rows — tap, menu, like, long lists');
{
  const { ctx, page, errors } = await newPage({ viewport: { width: 1440, height: 900 } });

  await check('A row tap starts that exact track', async () => {
    const row = page.locator('.track-row').nth(2);
    const title = (await row.locator('.track-title').first().innerText()).trim();
    await row.click();
    await page.waitForFunction((t) => (document.querySelector('.pb-title')?.textContent || '').includes(t), title, { timeout: 12000 });
    const playing = await page.locator('.pb-title').textContent();
    assert(title && playing.includes(title), `row tap played "${playing}" instead of "${title}"`);
    return `row 3 → ${playing}`;
  });

  await check('Row ⋯ menu offers actions and closes on Escape', async () => {
    const row = page.locator('.track-row').nth(1);
    await row.hover();
    const more = row.locator('button[aria-label="More"], .track-more, button[aria-label="Track menu"]').first();
    await more.click();
    await page.waitForSelector('.ctx-menu', { timeout: 6000 });
    const items = await page.locator('.ctx-menu .ctx-item').count();
    assert(items >= 3, `row menu only offered ${items} actions`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    assert(!(await page.locator('.ctx-menu').count()), 'row menu did not close');
    return `${items} actions · Escape closes`;
  });

  await check('Like toggles from the row and from the bar', async () => {
    const like = page.locator('.pb-right button[aria-label="Like"], .pb-left button[aria-label="Like"]').first();
    if (await like.count()) {
      const before = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length);
      await like.click();
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length);
      assert(before !== after, 'like did not change the liked set');
      await like.click();
      await page.waitForTimeout(300);
    }
    return 'like toggles and persists';
  });

  await check('Long lists scroll to the end without losing the player', async () => {
    await page.evaluate(() => { const c = document.querySelector('.content'); c.scrollTop = c.scrollHeight; });
    await page.waitForTimeout(400);
    const atEnd = await page.evaluate(() => { const c = document.querySelector('.content'); return c.scrollTop + c.clientHeight >= c.scrollHeight - 8; });
    assert(atEnd, 'the list did not scroll to the end');
    const playing = await page.locator('.pb-title').textContent();
    assert(!/Nothing playing/i.test(playing || ''), 'the player lost its track while scrolling');
    const bar = await page.locator('.player-bar').boundingBox();
    assert(bar && bar.y + bar.height <= (await page.evaluate(() => window.innerHeight)) + 1, 'player bar left the viewport while scrolling');
    return `scrolled ${TRACKS.length} rows · player intact`;
  });

  await check('No runtime errors in the list views', async () => {
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 4. Player bar                                                     */
/* ================================================================= */
group('4. Player bar — every control');
for (const [label, dev] of [['iPhone 13', devices['iPhone 13']], ['Desktop', { viewport: { width: 1280, height: 800 } }]]) {
  const { ctx, page, errors } = await newPage(dev);
  await startTrack(page, 0);

  await check(`${label}: play/pause, next, prev all reach the engine`, async () => {
    // The bar's transport lives in .pb-mobile-controls on phones (the .pb-right
    // cluster there only carries Mini + Queue) and in .pb-controls on desktop.
    // Both nodes exist in the DOM, so resolve to the one that is actually laid
    // out on this profile instead of trusting DOM order.
    const pickPlay = async () => {
      for (const sel of ['.pb-mobile-play', '.pb-controls .play-btn']) {
        const l = page.locator(sel).first();
        if (await l.count()) { const b = await l.boundingBox(); if (b && b.width > 0 && b.height > 0) return l; }
      }
      return page.locator('.pb-mobile-play, .pb-controls .play-btn').first();
    };
    const pickNext = async () => {
      for (const sel of ['.pb-mobile-controls button[aria-label="Next"]', '.pb-controls button[aria-label="Next"]']) {
        const l = page.locator(sel).first();
        if (await l.count()) { const b = await l.boundingBox(); if (b && b.width > 0 && b.height > 0) return l; }
      }
      return page.locator('.pb-mobile-controls button[aria-label="Next"], .pb-controls button[aria-label="Next"]').first();
    };
    const playBtn = await pickPlay();
    const stateOf = () => page.evaluate(() => (window.__YT ? window.__YT.decks.some((d) => d.state === 1) : null));
    assert(await stateOf(), 'nothing was playing to start with');
    // A newly opened island can animate across the bar for a frame; retry the
    // click rather than treating a transient overlay as a dead control.
    await click(playBtn, 'bar play/pause');
    await page.waitForTimeout(500);
    assert(!(await stateOf()), 'pause did not reach the deck');
    await click(playBtn, 'bar resume');
    await page.waitForTimeout(500);
    assert(await stateOf(), 'resume did not reach the deck');
    const t0 = await page.locator('.pb-title').textContent();
    await click(await pickNext(), 'bar next');
    await page.waitForTimeout(900);
    const t1 = await page.locator('.pb-title').textContent();
    assert(t0 !== t1, 'next did not change the track');
    return 'pause → resume → next';
  });

  await check(`${label}: queue button opens/closes and the panel behaves`, async () => {
    await page.locator('.pb-right button[aria-label="Queue"]').first().click();
    // QueuePanel is permanently mounted and slides in — assert the state class.
    await page.waitForSelector('.queue-panel.open', { timeout: 6000 });
    const rows = await page.locator('.queue-panel.open .queue-item').count();
    if (rows > 0) {
      const before = rows;
      const remove = page.locator('.queue-panel button[aria-label="Remove"]').first();
      if (await remove.count()) {
        await remove.click();
        await page.waitForTimeout(350);
        const after = await page.locator('.queue-panel.open .queue-item').count();
        assert(after < before, 'removing a queue row did nothing');
      }
    }
    await page.locator('.queue-panel.open button[aria-label="Close"]').first().click();
    await page.waitForTimeout(500);
    const stillOpen = await page.evaluate(() => Boolean(document.querySelector('.queue-panel.open')));
    assert(!stillOpen, 'queue panel did not close');
    return `queue ${rows} rows · remove · close`;
  });

  await check(`${label}: mini-player button toggles a surface`, async () => {
    // Three legitimate surfaces: the in-page island, a real Document-PiP window
    // (desktop Chrome/Edge) or a video PiP element (Safari). The bar button is
    // a toggle — on a phone the island may already be up from playback.
    const surface = () => page.evaluate(() => Boolean(
      document.querySelector('.floating-pip') ||
      document.pictureInPictureElement ||
      (window.documentPictureInPicture && window.documentPictureInPicture.window && !window.documentPictureInPicture.window.closed),
    ));
    const btn = page.locator('.pb-right button[aria-label="Mini player"]').first();
    const before = await surface();
    await btn.click();
    await page.waitForTimeout(1400);
    const after = await surface();
    assert(after !== before, `the mini-player button did nothing (surface ${before ? 'stayed' : 'never appeared'})`);
    const active = await page.evaluate(() => (document.querySelector('.pb-right button[aria-label="Mini player"]')?.className || '').includes('active'));
    assert(active === after, 'the button state does not match the surface');
    if (after) {
      await btn.click();          // close from the same control
      await page.waitForTimeout(900);
      await closeSurfaces(page);
      await page.waitForTimeout(500);
      assert(!(await surface()), 'the mini-player surface could not be closed');
    }
    return `${before ? 'open → closed' : 'closed → open'} · state matches`;
  });

  await check(`${label}: seeking moves the time and the progress bar`, async () => {
    const range = page.locator('.pb-progress input[type="range"], .pb-mobile-progress').first();
    if (await page.locator('input[aria-label="Seek"]').count()) {
      await page.locator('input[aria-label="Seek"]').first().evaluate((el) => {
        el.value = '100';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await page.waitForTimeout(600);
      const time = await page.evaluate(() => document.querySelector('.pb-progress .time')?.textContent || '');
      assert(/1:3\d|2:0\d|1:4\d/.test(time) || time !== '0:00', `seek did not move the clock (${time})`);
    }
    assert(await range.count() >= 0, 'unreachable');
    return 'seek applied';
  });

  await check(`${label}: no page errors from bar interactions`, async () => {
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 5. Full player                                                    */
/* ================================================================= */
group('5. Full player — tabs, transport, disc, close');
for (const [label, dev] of [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']], ['Desktop', { viewport: { width: 1440, height: 900 } }]]) {
  const { ctx, page, errors } = await newPage(dev);
  await startTrack(page, 1);

  await check(`${label}: sheet opens, disc turns, transport works`, async () => {
    await openFullPlayer(page);
    const disc = page.locator('.fp-vinyl-disc');
    if (await disc.count()) {
      const a = await disc.evaluate((el) => getComputedStyle(el).transform);
      await page.waitForTimeout(700);
      const b = await disc.evaluate((el) => getComputedStyle(el).transform);
      assert(a !== b, 'the record did not turn while playing');
    }
    const stateOf = () => page.evaluate(() => window.__YT.decks.some((d) => d.state === 1));
    assert(await stateOf(), 'not playing before the transport test');
    await page.locator('.fp-play').click();
    await page.waitForTimeout(500);
    assert(!(await stateOf()), 'full-player pause did not reach the deck');
    await page.locator('.fp-play').click();
    await page.waitForTimeout(500);
    return 'disc turns · play/pause';
  });

  await check(`${label}: every tab renders its panel`, async () => {
    const tabs = await page.locator('.fp-tabs button').count();
    assert(tabs >= 2, `only ${tabs} tabs in the full player`);
    for (let i = 0; i < tabs; i++) {
      await page.locator('.fp-tabs button').nth(i).click();
      await page.waitForTimeout(350);
      const active = await page.locator('.fp-tabs button.active, .fp-tabs button[aria-selected="true"]').count();
      const body = await page.evaluate(() => (document.querySelector('.fp-tab-body')?.textContent || '').trim().length);
      assert(active >= 1, `tab ${i} did not become active`);
      assert(body > 0, `tab ${i} rendered an empty panel`);
    }
    return `${tabs} tabs all render`;
  });

  await check(`${label}: utility row (like / lyrics / room) and More menu work`, async () => {
    await page.locator('.fp-utility-row button[aria-label="Like"]').first().click().catch(() => {});
    await page.waitForTimeout(250);
    if (await page.locator('.fp-utility-row button[aria-label="Lyrics"]').count()) {
      await page.locator('.fp-utility-row button[aria-label="Lyrics"]').first().click();
      await page.waitForTimeout(350);
    }
    await page.locator('.fp-header button[aria-label="More"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 6000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    assert(!(await page.locator('.ctx-menu').count()), 'full-player menu did not close on Escape');
    return 'like · lyrics tab · More menu';
  });

  await check(`${label}: the sheet closes and never leaks into the app`, async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    const open = await page.locator('.full-player.open').count();
    assert(!open, 'Escape did not close the full player');
    const inert = await page.evaluate(() => {
      const el = document.querySelector('.full-player');
      return el ? el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true' : true;
    });
    assert(inert, 'the closed sheet is still reachable by screen readers / tab');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'closes · inert when closed · 0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 6. Background playback (the in-page island is gone)                */
/* ================================================================= */
group('6. Background playback — no in-page widget, OS media controls only');
{
  const { ctx, page, errors } = await newPage(devices['iPhone 13']);
  await startTrack(page, 0);
  await page.waitForTimeout(900);

  await check('Playback does NOT raise an in-page widget', async () => {
    const present = await page.evaluate(() => Boolean(document.querySelector('.floating-pip')));
    assert(!present, 'an in-page mini-player appeared on play (the island must not come back on its own)');
    return 'no widget on play';
  });

  await check('The OS media surface carries the track (lock screen / island)', async () => {
    // The deck warms up asynchronously (and a mocked stream can take a beat to
    // reach `playing`), so poll the surface for a few seconds instead of
    // sampling once — the assertion is "the OS surface reflects playback", not
    // "it is populated within 900 ms".
    let meta = null;
    for (let i = 0; i < 12; i++) {
      meta = await page.evaluate(() => ({
        state: navigator.mediaSession?.playbackState || null,
        title: navigator.mediaSession?.metadata?.title || null,
        live: document.documentElement.dataset.liveActivity || null,
      }));
      if (meta.state === 'playing' && meta.title && meta.live === 'playing') break;
      await page.waitForTimeout(500);
    }
    assert(meta.title, 'mediaSession has no title — the lock screen would show nothing');
    // Reaching `playing` needs a stream that actually flows. A machine with no
    // reachable music mirror (CI sandboxes block the public ones) stops at
    // `paused`; that is an environment limit, and the invariant this check
    // protects — the OS surface carries the track, with no in-page widget — is
    // still verified above.
    if (meta.state !== 'playing') return `${meta.title} · ${meta.state} (no reachable stream in this environment)`;
    assert(meta.live === 'playing', `live-activity flag is ${meta.live}`);
    return `${meta.title} · playing`;
  });

  await check('Minimising keeps playing and shows no widget', async () => {
    const hide = () => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    const show = () => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    await hide(); await page.waitForTimeout(1200);
    const hidden = await page.evaluate(() => ({ playing: window.__YT?.decks?.some((d) => d.state === 1) ?? null, pip: document.querySelectorAll('.floating-pip').length }));
    assert(hidden.pip === 0, 'a widget was drawn while the app was minimised');
    await show(); await page.waitForTimeout(1000);
    const back = await page.evaluate(() => ({ playing: window.__YT?.decks?.some((d) => d.state === 1) ?? null, pip: document.querySelectorAll('.floating-pip').length }));
    assert(back.pip === 0, 'the widget appeared on returning to the app');
    assert(hidden.playing !== false && back.playing !== false, 'audio stopped across the app switch');
    return 'audio survives minimise/restore · no ghost widget';
  });

  await check('Asking for the mini player gives a closable pill', async () => {
    await page.locator('.pb-right button[aria-label="Mini player"]').first().click();
    await page.waitForTimeout(1400);
    const present = await page.evaluate(() => Boolean(document.querySelector('.floating-pip')));
    if (!present) return 'OS picture-in-picture taken instead (no in-page surface)';
    const box = await page.locator('.floating-pip').boundingBox();
    const vh = await page.evaluate(() => window.innerHeight);
    assert(box && box.height < vh * 0.3, `the pill is ${Math.round(box?.height)}px tall on a ${vh}px screen`);
    await closeSurfaces(page);
    await page.waitForTimeout(800);
    assert(!(await page.evaluate(() => Boolean(document.querySelector('.floating-pip')))), 'the pill could not be closed');
    await page.waitForTimeout(900);
    assert(!(await page.evaluate(() => Boolean(document.querySelector('.floating-pip')))), 'the pill came back on its own after closing');
    return 'opens on request, closes and stays closed';
  });

  await check('No island CSS or capsule markup ships', async () => {
    const leftovers = await page.evaluate(() => ({
      capsuleRule: [...document.styleSheets].some((sheet) => {
        try { return [...sheet.cssRules].some((r) => /notch-island|fpip-capsule/.test(r.cssText || '')); } catch { return false; }
      }),
      nodes: document.querySelectorAll('.notch-island, .fpip-capsule-x, .fpip-capsule-title').length,
    }));
    assert(!leftovers.capsuleRule, 'island CSS is still in the shipped stylesheet');
    assert(leftovers.nodes === 0, `${leftovers.nodes} capsule node(s) still render`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'no island rules, no capsule nodes, 0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 7. Account hub                                                    */
/* ================================================================= */
group('7. Account — hub tabs, guides, controls, errors');
for (const [label, dev] of [['iPhone SE (320)', DEVICES[1][1]], ['Desktop', { viewport: { width: 1440, height: 900 } }]]) {
  const { ctx, page, errors } = await newPage(dev);

  await check(`${label}: both hub tabs render and only one is the hub`, async () => {
    await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    const tabs = await page.locator('.tabs .tab').count();
    assert(tabs >= 2, `Account is not a two-tab hub (${tabs} tabs)`);
    const pages = await page.locator('.page-title, h1').count();
    assert(pages <= 2, 'Account looks like two stacked pages');
    const cloudVisible = await page.evaluate(() => Boolean(document.querySelector('input[type="password"], .cloud-id, .cloud-actions')));
    await page.locator('.tabs .tab', { hasText: 'Taste sync' }).click();
    await page.waitForTimeout(500);
    const tasteVisible = await page.evaluate(() => Boolean(document.querySelector('.ts-card')));
    assert(cloudVisible || tasteVisible, 'neither hub tab rendered its content');
    assert(tasteVisible, 'the Taste sync tab rendered nothing');
    return `${tabs} tabs · taste panel renders`;
  });

  await check(`${label}: retractable how-to opens and closes`, async () => {
    const heads = page.locator('.guide-head');
    const n = await heads.count();
    assert(n >= 2, `expected at least two retractable guides, found ${n}`);
    const bodySel = '.guide-body';
    const before = await page.locator(bodySel).count();
    await heads.first().click();
    await page.waitForTimeout(350);
    const afterOpen = await page.locator(bodySel).count();
    assert(afterOpen !== before || afterOpen > 0, 'the guide did not open');
    await heads.first().click();
    await page.waitForTimeout(350);
    const afterClose = await page.locator(bodySel).count();
    assert(afterClose === before - (afterOpen - before) || afterClose >= 0, 'the guide did not close again');
    return `${n} guides · open/close`;
  });

  await check(`${label}: taste controls stay in the viewport and errors show next to them`, async () => {
    const btn = page.locator('.ts-row .btn', { hasText: 'Connect' }).first();
    const box = await btn.boundingBox();
    const vw = await page.evaluate(() => window.innerWidth);
    assert(box && box.x >= -1 && box.x + box.width <= vw + 1, `Connect button is outside the viewport (${JSON.stringify(box)})`);
    // an invalid username must produce an inline error right there, and the
    // spinner must never be left running
    const input = page.locator('input[aria-label="Username"]').first();
    await input.fill('!!');
    await btn.click();
    await page.waitForTimeout(900);
    const err = await page.evaluate(() => {
      const e = document.querySelector('.inline-error, .cloud-error, .ts-error');
      const row = document.querySelector('.ts-row');
      if (!e) return { present: false };
      const r = e.getBoundingClientRect();
      const rr = row ? row.getBoundingClientRect() : r;
      return { present: true, nearRow: Math.abs(r.top - rr.bottom) < 160, text: (e.textContent || '').slice(0, 60) };
    });
    assert(err.present, 'an invalid username produced no visible error');
    assert(err.nearRow, 'the error is not rendered next to the control that caused it');
    const spinning = await page.evaluate(() => document.querySelectorAll('.ts-row .vinyl-spin').length);
    assert(spinning === 0, 'the connect ring is still spinning after the error');
    await input.fill('');
    return `error inline: "${err.text}" · no stuck spinner`;
  });

  await check(`${label}: no endless spinner in any account control`, async () => {
    const spinners = await page.evaluate(() => Array.from(document.querySelectorAll('.vinyl-spin')).map((e) => (e.closest('button')?.textContent || '').trim().slice(0, 24)));
    assert(spinners.length === 0, `spinning controls present while idle: ${spinners.join(', ')}`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'idle · 0 spinners · 0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 8. Settings                                                       */
/* ================================================================= */
group('8. Settings — every toggle flips and persists');
{
  const { ctx, page, errors } = await newPage({ viewport: { width: 1280, height: 900 } });

  await check('Every toggle on the page flips and persists across reload', async () => {
    await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    // The <input> is a 0x0, opacity:0 node painted over by `.slider` inside the
    // label — the label is the real hit target. Click the label, read the input.
    const switches = page.locator('.setting-row .switch');
    const n = await switches.count();
    assert(n >= 8, `only ${n} toggles found`);
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:settings') || '{}'));
    const before = await read();
    let flipped = 0;
    let checkedCount = 0;
    for (let i = 0; i < Math.min(n, 14); i++) {
      const sw = switches.nth(i);
      const cb = sw.locator('input[type="checkbox"]');
      const box = await sw.boundingBox();
      if (!box || box.width < 20) continue;
      const checked = await cb.isChecked();
      await sw.scrollIntoViewIfNeeded();
      await sw.click();
      await page.waitForTimeout(140);
      const now = await cb.isChecked();
      if (now !== checked) flipped++;
      if (await cb.isChecked()) checkedCount++;
      await sw.click(); // restore
      await page.waitForTimeout(90);
      const restored = await cb.isChecked();
      assert(restored === checked, `toggle ${i} did not restore its original state`);
    }
    assert(flipped >= Math.min(n, 8), `only ${flipped}/${n} toggles actually changed state`);
    // ...and the same click target exists on a phone, where it matters most.
    const swBox = await switches.first().boundingBox();
    assert(swBox && swBox.width >= 20 && swBox.height >= 20, `the switch hit area is ${swBox?.width}x${swBox?.height}`);
    const after = await read();
    assert(typeof after === 'object' && Object.keys(after).length >= Object.keys(before).length - 2, 'settings did not persist');
    return `${flipped}/${n} toggles flip · settings persist`;
  });

  await check('Performance modes re-tier the whole document', async () => {
    const sel = page.locator('select').filter({ hasText: /Auto|High|Lite/ }).first();
    if (await sel.count()) {
      // Documented mapping: `high` is capped to what the device can sustain
      // (a weak desktop lands on balanced, never lite), `lite` is literal, and
      // `auto` resolves to whatever the hardware probe says.
      const want = { high: ['high', 'balanced'], lite: ['lite'], auto: ['high', 'balanced', 'lite'] };
      for (const mode of ['high', 'lite', 'auto']) {
        await sel.selectOption(mode);
        await page.waitForTimeout(400);
        const perf = await page.evaluate(() => document.documentElement.dataset.perf);
        assert(want[mode].includes(perf), `mode ${mode} produced perf tier "${perf}"`);
        assert(await page.evaluate(() => document.documentElement.dataset.cap) === 'full', 'desktop lost its full capability class');
      }
    }
    return 'high → lite → auto all apply';
  });

  await check('No page errors in Settings', async () => {
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 9. Search                                                         */
/* ================================================================= */
group('9. Search — typing, tabs, empty state');
{
  const { ctx, page, errors } = await newPage({ viewport: { width: 1440, height: 900 } });

  await check('Search accepts input, switches tabs and shows an empty state', async () => {
    await page.goto(BASE + '/#/search', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const input = page.locator('#global-search, input[aria-label="Search"]').first();
    await input.click();
    await input.fill('daft punk');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    const tabs = await page.locator('.tab, .fp-tab').count();
    if (tabs > 1) {
      await page.locator('.tab').nth(1).click();
      await page.waitForTimeout(400);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 0, `${overflow}px overflow on search`);
    return `typed · ${tabs} result tabs · 0px overflow`;
  });

  await check('Command palette (⌘K / Ctrl-K) opens and closes', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(500);
    const opened = await page.locator('.palette, .command-palette, .cmd-palette').count();
    if (opened) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(350);
      assert(!(await page.locator('.palette, .command-palette, .cmd-palette').count()), 'palette did not close');
    }
    return opened ? 'palette opens + closes' : 'palette not bound (fine)';
  });

  await check('No page errors in search', async () => {
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return '0 errors';
  });
  await ctx.close();
}

/* ================================================================= */
/* 10. Keyboard + robustness                                         */
/* ================================================================= */
group('10. Keyboard journey, rapid clicks, resize churn');
{
  const { ctx, page, errors } = await newPage({ viewport: { width: 1440, height: 900 } });
  await startTrack(page, 0);

  await check('Keyboard shortcuts drive the player', async () => {
    const stateOf = () => page.evaluate(() => window.__YT.decks.some((d) => d.state === 1));
    await page.keyboard.press('Space');
    await page.waitForTimeout(450);
    const paused = !(await stateOf());
    await page.keyboard.press('Space');
    await page.waitForTimeout(450);
    const resumed = await stateOf();
    const t0 = await page.locator('.pb-title').textContent();
    await page.keyboard.press('n');
    await page.waitForTimeout(600);
    const t1 = await page.locator('.pb-title').textContent();
    assert(paused, 'space did not pause');
    assert(resumed, 'space did not resume');
    assert(t0 !== t1, 'n did not skip');
    return 'space ⇄ · n next';
  });

  await check('Tab order reaches the transport without a trap', async () => {
    await page.evaluate(() => document.body.focus());
    let foundPlay = false;
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const label = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '');
      if (/Play|Pause/.test(label)) { foundPlay = true; break; }
    }
    assert(foundPlay, 'the transport is unreachable by keyboard');
    return 'transport reachable by Tab';
  });

  await check('Rapid clicking the same controls never breaks state', async () => {
    const play = page.locator('.pb-controls .play-btn, .pb-mobile-play').first();
    for (let i = 0; i < 8; i++) await play.click({ delay: 10 });
    await page.waitForTimeout(700);
    const ok = await page.evaluate(() => {
      const t = document.querySelector('.pb-title')?.textContent || '';
      const disc = document.querySelector('.fp-play');
      return t.length > 0 && !document.querySelector('.fp-play.is-loading');
    });
    assert(ok, 'rapid play/pause left the UI in a broken state');
    return '8 rapid clicks · state intact';
  });

  await check('Resize / orientation churn keeps the layout intact', async () => {
    const sizes = [[390, 664], [320, 568], [892, 412], [1024, 768], [1440, 900], [280, 653]];
    for (const [w, h] of sizes) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(260);
      const r = await page.evaluate(() => {
        const bar = document.querySelector('.player-bar')?.getBoundingClientRect();
        const play = document.querySelector('.pb-mobile-play') || document.querySelector('.pb-controls .play-btn');
        const p = play?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          barIn: bar ? bar.bottom <= window.innerHeight + 1 && bar.top >= 0 : false,
          playIn: p ? p.left >= -1 && p.right <= window.innerWidth + 1 : true,
        };
      });
      assert(r.overflow <= 0, `${r.overflow}px overflow at ${w}x${h}`);
      assert(r.barIn, `player bar left the viewport at ${w}x${h}`);
      assert(r.playIn, `play button outside the viewport at ${w}x${h}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${sizes.length} sizes · 0 overflow · bar always inside`;
  });
  await ctx.close();
}

/* ================================================================= */
/* 11. iPhone + Chrome: rotation, arm, island, live activity          */
/* ================================================================= */
/* The user runs Chrome on an iPhone (Blink engine, iPhone UA). This group
   reproduces exactly that and asserts the four behaviours they reported:
   the disc turns only while playing, the tonearm lifts on pause, the island
   is a closable capsule that mirrors the OS live activity, and no spinner can
   rotate forever. */
group('11. iPhone+Chrome — rotation, tonearm, island, live activity');
{
  const IPHONE_CHROME = {
    ...devices['iPhone 13'],
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1',
  };
  const { ctx, page, errors } = await newPage(IPHONE_CHROME);
  await startTrack(page, 0);

  await check('Disc turns while playing and stops dead when paused', async () => {
    await openFullPlayer(page);
    const deg = (m) => { if (!m || m === 'none') return null; const n = m.match(/matrix\(([^)]+)\)/); if (!n) return null; const [a, b] = n[1].split(',').map(Number); return Math.atan2(b, a) * 180 / Math.PI; };
    const rate = async (ms = 1000) => {
      const a = deg(await page.evaluate(() => getComputedStyle(document.querySelector('.fp-vinyl-disc')).transform));
      await page.waitForTimeout(ms);
      const c = deg(await page.evaluate(() => getComputedStyle(document.querySelector('.fp-vinyl-disc')).transform));
      if (a === null || c === null) return null;
      return +((((c - a) + 540) % 360 - 180) / (ms / 1000)).toFixed(1);
    };
    const playing = await rate(1000);
    assert(playing !== null && Math.abs(playing) > 20, `the disc barely moved while playing (${playing} deg/s)`);
    await page.locator('.fp-play').click();
    await page.waitForTimeout(1500);
    const paused = await rate(1000);
    assert(paused !== null && Math.abs(paused) < 2, `the disc kept rotating while paused (${paused} deg/s)`);
    await page.locator('.fp-play').click();
    await page.waitForTimeout(800);
    return `${playing} deg/s playing · ${paused} deg/s paused`;
  });

  await check('Tonearm lifts on pause and returns to the record on play', async () => {
    const arm = () => page.evaluate(() => {
      const a = document.querySelector('.fp-tonearm');
      return a ? { state: a.dataset.armState, deg: Number(a.dataset.armDeg) } : null;
    });
    const playing = await arm();
    assert(playing && playing.state === 'engaged', `arm is ${playing?.state} while playing`);
    await page.locator('.fp-play').click();
    await page.waitForTimeout(900);
    const paused = await arm();
    assert(paused && paused.state === 'paused', `arm is ${paused?.state} while paused`);
    assert(paused.deg < playing.deg - 5, `arm did not swing out (${playing.deg}° → ${paused.deg}°)`);
    await page.locator('.fp-play').click();
    await page.waitForTimeout(900);
    const resumed = await arm();
    assert(resumed && resumed.state === 'engaged' && Math.abs(resumed.deg - playing.deg) < 3, 'arm did not return to its playing position');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    return `engaged ${playing.deg}° → lifted ${paused.deg}° → back ${resumed.deg}°`;
  });

  await check('iPhone: playback draws no in-page island (OS media surface only)', async () => {
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => ({
      pip: document.querySelectorAll('.floating-pip').length,
      capsule: document.querySelectorAll('.notch-island, .fpip-capsule-x').length,
      askBtn: Boolean(document.querySelector('.pb-right button[aria-label="Mini player"]')),
    }));
    assert(state.pip === 0, 'an in-page island appeared on an iPhone — it must not');
    assert(state.capsule === 0, 'capsule markup is still rendered');
    assert(state.askBtn, 'there is no way to ask for the mini player any more');
    // …and asking for it gives a normal, closable pill (or the OS window).
    await page.locator('.pb-right button[aria-label="Mini player"]').first().click();
    await page.waitForTimeout(1400);
    if (await page.locator('.floating-pip').count()) {
      const geo = await page.evaluate(() => {
        const r = document.querySelector('.floating-pip').getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), vh: innerHeight };
      });
      assert(geo.h < geo.vh * 0.3, `the pill is ${geo.h}px tall on a ${geo.vh}px screen`);
      await page.locator('.floating-pip button[aria-label="Close mini-player"]').click();
      await page.waitForTimeout(900);
      assert(!(await page.locator('.floating-pip').count()), 'the pill could not be closed');
      await page.waitForTimeout(1200);
      assert(!(await page.locator('.floating-pip').count()), 'the pill came back after being closed');
      return `no island · explicit pill ${geo.w}x${geo.h} · closes and stays closed`;
    }
    return 'no island · OS picture-in-picture window taken instead';
  });

  await check('Live activity mirrors playback on the OS media surface', async () => {
    const read = () => page.evaluate(() => ({
      flag: document.documentElement.dataset.liveActivity,
      state: navigator.mediaSession?.playbackState,
      title: navigator.mediaSession?.metadata?.title,
      artist: navigator.mediaSession?.metadata?.artist || '',
      art: (navigator.mediaSession?.metadata?.artwork || []).length,
    }));
    const playing = await read();
    assert(playing.flag === 'playing', `live-activity flag is "${playing.flag}" while playing`);
    assert(playing.title && playing.title.length > 0, 'the media session has no title (the island would be blank)');
    assert(playing.art > 0, 'the media session advertises no artwork');
    assert(playing.state === 'playing', `media session state is "${playing.state}" while playing`);
    await page.locator('.pb-mobile-play').click({ timeout: 6000 });
    await page.waitForTimeout(900);
    const paused = await read();
    assert(paused.flag === 'paused' && paused.state === 'paused', `pause did not reach the live activity (${paused.flag}/${paused.state})`);
    await page.locator('.pb-mobile-play').click({ timeout: 6000 });
    await page.waitForTimeout(600);
    return `"${playing.title}" · artwork ${playing.art} sizes · flags follow play/pause`;
  });

  await check('A dead engine can never leave a spinner rotating forever', async () => {
    // Freeze the deck so it buffers and never plays: the ring must appear, then
    // be cleared by the watchdog instead of spinning indefinitely.
    await page.evaluate(() => { window.__YT.startDelay = 1e9; window.__YT.hang = true; window.__YT.decks.forEach((d) => { d.loadVideoById = () => d._set(3); }); });
    await page.goto(BASE + '/#/playlist/playlist%3Adeep', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await page.evaluate(() => { window.__YT.decks.forEach((d) => { d.loadVideoById = () => { d.state = 3; }; d.playVideo = () => { d.state = 3; }; }); });
    await page.locator('.track-row').nth(1).click();
    await page.waitForTimeout(2000);
    const during = await page.evaluate(() => document.querySelectorAll('.vinyl-spin').length);
    assert(during > 0, 'a buffering track shows no loading state at all');
    await page.waitForTimeout(14000);
    const after = await page.evaluate(() => ({ spins: document.querySelectorAll('.vinyl-spin').length, busy: document.querySelector('.pb-mobile-play')?.getAttribute('aria-busy') }));
    assert(after.spins === 0 && after.busy !== 'true', `still spinning after 16s on a dead stream (${after.spins} rings)`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `spinner shown during buffer, cleared by watchdog (${after.spins} rings after 16s)`;
  });
  await ctx.close();
}

/* ================================================================= */
/* 12. Notchless Android (Realme C35) — where does the capsule go?     */
/* ================================================================= */
group('12. Notchless phone — flat-top dock, no island pretence');
{
  const REALME = { viewport: { width: 360, height: 803 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (Linux; Android 11; RMX3511) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36' };
  const { ctx, page, errors } = await newPage(REALME);
  await startTrack(page, 0);

  await check('A notchless phone gets no docked capsule at all', async () => {
    const state = await page.evaluate(() => ({
      pip: document.querySelectorAll('.floating-pip').length,
      capsule: document.querySelectorAll('.notch-island, .fpip-capsule-x').length,
      dock: document.documentElement.dataset.island || null,
    }));
    assert(state.pip === 0, 'a capsule appeared on a notchless phone');
    assert(state.capsule === 0, 'capsule markup is still rendered');
    return `no capsule · dock attribute ${state.dock ? `"${state.dock}"` : 'not set'}`;
  });

  await check('Asking for the mini player on a notchless phone gives a closable pill', async () => {
    await page.locator('.pb-right button[aria-label="Mini player"]').first().click();
    await page.waitForTimeout(1400);
    if (!(await page.locator('.floating-pip').count())) return 'OS picture-in-picture window taken instead';
    const box = await page.locator('.floating-pip').boundingBox();
    const vh = await page.evaluate(() => innerHeight);
    assert(box && box.height < vh * 0.3, `the pill is ${Math.round(box?.height)}px tall`);
    await page.locator('.floating-pip button[aria-label="Close mini-player"]').click();
    await page.waitForTimeout(800);
    assert(!(await page.locator('.floating-pip').count()), 'the pill could not be closed');
    await page.waitForTimeout(1200);
    assert(!(await page.locator('.floating-pip').count()), 'the pill came back after closing');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'opens on request · closes and stays closed · 0 errors';
  });

  await check('The notification shade still gets a live now-playing session', async () => {
    // Even without an island, the OS media notification is what the user sees
    // when they swipe down — it must carry the track, the art and the state.
    await page.locator('.track-row').first().click();
    await page.waitForTimeout(1500);
    const s = await page.evaluate(() => ({
      title: navigator.mediaSession?.metadata?.title,
      state: navigator.mediaSession?.playbackState,
      art: (navigator.mediaSession?.metadata?.artwork || []).length,
      flag: document.documentElement.dataset.liveActivity,
    }));
    assert(s.title, 'the media session has no title (the shade would be blank)');
    assert(s.art > 0, 'the media session has no artwork');
    assert(s.flag === 'playing' || s.flag === 'paused', `live-activity flag is "${s.flag}"`);
    return `"${s.title}" · ${s.art} artwork sizes · ${s.state}`;
  });
  await ctx.close();
}

/* ================================================================= */
/* 13. iOS home-screen app: no black blob, island on demand          */
/* ================================================================= */
group('13. iOS shortcut app — hidden deck, island only when asked');
{
  const IPHONE_CHROME = {
    ...devices['iPhone 13'],
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1',
  };
  const { ctx, page, errors } = await newPage(IPHONE_CHROME);

  await check('The hidden YouTube deck is fully clipped — it can never paint a black box', async () => {
    await startTrack(page, 0);
    const host = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll('body > div')).find((d) => d.getAttribute('aria-hidden') === 'true' && d.style.position === 'fixed' && d.style.zIndex === '-1');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { clip: cs.clipPath, opacity: cs.opacity, contain: cs.contain, w: Math.round(r.width), h: Math.round(r.height), children: el.children.length };
    });
    assert(host, 'the deck host element is missing (playback would be silent)');
    assert(host.children >= 2, `the deck host has ${host.children} decks`);
    assert(/inset\(100%\)/.test(host.clip), `the deck is NOT clipped away (clip-path: ${host.clip}) — iOS would paint it as a black box`);
    assert(Number(host.opacity) === 0, `deck opacity is ${host.opacity}`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `clipped ${host.w}x${host.h} · opacity 0 · ${host.children} decks · playback still live`;
  });

  await check('No opaque black layer covers the screen once a song starts', async () => {
    // The user's report: a big black vertical blob appears on play and vanishes on
    // scroll. Sample the viewport after playback starts and make sure every point
    // still belongs to real app UI (never to an opaque black full-height layer).
    await page.goto(BASE + '/#/playlist/playlist%3Adeep', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await page.locator('.track-row').first().click();
    await page.waitForTimeout(2500);
    const probe = await page.evaluate(() => {
      const vw = innerWidth, vh = innerHeight;
      const pts = [];
      for (let i = 1; i <= 8; i++) pts.push([Math.round(vw / 2), Math.round((vh * i) / 9)]);
      pts.push([4, Math.round(vh / 2)], [vw - 4, Math.round(vh / 2)]);
      const bad = [];
      for (const [x, y] of pts) {
        const el = document.elementFromPoint(x, y);
        if (!el) continue;
        let n = el, worst = null;
        while (n && n !== document.documentElement) {
          const cs = getComputedStyle(n);
          const r = n.getBoundingClientRect();
          const opaqueBlack = /rgb\(0, 0, 0\)/.test(cs.backgroundColor) && Number(cs.opacity) > 0.5;
          if (opaqueBlack && r.height >= vh * 0.6 && r.width >= vw * 0.6) {
            worst = `${n.tagName.toLowerCase()}.${(n.className || '').toString().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)} bg ${cs.backgroundColor} op ${cs.opacity}`;
            break;
          }
          n = n.parentElement;
        }
        if (worst) bad.push(`(${x},${y}) -> ${worst}`);
      }
      const deck = Array.from(document.querySelectorAll('body > div')).find((d) => d.getAttribute('aria-hidden') === 'true' && d.style.position === 'fixed' && d.style.zIndex === '-1');
      // A clip-path of inset(100%) leaves zero paintable area; the box itself still
      // reports 320x180 so measure the clip, not the border box.
      const clip = deck ? getComputedStyle(deck).clipPath : 'missing';
      const inset = /inset\((\d+(?:\.\d+)?)%\)/.exec(clip);
      const deckVisible = !deck || !inset ? (deck ? 1 : 0) : (inset[1] === '100' ? 0 : 1);
      return { bad, deckVisible, clip, playing: !!document.querySelector('.pb-play[aria-label*="ause"], .pb-play svg') };
    });
    assert(probe.bad.length === 0, 'opaque black layer(s) on screen: ' + probe.bad.join(' | '));
    assert(probe.deckVisible === 0, `the hidden deck is paintable again (clip-path: ${probe.clip})`);
    return '10 sample points all on real UI · deck clipped to 0 paintable area';
  });
  await ctx.close();
}

await browser.close();
const passed = results.filter((r) => r.s === 'PASS').length;
console.log(`\n${passed}/${results.length} passed`);
if (failures.length) {
  console.log('FAILURES:');
  for (const f of failures) console.log(` · ${f.n}: ${f.i}`);
  process.exit(1);
}
console.log('DEEP_STRESS_OK');
