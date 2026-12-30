// Live FLAC proof (FALLBACK path): like flac_live_e2e, but direct GDStudio
// fetches are ABORTED at the network layer (simulating the browser CORS
// block / edge ACAO drop measured live in Dec 2026: 10/10 direct fetches
// blocked while curl got clean 200s). The app must fall back to its public
// CORS relay transport for the GDStudio JSON, then stream real FLAC bytes
// from music.126.net. Payloads are captured live via curl when the gateway
// cooperates, else the captured fallback bodies are replayed.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';

const BASE = 'http://localhost:4175';
const curlJson = (url) => {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = execFileSync('curl', ['-sS', '-m', '25', url], { encoding: 'utf8', maxBuffer: 4 << 20 });
      return JSON.parse(raw);
    } catch (e) {
      lastErr = e;
      execFileSync('sleep', ['4']);
    }
  }
  throw lastErr;
};

// Fallback payloads captured live from GDStudio on 2026-12-29 (the gateway
// intermittently 521s bursty sandbox IPs; the signed 126.net stream URL
// stays valid for hours and the audio bytes always stream for real).
const FALLBACK_SEARCH = [
  { id: '26349642', name: 'Get Lucky', artist: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'], album: 'Random Access Memories' },
  { id: '29558299', name: 'Get Lucky', artist: ['Daft Punk', 'Pharrell Williams', 'Nile Rogers'], album: '20 Jahre Rolling Stone' },
  { id: '420480815', name: 'Get Lucky (Radio Edit)', artist: ['Nile Rodgers', 'Pharrell Williams', 'Daft Punk'], album: 'Sunny Songs' },
  { id: '2684043033', name: 'Get Lucky', artist: ['Poppin’ Seal', 'Goodscandal', 'Deep Mage'], album: 'Get Lucky' },
];
const FALLBACK_URL = { url: 'https://m801.music.126.net/20261229191422/c6073a77c4c515f23ccd3345648f7c7c/jdymusic/obj/wo3DlMOGwrbDjj7DisKw/32071325878/fc2f/947a/f7e9/cb755120c1a49a3855e4743f256f5ae3.flac', br: 1622, size: 74960931 };

let searchBody; let urlBody;
try {
  searchBody = curlJson('https://music-api.gdstudio.xyz/api.php?types=search&source=netease&name=get%20lucky&count=12&pages=1');
  const firstId = searchBody?.[0]?.id;
  if (!firstId) throw new Error('empty search');
  urlBody = curlJson(`https://music-api.gdstudio.xyz/api.php?types=url&source=netease&id=${firstId}&br=999`);
  if (!urlBody?.url) throw new Error('empty url');
  console.log('captured GDStudio payloads live; stream host:', new URL(urlBody.url).host);
} catch (e) {
  searchBody = FALLBACK_SEARCH; urlBody = FALLBACK_URL;
  console.log('GDStudio live capture unavailable (' + String(e.message || e).split('\n')[0] + '); using captured fallback payloads');
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({
  viewport: { width: 1512, height: 982 }, deviceScaleFactor: 2,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
});
await ctx.route(/music-api\.gdstudio\.xyz/, async (route) => { await route.abort('failed'); });
await ctx.route(/api\.allorigins\.win\/raw/, async (route, req) => {
  const u = decodeURIComponent(req.url());
  const body = u.includes('types=url') ? urlBody : searchBody;
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  });
});
const page = await ctx.newPage();
const hits = { gdUrl: 0, gdSearch: 0, cdn126: 0, errors: [] };
const t0 = Date.now();
const short = (u) => u.replace('https://music-api.gdstudio.xyz/api.php?', 'GD?').replace(/https:\/\/m\d+\.music\.126\.net\/\S{0,40}.*/, '126cdn');
page.on('request', (req) => {
  const u = req.url();
  if (u.includes('music-api.gdstudio.xyz') && u.includes('types=url')) hits.gdUrl++;
  if (u.includes('music-api.gdstudio.xyz') && u.includes('types=search')) hits.gdSearch++;
  if (u.includes('music.126.net')) hits.cdn126++;
  if (u.includes('gdstudio') || u.includes('126.net')) console.log(`+${((Date.now()-t0)/1000).toFixed(1)}s REQ ${short(u).slice(0,130)}`);
});
page.on('response', (res) => {
  const u = res.url();
  if (u.includes('gdstudio') || u.includes('126.net') || u.includes('aac.saavncdn.com')) console.log(`+${((Date.now()-t0)/1000).toFixed(1)}s RES ${res.status()} len=${res.headers()['content-length'] || '?'} ${short(u).slice(0,110)}`);
});
page.on('requestfailed', (req) => {
  const u = req.url();
  if (u.includes('gdstudio') || u.includes('126.net')) console.log(`+${((Date.now()-t0)/1000).toFixed(1)}s FAIL ${short(u).slice(0,110)} ${req.failure()?.errorText}`);
});
page.on('console', (m) => {
  if (m.type() === 'error') hits.errors.push(m.text().slice(0, 140));
  if (/VINYLDBG|lossless|flac|stream|resolve/i.test(m.text())) console.log('CONSOLE', m.type(), m.text().slice(0, 600));
});

await page.addInitScript(() => {
  const host = (u) => { try { return new URL(u).host; } catch { return String(u).slice(0, 30); } };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    console.log('VINYLDBG play() src=', host(this.currentSrc || this.src || ''));
    return origPlay.apply(this, args).catch((e) => { console.log('VINYLDBG play() rejected', e?.name, 'src=', host(this.currentSrc || this.src || '')); throw e; });
  };
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'AUDIO') console.log('VINYLDBG audio error src=', host(t.currentSrc || t.src || ''), 'code=', t.error?.code, t.error?.message);
  }, true);
});
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);

const search = page.locator('input[placeholder*="Search" i], input[type="search"], input[placeholder*="song" i]').first();
await search.click();
await search.fill('Daft Punk Get Lucky');
await search.press('Enter');
await page.waitForSelector('.track-row', { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1500);
const rows = page.locator('.track-row');
const n = await rows.count();
let clicked = false;
for (let i = 0; i < n; i++) {
  const t = (await rows.nth(i).innerText().catch(() => '')) || '';
  if (/get lucky/i.test(t)) { await rows.nth(i).click(); clicked = true; console.log('row:', t.replace(/\n/g, ' | ').slice(0, 120)); break; }
}
console.log('clicked result:', clicked, 'rows:', n);

const deadline = Date.now() + 45000;
let state = null;
let lastSig = '';
while (Date.now() < deadline) {
  const snap = await page.evaluate(() => [...document.querySelectorAll('audio')].map((a) => `${(a.currentSrc || a.src || '').replace(/https?:\/\/([^/]+).*/, '$1').slice(0, 44)}|rs${a.readyState}|${a.paused ? 'p' : '▶'}|e${a.error?.code ?? 0}`).join(' ; ')).catch(() => '');
  if (snap && snap !== lastSig) { console.log(`+${((Date.now()-t0)/1000).toFixed(1)}s AUD ${snap}`); lastSig = snap; }
  state = await page.evaluate(() => {
    const audios = [...document.querySelectorAll('audio')].map((a) => ({
      src: (a.currentSrc || a.src || '').slice(0, 90),
      readyState: a.readyState, paused: a.paused, duration: a.duration, err: a.error?.code ?? null,
    }));
    const bar = document.querySelector('.player-bar, [class*="player-bar"]');
    return { audios, barText: (bar?.textContent || '').replace(/\s+/g, ' ').slice(0, 160) };
  }).catch(() => null);
  if (state && state.audios?.some((a) => /music\.126\.net/.test(a.src) && a.readyState >= 2)) break;
  await page.waitForTimeout(1000);
}
console.log('network hits:', JSON.stringify({ gdUrl: hits.gdUrl, gdSearch: hits.gdSearch, cdn126: hits.cdn126, errCount: hits.errors.length }));
console.log('audio state:', JSON.stringify(state));
const ok = !!(state && state.audios?.some((a) => /music\.126\.net/.test(a.src) && a.readyState >= 2) && hits.gdUrl >= 1 && hits.cdn126 >= 1);
console.log(ok ? 'FLAC_FALLBACK_OK' : 'FLAC_FALLBACK_FAIL');
await browser.close();
