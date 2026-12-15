const pw = await import('playwright');
const b = await pw.chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
await ctx.addInitScript(`(() => {
  const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
  const tracks = { 'yt:a1': { id: 'yt:a1', title: 'Song A', artist: 'Art', duration: 200, source: 'youtube', videoId: 'a1' } };
  set('tracks', tracks);
  set('queue', { ids: ['yt:a1'], index: 0 });
  if (!localStorage.getItem('vinyl:settings')) set('settings', { accent: '#ff7a59', animations: true, theme: 'dark' });
})();`);
const page = await ctx.newPage();
page.on('pageerror', e => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:4174/#/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.click('.pb-open');
await page.waitForTimeout(900);
const more = await page.$('.full-player.open [aria-label="More"]');
console.log('more btn:', !!more);
if (more) {
  await more.click();
  await page.waitForTimeout(500);
  const menu = await page.$('.ctx-menu');
  console.log('menu open after click1:', !!menu);
  if (menu) {
    const box = await menu.boundingBox();
    console.log('menu box:', JSON.stringify(box));
    const items = await page.$$eval('.ctx-menu .ctx-item', els => els.map(e => e.textContent.trim()).slice(0, 6));
    console.log('items:', JSON.stringify(items));
    await page.screenshot({ path: '/home/user/shots/dots_menu.png' });
    // click an item
    const ok = await page.click('.ctx-menu .ctx-item:has-text("Add to queue")').then(() => true).catch(e => { console.log('item click fail', e.message.slice(0,120)); return false; });
    await page.waitForTimeout(400);
    console.log('item clicked:', ok, 'menu gone:', !(await page.$('.ctx-menu')));
    await page.screenshot({ path: '/home/user/shots/dots_after.png' });
  } else {
    await page.screenshot({ path: '/home/user/shots/dots_no_menu.png' });
  }
  // reopen then click elsewhere
  await more.click().catch(()=>{});
  await page.waitForTimeout(300);
  console.log('menu after click2:', !!(await page.$('.ctx-menu')));
}
await b.close();
console.log('DONE');
