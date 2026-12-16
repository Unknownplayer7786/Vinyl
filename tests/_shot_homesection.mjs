import { chromium } from 'playwright';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 1500 } });
await ctx.addInitScript(() => {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  localStorage.setItem('vinyl:boot-calibrated', '1');
  const tracks = {};
  const mk = (id, title, artist, album) => { tracks[id] = { id, title, artist, album, duration: 200, source: 'youtube', videoId: id }; };
  for (let i = 0; i < 24; i++) mk('yt:l' + i, `Lo-fi study beats ${i}`, ['Nujabes', 'Jinsang', 'Chillhop Collective'][i % 3], 'Lo-fi Beats');
  for (let i = 0; i < 24; i++) mk('yt:t' + i, `Techno house ${i}`, ['Disclosure', 'Fred Again', 'Flume'][i % 3], 'Electronic Dance');
  for (let i = 0; i < 12; i++) mk('yt:j' + i, `Jazz standard ${i}`, ['Bill Evans', 'Chet Baker'][i % 2], 'Jazz');
  set('tracks', tracks);
  const history = [];
  const now = Date.now();
  for (let d = 0; d < 14; d++) {
    const day = new Date(now - d * 86400e3);
    day.setHours(7, 5 + (d % 40), 0, 0);
    history.push({ trackId: 'yt:l' + (d % 24), at: day.getTime(), seconds: 190 });
    const eve = new Date(day); eve.setHours(19, 30, 0, 0);
    history.push({ trackId: 'yt:j' + (d % 12), at: eve.getTime(), seconds: 175 });
  }
  set('history', history);
  set('liked', Object.keys(tracks).filter((id) => id.startsWith('yt:l')).slice(0, 8));
  set('stats', {});
  set('queue', { ids: [], index: 0 });
  set('settings', { timeOfDayBar: true });
  set('playlists', [{ id: 'pl1', name: 'Deep focus', trackIds: ['yt:l0','yt:l1','yt:l2','yt:l3'], createdAt: Date.now(), updatedAt: Date.now() }]);
});
const page = await ctx.newPage();
await page.goto('http://localhost:4174/#/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.mood-tile', { timeout: 20000 });
await page.waitForTimeout(1800);
await page.screenshot({ path: '/home/user/shots/home_mood_section.png', fullPage: false });
console.log('shot saved');
await b.close();
