import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

const viewports = [
  { name: 'phone-320', width: 320, height: 568 },
  { name: 'phone-360', width: 360, height: 740 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'laptop-1024', width: 1024, height: 768 },
  { name: 'desktop-1440', width: 1440, height: 900 },
];
const routes = ['/', '/#/foryou', '/#/library', '/#/settings', '/#/account', '/#/stats', '/#/search?q=daft%20punk'];

let failures = 0;
for (const vp of viewports) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 900, isMobile: vp.width < 900 });
  for (const route of routes) {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const overflow = de.scrollWidth - de.clientWidth;
      // find elements wider than viewport
      const wide = [];
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > de.clientWidth + 2 && r.right > de.clientWidth + 2) {
          const cls = (el.className && el.className.toString) ? el.className.toString().slice(0, 40) : el.tagName;
          wide.push(cls);
        }
      });
      return { overflow, wide: wide.slice(0, 5), clientWidth: de.clientWidth };
    });
    const ok = m.overflow <= 1;
    if (!ok) failures++;
    console.log(`${ok ? 'OK ' : 'BAD'} ${vp.name} ${route} overflow=${m.overflow}px${m.wide.length ? ' wide=' + JSON.stringify(m.wide) : ''}`);
  }
  // tap-target audit on phones
  if (vp.width < 900) {
    await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    const small = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('.mobile-nav button, .player-bar .icon-btn, .track-row .icon-btn'));
      return btns.filter((b) => { const r = b.getBoundingClientRect(); return r.height > 0 && r.height < 40; }).length;
    });
    console.log(`TAP ${vp.name} small_targets(<40px)=${small}`);
    if (small > 0) failures++;
  }
  await page.close();
}

// Phone screenshots of key surfaces
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await phone.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' }); await phone.waitForTimeout(1200);
await phone.screenshot({ path: 'docs/screenshot-mobile-home.png' });
await phone.goto(BASE + '/#/foryou', { waitUntil: 'domcontentloaded' }); await phone.waitForTimeout(1200);
await phone.screenshot({ path: 'docs/screenshot-mobile-foryou.png' });
await phone.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' }); await phone.waitForTimeout(800);
await phone.screenshot({ path: 'docs/screenshot-mobile-account.png' });
// open full player on phone
await phone.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' }); await phone.waitForTimeout(800);
await phone.waitForSelector('.card', { timeout: 25000 });
await phone.locator('.card').first().click(); await phone.waitForTimeout(8000);
await phone.locator('.pb-left').first().click(); await phone.waitForTimeout(900);
const fpOverflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
console.log('FULL_PLAYER_PHONE_OVERFLOW', fpOverflow);
await phone.screenshot({ path: 'docs/screenshot-mobile-player.png' });
await phone.close();

await browser.close();
console.log(failures === 0 ? 'RESPONSIVE_OK' : `RESPONSIVE_FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
