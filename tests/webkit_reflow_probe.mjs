/* Diagnostic: reproduce the WebKit 'reflow' failure and identify the exact
   scroll-geometry cause (padding in scrollHeight or not). */
import { chromium, webkit } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';

const IDS = ['matrixaa001', 'matrixaa002', 'matrixaa003', 'matrixaa004', 'matrixaa005'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Matrix Track ${i + 1}`, artist: `Matrix Artist ${i + 1}`, album: `Matrix Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
  channelId: `UCmatrix${i}`, playlistId: `PLmatrix${i}`,
}));

async function probe(engine, name) {
  const browser = await engine.launch({ args: engine === chromium ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 803 } });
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
    set('liked', [tracks[0].id]);
    set('history', tracks.map((t, i) => ({ trackId: t.id, at: Date.now() - i * 60000, seconds: 120, duration: t.duration, completed: 0.6, skipped: false })));
    set('queue', { ids: [], index: 0 });
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.goto(BASE + '/#/history', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  const state = await page.evaluate(() => {
    const content = document.querySelector('.content');
    const bar = document.querySelector('.player-bar');
    const prev = content.style.scrollBehavior;
    content.style.scrollBehavior = 'auto';
    content.scrollTop = content.scrollHeight;
    void content.offsetHeight;
    const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0;
    const br = bar.getBoundingClientRect();
    const under = [];
    for (const el of content.querySelectorAll('section, .card, .track-row, .section-head, .btn, h1, h2, h3')) {
      const r = el.getBoundingClientRect();
      if (r.height < 4 || r.top > innerHeight) continue;
      if (r.bottom > br.top + 2) under.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} bottom=${Math.round(r.bottom)}`);
    }
    const before = { scrollH: content.scrollHeight, clientH: content.clientHeight, maxTop: content.scrollTop };
    // Discriminator: a 650px block. If padding counts, scrollH grows by 650+pad
    // (vs the empty-ish baseline); if WebKit excludes it, growth is just 650.
    const probe = document.createElement('div');
    probe.style.height = '650px';
    probe.setAttribute('data-probe', '1');
    content.appendChild(probe);
    void content.offsetHeight;
    const withProbe = content.scrollHeight;
    probe.remove();
    content.style.scrollBehavior = prev;
    return {
      rows: content.querySelectorAll('.track-row').length,
      pad, barTop: Math.round(br.top), innerH: innerHeight,
      scrollH: before.scrollH, clientH: before.clientH, maxTop: before.maxTop,
      shortBy: before.scrollH - before.clientH - before.maxTop,
      underCount: under.length, under: under.slice(0, 5),
      scrollHWith650: withProbe,
      baselineGrowth: withProbe - before.scrollH,
      verdict: withProbe - before.scrollH >= 650 + pad - 1 ? 'PADDING_COUNTS' : 'PADDING_EXCLUDED',
    };
  });
  console.log(`== ${name} ==`);
  console.log(JSON.stringify(state, null, 1));
  await browser.close();
}

await probe(chromium, 'Chromium');
await probe(webkit, 'WebKit');
console.log('PROBE_DONE');
