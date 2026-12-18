/* Diagnostic v3: replicate the matrix reflow cell EXACTLY (seed, settings,
   viewport sequence, measure loop) in Chromium and WebKit side by side. */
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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
    set('playlists', [
      { id: 'playlist:matrix', name: 'Matrix List', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]);
    set('liked', [tracks[0].id]); set('likedAt', { [tracks[0].id]: Date.now() });
    set('history', tracks.map((t, i) => ({ trackId: t.id, at: Date.now() - i * 60000, seconds: 120, duration: t.duration, completed: 0.6, skipped: false })));
    set('stats', { [tracks[0].id]: { trackId: tracks[0].id, count: 4, seconds: 800, lastPlayed: Date.now() - 3600_000, skips: 0 } });
    set('following', [{ id: 'UCmatrix0', name: 'Matrix Artist 1', thumbnail: '', addedAt: Date.now() }]);
    set('queue', { ids: [], index: 0 });
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: true, swipeToSong: false, perfMode: 'auto',
      lyricsEnabled: true, lrclibEnabled: true,
    });
    localStorage.removeItem('vinyl:account');
    localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: TRACKS });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar', { timeout: 30000 });

  // Exact cell sequence: goto /history, then the four sizes with the double measure.
  await page.goto(BASE + '/#/history', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);

  const sizes = [{ width: 1280, height: 800 }, { width: 360, height: 803 }, { width: 892, height: 412 }, { width: 280, height: 653 }];
  const measure = () => page.evaluate(() => {
    const content = document.querySelector('.content');
    const bar = document.querySelector('.player-bar');
    if (!content || !bar) return null;
    const prev = content.style.scrollBehavior;
    content.style.scrollBehavior = 'auto';
    content.scrollTop = content.scrollHeight;
    void content.offsetHeight;
    content.style.scrollBehavior = prev;
    const br = bar.getBoundingClientRect();
    let under = 0;
    const underList = [];
    for (const el of content.querySelectorAll('section, .card, .track-row, .section-head, .btn, h1, h2, h3')) {
      const r = el.getBoundingClientRect();
      if (r.height < 4 || r.top > innerHeight) continue;
      if (r.bottom > br.top + 2) { under += 1; underList.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} bottom=${Math.round(r.bottom)} top=${Math.round(r.top)}`); }
    }
    return {
      under, underList: underList.slice(0, 6),
      scrollH: content.scrollHeight, clientH: content.clientHeight, maxTop: content.scrollTop,
      pad: parseFloat(getComputedStyle(content).paddingBottom) || 0,
      barTop: Math.round(br.top), barH: Math.round(br.height), innerH: innerHeight,
      rows: content.querySelectorAll('.track-row').length,
      contentChildren: content.children.length,
      display: getComputedStyle(bar).display,
      dataCap: document.documentElement.dataset.cap, dataPlatform: document.documentElement.dataset.platform,
    };
  });

  const results = {};
  for (const s of sizes) {
    await page.setViewportSize(s);
    await page.waitForTimeout(700);
    const a = await measure();
    await page.waitForTimeout(250);
    const b = await measure();
    results[`${s.width}x${s.height}`] = { a, b, moving: JSON.stringify(a) !== JSON.stringify(b) };
  }
  console.log(`== ${name} ==`);
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
}

await probe(chromium, 'Chromium');
await probe(webkit, 'WebKit');
console.log('PROBE_DONE');
