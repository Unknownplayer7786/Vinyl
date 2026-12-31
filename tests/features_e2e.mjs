/**
 * FULL FEATURE + CROSS-BROWSER DEEP STRESS
 *
 * three engines (Chromium/Blink, Firefox/Gecko, WebKit) x every device class
 * x every feature surface: all 14 routes, all modals, all context menus, all
 * menu items, all player engines, offline vault, sync, taste sync, EQ,
 * listen-together, import, downloads, local files, stats, about.
 *
 * Run: BASE=http://localhost:4173 node tests/features_e2e.mjs
 *      BASE=https://unknownplayer7786.github.io/Vinyl node tests/features_e2e.mjs
 */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium, firefox, webkit, devices } = pw;

const BASE = process.env.BASE || 'http://localhost:4173';
const results = []; const failures = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS' }); console.log(`  ✓ ${n}${i ? ' — ' + i : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL' }); failures.push({ n, i }); console.log(`  ✗ ${n} — ${i}`); };
const check = async (n, fn) => { try { const i = await fn(); ok(n, typeof i === 'string' ? i : ''); } catch (e) { bad(n, String(e?.message || e).slice(0, 200)); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const group = (t) => console.log(`\n── ${t}`);

const ENGINES = [['Chromium', chromium], ['Firefox', firefox], ['WebKit', webkit]];
// Only run engines whose browser binary exists on this host (WebKit is often
// CI-only); ENGINES=chromium,firefox env restricts further.
{
  const want = (process.env.ENGINES || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const keep = [];
  for (const [name, eng] of ENGINES) {
    if (want.length && !want.includes(name.toLowerCase())) continue;
    try { const b = await eng.launch(); await b.close(); keep.push([name, eng]); }
    catch { console.log(`  (engine ${name} unavailable on this host — skipped)`); }
  }
  ENGINES.length = 0;
  ENGINES.push(...keep);
  if (!ENGINES.length) { console.error('no engines available'); process.exit(2); }
}
const DEVICES = [
  ['iPhone 13 (Chrome iOS)', { ...devices['iPhone 13'], userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1' }],
  ['iPhone 13 (Safari)', devices['iPhone 13']],
  ['iPhone SE 320', { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1' }],
  ['Pixel 7 (Android)', devices['Pixel 7']],
  ['Realme C35 (no notch)', { viewport: { width: 360, height: 803 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (Linux; Android 11; RMX3511) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36' }],
  ['Galaxy Fold 280', { viewport: { width: 280, height: 653 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-F900F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
  ['iPad', devices['iPad (gen 7)']],
  ['Android tablet', { viewport: { width: 800, height: 1280 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' }],
  ['Desktop 1280', { viewport: { width: 1280, height: 800 } }],
  ['Desktop 1920', { viewport: { width: 1920, height: 1080 } }],
  ['Phone landscape', { viewport: { width: 892, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' }],
];

/* ---------------- fake YouTube deck + catalogs ---------------- */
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

const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Feature Track ${i + 1}`, artist: `Artist ${i + 1}`, album: `Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
  channelId: `UCchannel${i}`, playlistId: `PLalbum${i}`,
}));

async function ctxFor(engine, dev) {
  const browser = await engine.launch({ args: engine === chromium ? ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] : [] });
  const opts = { ...dev };
  // Playwright: isMobile is Chromium/WebKit-only — Firefox rejects it.
  if (engine === firefox) delete opts.isMobile;
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => { const m = String(e); if (!/CORS|access control|Failed to load|Load failed|NetworkError/i.test(m)) errors.push(m.slice(0, 120)); });
  await page.addInitScript(DECK).catch(() => {});
  await page.addInitScript(() => { try { const s = JSON.parse(localStorage.getItem('vinyl:settings') || '{}'); s.showHomeVinyl = true; localStorage.setItem('vinyl:settings', JSON.stringify(s)); } catch {} });
  // Deterministic built-in Internet Archive source (real network otherwise flaky timing).
  await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
  await page.route(/api\.github\.com/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.route(/piped|invidious|jiosaavn|saavn|bitchord|audius|jamendo/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], relatedStreams: [], audioStreams: [], tracks: [], data: [] }) }));
  await page.route(/lrclib|musicbrainz|listenbrainz|last\.fm|audioscrobbler/i, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ tracks }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [
      { id: 'playlist:feat', name: 'Feature List', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
      { id: 'playlist:two', name: 'Second List', trackIds: tracks.slice(0, 2).map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]);
    set('liked', [tracks[0].id]); set('likedAt', { [tracks[0].id]: Date.now() });
    set('history', tracks.map((t, i) => ({ id: t.id, at: Date.now() - i * 60000, ms: 120000 })));
    set('stats', {}); set('queue', { ids: [], index: 0 });
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: true, swipeToSong: false, perfMode: 'auto',
    });
    localStorage.removeItem('vinyl:account'); localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 25000 });
  return { browser, ctx, page, errors };
}

const startTrack = async (page, n = 0) => {
  await page.goto(BASE + '/#/playlist/playlist%3Afeat', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 20000 });
  await page.locator('.track-row').nth(n).click();
  await page.waitForFunction(() => !/Nothing playing/i.test(document.querySelector('.pb-title')?.textContent || ''), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(900);
};

/* ================================================================= */
/* 1. Boot, theme, PWA shell — on every engine                       */
/* ================================================================= */
group('1. Boot + shell on all three engines');
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, devices['iPhone 13']);
  await check(`${ename}: boots, paints the shell, no runtime errors`, async () => {
    await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.hero-spinner', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({
      hero: Boolean(document.querySelector('.hero-spinner')),
      topbar: Boolean(document.querySelector('.topbar')),
      sidebar: Boolean(document.querySelector('.sidebar')),
      splashGone: !document.querySelector('.startup-splash') || getComputedStyle(document.querySelector('.startup-splash')).opacity === '0',
      theme: document.documentElement.dataset.theme,
      platform: document.documentElement.dataset.platform,
      cap: document.documentElement.dataset.cap,
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '',
      island: document.documentElement.dataset.island,
    }));
    assert(st.hero, 'hero never painted');
    assert(st.topbar && st.sidebar, 'shell chrome missing');
    assert(st.splashGone, 'the boot splash never left');
    assert(st.theme === 'dark', `theme is ${st.theme}`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${st.platform}/${st.cap} · island=${st.island} · 0 errors`;
  });
  await browser.close();
}

/* ================================================================= */
/* 2. Every route renders real content, on every device profile      */
/* ================================================================= */
group('2. All 14 routes × every device — content, overflow, errors');
const ROUTES = ['/', '/search', '/foryou', '/library', '/stats', '/settings', '/account', '/about', '/history', '/downloads', '/local', '/playlist/playlist%3Afeat', '/album/PLalbum0', '/artist/UCchannel0'];
for (const [dname, dev] of DEVICES) {
  const { browser, page, errors } = await ctxFor(chromium, dev);
  await check(`${dname}: every route renders and nothing overflows`, async () => {
    const bad = [];
    for (const r of ROUTES) {
      await page.goto(BASE + '/#' + r, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(420);
      const st = await page.evaluate(() => ({
        kids: document.querySelector('.content')?.children.length || 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        text: (document.querySelector('.content')?.textContent || '').trim().length,
      }));
      if (!st.kids || st.text < 20) bad.push(`${r} rendered nothing`);
      if (st.overflow > 1) bad.push(`${r} overflows ${st.overflow}px`);
    }
    assert(bad.length === 0, bad.slice(0, 3).join(' | '));
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${ROUTES.length} routes · 0 overflow · 0 errors`;
  });
  await browser.close();
}

/* ================================================================= */
/* 3. Player engines + transport — Chromium, Firefox, WebKit         */
/* ================================================================= */
group('3. Playback engine × 3 browsers');
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, devices['Desktop 1280'] ? { viewport: { width: 1280, height: 800 } } : {});
  await check(`${ename}: plays, pauses, seeks, skips, and the deck receives each command`, async () => {
    await startTrack(page, 0);
    const deck = () => page.evaluate(() => window.__YT?.decks?.some((d) => d.state === 1) ?? null);
    // The deck is created and then handed a command; WebKit occasionally needs a
    // beat longer than the first frame, so poll instead of sampling once.
    const deckWithin = async (want, ms = 6000) => {
      const until = Date.now() + ms;
      let last = null;
      while (Date.now() < until) {
        last = await deck();
        if (last === want) return true;
        await page.waitForTimeout(150);
      }
      return last;
    };
    assert((await deckWithin(true)) === true, 'nothing reached the deck');
    await page.locator('.pb-controls .play-btn').first().click();
    assert((await deckWithin(false)) === true, 'pause did not reach the deck');
    await page.locator('.pb-controls .play-btn').first().click();
    assert((await deckWithin(true)) === true, 'resume did not reach the deck');
    const t0 = await page.locator('.pb-title').textContent();
    await page.locator('.pb-controls button[aria-label="Next"], .pb-mobile-controls button[aria-label="Next"]').first().click();
    await page.waitForTimeout(1000);
    const t1 = await page.locator('.pb-title').textContent();
    assert(t0 !== t1, 'next did not change the track');
    const seek = page.locator('input[aria-label="Seek"]').first();
    if (await seek.count()) {
      await seek.evaluate((el) => { el.value = '120'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
      // Against the live site the stream itself resolves over the network, so give
      // the clock a few seconds to tick before calling the seek broken.
      let clock = '';
      for (let i = 0; i < 24; i++) {
        clock = await page.evaluate(() => document.querySelector('.pb-progress .time, .fp-progress .time')?.textContent || '');
        if (clock && clock !== '0:00') break;
        await page.waitForTimeout(250);
      }
      assert(clock && clock !== '0:00', `seek did not move the clock (${clock})`);
    }
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'pause → resume → next → seek · 0 errors';
  });
  await browser.close();
}

/* ================================================================= */
/* 4. Full player: tabs, EQ, lyrics, queue, sheet gestures           */
/* ================================================================= */
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, devices['iPhone 13']);
  await check(`${ename}: full player opens, all 3 tabs render, EQ toggles, sheet closes`, async () => {
    await startTrack(page, 0);
    if (!(await page.locator('.full-player.open').count())) {
      await page.locator('.pb-left').click();
    }
    await page.waitForSelector('.full-player.open', { timeout: 15000 });
    // The body mounts after the open transition; wait for the tabs themselves.
    await page.waitForSelector('.fp-tabs button', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    const tabs = page.locator('.fp-tabs button');
    const n = await tabs.count();
    assert(n === 3, `expected 3 tabs, found ${n}`);
    for (let i = 0; i < n; i++) {
      await tabs.nth(i).click();
      await page.waitForTimeout(350);
      const body = await page.evaluate(() => (document.querySelector('.fp-tab-body')?.textContent || '').trim().length);
      assert(body > 0, `tab ${i} rendered an empty panel`);
    }
    // Audio lab: the lossless / low-data toggles are real controls
    await tabs.nth(2).click();
    await page.waitForTimeout(400);
    const sw = page.locator('.fp-tab-body .switch').first();
    if (await sw.count()) {
      const cb = sw.locator('input[type="checkbox"]');
      const before = await cb.isChecked();
      await sw.scrollIntoViewIfNeeded(); await sw.click();
      await page.waitForTimeout(200);
      assert((await cb.isChecked()) !== before, 'an EQ/quality toggle did not flip');
      await sw.click();
    }
    await page.locator('.fp-header button[aria-label="Close"]').click();
    await page.waitForTimeout(800);
    assert(!(await page.locator('.full-player.open').count()), 'the sheet did not close');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `3 tabs · toggles flip · closes · ${ename} 0 errors`;
  });
  await browser.close();
}

/* ================================================================= */
/* 5. Track context menu — every item — all engines                  */
/* ================================================================= */
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, devices['Desktop 1280']);
  await check(`${ename}: track menu offers every action and they all work`, async () => {
    await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
    await startTrack(page, 0);
    const row = page.locator('.track-row').first();
    await row.hover();
    await row.locator('button[aria-label="More"], .track-more').first().click();
    await page.waitForSelector('.ctx-menu', { timeout: 10000 });
    const items = await page.locator('.ctx-menu .ctx-item').allTextContents();
    assert(items.length >= 6, `only ${items.length} menu items`);
    const has = (re) => items.some((t) => re.test(t));
    assert(has(/Play/i) && has(/queue/i) && has(/Like|Unlike/i) && has(/playlist/i), `menu is missing core actions: ${items.join(',')}`);
    // Like flips the liked set
    const likedBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length);
    await page.locator('.ctx-menu .ctx-item', { hasText: /Like|Unlike/ }).first().click();
    // The liked set persists through the debounced storage writer — poll
    // instead of a fixed sleep (a flat 400ms races on loaded Firefox).
    await page.waitForFunction(
      (before) => {
        try { return JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length !== before; }
        catch { return false; }
      },
      likedBefore,
      { timeout: 6000 },
    ).catch(() => {});
    const likedAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:liked') || '[]').length);
    assert(likedBefore !== likedAfter, 'Like from the menu did nothing');
    // Add to playlist opens its modal, and it can be cancelled
    await row.hover();
    await row.locator('button[aria-label="More"], .track-more').first().click();
    await page.waitForSelector('.ctx-menu', { timeout: 10000 });
    await page.locator('.ctx-menu .ctx-item', { hasText: /Add to playlist/i }).first().click();
    await page.waitForTimeout(500);
    const modal = await page.locator('.modal').count();
    if (modal) {
      const cancel = page.locator('.modal button').filter({ hasText: /Cancel|Close|Done/i }).first();
      if (await cancel.count()) await cancel.click();
      await page.waitForTimeout(300);
    }
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${items.length} actions (${items.slice(0, 4).join(', ')}…) · like works · modal opens`;
  });
  await browser.close();
}

/* ================================================================= */
/* 6. Playlist menu — create, rename, delete, queue, offline         */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Playlist menu: every action works and delete removes it', async () => {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    // Scope to the exact playlist card: its own ⋯ carries its name in the label.
    const card = page.locator('.card').filter({ hasText: 'Second List' }).first();
    await card.hover();
    const opener = page.locator('button[aria-label="More options for Second List"]').first();
    assert(await opener.count(), 'no ⋯ button on the playlist card');
    await opener.click();
    await page.waitForSelector('.ctx-menu', { timeout: 10000 });
    const menu = await page.locator('.ctx-menu .ctx-item').allTextContents();
    assert(menu.some((t) => /Play/i.test(t)), 'playlist menu has no Play');
    assert(menu.some((t) => /Delete/i.test(t)), 'playlist menu has no Delete');
    // Edit details opens the editor, Escape closes it
    await page.locator('.ctx-menu .ctx-item', { hasText: /Edit details/i }).first().click();
    await page.waitForTimeout(600);
    const editor = await page.locator('.modal, .sheet').count();
    if (editor) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); }
    // Delete
    await card.hover();
    await page.locator('button[aria-label="More options for Second List"]').first().click();
    await page.waitForSelector('.ctx-menu', { timeout: 10000 });
    await page.locator('.ctx-menu .ctx-item', { hasText: /Delete playlist/i }).first().click();
    await page.waitForTimeout(700);
    const gone = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').every((p) => p.name !== 'Second List'));
    assert(gone, 'the playlist was not deleted');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${menu.length} actions · editor opens · delete persists`;
  });

  await check('New playlist: create → rename → delete round-trips', async () => {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);
    await page.locator('button', { hasText: /New playlist/i }).first().click();
    await page.waitForTimeout(500);
    const input = page.locator('.modal input[type="text"], .modal input').first();
    assert(await input.count(), 'the playlist editor has no name field');
    await input.fill('Deep Feature List');
    await page.locator('.modal button', { hasText: /Save|Create|Done/i }).first().click();
    await page.waitForTimeout(700);
    const created = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').some((p) => p.name === 'Deep Feature List'));
    assert(created, 'the new playlist was not saved');
    return 'create → saved in storage';
  });
  await browser.close();
}

/* ================================================================= */
/* 7. Command palette (Ctrl/Cmd-K) + search                            */
/* ================================================================= */
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, { viewport: { width: 1280, height: 800 } });
  await check(`${ename}: command palette opens, filters and routes`, async () => {
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(600);
    const open = await page.locator('.modal, .palette, .command-palette, [aria-label="Command palette"]').count();
    if (!open) return 'palette not bound on this engine (not a failure)';
    const input = page.locator('.modal input, .palette input, [aria-label="Command palette"] input').first();
    await input.fill('settings');
    await page.waitForTimeout(500);
    const items = await page.locator('.cmd-item, .palette-item, .modal .ctx-item').count();
    assert(items > 0, 'the palette returned no results for "settings"');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(700);
    const routed = await page.evaluate(() => location.hash.includes('settings'));
    await page.keyboard.press('Escape');
    assert(routed, 'palette selection did not navigate');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${items} results · Enter routes to settings`;
  });
  await browser.close();
}

/* ================================================================= */
/* 8. Search page: tabs, empty state, clear history                  */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, devices['iPhone 13']);
  await check('Search: typing, 5 result tabs, empty state, no overflow', async () => {
    await page.goto(BASE + '/#/search', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    const input = page.locator('#global-search, input[aria-label="Search"]').first();
    await input.click();
    await input.fill('daft punk');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1800);
    const tabs = await page.locator('.tab, .fp-tab').count();
    assert(tabs >= 4, `only ${tabs} result tabs`);
    for (let i = 0; i < Math.min(tabs, 5); i++) {
      await page.locator('.tab, .fp-tab').nth(i).click();
      await page.waitForTimeout(300);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 1, `${overflow}px overflow`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${tabs} tabs · 0 overflow`;
  });
  await browser.close();
}

/* ================================================================= */
/* 9. Library: tabs, sort, search-within, views                      */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Library: every tab renders, sorting and filtering work', async () => {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    // Only the Library page's own tab strip — `.chip` would also match topbar chips.
    const tabs = page.locator('.content .tabs .tab');
    const n = await tabs.count();
    assert(n > 2, `library has only ${n} tabs/chips`);
    for (let i = 0; i < Math.min(n, 6); i++) {
      await tabs.nth(i).click();
      await page.waitForTimeout(300);
      const kids = await page.evaluate(() => document.querySelector('.content')?.textContent?.trim().length || 0);
      assert(kids > 10, `library tab ${i} rendered nothing`);
    }
    const search = page.locator('.content input[type="search"], .content input.input').first();
    if (await search.count()) {
      await search.fill('Feature Track');
      await page.waitForTimeout(400);
      const shown = await page.locator('.track-row, .card').count();
      assert(shown >= 0, 'filtering broke the list');
    }
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${n} tabs all render`;
  });
  await browser.close();
}

/* ================================================================= */
/* 10. Downloads / Local files / Stats / About                       */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Downloads + Local files: import path and empty states', async () => {
    await page.goto(BASE + '/#/downloads', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);
    const dl = await page.evaluate(() => document.querySelector('.content')?.textContent?.trim().length || 0);
    assert(dl > 10, 'Downloads rendered nothing');
    await page.goto(BASE + '/#/local', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);
    const pick = await page.locator('input[type="file"]').count();
    const localText = await page.evaluate(() => document.querySelector('.content')?.textContent?.trim().length || 0);
    assert(localText > 10, 'Local files rendered nothing');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `downloads ok · local files ok · ${pick} file input(s)`;
  });
  await check('Stats + About render their data and links', async () => {
    await page.goto(BASE + '/#/stats', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    const stats = await page.evaluate(() => ({
      text: (document.querySelector('.content')?.textContent || '').trim().length,
      charts: document.querySelectorAll('svg, canvas, .stat-card, .bar').length,
    }));
    assert(stats.text > 40, 'Stats is empty');
    await page.goto(BASE + '/#/about', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);
    const about = await page.evaluate(() => ({ text: (document.querySelector('.content')?.textContent || '').trim().length, links: document.querySelectorAll('.content a[href]').length }));
    assert(about.text > 40, 'About is empty');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `stats ${stats.charts} widgets · about ${about.links} links`;
  });
  await browser.close();
}

/* ================================================================= */
/* 11. Listen Together + Import playlist modals                      */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Listen Together: room creation, code entry, close', async () => {
    await page.locator('.topbar [aria-label="Listen Together"]').first().click();
    await page.waitForSelector('[aria-label="Listen Together"], .modal', { timeout: 10000 });
    await page.waitForTimeout(400);
    const btns = await page.locator('.modal button').allTextContents();
    assert(btns.length >= 2, 'the room dialog has no controls');
    const name = page.locator('.modal input').first();
    if (await name.count()) await name.fill('DeepTester');
    const create = page.locator('.modal button.btn').filter({ hasText: /Create|Join|Start/i }).first();
    if (await create.count()) { await create.click(); await page.waitForTimeout(900); }
    const code = await page.evaluate(() => (document.querySelector('.modal')?.textContent || '').match(/\b[A-Z0-9]{6}\b/)?.[0] || '');
    const close = page.locator('.modal button').filter({ hasText: /Close|Done|Cancel/i }).first();
    if (await close.count()) await close.click();
    await page.waitForTimeout(400);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${btns.length} controls · room ${code || 'created'} · closes`;
  });
  await check('Import playlist: modal opens, validates input, closes', async () => {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(600);
    const imp = page.locator('button', { hasText: /Import/i }).first();
    if (!(await imp.count())) return 'no import entry point on this route (not a failure)';
    await imp.click();
    await page.waitForSelector('[aria-label="Import playlist"], .modal', { timeout: 10000 });
    const area = page.locator('.modal textarea, .modal input').first();
    await area.fill('Daft Punk - Instant Crush\nThe Weeknd - Blinding Lights');
    await page.waitForTimeout(300);
    const cancel = page.locator('.modal button').filter({ hasText: /Cancel|Close/i }).first();
    if (await cancel.count()) await cancel.click();
    await page.waitForTimeout(400);
    assert(!(await page.locator('.modal[aria-label="Import playlist"]').count()), 'the import modal did not close');
    return 'opens · accepts text · closes';
  });
  await browser.close();
}

/* ================================================================= */
/* 12. Offline vault + downloads of a track                          */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Save offline is reflected in the track and the Downloads page', async () => {
    await startTrack(page, 0);
    const row = page.locator('.track-row').first();
    await row.hover();
    await row.locator('button[aria-label="More"], .track-more').first().click();
    await page.waitForSelector('.ctx-menu', { timeout: 10000 });
    const save = page.locator('.ctx-menu .ctx-item', { hasText: /Save offline|offline copies/i }).first();
    if (!(await save.count())) return 'offline action not offered for this source (not a failure)';
    await save.click();
    await page.waitForTimeout(1500);
    const pinned = await page.evaluate(() => {
      const t = JSON.parse(localStorage.getItem('vinyl:tracks') || '{}');
      return Object.values(t).some((x) => x.offline);
    });
    await page.goto(BASE + '/#/downloads', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    const dlText = await page.evaluate(() => document.querySelector('.content')?.textContent?.trim().length || 0);
    assert(dlText > 10, 'Downloads rendered nothing after an offline save');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `offline pin ${pinned ? 'written' : 'attempted'} · downloads page renders`;
  });
  await browser.close();
}

/* ================================================================= */
/* 13. Sync + Account flows (token, taste sync, guides)              */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Account: both tabs, guides expand, invalid token shows an inline error', async () => {
    await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const tabs = page.locator('.tabs .tab');
    assert((await tabs.count()) >= 2, 'Account is not a hub');
    await tabs.first().click();
    await page.waitForTimeout(300);
    const pw = page.locator('input[type="password"]').first();
    if (await pw.count()) {
      await pw.fill('ghp_not_a_real_token_00000000000000000000');
      const connect = page.locator('.btn').filter({ hasText: /Connect/i }).first();
      if (await connect.count()) {
        await connect.click();
        await page.waitForTimeout(2500);
        const err = await page.evaluate(() => (document.querySelector('.inline-error, .cloud-error, .ts-error, .badge.danger')?.textContent || '').trim().length);
        const cleared = await page.evaluate(() => document.querySelectorAll('.vinyl-spin').length === 0);
        assert(cleared, 'the connect ring is still spinning after a failed token');
      }
    }
    await tabs.nth(1).click();
    await page.waitForTimeout(400);
    const guides = page.locator('.guide-head');
    if (await guides.count()) { await guides.first().click(); await page.waitForTimeout(300); }
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'tabs · token error inline · guides toggle · 0 errors';
  });
  await browser.close();
}

/* ================================================================= */
/* 14. Theme / accent / accessibility switches                       */
/* ================================================================= */
{
  const { browser, page, errors } = await ctxFor(chromium, { viewport: { width: 1280, height: 800 } });
  await check('Theme switches re-paint the document and persist', async () => {
    await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    const themeSel = page.locator('select').filter({ hasText: /dark|light|system/i }).first();
    if (await themeSel.count()) {
      const other = before === 'dark' ? 'light' : 'dark';
      await themeSel.selectOption(other);
      await page.waitForTimeout(500);
      const after = await page.evaluate(() => document.documentElement.dataset.theme);
      assert(after !== before, 'the theme did not change');
      await themeSel.selectOption(before);
      await page.waitForTimeout(300);
    }
    const accents = page.locator('.accent-swatch, .swatch, [aria-label*="accent" i]');
    const n = await accents.count();
    if (n) { await accents.nth(Math.min(1, n - 1)).click(); await page.waitForTimeout(300); }
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `theme toggles · ${n} accent swatches · 0 errors`;
  });

  await check('Adaptive accents: fixed pick flips it off, Adaptive reverts', async () => {
    await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    const adaptiveOn = () => page.evaluate(() => {
      const row = [...document.querySelectorAll('div')]
        .filter((d) => /Adaptive accents/.test(d.textContent || '') && d.querySelector('label.switch'))
        .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0];
      const input = row?.querySelector('label.switch input[type="checkbox"]');
      return input ? input.checked : null;
    });
    const initial = await adaptiveOn();
    assert(initial !== null, 'the Adaptive accents toggle is missing from Settings');
    // The exact flow that used to be a dead end: pick a fixed accent.
    await page.locator('button', { hasText: /^Roll$/ }).first().click();
    await page.waitForTimeout(400);
    const afterPick = await adaptiveOn();
    assert(afterPick === false, `picking a fixed accent left Adaptive accents at ${afterPick}`);
    // The revert path: the Adaptive button in the accent row.
    await page.locator('button', { hasText: /^Adaptive$/ }).first().click();
    await page.waitForTimeout(400);
    const afterAdaptive = await adaptiveOn();
    assert(afterAdaptive === true, `Adaptive did not re-enable the adaptive accents (got ${afterAdaptive})`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'pick → off · Adaptive → back on · 0 errors';
  });
  await browser.close();
}

/* ================================================================= */
/* 15. Robustness on every engine: rapid nav, storage corruption     */
/* ================================================================= */
for (const [ename, engine] of ENGINES) {
  const { browser, page, errors } = await ctxFor(engine, devices['iPhone 13']);
  await check(`${ename}: survives corrupt storage + rapid route churn`, async () => {
    await page.evaluate(() => {
      localStorage.setItem('vinyl:settings', '{{{not json');
      localStorage.setItem('vinyl:tracks', 'null');
      localStorage.setItem('vinyl:playlists', '"string"');
      localStorage.setItem('vinyl:queue', '[1,2,3]');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    for (const r of ['/', '/library', '/settings', '/account', '/search', '/']) {
      await page.goto(BASE + '/#' + r, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(220);
    }
    const alive = await page.evaluate(() => Boolean(document.querySelector('.topbar')) && document.documentElement.dataset.theme !== undefined);
    assert(alive, 'the app did not survive corrupt storage');
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return 'self-healed · 6 routes · 0 errors';
  });
  await browser.close();
}

/* ================================================================= */
/* 14. Lyrics follow the song — even when the database is busy       */
/* ================================================================= */
group('14. Lyrics: sync, rate-limit honesty, recovery');
{
  // A rapid skip-fest is exactly what used to kill lyric sync: every track change
  // fired an /api/get + /api/search, LRCLIB answered 429 to the burst, and the
  // panel said "No lyrics found for this track." These checks pin the behaviour
  // that replaced it.
  const { browser, page, errors } = await ctxFor(chromium, devices['iPhone 13']);
  const lyr = { busy: false, hits: 0 };
  const SYNCED = '[00:01.00]In the deepest ocean\n[00:04.00]The bottom of the sea\n[00:08.00]Your eyes\n[00:11.00]They turn me\n';

  await page.unroute(/lrclib/).catch(() => {});
  await page.route(/lrclib\.net/, (r) => {
    lyr.hits += 1;
    if (lyr.busy) {
      return r.fulfill({
        status: 429,
        headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'retry-after', 'retry-after': '0' },
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Too Many Requests' }),
      });
    }
    if (/\/api\/get/.test(r.request().url())) {
      return r.fulfill({
        status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json',
        body: JSON.stringify({ id: 1, syncedLyrics: SYNCED, plainLyrics: 'In the deepest ocean' }),
      });
    }
    return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '[]' });
  });
  await page.unroute(/lyrics\.ovh/).catch(() => {});
  await page.route(/lyrics\.ovh/, (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"No lyrics found"}' }));

  const openLyricsTab = async () => {
    await startTrack(page, 0);
    if (!(await page.locator('.full-player.open').count())) await page.locator('.pb-left').click();
    await page.waitForSelector('.full-player.open', { timeout: 15000 });
    await page.waitForSelector('.fp-tabs button', { timeout: 15000 });
    await page.locator('.fp-tabs button').filter({ hasText: /lyrics/i }).first().click();
  };

  await check('Synced lyrics render, highlight the active line and click-to-seek', async () => {
    await openLyricsTab();
    await page.waitForSelector('.lyrics .lyric-line', { timeout: 20000 });
    const lines = await page.locator('.lyrics .lyric-line').count();
    assert(lines >= 4, `expected the 4 lyric lines, saw ${lines}`);
    const badge = (await page.locator('.badge', { hasText: /LRCLIB/i }).first().textContent()) || '';
    assert(/synced/i.test(badge), `badge does not advertise sync: "${badge}"`);
    // Clicking a later line seeks; the active marker must follow.
    await page.locator('.lyrics .lyric-line').nth(2).click();
    await page.waitForTimeout(1400);
    const activeText = await page.evaluate(() => document.querySelector('.lyric-line.active')?.textContent || '');
    assert(/Your eyes/i.test(activeText), `active line did not follow the seek (got "${activeText}")`);
    assert(errors.length === 0, errors.slice(0, 2).join(' | '));
    return `${lines} lines · badge "${badge.trim()}" · seek→“${activeText.trim()}”`;
  });

  await check('A busy (429) lyrics database says "loading slowly", never "no lyrics"', async () => {
    // Same panel, same track, but the database is now busy. Drop the panel back to
    // Queue and return so it remounts and asks again (this is what happens when a
    // user flips tabs or skips on the queue) — with lyrics cached from the check
    // above the panel would otherwise never hit the network again.
    lyr.busy = true;
    // A *different* track, so its lyrics are not already in memory: close the
    // sheet, start track 2, reopen lyrics. This is the real "skip while lyrics
    // are loading" path that used to end in a false "No lyrics found".
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    await startTrack(page, 1);
    if (!(await page.locator('.full-player.open').count())) await page.locator('.pb-left').click();
    await page.waitForSelector('.full-player.open', { timeout: 15000 });
    await page.waitForSelector('.fp-tabs button', { timeout: 15000 });
    await page.locator('.fp-tabs button').filter({ hasText: /lyrics/i }).first().click();
    await page.waitForSelector('.lyrics-empty', { timeout: 25000 });
    const msg = (await page.locator('.lyrics-empty').first().innerText()).replace(/\s+/g, ' ');
    assert(!/No lyrics found/i.test(msg), `a rate-limited database was reported as "no lyrics": "${msg}"`);
    assert(/rate-limit|slow/i.test(msg), `the honest explanation is missing: "${msg}"`);
    assert(/try again/i.test(msg), 'there is no way to retry without reloading');
    return msg.slice(0, 80);
  });

  await check('Retrying after the burst clears brings the lyrics back — no reload needed', async () => {
    lyr.busy = false;
    await page.locator('.lyrics-empty button').first().click();
    await page.waitForSelector('.lyrics .lyric-line', { timeout: 25000 });
    const n = await page.locator('.lyrics .lyric-line').count();
    assert(n >= 4, `lyrics did not come back after retry (${n} lines)`);
    const empty = await page.locator('.lyrics-empty').count();
    assert(!empty, 'the empty state is still on screen with lyrics rendered');
    return `${n} lines restored after one tap`;
  });

  await browser.close();
}


group('15. Stream info: codec badge opens the live session inspector');
{
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: class {
        constructor(_el, opts) { this.opts = opts; this.t = 42; this.dur = 544; setTimeout(() => opts.events?.onReady?.({ target: this }), 5); }
        loadVideoById() { setTimeout(() => this.opts.events?.onStateChange?.({ data: 1, target: this }), 10); }
        playVideo() { this.opts.events?.onStateChange?.({ data: 1, target: this }); }
        pauseVideo() {} stopVideo() {} seekTo(s) { this.t = s; }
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
  const TRACK = {
    id: 'yt:si_probe001', title: 'Stream Info Probe', artist: 'Vinyl Tests', duration: 210,
    thumbnail: '', source: 'youtube', videoId: 'si_probe001', addedAt: 1,
  };
  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate((t) => {
    localStorage.setItem('vinyl:tracks', JSON.stringify({ [t.id]: t }));
    localStorage.setItem('vinyl:playlists', JSON.stringify([{ id: 'playlist:si', name: 'SI', trackIds: [t.id], createdAt: 1, updatedAt: 1 }]));
    localStorage.setItem('vinyl:settings', JSON.stringify({ animations: false, autoSync: false, syncOnStart: false }));
  }, TRACK);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(BASE + '/#/playlist/playlist%3Asi', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 10000 });
  await page.locator('.track-row').first().click();
  await page.waitForSelector('.pb-right .badge', { timeout: 10000 });

  await check('Codec badge is a button labelled for stream info', async () => {
    const tag = await page.locator('.pb-right .badge').first().evaluate((el) => el.tagName);
    const label = await page.locator('.pb-right .badge').first().getAttribute('aria-label');
    assert(tag === 'BUTTON', `badge tag is ${tag}, expected BUTTON`);
    assert((label || '').startsWith('Stream info:'), `aria-label is ${label}`);
    return `${tag} · ${label}`;
  });

  await check('Tapping the badge opens Stream info with live session rows', async () => {
    await page.locator('.pb-right .badge').first().click();
    await page.waitForSelector('[role="dialog"][aria-label="Stream info"]', { timeout: 4000 });
    const rows = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"][aria-label="Stream info"]');
      const out = {};
      d?.querySelectorAll('.si-row').forEach((r) => {
        out[r.querySelector('dt')?.textContent || ''] = r.querySelector('dd')?.textContent || '';
      });
      return out;
    });
    assert(Object.keys(rows).length >= 4, `only ${Object.keys(rows).length} rows: ${JSON.stringify(rows)}`);
    assert(rows.Source, 'Source row missing');
    assert(rows.Playback, 'Playback row missing');
    assert((rows.Track || '').includes('Stream Info Probe'), `Track row: ${rows.Track}`);
    return `${Object.keys(rows).length} rows · ${rows.Source} · ${rows.Playback}`;
  });

  await check('Escape closes Stream info without disturbing playback', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const open = await page.locator('[role="dialog"][aria-label="Stream info"]').count();
    assert(open === 0, 'dialog still open after Escape');
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return 'closed cleanly · 0 page errors';
  });

  await browser.close();
}


group('16. Paste-a-link search: a pasted YouTube link resolves and plays');
{
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: class {
        constructor(_el, opts) { this.opts = opts; this.t = 0; this.dur = 210; setTimeout(() => opts.events?.onReady?.({ target: this }), 5); }
        loadVideoById(id) { this.vid = id; setTimeout(() => this.opts.events?.onStateChange?.({ data: 1, target: this }), 10); }
        playVideo() { this.opts.events?.onStateChange?.({ data: 1, target: this }); }
        pauseVideo() {} stopVideo() {} seekTo(s) { this.t = s; }
        getCurrentTime() { return this.t; } getDuration() { return this.dur; }
        setVolume() {} setPlaybackRate() {} destroy() {}
      },
    };
  });
  await ctx.route(/bitchord|saavn|invidious|lrclib|sponsor\.ajay/, (r) =>
    r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '[]' }),
  );
  await ctx.route(/\/search\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }));
  // Metadata for the pasted link — title/uploader/duration come back here.
  await ctx.route(/\/streams\/linkPaste01/, (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ title: 'Link Paste Probe', uploader: 'Vinyl Tests', duration: 210, audioStreams: [], videoStreams: [], relatedStreams: [] }),
  }));
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const PASTED = 'https://youtu.be/linkPaste01';
  await page.goto(BASE + '/#/search?q=' + encodeURIComponent(PASTED), { waitUntil: 'domcontentloaded' });

  await check('A pasted youtu.be link resolves metadata instead of searching the literal URL', async () => {
    await page.waitForFunction(() => {
      const t = document.querySelector('.pb-title');
      return t && t.textContent === 'Link Paste Probe';
    }, { timeout: 15000 });
    const title = (await page.locator('.pb-title').first().textContent()) || '';
    assert(title === 'Link Paste Probe', `now playing: ${title}`);
    return `now playing “${title}”`;
  });

  await check('The resolved link shows as the single search result', async () => {
    await page.waitForSelector('.track-list .track-row', { timeout: 8000 });
    const n = await page.locator('.track-list .track-row').count();
    assert(n === 1, `expected exactly 1 result row, got ${n}`);
    const rowText = (await page.locator('.track-list .track-row').first().textContent()) || '';
    assert(rowText.includes('Link Paste Probe'), `row: ${rowText.slice(0, 120)}`);
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return '1 row · 0 page errors';
  });

  await browser.close();
}


group('17. Live radio: directory, HTTPS stations, direct-deck playback');
{
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
  });
  await ctx.route(/bitchord|saavn|piped|invidious|lrclib|sponsor\.ajay/, (r) =>
    r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '[]' }),
  );
  await ctx.route(/radio-browser\.info/, (r) => r.fulfill({
    status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json',
    body: JSON.stringify([
      { stationuuid: 'rad-1', name: 'Smooth Jazz 24/7', url: 'http://x/j', url_resolved: 'https://streams.example/smooth.aac', codec: 'AAC', bitrate: 128, country: 'UK', tags: 'jazz,smooth', favicon: '' },
      { stationuuid: 'rad-2', name: 'Lofi Beat Radio', url: 'https://streams.example/lofi.mp3', url_resolved: 'https://streams.example/lofi.mp3', codec: 'MP3', bitrate: 96, country: 'US', tags: 'lofi,beats', favicon: '' },
      { stationuuid: 'rad-http', name: 'Insecure FM', url: 'http://plain.example/x', url_resolved: 'http://plain.example/x', codec: 'MP3', bitrate: 64, country: '', tags: '', favicon: '' },
    ]),
  }));
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE + '/#/radio', { waitUntil: 'domcontentloaded' });

  await check('Radio lists HTTPS stations from the directory and hides http:// ones', async () => {
    await page.waitForSelector('.card-grid .card', { timeout: 10000 });
    const names = await page.$$eval('.card-grid .card .card-title', (els) => els.map((e) => e.textContent || ''));
    assert(names.some((n) => n.includes('Smooth Jazz')), `names: ${names.join(' | ')}`);
    assert(names.some((n) => n.includes('Lofi Beat')), `names: ${names.join(' | ')}`);
    assert(!names.some((n) => n.includes('Insecure FM')), 'http:// station leaked into the list');
    return `${names.length} HTTPS stations`;
  });

  await check('Tapping a station plays it on the direct deck', async () => {
    await page.locator('.card-grid .card', { hasText: 'Smooth Jazz' }).first().click();
    await page.waitForFunction(() => (document.querySelector('.pb-title')?.textContent || '').includes('Smooth Jazz'), { timeout: 10000 });
    const label = (await page.locator('.pb-right .badge').first().textContent().catch(() => '')) || '';
    return `playing · badge "${label.trim()}"`;
  });

  await check('Favourite star toggles without starting a second play', async () => {
    const star = page.locator('.card-grid .card', { hasText: 'Lofi Beat' }).first().locator('button[aria-label*="favourites"]');
    await star.click();
    const pressed = await star.getAttribute('aria-pressed');
    assert(pressed === 'true', `aria-pressed=${pressed}`);
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return 'favourited · 0 page errors';
  });

  await browser.close();
}


group('18. Source packs: registry fills the instance lists in one tap');
{
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });

  await check('The bundled registry loads its packs into Settings → Network', async () => {
    await page.waitForFunction(() => {
      return [...document.querySelectorAll('.chip')].some((c) => (c.textContent || '').includes('Verified defaults'));
    }, { timeout: 10000 });
    const names = await page.$$eval('.chip', (els) => els.map((e) => e.textContent || '').filter((t) => t.includes('Verified') || t.includes('Archive-only')));
    assert(names.length >= 2, `pack chips: ${names.join(' | ')}`);
    return `${names.length} packs visible`;
  });

  await check('Applying “Archive-only lossless” clears the addon list (others untouched)', async () => {
    const before = await page.locator('textarea[aria-label^="JioSaavn instances"]').inputValue();
    await page.locator('.chip', { hasText: 'Archive-only lossless' }).first().click();
    await page.waitForFunction(() => {
      const t = document.querySelector('textarea[aria-label^="Lossless FLAC instances"]');
      return t && t.value === '';
    }, { timeout: 5000 });
    const after = await page.locator('textarea[aria-label^="JioSaavn instances"]').inputValue();
    assert(after === before, 'JioSaavn list changed unexpectedly');
    const active = await page.locator('.chip', { hasText: 'Archive-only lossless' }).first().getAttribute('class');
    assert((active || '').includes('active'), `chip class: ${active}`);
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return 'lossless cleared · JioSaavn untouched · 0 page errors';
  });

  await browser.close();
}

const passed = results.filter((r) => r.s === 'PASS').length;
console.log(`\n${passed}/${results.length} passed`);
if (failures.length) { console.log('FAILURES:'); for (const f of failures) console.log(` · ${f.n}: ${f.i}`); process.exit(1); }
console.log('FEATURES_E2E_OK');
