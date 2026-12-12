/**
 * Moods & genres grid — end-to-end behaviour.
 *
 * The grid must be the personal, time-aware twin of the time-of-day bar:
 *   1. all 16 categories render, ordered for THIS hour from the listener's own
 *      history (morning routine → lo-fi first; night routine → electronic first);
 *   2. owned categories always lead, unowned ones say "New to you" and sort last;
 *   3. a tile is a QUEUE: clicking it starts playing that listener's own tracks
 *      in the category immediately (network top-up streams in behind);
 *   4. the order changes with the pinned clock, for the same library;
 *   5. an empty library degrades to the curated order with "New to you" tiles.
 */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium, firefox, webkit } = pw;

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINES = (process.env.ENGINES || 'chromium').split(',').map((s) => s.trim());
const results = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS', i }); console.log(`  ✓ ${n}${i ? ' — ' + i : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL', i }); console.log(`  ✗ ${n} — ${i}`); };
const check = async (n, fn) => { try { const r = await fn(); ok(n, typeof r === 'string' ? r : ''); } catch (e) { bad(n, String(e?.message || e).slice(0, 1400)); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

/** Seed a library with an unambiguous routine, then pin the clock. */
const seed = function (kind) {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  localStorage.setItem('vinyl:boot-calibrated', '1');
  sessionStorage.setItem('vinyl:boot-calibrated', '1');
  const tracks = {};
  const mk = (id, title, artist, album) => { tracks[id] = { id, title, artist, album, duration: 200, source: 'youtube', videoId: id }; };
  for (let i = 0; i < 24; i++) mk('yt:l' + i, `Lo-fi study beats ${i}`, ['Nujabes', 'Jinsang', 'Chillhop Collective'][i % 3], 'Lo-fi Beats');
  for (let i = 0; i < 24; i++) mk('yt:t' + i, `Techno house ${i}`, ['Disclosure', 'Fred Again', 'Flume'][i % 3], 'Electronic Dance');
  for (let i = 0; i < 12; i++) mk('yt:j' + i, `Jazz standard ${i}`, ['Bill Evans', 'Chet Baker'][i % 2], 'Jazz');
  set('tracks', tracks);
  const history = [];
  const now = Date.now();
  const hour = kind === 'morning' ? 7 : 23;
  for (let d = 0; d < 14; d++) {
    const day = new Date(now - d * 86400e3);
    day.setHours(hour, 5 + (d % 40), 0, 0);
    history.push({ trackId: (kind === 'morning' ? 'yt:l' : 'yt:t') + (d % 24), at: day.getTime(), seconds: 190 });
    const eve = new Date(day); eve.setHours(19, 30, 0, 0);
    history.push({ trackId: 'yt:j' + (d % 12), at: eve.getTime(), seconds: 175 });
  }
  set('history', history);
  set('liked', Object.keys(tracks).filter((id) => (kind === 'morning' ? id.startsWith('yt:l') : id.startsWith('yt:t'))).slice(0, 8));
  set('stats', {});
  set('queue', { ids: [], index: 0 });
  set('settings', { timeOfDayBar: true });
  const RealDate = Date;
  const fixedInstant = new RealDate(now);
  fixedInstant.setHours(hour, 20, 0, 0);
  const fixed = fixedInstant.getTime();
  // eslint-disable-next-line no-global-assign
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [fixed])); }
    static now() { return fixed; }
  };
};

const emptySeed = function () {
  localStorage.setItem('vinyl:boot-calibrated', '1');
  sessionStorage.setItem('vinyl:boot-calibrated', '1');
  localStorage.setItem('vinyl:tracks', JSON.stringify({}));
  localStorage.setItem('vinyl:history', JSON.stringify([]));
  localStorage.setItem('vinyl:liked', JSON.stringify([]));
  localStorage.setItem('vinyl:queue', JSON.stringify({ ids: [], index: 0 }));
  localStorage.setItem('vinyl:settings', JSON.stringify({ timeOfDayBar: true }));
};

const IGNORE = /saavn|jiosaavn|lossless|piped|invidious|yewtu|nadeko|lrclib|audius|jamendo|youtube|googlevideo|access control|CORS|Failed to load|NetworkError|Load failed|ERR_FAILED|net::/i;
const launch = (engine) => ({ chromium, firefox, webkit }[engine] || chromium);

let failed = 0;
for (const engine of ENGINES) {
  console.log(`\n=== ${engine} ===`);
  const browser = await launch(engine).launch();
  try {
    /* -------- a morning listener at 7am: lo-fi leads, and it PLAYS -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(seed, 'morning');
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-grid .mood-card', { timeout: 45000 });
      await page.waitForTimeout(700);

      await check('all 16 categories render, owned ones first', async () => {
        const tiles = await page.$$eval('.mood-grid .mood-card', (els) => els.map((e) => ({
          id: e.dataset.genre, depth: Number(e.dataset.depth), now: e.dataset.now,
          sub: e.querySelector('.mood-sub')?.textContent || '',
        })));
        assert(tiles.length === 16, `expected 16 tiles, got ${tiles.length}`);
        const firstUnowned = tiles.findIndex((t) => t.depth === 0);
        const lastOwned = tiles.reduce((a, t, i) => (t.depth > 0 ? i : a), -1);
        assert(firstUnowned > lastOwned, 'an unowned category outranked an owned one');
        return `${tiles.length} tiles, owned ${tiles.filter((t) => t.depth > 0).length}`;
      });

      await check('the tile for THIS hour leads and carries the "now" badge', async () => {
        const first = await page.$eval('.mood-grid .mood-card', (e) => ({
          id: e.dataset.genre, now: e.dataset.now, sub: e.querySelector('.mood-sub')?.textContent || '',
        }));
        assert(first.id === 'lofi', `expected lo-fi first at 7am for a lo-fi morning listener, got ${first.id}`);
        assert(first.now === '1', 'the leading tile is not marked "now"');
        assert(/of yours/.test(first.sub), `sub-line says nothing about ownership: "${first.sub}"`);
        return `${first.id} · "${first.sub}"`;
      });

      await check('each owned tile says when the listener actually plays it', async () => {
        const subs = await page.$$eval('.mood-grid .mood-card', (els) => els
          .filter((e) => Number(e.dataset.depth) > 0)
          .map((e) => `${e.dataset.genre}:${e.querySelector('.mood-sub')?.textContent || ''}`));
        assert(subs.some((s) => /peaks 7am/.test(s)), `no tile shows the 7am peak: ${subs.join(' | ')}`);
        assert(subs.some((s) => /peaks 7pm|peaks 8pm/.test(s)), `no tile shows the evening jazz peak: ${subs.join(' | ')}`);
        const unowned = await page.$$eval('.mood-grid .mood-card', (els) => els
          .filter((e) => Number(e.dataset.depth) === 0)
          .map((e) => e.querySelector('.mood-sub')?.textContent || ''));
        assert(unowned.length > 0 && unowned.every((s) => /New to you/.test(s)), 'unowned tiles must say "New to you"');
        return subs.join(' · ');
      });

      await check('the grid says WHY it is ordered this way', async () => {
        const sub = await page.$eval('.mood-grid-wrap .row-sub', (e) => e.textContent);
        assert(/ordered for your/i.test(sub), `no explanation line: "${sub}"`);
        return sub.trim();
      });

      await check('clicking a tile plays a QUEUE of your own tracks, instantly', async () => {
        await page.locator('.mood-grid .mood-card').first().click();
        let ids = [];
        for (let i = 0; i < 24; i++) {
          await page.waitForTimeout(250);
          ids = await page.evaluate(() => (JSON.parse(localStorage.getItem('vinyl:queue') || '{}').ids || []));
          if (ids.length >= 3) break;
        }
        assert(ids.length >= 3, `a tile queued ${ids.length} track(s) — that is the old search-box behaviour`);
        // The contract: the queue OPENS with your own tracks (the top-up may
        // legitimately append similar ones behind while we poll).
        assert(ids.slice(0, 3).every((id) => id.startsWith('yt:l')), `the queue did not open with your own lo-fi: ${ids.slice(0, 4).join(',')}`);
        return `${ids.length} tracks, opens with your own`;
      });

      await check('no page errors', async () => {
        assert(errors.length === 0, errors.slice(0, 2).join(' | '));
      });
      await ctx.close();
    }

    /* -------- the same page, a night listener at 11pm: electronic leads -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(seed, 'night');
      const page = await ctx.newPage();
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-grid .mood-card', { timeout: 45000 });
      await page.waitForTimeout(700);

      await check('same page, different routine + clock → different order', async () => {
        const first = await page.$eval('.mood-grid .mood-card', (e) => e.dataset.genre);
        assert(first === 'electronic', `expected electronic first at 11pm for a techno-night listener, got ${first}`);
        return `first tile: ${first}`;
      });
      await ctx.close();
    }

    /* -------- empty library: curated order, honest labels, no dead ends -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(emptySeed);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-grid .mood-card', { timeout: 45000 });
      await page.waitForTimeout(500);

      await check('empty library: curated order, everything says "New to you"', async () => {
        const tiles = await page.$$eval('.mood-grid .mood-card', (els) => els.map((e) => ({
          id: e.dataset.genre, sub: e.querySelector('.mood-sub')?.textContent || '',
        })));
        assert(tiles.length === 16, `expected 16 tiles, got ${tiles.length}`);
        assert(tiles.every((t) => /New to you/.test(t.sub)), 'an unowned tile pretended to be personal');
        assert(tiles[0].id === 'pop', `curated order broken: first is ${tiles[0].id}`);
        return `first: ${tiles[0].id}, all honest`;
      });

      await check('a tile with no library still leads somewhere (search page)', async () => {
        await page.locator('.mood-grid .mood-card').first().click();
        await page.waitForTimeout(2500);
        const hash = await page.evaluate(() => location.hash);
        const queued = await page.evaluate(() => (JSON.parse(localStorage.getItem('vinyl:queue') || '{}').ids || []).length);
        assert(hash.includes('search') || queued > 0, `tap went nowhere: hash=${hash}, queued=${queued}`);
        return `hash=${hash || '(none)'}, queued=${queued}`;
      });

      await check('no page errors with an empty library', async () => {
        assert(errors.length === 0, errors.slice(0, 2).join(' | '));
      });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

failed = results.filter((r) => r.s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
console.log(failed ? 'MOODGRID_FAIL' : 'MOODGRID_OK');
process.exit(failed ? 1 : 0);
