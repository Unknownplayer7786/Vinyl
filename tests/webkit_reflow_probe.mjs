/* Diagnostic: why does 'reflow across viewports' fail on WebKit? Runs the
   exact matrix measurement in Chromium and WebKit side by side and dumps the
   geometry so the cause is known rather than guessed. */
import { chromium, webkit } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4175';

async function probe(engine, name) {
  const browser = await engine.launch({ args: engine === chromium ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 803 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/#/history', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const out = await page.evaluate(() => {
    const content = document.querySelector('.content');
    const bar = document.querySelector('.player-bar');
    if (!content || !bar) return { error: 'missing content/bar' };
    const prev = content.style.scrollBehavior;
    content.style.scrollBehavior = 'auto';
    content.scrollTop = content.scrollHeight;
    void content.offsetHeight;
    const maxScrollTop = content.scrollTop;
    const pad = parseFloat(getComputedStyle(content).paddingBottom) || 0;
    const br = bar.getBoundingClientRect();
    const under = [];
    for (const el of content.querySelectorAll('section, .card, .track-row, .section-head, .btn, h1, h2, h3')) {
      const r = el.getBoundingClientRect();
      if (r.height < 4 || r.top > innerHeight) continue;
      if (r.bottom > br.top + 2) under.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}:bottom=${Math.round(r.bottom)} barTop=${Math.round(br.top)}`);
    }
    content.style.scrollBehavior = prev;
    return {
      engineUA: navigator.userAgent.slice(0, 60),
      scrollH: content.scrollHeight,
      clientH: content.clientHeight,
      pad,
      maxScrollTop,
      shortBy: content.scrollHeight - content.clientHeight - maxScrollTop, // equals pad if WebKit excludes padding
      barTop: Math.round(br.top),
      innerH: innerHeight,
      navH: getComputedStyle(document.documentElement).getPropertyValue('--nav-h').trim(),
      playerH: getComputedStyle(document.documentElement).getPropertyValue('--player-h').trim(),
      underCount: under.length,
      under: under.slice(0, 4),
      rowCount: content.querySelectorAll('.track-row').length,
    };
  });
  console.log(`== ${name} ==`);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}

await probe(chromium, 'Chromium');
await probe(webkit, 'WebKit');
console.log('PROBE_DONE');
