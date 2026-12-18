/* v6: does a reload after setViewportSize re-sync WebKit's mobile viewport? */
import { webkit, devices } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4175';

const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
await ctx.route('**/*', (r) => {
  const u = r.request().url();
  if (u.startsWith(BASE) || u.startsWith('blob:') || u.startsWith('data:')) return r.continue();
  return r.abort();
});
const page = await ctx.newPage();
await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.topbar', { timeout: 30000 });

const snap = (tag) => page.evaluate((tag) => {
  const bar = document.querySelector('.player-bar');
  const br = bar ? bar.getBoundingClientRect() : null;
  return {
    tag,
    inner: `${innerWidth}x${innerHeight}`,
    doc: `${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`,
    vv: window.visualViewport ? `${Math.round(window.visualViewport.width)}x${Math.round(window.visualViewport.height)}@${window.visualViewport.scale.toFixed(3)}` : 'none',
    barTop: br ? Math.round(br.top) : null,
  };
}, tag);

console.log(JSON.stringify(await snap('initial')));
await page.setViewportSize({ width: 360, height: 803 });
await page.waitForTimeout(700);
console.log(JSON.stringify(await snap('after-resize')));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.topbar', { timeout: 30000 });
await page.waitForTimeout(500);
console.log(JSON.stringify(await snap('after-reload')));
await page.setViewportSize({ width: 892, height: 412 });
await page.waitForTimeout(700);
console.log(JSON.stringify(await snap('resize2')));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.topbar', { timeout: 30000 });
await page.waitForTimeout(500);
console.log(JSON.stringify(await snap('resize2-reload')));
await browser.close();
console.log('PROBE_DONE');
