/* v7: confirm reload re-syncs the WebKit mobile viewport after resize. */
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
    route: location.hash,
  };
}, tag);

console.log(JSON.stringify(await snap('initial')));
for (const s of [{ width: 1280, height: 800 }, { width: 360, height: 803 }, { width: 892, height: 412 }]) {
  await page.setViewportSize(s);
  await page.waitForTimeout(700);
  console.log(JSON.stringify(await snap(`resized-${s.width}`)));
  const synced = await page.evaluate((s) => Math.abs(innerHeight - s.height) <= 2 && Math.abs(innerWidth - s.width) <= 2, s);
  if (!synced) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => console.log('reload-err', String(e).slice(0, 120)));
    await page.waitForSelector('.topbar', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(600);
    console.log(JSON.stringify(await snap(`reloaded-${s.width}`)));
  }
}
await browser.close();
console.log('PROBE_DONE');
