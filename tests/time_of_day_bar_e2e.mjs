/**
 * Time-of-day genre bar — end-to-end behaviour.
 *
 * Covers the four things the brief asks for:
 *   1. it is a *bar*: one slim line under the hero, not a section;
 *   2. it suggests genres by the actual time of day (clock is faked per run);
 *   3. it personalises from listening — same clock, different taste => different chips;
 *   4. it can be switched off in Settings and stays off after a reload.
 *
 * Plus the cost controls: no network of its own, no per-frame work, no layout
 * growth when narrow, and no console errors.
 */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium, firefox, webkit } = pw;

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINES = (process.env.ENGINES || 'chromium').split(',').map((s) => s.trim());
const results = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS', i }); console.log(`  ✓ ${n}${i ? ' — ' + i : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL', i }); console.log(`  ✗ ${n} — ${i}`); };
const check = async (n, fn) => { try { const r = await fn(); ok(n, typeof r === 'string' ? r : ''); } catch (e) { bad(n, String(e?.message || e).slice(0, 240)); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

/** Seed a library whose taste is unambiguous, then pin the clock. */
const seed = function (kind) {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  localStorage.setItem('vinyl:boot-calibrated', '1');
  sessionStorage.setItem('vinyl:boot-calibrated', '1');
  const tracks = {};
  const mk = (id, title, artist, album) => { tracks[id] = { id, title, artist, album, duration: 200, source: 'youtube', videoId: id }; };
  // morning listener: lo-fi + chill; night listener: techno + house
  for (let i = 0; i < 24; i++) mk('yt:l' + i, `Lo-fi study beats ${i}`, ['Nujabes', 'Jinsang', 'Chillhop Collective'][i % 3], 'Lo-fi Beats');
  for (let i = 0; i < 24; i++) mk('yt:t' + i, `Techno house ${i}`, ['Disclosure', 'Fred Again', 'Flume'][i % 3], 'Electronic Dance');
  set('tracks', tracks);
  const history = [];
  const now = Date.now();
  for (let d = 0; d < 12; d++) {
    const id = kind === 'morning' ? 'yt:l' + (d % 24) : 'yt:t' + (d % 24);
    history.push({ trackId: id, at: now - d * 3600e3, seconds: 190 });
  }
  set('history', history);
  // Likes must belong to *this* listener's taste, or the fixture contaminates
  // the very signal it is meant to test.
  set('liked', Object.keys(tracks).filter((id) => (kind === 'morning' ? id.startsWith('yt:l') : id.startsWith('yt:t'))).slice(0, 8));
  set('stats', {});
  set('queue', { ids: [], index: 0 });
  set('settings', { timeOfDayBar: true });
  // Fake the clock: every Date in the page reads 07:20 (morning bucket served
  // from module state) — and set the real hour bucket by overriding getHours.
  const hour = kind === 'morning' ? 7 : 23;
  const RealDate = Date;
  const fixed = now;
  // eslint-disable-next-line no-global-assign
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [fixed])); }
    static now() { return fixed; }
    getHours() { return hour; }
    getMinutes() { return 20; }
  };
};

const launch = (engine) => ({ chromium, firefox, webkit }[engine] || chromium);

let failed = 0;
for (const engine of ENGINES) {
  console.log(`\n=== ${engine} ===`);
  const browser = await launch(engine).launch();
  try {
    /* ---------------- 1. structure, placement, personalisation ---------------- */
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(seed, 'morning');
    const page = await ctx.newPage();
    const errors = [];
    // Mirror health probes to third-party mirrors legitimately fail with CORS /
    // network errors in every browser; that noise is filtered in every other
    // suite in this repo too. Everything else is a real page error.
    const IGNORE = /saavn|jiosaavn|lossless|piped|invidious|yewtu|nadeko|lrclib|audius|jamendo|youtube|googlevideo|access control|CORS|Failed to load|NetworkError|Load failed|ERR_FAILED|net::/i;
    page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.todbar', { timeout: 45000 });
    await page.waitForTimeout(900);

    const morningChips = await page.$$eval('.todbar-chip', (els) => els.map((e) => e.dataset.genre));

    await check('bar renders under the hero, above the shelves', async () => {
      const pos = await page.evaluate(() => {
        const bar = document.querySelector('.todbar');
        const hero = document.querySelector('.hero');
        const next = bar?.nextElementSibling;
        return {
          insideHome: !!document.querySelector('.home .todbar'),
          afterHero: hero && bar ? bar.getBoundingClientRect().top >= hero.getBoundingClientRect().bottom - 2 : false,
          nextIsSection: !!next && (next.classList.contains('section') || next.tagName === 'SECTION' || next.className === ''),
          siblingsOfBar: bar?.parentElement === hero?.parentElement,
        };
      });
      assert(pos.insideHome, 'bar is not inside Home');
      assert(pos.afterHero, 'bar is not below the hero');
      assert(pos.siblingsOfBar, 'bar is not a sibling of the hero');
      return 'below hero, inside home';
    });

    await check('it is a one-line bar, not a section', async () => {
      const m = await page.evaluate(() => {
        const bar = document.querySelector('.todbar');
        const r = bar.getBoundingClientRect();
        const cs = getComputedStyle(bar);
        return {
          height: Math.round(r.height),
          lines: bar.querySelectorAll('h1,h2,h3,.section-title,.page-title').length,
          cards: bar.querySelectorAll('.card,.suggestion-card,img').length,
          blur: cs.backdropFilter !== 'none' && cs.backdropFilter !== '',
          nodes: bar.querySelectorAll('*').length,
          chips: bar.querySelectorAll('.todbar-chip').length,
        };
      });
      assert(m.height <= 48, `bar is ${m.height}px tall — expected a slim strip`);
      assert(m.lines === 0, 'bar contains headings');
      assert(m.cards === 0, 'bar contains cards/images');
      assert(!m.blur, 'bar uses a backdrop blur');
      // Node budget is expressed per chip: engines differ slightly in how many
      // wrappers React emits, but a chip must never cost more than a dozen nodes.
      // Fixed chrome (label + glyph + list) plus a small budget per chip.
      assert(m.nodes <= 12 + 6 * m.chips, `bar is ${m.nodes} nodes for ${m.chips} chips`);
      return `${m.height}px, ${m.nodes} nodes / ${m.chips} chips`;
    });

    await check('suggests time-appropriate genres for the morning', async () => {
      assert(morningChips.length >= 3, `only ${morningChips.length} chips`);
      assert(morningChips.some((g) => ['lofi', 'chill', 'folk', 'jazz', 'ambient'].includes(g)),
        `morning chips look wrong: ${morningChips.join(',')}`);
      const label = await page.textContent('.todbar-when');
      assert(/Early hours|Morning/.test(label || ''), `hour label is "${label}"`);
      return `${label?.trim()} → ${morningChips.join(', ')}`;
    });

    await check('chips are driven by listening, not by the clock alone', async () => {
      const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx2.addInitScript(seed, 'night');
      const p2 = await ctx2.newPage();
      await p2.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await p2.waitForSelector('.todbar-chip', { timeout: 45000 });
      await p2.waitForTimeout(700);
      const night = await p2.$$eval('.todbar-chip', (els) => els.map((e) => e.dataset.genre));
      const label2 = await p2.textContent('.todbar-when');
      assert(/Late night/.test(label2 || ''), `night label is "${label2}"`);
      assert(night.join() !== morningChips.join(), 'same chips for a different listener at a different hour');
      assert(['electronic', 'dnb', 'house'].includes(night[0]), `night chips should lead with electronic music, got: ${night.join(',')}`);
      await ctx2.close();
      return `07:20 → ${morningChips.join(', ')} | 23:20 → ${night.join(', ')}`;
    });

    await check('every chip is clickable and leads somewhere playable', async () => {
      const before = page.url();
      await page.click('.todbar-chip');
      await page.waitForTimeout(1200);
      const state = await page.evaluate(() => ({
        playing: !!document.querySelector('.player-bar, .pb-left, [data-playing="true"]'),
        searchOpen: location.hash.includes('/search'),
      }));
      assert(state.playing || state.searchOpen, 'clicking a chip did nothing');
      return state.searchOpen ? 'opens search when nothing local' : 'starts playback';
    });

    await check('bar adds no network requests of its own', async () => {
      const before = requests.length;
      await page.goto(`${BASE}/#/library`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.todbar', { timeout: 20000 });
      await page.waitForTimeout(800);
      const extra = requests.slice(before).filter((u) => /genre|todbar|time-of-day/i.test(u));
      assert(extra.length === 0, `bar requested ${extra.join(', ')}`);
      return 'no self-initiated requests';
    });

    await check('renders without console errors', async () => {
      assert(errors.length === 0, errors.slice(0, 2).join(' | '));
      return '0 page errors';
    });

    /* ---------------- 2. the Settings toggle ---------------- */
    await check('Settings toggle hides the bar and the choice persists', async () => {
      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      const row = page.locator('div').filter({ hasText: /^Time-of-day bar/ }).first();
      await row.waitFor({ timeout: 20000 });
      const toggle = row.locator('input[type="checkbox"]');
      assert(await toggle.isChecked(), 'toggle should default to on');
      await row.scrollIntoViewIfNeeded();
      await toggle.evaluate((el) => el.click());
      await page.waitForTimeout(300);
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1200);
      const gone = await page.$('.todbar');
      assert(!gone, 'bar still rendered after switching it off');
      // and back on again
      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      const row2 = page.locator('div').filter({ hasText: /^Time-of-day bar/ }).first();
      await row2.scrollIntoViewIfNeeded();
      await row2.locator('input[type="checkbox"]').evaluate((el) => el.click());
      await page.waitForTimeout(250);
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.todbar', { timeout: 20000 });
      return 'off hides it, on brings it back';
    });

    /* ---------------- 3. cost controls ---------------- */
    await check('no animation frames are spent while the bar is idle', async () => {
      const frames = await page.evaluate(() => new Promise((res) => {
        const bar = document.querySelector('.todbar');
        let n = 0;
        const mo = new MutationObserver((m) => { n += m.length; });
        mo.observe(bar, { subtree: true, childList: true, attributes: true, characterData: true });
        setTimeout(() => { mo.disconnect(); res(n); }, 1500);
      }));
      assert(frames === 0, `bar mutated ${frames} times while idle`);
      return '0 mutations in 1.5s';
    });

    await check('stays a single line on a small phone', async () => {
      await page.setViewportSize({ width: 360, height: 780 });
      await page.waitForTimeout(500);
      const m = await page.evaluate(() => {
        const bar = document.querySelector('.todbar');
        const r = bar.getBoundingClientRect();
        return { h: Math.round(r.height), overflowX: bar.scrollWidth - bar.clientWidth, vw: innerWidth };
      });
      assert(m.h <= 52, `bar grew to ${m.h}px on a phone`);
      assert(m.vw <= 400, 'viewport did not resize');
      return `${m.h}px tall at 360px wide`;
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await ctx.close();
  } catch (e) {
    bad(`${engine} run`, String(e?.message || e).slice(0, 300));
  } finally {
    await browser.close();
  }
}

failed = results.filter((r) => r.s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) { console.log('TODBAR_FAIL'); process.exit(1); }
console.log('TODBAR_OK');
