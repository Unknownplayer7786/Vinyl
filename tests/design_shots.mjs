import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173';
const b = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });

const d = await b.newPage({ viewport: { width: 1440, height: 900 } });
await d.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await d.waitForSelector('.card', { timeout: 30000 }); await d.waitForTimeout(2500);
await d.screenshot({ path: 'docs/design-desktop-home.png' });

await d.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' }); await d.waitForTimeout(1500);
await d.screenshot({ path: 'docs/design-desktop-settings.png' });

await d.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' }); await d.waitForSelector('.card', { timeout: 30000 });
await d.locator('.card').first().click(); await d.waitForTimeout(8000);
await d.locator('.pb-left').click();
await d.waitForSelector('.full-player.open', { timeout: 10000 }); await d.waitForTimeout(1400);
await d.screenshot({ path: 'docs/design-desktop-player.png' });
await d.keyboard.press('Escape'); await d.waitForTimeout(800);

// light theme
await d.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' }); await d.waitForTimeout(1200);
await d.locator('.setting-row', { hasText: 'Theme' }).locator('select').selectOption('light');
await d.waitForTimeout(800);
await d.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' }); await d.waitForTimeout(2500);
await d.screenshot({ path: 'docs/design-light-home.png' });

const p = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await p.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('.card', { timeout: 30000 }); await p.waitForTimeout(2500);
await p.screenshot({ path: 'docs/design-mobile-home.png' });
await p.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(1500);
await p.screenshot({ path: 'docs/design-mobile-settings.png' });
await p.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('.card', { timeout: 30000 });
await p.locator('.card').first().click(); await p.waitForTimeout(8000);
await p.locator('.pb-left').click();
await p.waitForSelector('.full-player.open', { timeout: 10000 }); await p.waitForTimeout(1400);
await p.screenshot({ path: 'docs/design-mobile-player.png' });

await b.close();
console.log('DESIGN_SHOTS_OK');
