import { chromium } from '/tmp/pwlatest/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport:{width:1440,height:900}, serviceWorkers:'block' });
const page = await ctx.newPage();
await page.goto('http://localhost:5199/#/settings',{waitUntil:'domcontentloaded'});
await page.waitForSelector('.net-health',{timeout:30000});
const t0=Date.now();
for (let i=0;i<9;i++){
  await page.waitForTimeout(15000);
  console.log(Math.round((Date.now()-t0)/1000)+'s', JSON.stringify(await page.evaluate(()=>{
    const h=window.__vinylMirrorHealth?.(); const el=document.querySelector('.net-health');
    return {lastAt: h.lastAt? Math.round((Date.now()-h.lastAt)/1000)+'s ago':0, running:h.running, label: el.querySelectorAll('.net-muted')[1]?.innerText.slice(0,40), btn: el.querySelector('button')?.innerText};
  })));
}
await b.close();
