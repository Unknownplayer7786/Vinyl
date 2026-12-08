import { chromium, devices } from 'playwright';
const b = await chromium.launch();
const ctx = await b.newContext(devices['iPhone 13']);
const p = await ctx.newPage();
await p.goto('http://localhost:4173/#/', { waitUntil:'domcontentloaded' });
await p.waitForTimeout(2600);
await p.locator('.hero-actions .btn').first().click();
await p.waitForTimeout(3000);
await p.locator('.pb-left').click();
await p.waitForTimeout(2000);
const rot = () => p.evaluate(()=>getComputedStyle(document.querySelector('.fp-vinyl-disc')).transform);
console.log('t1', await rot());
await p.waitForTimeout(900);
console.log('t2', await rot());
console.log(await p.evaluate(()=>{
  const ring = document.querySelector('.fp-play .vinyl-spin');
  const cs = ring ? getComputedStyle(ring) : null;
  return { ring: cs ? { anim: cs.animationName, dur: cs.animationDuration } : 'none (not loading)',
           discSize: document.querySelector('.fp-vinyl-disc').offsetWidth,
           labelAnim: getComputedStyle(document.querySelector('.fp-vinyl-label')).animationName };
}));
await p.screenshot({ path: '/home/user/uploads/v2-fp.png' });
await b.close();
