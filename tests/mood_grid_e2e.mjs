/**
 * Moods & genres grid — end-to-end behaviour.
 *
 * The grid lives on For You (moved there in the home redesign) and must be the
 * personal, time-aware twin of the time-of-day bar:
 *   1. a hero mix + mood tiles render, built for THIS hour from the listener's
 *      own history (morning routine → a different lead mood than a night one);
 *   2. owned depth shows up: the hero plays a QUEUE of the listener's own
 *      tracks, and tiles carry their usual peak hour;
 *   3. an empty library degrades to four honest clock picks that lead to search
 *      — no dead ends, no pretending to be personal;
 *   4. no page errors in any state.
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

let morningHeroMood = null;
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
      await page.goto(`${BASE}/#/foryou`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-hero', { timeout: 45000 });
      await page.waitForTimeout(700);

      await check('hero + tiles + head line render on For You', async () => {
        const m = await page.evaluate(() => ({
          head: document.querySelector('.moods-head-text')?.textContent?.trim() || '',
          hero: !!document.querySelector('.mood-hero'),
          tiles: document.querySelectorAll('.mood-row .mood-tile').length,
          inForYou: !!document.querySelector('.moods') && location.hash.includes('foryou'),
        }));
        assert(m.inForYou, 'grid is not on the For You page');
        assert(m.hero, 'no hero mix');
        assert(m.tiles >= 3, `expected at least 3 tiles, got ${m.tiles}`);
        assert(m.head.length > 10, `head line missing: "${m.head}"`);
        return `${m.tiles} tiles · "${m.head.slice(0, 60)}…"`;
      });

      await check('the hero is personal and built from owned depth', async () => {
        const h = await page.$eval('.mood-hero', (e) => ({
          mood: e.dataset.mood, depth: Number(e.dataset.depth), source: e.dataset.source,
          label: e.getAttribute('aria-label') || '',
        }));
        assert(/^Play /.test(h.label), `hero is not a play control: "${h.label}"`);
        assert(h.depth > 0, `hero has no owned depth (depth=${h.depth})`);
        assert(h.mood, 'hero has no mood key');
        morningHeroMood = h.mood;
        return `${h.mood} · depth ${h.depth} · source ${h.source}`;
      });

      await check('tiles show when the listener usually plays them', async () => {
        const peaks = await page.$$eval('.mood-tile-hour', (els) => els.map((e) => e.textContent));
        assert(peaks.length > 0, 'no tile carries a peak-hour badge');
        return `peak badges: ${peaks.slice(0, 4).join(', ')}`;
      });

      await check('clicking the hero plays a QUEUE of your own tracks, instantly', async () => {
        await page.locator('.mood-hero').click();
        let ids = [];
        for (let i = 0; i < 24; i++) {
          await page.waitForTimeout(250);
          ids = await page.evaluate(() => (JSON.parse(localStorage.getItem('vinyl:queue') || '{}').ids || []));
          if (ids.length >= 3) break;
        }
        assert(ids.length >= 3, `the hero queued ${ids.length} track(s)`);
        // The contract: the queue OPENS with your own tracks (a top-up may
        // legitimately append similar ones behind while we poll).
        assert(ids.slice(0, 3).every((id) => id.startsWith('yt:l')), `queue did not open with your own lo-fi: ${ids.slice(0, 4).join(',')}`);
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
      await page.goto(`${BASE}/#/foryou`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-hero', { timeout: 45000 });
      await page.waitForTimeout(700);

      await check('same page, different routine + clock → different lead mood', async () => {
        const mood = await page.$eval('.mood-hero', (e) => e.dataset.mood);
        assert(mood, 'night hero has no mood key');
        if (engine === 'chromium') assert(mood !== morningHeroMood, `both routines lead with ${mood}`);
        return `lead mood: ${morningHeroMood} (7am) vs ${mood} (11pm)`;
      });
      await ctx.close();
    }

    /* -------- empty library: honest clock picks, no dead ends -------- */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(emptySeed);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => { const m = String(e); if (!IGNORE.test(m)) errors.push(m); });
      await page.goto(`${BASE}/#/foryou`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.mood-hero', { timeout: 45000 });
      await page.waitForTimeout(500);

      await check('empty library: clock-driven hero, honest head, no fake depth', async () => {
        const m = await page.evaluate(() => ({
          head: document.querySelector('.moods-head-text')?.textContent || '',
          source: document.querySelector('.mood-hero')?.dataset.source,
          depth: Number(document.querySelector('.mood-hero')?.dataset.depth),
          cta: document.querySelector('.mood-cta')?.textContent || '',
          depths: [...document.querySelectorAll('.mood-tile')].map((e) => Number(e.dataset.depth)),
        }));
        assert(m.source === 'clock', `hero pretends to be learned: source=${m.source}`);
        assert(m.depth === 0, `hero claims owned depth with an empty library: ${m.depth}`);
        assert(m.depths.every((d) => d === 0), `tiles fake personal depth: ${m.depths.join(',')}`);
        assert(/play a few tracks/i.test(m.head), `head is not honest about being unlearned: "${m.head}"`);
        assert(/find music/i.test(m.cta), `CTA should offer search, got "${m.cta}"`);
        return `source=clock · "${m.head.slice(0, 56)}…"`;
      });

      await check('a hero with no library still leads somewhere (network queue or search)', async () => {
        await page.locator('.mood-hero').click();
        let st = { hash: '', queued: 0 };
        for (let i = 0; i < 40; i++) {           // bounded: providers can be slow
          await page.waitForTimeout(500);
          st = await page.evaluate(() => ({
            hash: location.hash,
            queued: (JSON.parse(localStorage.getItem('vinyl:queue') || '{}').ids || []).length,
          }));
          if (st.hash.includes('search') || st.queued > 0) break;
        }
        assert(st.hash.includes('search') || st.queued > 0, `tap went nowhere: hash=${st.hash}, queued=${st.queued}`);
        return st.queued > 0 ? `queued ${st.queued} tracks from the network` : `hash=${st.hash}`;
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
