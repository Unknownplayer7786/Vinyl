import { chromium } from 'playwright';
const b = await chromium.launch();
const BASE = process.env.BASE || 'http://localhost:4175';
const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
await pg.addInitScript(() => {
  const t = (id, title, artist) => ({ id, title, artist, album: 'Album', duration: 200, thumbnail: '', source: 'test', streamUrl: '' });
  localStorage.setItem('vinyl:tracks', JSON.stringify({ t1: t('t1','Golden Hour','Nova'), t2: t('t2','Drift','Kite'), t3: t('t3','Ember','Aeris') }));
  localStorage.setItem('vinyl:queue', JSON.stringify({ ids: ['t1','t2','t3'], index: 0 }));
  localStorage.setItem('vinyl:liked', JSON.stringify(['t1']));
  localStorage.setItem('vinyl:history', JSON.stringify([{ trackId:'t1', at: Date.now()-3600e3, seconds: 180 }]));
  localStorage.setItem('vinyl:stats', JSON.stringify({ t1: { trackId:'t1', count: 6, seconds: 900, lastPlayed: Date.now()-864e5, skips: 0 } }));
});

// Home
await pg.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('.mood-tile', { timeout: 15000 });
await pg.waitForTimeout(1500);
await pg.screenshot({ path: '/home/user/shots/home_top.png' });
console.log('HOME sections:', JSON.stringify(await pg.evaluate(() => [...document.querySelectorAll('.section-title')].map(s=>s.textContent))));

// For You
await pg.goto(`${BASE}/#/foryou`, { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('.page-title', { timeout: 15000 });
await pg.waitForTimeout(1500);
await pg.screenshot({ path: '/home/user/shots/foryou_sections.png' });

// Full player: play first row, open via pb-open
await pg.goto(`${BASE}/#/`, { waitUntil: 'domcontentloaded' });
await pg.waitForTimeout(1200);
await pg.locator('.track-row').first().click().catch(()=>{});
await pg.waitForTimeout(700);
await pg.click('.pb-open');
await pg.waitForSelector('.full-player.open', { timeout: 8000 });
await pg.waitForTimeout(600);
await pg.waitForTimeout(1500);
await pg.screenshot({ path: '/home/user/shots/fullplayer_visualizer.png' });
const viz = await pg.evaluate(() => {
  const left = document.querySelector('.fp-left');
  if (!left) return null;
  const kids = [...left.children].map(c => ({ cls: c.className, border: getComputedStyle(c).border, outline: getComputedStyle(c).outlineStyle, ring: getComputedStyle(c).boxShadow.slice(0,50) }));
  return kids;
});
console.log('FP-LEFT children:', JSON.stringify(viz, null, 1));

// ⋯ menu
await pg.click('.fp-header [aria-label="More"]');
await pg.waitForTimeout(900);
const menu = await pg.evaluate(() => {
  const m = document.querySelector('.ctx-menu, [role="menu"]');
  if (!m) return null;
  const r = m.getBoundingClientRect();
  return { x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width), vw: innerWidth, inView: r.right <= innerWidth + 1 && r.left >= -1, items: [...m.querySelectorAll('button,[role=menuitem]')].length };
});
console.log('DOTS MENU:', JSON.stringify(menu));
await pg.screenshot({ path: '/home/user/shots/dots_menu.png' });
await b.close();
