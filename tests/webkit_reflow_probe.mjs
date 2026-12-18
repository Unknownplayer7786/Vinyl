/* Diagnostic v4: iPhone13 device profile (the profile that fails) with rich
   player-bar geometry — is the bar itself at top=-55, and why? */
import { chromium, webkit, devices } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';
const PROFILES = {
  iphone13: { ...devices['iPhone 13'] },
  plain: { viewport: { width: 360, height: 803 } },
};

const IDS = ['matrixaa001', 'matrixaa002', 'matrixaa003', 'matrixaa004', 'matrixaa005'];
const TRACKS = IDS.map((id, i) => ({
  id: `yt:${id}`, title: `Matrix Track ${i + 1}`, artist: `Matrix Artist ${i + 1}`, album: `Matrix Album ${i + 1}`,
  duration: 200 + i, thumbnail: '', source: 'youtube', videoId: id, addedAt: Date.now() - i * 1000,
  channelId: `UCmatrix${i}`, playlistId: `PLmatrix${i}`,
}));

async function probe(engine, engName, profName, prof) {
  const browser = await engine.launch({ args: engine === chromium ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
  const ctx = await browser.newContext({ ...prof, serviceWorkers: 'block' });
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
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: true, swipeToSong: false, perfMode: 'auto',
      lyricsEnabled: true, lrclibEnabled: true,
    });
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });
  await page.goto(BASE + '/#/history', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);

  const sizes = [{ width: 1280, height: 800 }, { width: 360, height: 803 }];
  const out = {};
  for (const s of sizes) {
    await page.setViewportSize(s);
    await page.waitForTimeout(900);
    out[`${s.width}x${s.height}`] = await page.evaluate(() => {
      const content = document.querySelector('.content');
      const bar = document.querySelector('.player-bar');
      const prev = content.style.scrollBehavior;
      content.style.scrollBehavior = 'auto';
      content.scrollTop = content.scrollHeight;
      void content.offsetHeight;
      content.style.scrollBehavior = prev;
      const br = bar.getBoundingClientRect();
      const cs = getComputedStyle(bar);
      let under = 0;
      for (const el of content.querySelectorAll('section, .card, .track-row, .section-head, .btn, h1, h2, h3')) {
        const r = el.getBoundingClientRect();
        if (r.height < 4 || r.top > innerHeight) continue;
        if (r.bottom > br.top + 2) under += 1;
      }
      // Walk ancestors for anything that could re-anchor `position: fixed`.
      const chain = [];
      let n = bar.parentElement;
      while (n && n !== document.body) {
        const c = getComputedStyle(n);
        if (c.transform !== 'none' || c.translate !== 'none' || c.filter !== 'none' || c.perspective !== 'none' || c.willChange !== 'auto' || c.contain.includes('paint') || c.contain.includes('layout')) {
          chain.push(`${n.tagName.toLowerCase()}.${String(n.className).split(' ')[0]} t=${c.transform} tr=${c.translate} wc=${c.willChange} cont=${c.contain}`);
        }
        n = n.parentElement;
      }
      return {
        under,
        barTop: Math.round(br.top), barBottom: Math.round(br.bottom), barH: Math.round(br.height),
        position: cs.position, bottom: cs.bottom, top: cs.top, transform: cs.transform, translate: cs.translate,
        innerH: innerHeight, docH: document.documentElement.clientHeight,
        navH: getComputedStyle(document.documentElement).getPropertyValue('--nav-h'),
        island: getComputedStyle(document.documentElement).getPropertyValue('--island-inset'),
        safeBottom: cs.getPropertyValue('--x') || '',
        platform: document.documentElement.dataset.platform, cap: document.documentElement.dataset.cap,
        ancestorChain: chain,
        navRect: (() => { const nv = document.querySelector('.mobile-nav'); return nv ? Math.round(nv.getBoundingClientRect().top) : null; })(),
      };
    });
  }
  console.log(`== ${engName} × ${profName} ==`);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}

for (const [pn, prof] of Object.entries(PROFILES)) await probe(webkit, 'WebKit', pn, prof);
await probe(chromium, 'Chromium', 'iphone13', PROFILES.iphone13);
console.log('PROBE_DONE');
