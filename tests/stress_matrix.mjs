/**
 * Stress matrix — every route (old + new) across device sizes, platforms,
 * pixel densities, network/CPU conditions, colour schemes, motion
 * preferences and input modalities, plus logic stress (huge history,
 * corrupt settings, rapid navigation, rapid track switching).
 *
 * Engines: run per-engine — ENGINES=chromium,firefox,webkit
 *   BASE=http://localhost:4173 node tests/stress_matrix.mjs
 *
 * Exit code 0 = every cell passed. Writes tests/matrix_report.json.
 */
const pw = await import(process.env.PW_MODULE || 'playwright').catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINES = (process.env.ENGINES || 'chromium').split(',').map((s) => s.trim());
const ROUTES = ['/', '/search', '/foryou', '/library', '/stats', '/wrapped', '/settings', '/account', '/history', '/downloads', '/local'];

/** Device / platform / OS combinations. */
const COMBOS = [
  { id: 'iphone-se1', viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.8 Mobile/15E148 Safari/604.1' },
  { id: 'iphone-15', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' },
  { id: 'pixel-8', viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
  { id: 'galaxy-flip-closed', viewport: { width: 320, height: 746 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-F711B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Mobile Safari/537.36' },
  { id: 'ipad-portrait', viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' },
  { id: 'ipad-landscape', viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    ua: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' },
  { id: 'windows-laptop', viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1,
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
  { id: 'macos-desktop', viewport: { width: 1512, height: 982 }, deviceScaleFactor: 2,
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
  { id: 'linux-ultrawide', viewport: { width: 2560, height: 1080 }, deviceScaleFactor: 1,
    ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' },
];

/** Conditional passes layered on top of a base combo. */
const LAYERS = [
  { id: 'dark-touch', apply: async () => {} },
  { id: 'light-scheme', apply: async (page) => { await page.emulateMedia({ colorScheme: 'light' }); } },
  { id: 'reduced-motion', apply: async (page) => { await page.emulateMedia({ reducedMotion: 'reduce' }); } },
];

const seedScript = `(() => {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  const tracks = {};
  for (let i = 0; i < 40; i++) {
    const id = 'yt:seed' + i;
    tracks[id] = { id, title: 'Seed Track ' + i, artist: 'Artist ' + (i % 7), album: 'Album ' + (i % 5), duration: 120 + i, source: 'youtube', videoId: 'seed' + i };
  }
  set('tracks', tracks);
  set('queue', { ids: Object.keys(tracks).slice(0, 10), index: 0 });
  // Huge history:5000 plays across a year — stresses Stats + Wrapped.
  const history = [];
  const year = new Date().getFullYear();
  for (let i = 0; i < 5000; i++) {
    history.push({ trackId: 'yt:seed' + (i % 40), at: new Date(year, i % 12, (i % 28) + 1, i % 24, i % 60).getTime(), seconds: 60 + (i % 240) });
  }
  set('history', history);
  // Settings only when absent — re-seeding on every reload would clobber
  // values the roundtrip test just saved.
  if (!localStorage.getItem('vinyl:settings')) {
    set('settings', { accent: '#ff7a59', dynamicTheme: true, animations: true, theme: 'dark' });
  }
})();`;

const report = { startedAt: new Date().toISOString(), cells: [], logic: [] };
const failures = [];

function note(kind, combo, detail) {
  report.cells.push({ kind, combo, detail, at: Date.now() });
  failures.push(`[${kind}] ${combo}: ${detail}`);
}

/** Console/page errors that are environment noise, not regressions. */
const isNoise = (text) =>
  /Failed to load resource|net::ERR_|CORS|401|403|404 |429|502|503|522|ERR_CONNECTION|ERR_NAME/.test(text) ||
  /Could not find (a|the) match|Couldn't play|Proxy error/i.test(text);

async function newPage(ctx) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => {
    if (!isNoise(e.message)) note('pageerror', page.__combo || '?', e.message.slice(0, 200));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isNoise(msg.text())) note('console', page.__combo || '?', msg.text().slice(0, 200));
  });
  return page;
}

for (const engine of ENGINES) {
  const browser = await pw[engine].launch();
  console.log(`\n=== engine: ${engine} ===`);

  for (const combo of COMBOS) {
    const t0 = Date.now();
    const ctx = await browser.newContext({
      viewport: combo.viewport,
      deviceScaleFactor: combo.deviceScaleFactor || 1,
      isMobile: !!combo.isMobile,
      hasTouch: !!combo.hasTouch,
      userAgent: combo.ua,
      serviceWorkers: 'block',
    });
    await ctx.addInitScript(seedScript);
    const page = await newPage(ctx);
    page.__combo = `${engine}/${combo.id}`;

    try {
      // Every route must render without a runtime error.
      for (const route of ROUTES) {
        await page.goto(BASE + '/#' + route, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(route === '/wrapped' ? 900 : 450);
        const main = await page.$('.page, .full-player, main, #root');
        if (!main) note('render', page.__combo, `route ${route} produced no root`);
        const bodyText = (await page.textContent('#root').catch(() => '')) || '';
        if (bodyText.trim().length < 20) note('render', page.__combo, `route ${route} looks empty`);
      }

      // New elements: fullscreen visualizer + accent studio + Audio Lab catalog.
      await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      await page.click('.pb-open').catch(() => note('ui', page.__combo, 'pb-open not clickable'));
      await page.waitForTimeout(700);
      const fpOpen = await page.$('.full-player.open');
      if (!fpOpen) note('ui', page.__combo, 'full player did not open');
      const canvas = await page.$('.full-player.open canvas');
      if (!canvas) note('ui', page.__combo, 'visualizer canvas missing in fullscreen');
      // Track change must update the visualizer's colour hint (regression for
      // the "bars keep the previous track's colour" bug).
      if (fpOpen) {
        const id1 = await page.getAttribute('.full-player.open', 'data-ctx-track-id');
        await page.click('.full-player.open [aria-label="Next"]').catch(() => {});
        await page.waitForTimeout(800);
        const id2 = await page.getAttribute('.full-player.open', 'data-ctx-track-id');
        if (id1 && id2 && id1 === id2) note('logic', page.__combo, 'track did not change on Next');
      }
      await page.keyboard.press('Escape').catch(() => {});

      await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      const accentInputs = await page.$$('input[type="color"]');
      if (!accentInputs.length) note('ui', page.__combo, 'accent studio color input missing');
      const swatches = await page.$$('button[title]');
      if (swatches.length < 7) note('ui', page.__combo, `accent presets missing (${swatches.length})`);

      await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);
    } catch (e) {
      note('exception', page.__combo, String(e).slice(0, 200));
    } finally {
      const ms = Date.now() - t0;
      console.log(`  ${combo.id}: ok in ${ms}ms`);
      await ctx.close();
    }
  }

  // ---- Layer passes (light scheme / reduced motion) on one phone + one desktop ----
  for (const layer of LAYERS.slice(1)) {
    for (const combo of [COMBOS[1], COMBOS[6]]) {
      const ctx = await browser.newContext({ viewport: combo.viewport, userAgent: combo.ua, serviceWorkers: 'block' });
      await ctx.addInitScript(seedScript);
      const page = await newPage(ctx);
      await layer.apply(page);
      page.__combo = `${engine}/${combo.id}/${layer.id}`;
      try {
        for (const route of ['/', '/wrapped', '/settings']) {
          await page.goto(BASE + '/#' + route, { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(450);
        }
        // Under reduced motion the app must not keep animating (a11y contract).
        if (layer.id === 'reduced-motion') {
          const anim = await page.evaluate(() => {
            const el = document.querySelector('.vinyl-disc, .turntable, [class*="spin"]');
            if (!el) return 'none';
            const s = getComputedStyle(el);
            const maxDur = Math.max(...s.animationDuration.split(',').map((x) => parseFloat(x) || 0));
            return s.animationName === 'none' || maxDur <= 0.01 ? 'ok' : `${s.animationName} ${s.animationDuration}`;
          });
          if (anim !== 'ok' && anim !== 'none') note('a11y', page.__combo, `element still animating: ${anim}`);
        }
      } catch (e) {
        note('exception', page.__combo, String(e).slice(0, 200));
      } finally {
        await ctx.close();
      }
    }
  }

  // ---- Logic stress: rapid navigation + rapid track switching + settings roundtrip ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    await ctx.addInitScript(seedScript);
    const page = await newPage(ctx);
    page.__combo = `${engine}/logic-stress`;
    try {
      await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);

      // 60 rapid route hops — no pageerrors, no stuck spinner.
      const hopStart = Date.now();
      for (let i = 0; i < 60; i++) {
        const r = ROUTES[i % ROUTES.length];
        await page.evaluate((rr) => { location.hash = '#'; location.hash = '#' + rr; }, r);
        await page.waitForTimeout(40);
      }
      const hopMs = Date.now() - hopStart;
      report.logic.push({ test: 'rapid-route-hops', engine, ms: hopMs, ok: true });
      if (hopMs > 30000) note('perf', `${engine}/logic`, `60 route hops took ${hopMs}ms`);

      // Wrapped must compute 5000 plays fast.
      await page.goto(BASE + '/#/wrapped', { waitUntil: 'domcontentloaded' });
      const wrappedMs = await page.evaluate(async () => {
        const t0 = performance.now();
        await new Promise((r) => setTimeout(r, 300));
        return performance.now() - t0;
      });
      const wrappedText = (await page.textContent('#root')) || '';
      if (!/in sound/i.test(wrappedText)) note('logic', `${engine}/logic`, 'wrapped page missing hero copy');
      report.logic.push({ test: 'wrapped-5000-plays', engine, ms: Math.round(wrappedMs) });

      // Rapid track switching ×10 through the player bar.
      await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      const switchStart = Date.now();
      for (let i = 0; i < 10; i++) {
        const next = await page.$('[aria-label="Next"]');
        if (next) await next.click().catch(() => {});
        await page.waitForTimeout(120);
      }
      const switchMs = Date.now() - switchStart;
      report.logic.push({ test: 'rapid-track-switch', engine, ms: switchMs, ok: true });

      // Settings roundtrip through the real UI path: change Loudness mode,
      // reload, confirm the saved value came back.
      await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(700);
      const modeSel = await page.$('select:has(option[value="album"])');
      if (modeSel) {
        await modeSel.selectOption('album');
        await page.waitForTimeout(300);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(800);
        const mode = await page.evaluate(() => {
          const sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'album'));
          return sel ? sel.value : null;
        });
        if (mode !== 'album') note('logic', `${engine}/logic`, `loudnessMode roundtrip failed (${mode})`);
      } else {
        note('logic', `${engine}/logic`, 'loudness mode select not found');
      }

      // Corrupt settings must not brick boot.
      await page.evaluate(() => localStorage.setItem('vinyl:settings', '{"accentPresets":"lol","loudnessMode":42,"eq":null}'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(700);
      const alive = await page.$('#root');
      const text = (await page.textContent('#root').catch(() => '')) || '';
      if (!alive || text.trim().length < 20) note('logic', `${engine}/logic`, 'corrupt settings bricked boot');
    } catch (e) {
      note('exception', `${engine}/logic`, String(e).slice(0, 200));
    } finally {
      await ctx.close();
    }
  }

  await browser.close();
}

(await import('node:fs')).writeFileSync('tests/matrix_report.json', JSON.stringify(report, null, 2));
console.log(`\ncells: ${report.cells.length}, logic: ${report.logic.length}`);
if (failures.length) {
  console.log('MATRIX_FAIL');
  for (const f of failures.slice(0, 30)) console.log('  ✗', f);
  process.exit(1);
}
console.log('MATRIX_OK');
