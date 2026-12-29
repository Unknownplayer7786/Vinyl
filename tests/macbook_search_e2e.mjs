/**
 * MacBook search-glitch regression suite.
 *
 * Reproduces the reported failure — "after searching a song on my MacBook the
 * buttons glitch and don't work, even the sidebar" — in a MacBook-profile
 * browser (macOS UA, 1512×982 @2x, hardwareConcurrency/deviceMemory forced to
 * a real MacBook's 10-core/16GB so the app runs its true `high` tier instead
 * of this container's 2-core `lite`):
 *   · search → results render
 *   · click a result with a REAL mouse click → playback starts
 *   · hover a result card at its very top edge — the old hover lift moved the
 *     card out from under the cursor and flickered in a hover on/off loop
 *   · sidebar navigation still works after search+play
 *   · full player opens, closes, and leaves no invisible sheet/scrim behind:
 *     --sheet-p settles to 0 and elementFromPoint over the sidebar returns
 *     the nav button (the WebKit @property-stall failure mode)
 *
 * Run both Mac browsers:
 *   BASE=http://localhost:4175 node tests/macbook_search_e2e.mjs                (Mac Chrome)
 *   SAFARI_UA=1 BASE=http://localhost:4175 node tests/macbook_search_e2e.mjs   (Mac Safari UA)
 */
import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4175';
const UA = process.env.SAFARI_UA
  ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
  : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000100010008060000001f15c4890000000a49444154789c63f8ffff3f000005fe02fea72d24040000000049454e44ae426082','hex');
function makeWav(sec=3, sr=22050){ const n=sr*sec, buf=Buffer.alloc(44+n*2); buf.write('RIFF',0); buf.writeUInt32LE(36+n*2,4); buf.write('WAVE',8); buf.write('fmt ',12); buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20); buf.writeUInt16LE(1,22); buf.writeUInt32LE(sr,24); buf.writeUInt32LE(sr*2,28); buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34); buf.write('data',36); buf.writeUInt32LE(n*2,40); for(let i=0;i<n;i++) buf.writeInt16LE(Math.sin(2*Math.PI*220*i/sr)*12000,44+i*2); return buf; }
const WAV = makeWav();
function fulfillRange(route){ const range=route.request().headers()['range']; const m=range&&/bytes=(\d+)-(\d*)/.exec(range); if(m){const s=+m[1],e=m[2]?+m[2]:WAV.length-1,c=WAV.subarray(s,e+1); return route.fulfill({status:206,headers:{'Content-Type':'audio/wav','Content-Range':`bytes ${s}-${e}/${WAV.length}`,'Accept-Ranges':'bytes','Content-Length':String(c.length),'Access-Control-Allow-Origin':'*'},body:c});} return route.fulfill({status:200,headers:{'Content-Type':'audio/wav','Content-Length':String(WAV.length),'Access-Control-Allow-Origin':'*'},body:WAV}); }

const browser = await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
const ctx = await browser.newContext({userAgent:UA, viewport:{width:1512,height:982}, deviceScaleFactor:2});
await ctx.addInitScript(()=>{
  try{ sessionStorage.setItem('vinyl:boot-calibrated','1'); localStorage.setItem('vinyl:boot-calibrated','1'); }catch{}
  try{ Object.defineProperty(navigator,'hardwareConcurrency',{value:10}); }catch{}
  try{ Object.defineProperty(navigator,'deviceMemory',{value:16}); }catch{}
  try{ localStorage.setItem('vinyl:settings', JSON.stringify({perfMode:'high', blur:true, animations:true, dynamicTheme:true})); }catch{}
});
const page = await ctx.newPage();
const fails=[]; const ok=(n,c,d='')=>{ console.log(`${c?'PASS':'FAIL'} ${n}${d?' — '+d:''}`); if(!c) fails.push(n); };
await page.route(/piped|invidious|saavn|jiosaavn|bitchord|audius|jamendo|charts/i, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({items:[],relatedStreams:[],audioStreams:[],tracks:[],data:{results:[]}})}));
await page.route(/archive\.org/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({response:{docs:[]}})}));
await page.route(/api\.github\.com/, r => r.fulfill({status:404,contentType:'application/json',body:'{}'}));
await page.route(/lrclib|sponsor|musicbrainz|listenbrainz|audioscrobbler/i, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:'{"error":"No lyrics found"}'}));
await page.route(/\/api\/search\/songs/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({success:true,data:{results:[]}})}));
await page.route(/\/api\/search\/(albums|artists|playlists)/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({success:true,data:{results:[]}})}));
await page.route(/\/suggestions\?/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify(['blinding lights'])}));
await page.route(/\/search\?/, r => {
  const u=new URL(r.request().url()); const type=u.searchParams.get('filter')||'';
  const items = Array.from({length:12},(_,i)=>({url:`/watch?v=macvid${String(i).padStart(4,'0')}x`,type:'stream',title:`Blinding Lights ${i+1}`,uploaderName:'The Weeknd',duration:200+i,thumbnail:'https://img.mock/cover1.png'}));
  const body = /album|playlist/.test(type) ? {items: items.map((it,i)=>({...it,type:type.includes('album')?'album':'playlist',url:`/watch?v=macvid${String(i).padStart(4,'0')}x`}))} : {items};
  return r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify(body)});
});
await page.route(/\/streams\//, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({title:'Blinding Lights',thumbnail:'https://img.mock/cover1.png',duration:200,relatedStreams:[],audioStreams:[{url:'https://audio.mock/stream.wav',format:'M4A',mimeType:'audio/wav',bitrate:128000,quality:'128kbps'}]})}));
await page.route(/img\.mock/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/png',body:PNG}));
await page.route(/audio\.mock/, fulfillRange);
await page.route(/i\.ytimg\.com/, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>'}));
await page.route(/\/api\/v1\/videos\//, r => r.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify({adaptiveFormats:[]})}));

await page.goto(BASE+'/#/', {waitUntil:'domcontentloaded'});
await page.waitForTimeout(2000);

// search albums tab (cards) + songs
await page.locator('#global-search').click();
await page.keyboard.type('blinding lights', {delay:30});
await page.keyboard.press('Enter');
await page.waitForSelector('.track-row', {timeout:15000});
await page.waitForTimeout(500);
ok('search results render', (await page.locator('.track-row').count())>0);

// play first row with REAL click
await page.locator('.track-row').first().click({timeout:6000});
await page.waitForTimeout(1500);
const title = (await page.locator('.pb-title').first().textContent().catch(()=>'')).trim();
ok('searched song plays (player bar title)', /Blinding/.test(title), title);

// hover transform check: park over Play-all .btn top edge and a card if present
await page.locator('.tab', {hasText:'Albums'}).click().catch(()=>{});
await page.waitForTimeout(1200);
const cardCount = await page.locator('.card').count();
console.log('album cards:', cardCount);
if (cardCount) {
  const box = await page.locator('.card').first().boundingBox();
  await page.mouse.move(box.x+box.width/2, box.y+2); // 2px from top edge: old lift zone
  await page.waitForTimeout(300);
  const st = await page.evaluate(async () => {
    const el=document.querySelector('.card'); const seen=new Set(); let hov=0,n=0;
    const t0=performance.now();
    return await new Promise(res=>{ const tick=()=>{ const r=el.getBoundingClientRect(); seen.add([r.left,r.top].map(v=>Math.round(v)).join(',')); if(el.matches(':hover')) hov++; n++; if(performance.now()-t0<900) requestAnimationFrame(tick); else res({distinct:seen.size, hoverFrames:hov, frames:n, transform:getComputedStyle(el).transform}); }; requestAnimationFrame(tick); });
  });
  ok('card hover stable at top edge (no flicker loop)', st.distinct===1 && st.hoverFrames===st.frames, JSON.stringify(st));
}
const btnHover = await page.evaluate(async () => {
  const b=document.querySelector('.page-header .btn'); if(!b) return null;
  return getComputedStyle(b).transform;
});
console.log('Play-all .btn transform (rest):', btnHover);

// sidebar click after search+play (real mouse)
await page.locator('.sidebar-nav .nav-item:nth-child(5)').click({timeout:6000});
await page.waitForTimeout(600);
ok('sidebar Library works after search+play', (await page.evaluate(()=>location.hash)).includes('/library'), await page.evaluate(()=>location.hash));

// open full player, close it, then sidebar must be alive + sheet-p settled to 0
await page.evaluate(()=>{ location.hash='/search?q=blinding%20lights'; });
await page.waitForSelector('.track-row', {timeout:15000});
await page.waitForTimeout(500);
await page.locator('.pb-open').click({timeout:6000}).catch(async()=>{ await page.locator('.pb-left').click({timeout:6000}); });
await page.waitForTimeout(900);
const openState = await page.evaluate(()=>({p:getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim(), open:document.documentElement.dataset.fullPlayer, hit:(()=>{const el=document.elementFromPoint(innerWidth/2,60); return el?el.className:'none';})()}));
ok('full player opens (sheet-p=1)', openState.p==='1' && openState.open==='true', JSON.stringify(openState));
await page.locator('.full-player [aria-label="Close"]').click({timeout:6000});
await page.waitForTimeout(1800); // past both repair passes
const closedState = await page.evaluate(()=>{
  const nav=document.querySelector('.nav-item'); const r=nav.getBoundingClientRect();
  const hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
  return {p:getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim(), open:document.documentElement.dataset.fullPlayer, navHit:hit?hit.className:'none'};
});
ok('full player closes cleanly (sheet-p=0, sidebar hit-testable)', closedState.p==='0' && closedState.open==='false' && /nav-item/.test(closedState.navHit), JSON.stringify(closedState));
await page.locator('.sidebar-nav .nav-item:nth-child(5)').click({timeout:6000});
await page.waitForTimeout(500);
ok('sidebar click works after sheet close', (await page.evaluate(()=>location.hash)).includes('/library'));

await page.screenshot({path:`shots/macbook-verify-${process.env.SAFARI_UA?'safari':'chrome'}.png`}).catch(()=>{});
await browser.close();
console.log(fails.length ? `MACBOOK_VERIFY_FAIL (${fails.length})` : 'MACBOOK_VERIFY_OK');
process.exit(fails.length?1:0);
