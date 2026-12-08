import { chromium, devices } from 'playwright';
const b = await chromium.launch();
for (const [name, dev] of [['iPhone 13', devices['iPhone 13']], ['Pixel 7', devices['Pixel 7']], ['iPhone SE', devices['iPhone SE']], ['Galaxy S9', devices['Galaxy S9+']], ['desktop', { viewport:{width:1440,height:900} }]]) {
  const ctx = await b.newContext(dev);
  const p = await ctx.newPage();
  await p.goto('http://localhost:4173/#/', { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(2500);
  await p.locator('.hero-actions .btn').first().click();
  await p.waitForTimeout(2500);
  const r = await p.evaluate(()=>{
    const bar = document.querySelector('.player-bar').getBoundingClientRect();
    const mob = document.querySelector('.pb-mobile-controls .pb-mobile-play');
    const play = (mob && mob.getBoundingClientRect().width > 0) ? mob : document.querySelector('.pb-center .play-btn');
    const pb = play.getBoundingClientRect();
    return { barCenter: bar.left + bar.width/2, playCenter: pb.left + pb.width/2, width: bar.width, perf: document.documentElement.dataset.perf, cap: document.documentElement.dataset.cap };
  });
  console.log(name, 'off by', (r.playCenter - r.barCenter).toFixed(1), 'px', JSON.stringify(r));
  await ctx.close();
}
await b.close();
