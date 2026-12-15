/**
 * Real service-worker install / offline / relaunch / deep-link lifecycle.
 *
 * The platform matrix runs with `serviceWorkers: 'block'` by design (audit
 * N-03) — it is a UI matrix, not a PWA test. This suite is the opposite: the
 * worker is enabled and the network is actually cut with context.setOffline,
 * so what passes here is what a user gets on a plane or in a tunnel.
 *
 * Covers the release-gate items:
 *   [ ] service worker first-install
 *   [ ] offline start after install
 *   [ ] relaunch offline (fresh page, same context)
 *   [ ] deep link offline — including a route never visited online
 *   [ ] per-build cache naming (update readiness: one shell cache, not N)
 *
 * Usage: BASE=... ENGINES=chromium,firefox node tests/pwa_offline_e2e.mjs
 */
const pw = await import(process.env.PW_MODULE || 'playwright')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const ENGINES = (process.env.ENGINES || 'chromium').split(',').map((s) => s.trim());

const results = [];
const ok = (n, i = '') => { results.push({ n, s: 'PASS' }); console.log(`  ✓ ${n}${i ? ` — ${i}` : ''}`); };
const bad = (n, i = '') => { results.push({ n, s: 'FAIL' }); console.log(`  ✗ ${n} — ${i}`); };

let failed = 0;
for (const engine of ENGINES) {
  console.log(`\n=== ${engine} ===`);
  const browser = await pw[engine].launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));
  try {
    // 1. First install: load online, wait for the worker to activate AND the
    //    per-build precache to hold the shell (audit V-12: the manifest list
    //    is injected at build time — this asserts the built output, not the
    //    public/sw.js template).
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('.topbar', { timeout: 45000 });
    const install = await page.waitForFunction(async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        if (!reg.active) return false;
        const keys = await caches.keys();
        const shells = keys.filter((k) => k.startsWith('vinyl-shell'));
        if (shells.length !== 1) return false;
        const c = await caches.open(shells[0]);
        const entries = await c.keys();
        return entries.length >= 20;
      } catch { return false; }
    }, null, { timeout: 45000 }).then(() => true).catch(() => false);
    if (!install) throw new Error('service worker did not activate with a populated precache');
    const cacheName = await page.evaluate(async () => {
      const keys = await caches.keys();
      return keys.find((k) => k.startsWith('vinyl-shell')) || '';
    });
    ok(`${engine}: SW installs and precaches the built manifest`, cacheName);

    // 2. Cut the network. A reload must serve the shell from the cache
    //    (navigations are network-FIRST with cache fallback — offline is the
    //    fallback path this proves).
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('.topbar', { timeout: 20000 });
    ok(`${engine}: offline reload renders the app shell`);

    // 3. Deep link to a route never visited in this session, offline. Its
    //    lazy chunk can only come from the precache.
    await page.goto(BASE + '/#/stats', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const statsRendered = await page.waitForFunction(
      () => (document.querySelector('main')?.innerText || '').trim().length > 20,
      null, { timeout: 20000 },
    ).then(() => true).catch(() => false);
    if (!statsRendered) throw new Error('offline deep link to /stats rendered nothing');
    ok(`${engine}: offline deep link to an unvisited route renders`);

    // 4. Relaunch offline: a brand-new page in the same context, straight to
    //    another cold route — the browser session restart scenario.
    const page2 = await ctx.newPage();
    page2.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));
    await page2.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const libRendered = await page2.waitForFunction(
      () => (document.querySelector('main')?.innerText || '').trim().length > 20,
      null, { timeout: 20000 },
    ).then(() => true).catch(() => false);
    if (!libRendered) throw new Error('offline relaunch to /library rendered nothing');
    ok(`${engine}: offline relaunch (fresh page) renders a cold route`);

    // 5. Still offline: only ONE shell cache exists — activate() cleaned any
    //    previous build's cache, which is what makes SW updates safe.
    const shells = await page2.evaluate(() => caches.keys().then((ks) => ks.filter((k) => k.startsWith('vinyl-shell'))));
    if (shells.length !== 1) throw new Error(`expected exactly one shell cache, got: ${shells.join(', ')}`);
    ok(`${engine}: exactly one per-build shell cache (old builds cleaned)`, shells[0]);

    // 6. Back online — the network-first path resumes without a reload loop.
    await ctx.setOffline(false);
    await page2.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
    await page2.waitForSelector('.topbar', { timeout: 20000 });
    ok(`${engine}: returning online keeps the app working`);

    // Uncaught exceptions during the whole offline session are app bugs:
    // provider fetches failing offline must be handled, not thrown at the user.
    if (pageErrors.length) {
      bad(`${engine}: no uncaught errors during the offline session`, pageErrors.slice(0, 3).join(' | '));
    } else {
      ok(`${engine}: no uncaught errors during the offline session`);
    }
  } catch (e) {
    bad(`${engine} run`, String(e?.message || e).slice(0, 300));
  } finally {
    await ctx.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

failed = results.filter((r) => r.s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) { console.log('PWA_OFFLINE_FAIL'); process.exit(1); }
console.log('PWA_OFFLINE_OK');
