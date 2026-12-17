/** Task-30 visual: Settings → Appearance (Adaptive accents toggle + Adaptive button). */
const pw = await import(process.env.PW_MODULE || 'playwright');
const { chromium } = pw;
const BASE = process.env.BASE || 'http://localhost:4175';

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
const section = page.locator('.settings-section', { hasText: 'Appearance' }).first();
await section.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await section.screenshot({ path: '/home/user/shots/new_settings_adaptive.png' });
console.log('SHOT_OK');
await browser.close();
