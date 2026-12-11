import { chromium } from '/tmp/pwlatest/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport:{width:1440,height:900}, serviceWorkers:'block' });
await ctx.addInitScript(()=>{ localStorage.removeItem('vinyl:account'); });
const page = await ctx.newPage();
const errs=[]; page.on('pageerror',e=>errs.push(String(e).slice(0,200)));
const reqs=[]; page.on('request',r=>{ const u=r.url(); if(/search\?q=daft|trending\?region|api\/v1\/trending/.test(u)) reqs.push(u.slice(0,90)); });
await page.goto('http://localhost:4173/#/settings',{waitUntil:'domcontentloaded'});
await page.waitForSelector('.net-health',{timeout:30000});
for (let i=0;i<8;i++){
  await page.waitForTimeout(3000);
  const s = await page.evaluate(()=>{
    const el=document.querySelector('.net-health'); if(!el) return null;
    const btn=el.querySelector('button');
    return {head: el.querySelector('.net-health-head')?.innerText.replace(/\n/g,' | '), btn: btn?.innerText, disabled: btn?.disabled,
      muted: [...el.querySelectorAll('.net-muted')].map(x=>x.innerText).slice(0,2), rows: el.querySelectorAll('.net-mirror').length};
  });
  console.log(i, JSON.stringify(s));
}
console.log('REQS', reqs.length, reqs.slice(0,6));
console.log('ERRS', errs.slice(0,3));
await b.close();
