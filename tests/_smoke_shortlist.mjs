import { chromium } from 'playwright';
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
const errs = [];
pg.on('pageerror', e => errs.push('pageerror: ' + e.message));

const heads = async () => pg.evaluate(() => [...document.querySelectorAll('h1,h2,h3')].map(h => h.textContent.trim()).slice(0, 14));

// For You (correct route)
await pg.goto('http://localhost:4174/#/foryou', { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('h1', { timeout: 20000 });
await pg.waitForTimeout(1500);
console.log('FORYOU heads:', JSON.stringify(await heads()));

// Library
await pg.goto('http://localhost:4174/#/library', { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('h1', { timeout: 20000 });
await pg.waitForTimeout(1500);
console.log('LIBRARY heads:', JSON.stringify(await heads()));
const smartBtn = pg.getByRole('button', { name: 'New', exact: true });
console.log('smart New visible:', await smartBtn.first().isVisible().catch(() => false));
if (await smartBtn.count()) {
  await smartBtn.first().click();
  await pg.waitForSelector('.modal-scrim .modal', { timeout: 5000 });
  const modalTxt = await pg.evaluate(() => document.querySelector('.modal-scrim .modal')?.innerText.slice(0, 200));
  console.log('EDITOR:', JSON.stringify(modalTxt));
  await pg.click('.modal-scrim .icon-btn');
}

// Wrapped
await pg.goto('http://localhost:4174/#/wrapped', { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('.page-title', { timeout: 20000 });
await pg.waitForTimeout(800);
console.log('WRAPPED:', JSON.stringify(await pg.evaluate(() => ({
  title: document.querySelector('.page-title')?.textContent,
  chips: [...document.querySelectorAll('.chip')].map(c => c.textContent.trim()),
}))));

// Settings (scroll to Personalization)
await pg.goto('http://localhost:4174/#/settings', { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('.page-title', { timeout: 20000 });
await pg.waitForTimeout(800);
console.log('SETTINGS session row:', await pg.evaluate(() => document.body.innerText.includes("Don't count this session")));

// Search operator hint (needs provider; give it time)
await pg.goto('http://localhost:4174/#/search?q=' + encodeURIComponent('artist:"aeris"'), { waitUntil: 'domcontentloaded' });
await pg.waitForSelector('.page-title', { timeout: 20000 });
await pg.waitForTimeout(6000);
console.log('SEARCH:', JSON.stringify(await pg.evaluate(() => ({
  title: document.querySelector('.page-title')?.textContent,
  sub: document.querySelector('.page-sub')?.textContent,
}))));

console.log('ERRORS:', errs.length ? errs : 'none');
await b.close();
