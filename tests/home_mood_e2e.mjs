/**
 * Home mood section — end-to-end behaviour.
 *
 * The section under the spinning vinyl REPLACED the time-of-day bar:
 *   1. the bar is gone; the section (title + tiles + playlist cards) sits
 *      directly under the hero;
 *   2. tiles are clean — no progress lines, no depth/peak footers; playlist
 *      cards carry no sub-line extras;
 *   3. clicking a tile plays a playlist MADE FOR THE LISTENER for that mood at
 *      this time of day: the queue opens with their own tracks, ranked by the
 *      hour they actually play them;
 *   4. the tiles evolve with taste + time: a night routine leads with a
 *      different mood than a morning routine, on the same clock;
 *   5. an empty library still gets honest clock tiles — no dead ends.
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

/** Seeded listener with an unambiguous routine (lo-fi mornings, techno nights). */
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
  set('settings', {});
  set('playlists', [{ id: 'pl:mine', name: 'Morning lo-fi', trackIds: ['yt:l0', 'yt:l1', 'yt:l2', 'yt:l3'], createdAt: Date.now(), updatedAt: Date.now() }]);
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
  localStorage.setItem('vinyl:settings', JSON.stringify({}));
};

const IGNORE = /saavn|jiosaavn|lossless|piped|invidious|yewtu|nadeko|lrclib|audius|jamendo|youtube|googlevideo|access control|CORS|Failed to load|NetworkError|Load failed|ERR_FAILED|net::/i;
const launch = (engine) => ({ chromium, firefox, webkit }[engine] || chromium);

let morningLead = null;
let failed = 0;
for (const engine of ENGINES) {
  console.log(`\n=== ${engine} ===`);
  const browser = await launch(engine).launch();
  try {
    /* -------- morning listener -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(seed, 'morning');
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-tile', { timeout: 45000 });
      await page.waitForTimeout(900);

      await check('the bar is gone; the mood section sits under the hero', async () => {
        const m = await page.evaluate(() => {
          const bar = document.querySelector('.todbar');
          const hero = document.querySelector('.hero');
          const title = [...document.querySelectorAll('.section-title')].find((h) => /Moods for your/.test(h.textContent));
          const section = title?.closest('section');
          const firstTile = section?.querySelector('.mood-tile');
          const box = (el) => el?.getBoundingClientRect();
          return {
            barGone: !bar,
            hasTitle: !!title,
            sectionBelowHero: !!(section && hero && box(section).top >= box(hero).bottom - 2),
            tilesInSection: section ? section.querySelectorAll('.mood-tile').length : 0,
          };
        });
        assert(m.barGone, 'the time-of-day bar is still rendered');
        assert(m.hasTitle, 'no "Moods for your …" section title');
        assert(m.sectionBelowHero, 'the mood section is not directly below the hero');
        assert(m.tilesInSection >= 4, `expected ≥4 tiles, got ${m.tilesInSection}`);
        return `${m.tilesInSection} tiles, bar removed`;
      });

      await check('tiles are clean — no progress lines or foot extras', async () => {
        const m = await page.evaluate(() => {
          const home = document.querySelector('.home');
          return {
            mini: home.querySelectorAll('.mood-tile-mini').length,
            foot: home.querySelectorAll('.mood-tile-foot').length,
            hourBadges: home.querySelectorAll('.mood-tile-hour').length,
          };
        });
        assert(m.mini === 0, `${m.mini} progress lines on Home tiles`);
        assert(m.foot === 0, `${m.foot} footers on Home tiles`);
        assert(m.hourBadges === 0, `${m.hourBadges} peak-hour badges on Home tiles`);
        return 'tiles: name + why only';
      });

      await check('playlist cards carry no sub-line extras', async () => {
        const m = await page.evaluate(() => {
          const title = [...document.querySelectorAll('.section-title')].find((h) => /Moods for your/.test(h.textContent));
          const section = title?.closest('section');
          return {
            cards: section ? section.querySelectorAll('.suggestion-grid .card').length : 0,
            subs: section ? section.querySelectorAll('.suggestion-grid .card-sub').length : 0,
          };
        });
        assert(m.cards >= 1, `expected playlist/mix cards, got ${m.cards}`);
        assert(m.subs === 0, `${m.subs} card sub-lines in the mood section`);
        return `${m.cards} cards, no extras`;
      });

      await check('a tile plays a playlist made for the listener, at this hour', async () => {
        await page.locator('.mood-tile').first().click();
        let ids = [];
        for (let i = 0; i < 24; i++) {
          await page.waitForTimeout(250);
          ids = await page.evaluate(() => (JSON.parse(localStorage.getItem('vinyl:queue') || '{}').ids || []));
          if (ids.length >= 3) break;
        }
        assert(ids.length >= 3, `the tile queued ${ids.length} track(s)`);
        // Made for THEM: the queue opens with the listener's own morning lo-fi,
        // not generic search results.
        assert(ids.slice(0, 3).every((id) => id.startsWith('yt:l')), `queue did not open with the listener's own tracks: ${ids.slice(0, 4).join(',')}`);
        return `${ids.length} tracks, opens with their own`;
      });

      await check('the section keeps a user playlist in the row', async () => {
        const names = await page.$$eval('.home .suggestion-grid .card-title', (els) => els.map((e) => e.textContent));
        assert(names.includes('Morning lo-fi'), `seeded playlist missing from the row: ${names.join(', ')}`);
        return 'their playlist leads the row';
      });

      await check('no page errors', async () => {
        assert(errors.length === 0, errors.slice(0, 2).join(' | '));
      });
      morningLead = await page.$eval('.mood-tile', (e) => e.dataset.mood);
      await ctx.close();
    }

    /* -------- night listener: the tiles evolve with the routine -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(seed, 'night');
      const page = await ctx.newPage();
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-tile', { timeout: 45000 });
      await page.waitForTimeout(900);

      await check('same clock, different routine → different lead mood', async () => {
        const lead = await page.$eval('.mood-tile', (e) => e.dataset.mood);
        assert(lead, 'lead tile has no mood key');
        assert(lead !== morningLead, `both routines lead with ${lead}`);
        return `lead: ${morningLead} (7am) vs ${lead} (11pm)`;
      });
      await ctx.close();
    }

    /* -------- empty library: honest clock tiles, no dead ends -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(emptySeed);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
      await page.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-tile', { timeout: 45000 });
      await page.waitForTimeout(700);

      await check('empty library: honest clock tiles still render', async () => {
        const m = await page.evaluate(() => {
          const title = [...document.querySelectorAll('.section-title')].find((h) => /Moods for your/.test(h.textContent));
          const section = title?.closest('section');
          return {
            tiles: section ? section.querySelectorAll('.mood-tile').length : 0,
            head: section?.querySelector('.row-sub')?.textContent || '',
            barGone: !document.querySelector('.todbar'),
          };
        });
        assert(m.barGone, 'the time-of-day bar came back');
        assert(m.tiles >= 4, `expected ≥4 clock tiles, got ${m.tiles}`);
        assert(/clock|sharpen|play a few/i.test(m.head), `head pretends to be learned: "${m.head}"`);
        return `${m.tiles} clock tiles · "${m.head.slice(0, 50)}…"`;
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
console.log(failed ? 'HOMEMOOD_FAIL' : 'HOMEMOOD_OK');
process.exit(failed ? 1 : 0);
