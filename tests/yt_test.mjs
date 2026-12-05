import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs=[]; page.on('pageerror',e=>errs.push(String(e)));
await page.goto('http://localhost:4173/#/search?q=rick%20astley%20never%20gonna', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
const rows = await page.locator('.track-row').count();
console.log('ROWS', rows);
if (rows>0) {
  await page.locator('.track-row').first().click();
  await page.waitForTimeout(9000);
  console.log('TITLE', await page.locator('.pb-title').first().textContent());
  console.log('CODEC', await page.locator('.pb-right .badge').first().textContent().catch(()=> 'none'));
  console.log('IFRAMES', await page.evaluate(()=>Array.from(document.querySelectorAll('iframe')).map(f=>({src:(f.src||'').slice(0,90), w:f.width, h:f.height}))));
  console.log('YT_LOADED', await page.evaluate(()=>!!window.YT));
  console.log('ERRS', JSON.stringify(errs.slice(0,5)));
}
await browser.close();
