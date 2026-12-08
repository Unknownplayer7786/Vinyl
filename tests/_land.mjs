import { chromium, devices } from 'playwright';
const b = await chromium.launch();
const cases = [
  ['land-iphone', { viewport:{width:844,height:390}, isMobile:true, hasTouch:true, deviceScaleFactor:2, userAgent: devices['iPhone 13'].userAgent }],
  ['small-android', { viewport:{width:360,height:640}, isMobile:true, hasTouch:true, deviceScaleFactor:2, userAgent: devices['Pixel 7'].userAgent }],
  ['tablet-768', { viewport:{width:768,height:1024} }],
  ['desktop-1024', { viewport:{width:1024,height:700} }],
];
for (const [name, opts] of cases) {
  const ctx = await b.newContext(opts); const p = await ctx.newPage();
  await p.goto('http://localhost:4173/#/', { waitUntil:'domcontentloaded' });
  await p.waitForTimeout(3000);
  const r = await p.evaluate(()=>{
    const de=document.documentElement;
    const over = Array.from(document.querySelectorAll('body *')).filter(el=>{
      const b=el.getBoundingClientRect();
      return b.width>0 && (b.right > innerWidth+1.5 || b.left < -1.5) && getComputedStyle(el).position!=='fixed';
    }).slice(0,6).map(el=>el.className||el.tagName);
    const bar=document.querySelector('.player-bar')?.getBoundingClientRect();
    const nav=document.querySelector('.mobile-nav')?.getBoundingClientRect();
    return { docW: de.scrollWidth, vw: innerWidth, over, bar: bar?{y:Math.round(bar.y),h:Math.round(bar.height),w:Math.round(bar.width)}:null, nav: nav?{y:Math.round(nav.y),h:Math.round(nav.height)}:null };
  });
  console.log(name, JSON.stringify(r));
  await p.screenshot({ path: `/home/user/uploads/vp-${name}.png` });
  await ctx.close();
}
await b.close();
