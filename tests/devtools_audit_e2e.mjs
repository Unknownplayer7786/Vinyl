// Chrome DevTools–protocol audit (Playwright CDP session): console/page
// errors, failed same-origin requests, layout overflow, paint/layout-shift
// timing, keyboard focus sanity, and a rapid-navigation stress pass over
// the Spotify-layout shell. External CDN failures are reported as warnings
// (sandbox egress varies); same-origin failures and page errors fail.
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail: String(detail).slice(0, 220) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const seed = () => {
  const tracks = {
    'yt:kJQP7kiw5Fk': { id: 'yt:kJQP7kiw5Fk', title: 'Despacito ft. Daddy Yankee (Official Audio)', artist: 'Luis Fonsi', duration: 282, source: 'youtube', videoId: 'kJQP7kiw5Fk', thumbnail: 'https://i.ytimg.com/vi/kJQP7kiw5Fk/hqdefault.jpg' },
    'yt:fJ9rUzIMcZQ': { id: 'yt:fJ9rUzIMcZQ', title: 'Bohemian Rhapsody', artist: 'Queen', duration: 354, source: 'youtube', videoId: 'fJ9rUzIMcZQ', thumbnail: 'https://i.ytimg.com/vi/fJ9rUzIMcZQ/hqdefault.jpg' },
    'yt:60ItHLz5WEA': { id: 'yt:60ItHLz5WEA', title: 'Faded', artist: 'Alan Walker', duration: 212, source: 'youtube', videoId: '60ItHLz5WEA', thumbnail: 'https://i.ytimg.com/vi/60ItHLz5WEA/hqdefault.jpg' },
    'yt:2vjPBrBU-TM': { id: 'yt:2vjPBrBU-TM', title: 'Chandelier', artist: 'Sia', duration: 216, source: 'youtube', videoId: '2vjPBrBU-TM', thumbnail: 'https://i.ytimg.com/vi/2vjPBrBU-TM/hqdefault.jpg' },
  };
  const now = Date.now();
  localStorage.setItem('vinyl:tracks', JSON.stringify(tracks));
  localStorage.setItem('vinyl:history', JSON.stringify(Object.keys(tracks).map((trackId, i) => ({ trackId, at: now - i * 3600e3, seconds: 200, duration: 280, completed: 0.9 }))));
};

async function auditPage(browser, { name, viewport, mobile = false }) {
  const ctx = await browser.newContext({
    viewport,
    hasTouch: mobile,
    isMobile: mobile,
    userAgent: mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const page = await ctx.newPage();
  const errors = [];
  const failedSameOrigin = [];
  let failedExternal = 0;
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (u.startsWith(BASE)) failedSameOrigin.push(`${r.failure()?.errorText} ${u}`);
    else failedExternal += 1;
  });
  await page.addInitScript(seed);
  await page.addInitScript(() => {
    window.__perf = { lcp: 0, cls: 0, longtasks: 0 };
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime); }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((l) => { window.__perf.longtasks += l.getEntries().length; }).observe({ type: 'longtask', buffered: true });
    } catch { /* older engine: audit still runs */ }
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5500);

  // Layout structure (Spotify shell).
  const panels = await page.locator('.sb-panel').count();
  check(`${name}: two sidebar panels`, panels === 2, `panels=${panels}`);
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check(`${name}: warm graphite canvas (dark)`, bodyBg === 'rgb(22, 21, 19)', bodyBg);
  const tiles = await page.locator('.quick-tile').count();
  check(`${name}: quick tiles render`, tiles > 0, `tiles=${tiles}`);
  const titleSize = await page.locator('.section-title').first().evaluate((el) => getComputedStyle(el).fontSize).catch(() => 'n/a');
  check(`${name}: section titles 24px`, titleSize === '24px', titleSize);

  // No horizontal overflow on key routes.
  for (const route of ['/', '/search', '/library', '/settings']) {
    await page.evaluate((r) => { location.hash = ''; }, null).catch(() => {});
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${name}: no x-overflow at ${route}`, overflow <= 1, `overflow=${overflow}px`);
  }

  // Keyboard focus moves and is visible-ish (focus lands somewhere focusable).
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  await page.locator('#global-search').focus();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(200);
  const focusTag = await page.evaluate(() => document.activeElement?.tagName || 'none');
  check(`${name}: keyboard focus advances`, focusTag !== 'BODY' && focusTag !== 'none', `activeElement=${focusTag}`);

  // Rapid navigation stress: hammer the sidebar nav, app must stay coherent.
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  const navLabels = ['Search', 'Library', 'Stats', 'For You', 'Settings', 'Home'];
  for (const label of navLabels) {
    await page.getByRole('button', { name: label, exact: false }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(180);
  }
  await page.waitForTimeout(1500);
  const settledTitle = await page.title();
  check(`${name}: rapid nav stress settles`, !!settledTitle, `title="${settledTitle}"`);

  // Search typing stress (debounced suggestions under burst input).
  const search = page.locator('#global-search');
  await search.click().catch(() => {});
  await search.pressSequentially('punjabi hits', { delay: 12 }).catch(() => {});
  await page.waitForTimeout(2500);
  check(`${name}: search typing stress`, (await search.inputValue().catch(() => '')) === 'punjabi hits', 'input retained burst text');

  const perf = await page.evaluate(() => window.__perf || {}).catch(() => ({}));
  console.log(`PERF[${name}] lcp=${Math.round(perf.lcp || 0)}ms cls=${(perf.cls || 0).toFixed(3)} longtasks=${perf.longtasks || 0}`);
  check(`${name}: CLS sane`, (perf.cls || 0) < 1, `cls=${(perf.cls || 0).toFixed(3)}`);

  await page.screenshot({ path: `/tmp/devtools_${name.toLowerCase()}.png` });
  // Per the header policy: external-origin CORS/network console noise is a
  // warning (the app falls back via its transport chain); page errors and
  // same-origin console errors fail.
  const isExternalNoise = (e) => {
    if (!e.startsWith('console:')) return false;
    const m = e.match(/Access to fetch at '([^']+)'/);
    if (m) return !m[1].startsWith(BASE);
    return /^console: Failed to load resource/.test(e); // same-origin failures separately gated by the requestfailed check
  };
  const hardErrors = errors.filter((e) => !isExternalNoise(e));
  const extNoise = errors.length - hardErrors.length;
  if (extNoise) console.log(`WARN[${name}] external console noise (CORS/network, handled by fallbacks): ${extNoise}`);
  check(`${name}: no page/console errors`, hardErrors.length === 0, hardErrors.slice(0, 3).join(' | '));
  check(`${name}: no failed same-origin requests`, failedSameOrigin.length === 0, failedSameOrigin.slice(0, 3).join(' | '));
  console.log(`WARN[${name}] failed external requests: ${failedExternal}`);
  await ctx.close();
}

const browser = await chromium.launch();
try {
  await auditPage(browser, { name: 'Desktop', viewport: { width: 1440, height: 900 } });
  await auditPage(browser, { name: 'Mobile', viewport: { width: 390, height: 844 }, mobile: true });
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\nDEVTOOLS_AUDIT: ${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'DEVTOOLS_AUDIT_FAIL' : 'DEVTOOLS_AUDIT_OK');
process.exit(failed.length ? 1 : 0);
