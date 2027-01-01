// iOS/touch glass parity — WebKit (Safari engine) with an iPhone profile.
// Guards the regression where touch devices force-flattened cards to opaque
// var(--surface) and killed every glass layer (user report: "glass UI not
// showing on iOS"). Asserts pseudo-glass: opaque base + sheen + hairline.
import { webkit, devices } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';
let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { const d = await fn(); console.log(`  ✓ ${name}${d ? ' — ' + d : ''}`); pass++; }
  catch (e) { console.log(`  ✗ ${name} — ${e.message}`); fail++; }
};

const b = await webkit.launch();
const ctx = await b.newContext({ ...devices['iPhone 13'] });
const pg = await ctx.newPage();
const pageErrors = [];
pg.on('pageerror', (e) => pageErrors.push(String(e)));

await pg.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
await pg.waitForTimeout(3500);

await check('platform/cap detected as ios/touch', async () => {
  const d = await pg.evaluate(() => ({
    platform: document.documentElement.dataset.platform,
    cap: document.documentElement.dataset.cap,
    blur: document.documentElement.dataset.blur,
  }));
  if (d.platform !== 'ios' || d.cap !== 'touch') throw new Error(JSON.stringify(d));
  return `${d.platform}/${d.cap}/blur=${d.blur}`;
});

await check('cards keep hairline stroke over opaque base on touch', async () => {
  const d = await pg.evaluate(() => {
    const c = document.querySelector('.card');
    if (!c) throw new Error('no .card');
    const cs = getComputedStyle(c);
    return {
      img: cs.backgroundImage, col: cs.backgroundColor,
      radius: cs.borderRadius, shadow: cs.boxShadow,
    };
  });
  const layers = d.img.split('linear-gradient').length - 1;
  if (layers < 1) throw new Error(`no stroke gradient layer: ${d.img.slice(0, 120)}`);
  if (!/^rgb\(/.test(d.col)) throw new Error(`base not opaque: ${d.col}`);
  // --r-lg token (16px) since the radius-token normalisation; the glass
  // layer rule at global.css:1050 sets .card to var(--r-lg).
  if (d.radius !== '16px') throw new Error(`radius ${d.radius}`);
  return `${layers} gradients, base ${d.col}, radius ${d.radius}`;
});

await check('card hairline ring + specular present', async () => {
  const d = await pg.evaluate(() => getComputedStyle(document.querySelector('.card')).boxShadow);
  if (!/inset/.test(d)) throw new Error(`no inset ring: ${d.slice(0, 100)}`);
  return 'inset specular/ring ok';
});

await check('hero is a flat opaque surface on touch (no sheen, no ghosting)', async () => {
  // Hero is opt-in since the Spotify-style compact-home change
  // (showHomeVinyl default false). Enable it, real-reload so the store
  // rehydrates (hash-only nav does not), then assert; reset afterwards.
  const setHero = async (on) => {
    await pg.evaluate((v) => {
      const k = 'vinyl:settings';
      const st = JSON.parse(localStorage.getItem(k) || '{}');
      st.showHomeVinyl = v;
      localStorage.setItem(k, JSON.stringify(st));
    }, on);
    await pg.reload({ waitUntil: 'domcontentloaded' });
    await pg.waitForTimeout(2500);
  };
  await setHero(true);
  const d = await pg.evaluate(() => {
    const h = document.querySelector('.hero');
    if (!h) throw new Error('no .hero');
    const cs = getComputedStyle(h);
    return { img: cs.backgroundImage, col: cs.backgroundColor };
  });
  if (/gradient/.test(d.img)) throw new Error(`hero should be flat, got gradient: ${d.img.slice(0, 80)}`);
  if (d.col !== 'rgb(38, 36, 33)') throw new Error(`hero base not opaque surface2: ${d.col}`);
  await setHero(false);
  return 'flat opaque surface2 (hero opt-in path)';
});

await check('player bar glass depth on iOS (sheen over opaque)', async () => {
  const d = await pg.evaluate(() => {
    const p = document.querySelector('.player-bar');
    if (!p) throw new Error('no .player-bar');
    const cs = getComputedStyle(p);
    return { img: cs.backgroundImage, col: cs.backgroundColor, backdrop: cs.backdropFilter || cs.webkitBackdropFilter || 'none' };
  });
  if (!/gradient/.test(d.img)) throw new Error(`bar flat: ${d.img.slice(0, 80)}`);
  if (/blur/.test(d.backdrop)) throw new Error('backdrop blur should be off on iOS (WKWebView)');
  return 'sheen + opaque, no backdrop blur';
});

await check('cover hairline on card art', async () => {
  const d = await pg.evaluate(() => {
    const a = document.querySelector('.card-art');
    if (!a) throw new Error('no .card-art');
    return getComputedStyle(a).boxShadow;
  });
  if (!/rgba\(255, 255, 255, 0\.14\)/.test(d)) throw new Error(d.slice(0, 110));
  return '1dp white @ .14';
});

await check('no page errors', async () => {
  // Same environmental exemption as ios_safari_e2e: provider probes rejected
  // by CORS surface as unhandled rejections in WebKit but are not defects.
  const ours = pageErrors.filter((t) => !/Fetch API cannot load|access control checks|Failed to load resource/.test(t));
  if (ours.length) throw new Error(ours[0].slice(0, 120));
  return `${pageErrors.length} upstream noise, 0 app errors`;
});

await pg.screenshot({ path: 'tests/_ios_glass_after.png' });
await b.close();
console.log(`\nIOS_GLASS: ${pass} passed, ${fail} failed`);
if (fail) { console.log('IOS_GLASS_FAILED'); process.exit(1); }
console.log('IOS_GLASS_OK');
