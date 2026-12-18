/* v5: isolate the trigger (resize sequence vs profile) and dump viewport
   metrics + html computed style (the missing containing-block link). */
import { webkit, devices } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';
const IDS = ['matrixaa001', 'matrixaa002', 'matrixaa003', 'matrixaa004', 'matrixaa005'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Matrix Track ${i + 1}`, artist: `Matrix Artist ${i + 1}`, album: `Matrix Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
  channelId: `UCmatrix${i}`, playlistId: `PLmatrix${i}`,
}));

async function run(label, sizes) {
  const browser = await webkit.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith(BASE) || u.startsWith('blob:') || u.startsWith('data:')) return r.continue();
    return r.abort();
  });
  const page = await ctx.newPage();
  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.evaluate(({ tracks }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('history', tracks.map((t, i) => ({ trackId: t.id, at: Date.now() - i * 60000, seconds: 120, duration: t.duration, completed: 0.6, skipped: false })));
    set('queue', { ids: [], index: 0 });
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.goto(BASE + '/#/history', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);

  const out = { label, sizes: [] };
  for (const s of sizes) {
    await page.setViewportSize(s);
    await page.waitForTimeout(900);
    out.sizes.push(await page.evaluate(() => {
      const bar = document.querySelector('.player-bar');
      const br = bar.getBoundingClientRect();
      const html = getComputedStyle(document.documentElement);
      const vv = window.visualViewport;
      return {
        set: `${innerWidth}x${innerHeight}`,
        barTop: Math.round(br.top), barBottom: Math.round(br.bottom),
        docClientH: document.documentElement.clientHeight,
        vv: vv ? `${Math.round(vv.width)}x${Math.round(vv.height)}@${Math.round(vv.offsetTop)} scale=${vv.scale.toFixed(3)}` : 'none',
        htmlTf: html.transform, htmlWc: html.willChange, htmlFilter: html.filter, htmlBackdrop: html.backdropFilter, htmlContain: html.contain, htmlPerspective: html.perspective,
        htmlH: html.height, bodyH: getComputedStyle(document.body).height,
        offsetParent: bar.offsetParent ? `${bar.offsetParent.tagName}.${String(bar.offsetParent.className).split(' ')[0]}` : 'null',
        innerH: innerHeight,
      };
    }));
  }
  console.log(`== ${label} ==`);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}

await run('direct-360', [{ width: 360, height: 803 }]);
await run('resized-360', [{ width: 1280, height: 800 }, { width: 360, height: 803 }]);
console.log('PROBE_DONE');
