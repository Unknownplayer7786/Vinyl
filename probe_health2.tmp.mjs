import { chromium } from '/tmp/pwlatest/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport:{width:1440,height:900}, serviceWorkers:'block' });
const page = await ctx.newPage();
page.on('console', m=>{ if(/mirror|probe/i.test(m.text())) console.log('CONSOLE', m.text().slice(0,160)); });
await page.goto('http://localhost:5199/#/settings',{waitUntil:'domcontentloaded'});
await page.waitForSelector('.net-health',{timeout:30000});
for (let i=0;i<6;i++){
  await page.waitForTimeout(4000);
  console.log(i, JSON.stringify(await page.evaluate(()=>{ const h=window.__vinylMirrorHealth?.(); return h? {lastAt:h.lastAt, running:h.running, n:h.entries.length, age: h.lastAt? Date.now()-h.lastAt:null}:null; })));
}
await b.close();
