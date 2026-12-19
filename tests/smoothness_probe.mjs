// Task 35 smoothness probe — local performance evidence, not a CI gate.
//
// Measures the three things the "outperform" pass exists for:
//   1. Display-rate lyric scroll: frame-time percentiles while the lyrics
//      tab is open and the song is playing (the rAF clock must hold ~60fps
//      without long-task stalls).
//   2. Skip latency: Next click -> player-bar title swap + audio playing.
//   3. Transport stability across a rapid skip chain: how often the loading
//      spinner flashes (the 300ms debounce should keep a quick chain
//      spinner-free).
//
// Usage: BASE=http://localhost:4175 node tests/smoothness_probe.mjs
// Exit 0 = within budgets (reported as SMOOTHNESS_OK); hard failures exit 1.
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4175';
const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const failures = [];
const report = {};

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('.hero', { timeout: 15000 });

  // --- start playback via the hero CTA (real trending track) ---
  await page.waitForSelector('.card', { timeout: 25000 });
  await page.locator('.hero-actions .btn').first().click();
  await page.waitForFunction(() => {
    const a = document.querySelector('audio');
    return a && !a.paused && a.currentTime > 0.4;
  }, { timeout: 20000 });

  // --- 1) lyrics frame times ---
  await page.locator('.pb-left').first().click();
  await page.waitForSelector('.full-player.open', { timeout: 10000 });
  await page.locator('.fp-tab', { hasText: 'Lyrics' }).click();
  await page.waitForTimeout(800);
  const frames = await page.evaluate(() => new Promise((resolve) => {
    const deltas = [];
    let last = performance.now();
    let longTasks = 0;
    const stopAt = performance.now() + 3000;
    const po = new PerformanceObserver((list) => { longTasks += list.getEntries().length; });
    try { po.observe({ entryTypes: ['longtask'] }); } catch { /* not supported */ }
    const tick = (ts) => {
      deltas.push(ts - last);
      last = ts;
      if (ts < stopAt) requestAnimationFrame(tick);
      else { po.disconnect(); resolve({ deltas, longTasks }); }
    };
    requestAnimationFrame(tick);
  }));
  const sorted = [...frames.deltas].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
  report.frames = {
    count: sorted.length,
    avgMs: +(sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1)).toFixed(2),
    p95Ms: +pct(0.95).toFixed(2),
    maxMs: +pct(1).toFixed(2),
    longTasks3s: frames.longTasks,
  };
  if (report.frames.p95Ms > 60) failures.push(`lyrics p95 frame ${report.frames.p95Ms}ms > 60ms`);
  if (report.frames.longTasks3s > 4) failures.push(`${report.frames.longTasks3s} long tasks in 3s > 4`);

  await page.keyboard.press('Escape');
  await page.waitForSelector('.full-player:not(.open)', { timeout: 10000 });

  // --- 2) skip latency: Next -> new title + audible ---
  const t0 = Date.now();
  await page.locator('.pb-controls .icon-btn[aria-label="Next"]').first().click();
  await page.waitForFunction((prev) => {
    const el = document.querySelector('.pb-title');
    const a = document.querySelector('audio');
    return el && el.textContent && el.textContent.trim() !== prev && a && !a.paused && a.currentTime > 0.2;
  }, await page.locator('.pb-title').first().textContent() || '', { timeout: 15000 });
  report.skipLatencyMs = Date.now() - t0;
  if (report.skipLatencyMs > 4000) failures.push(`skip latency ${report.skipLatencyMs}ms > 4000ms`);

  // --- 3) rapid skip chain: spinner sightings (debounce should hide it) ---
  let spinnerSightings = 0;
  const sampler = setInterval(async () => {
    try {
      const has = await page.evaluate(() => !!document.querySelector('.play-btn .vinyl-spin'));
      if (has) spinnerSightings += 1;
    } catch { /* page navigating */ }
  }, 60);
  for (let i = 0; i < 3; i++) {
    await page.locator('.pb-controls .icon-btn[aria-label="Next"]').first().click({ force: true });
    await page.waitForTimeout(220);
  }
  await page.waitForTimeout(1600);
  clearInterval(sampler);
  report.rapidSkipSpinnerSightings = spinnerSightings;
  // Debounce is 300ms; a sighting per skip would mean ~3+. Two is the budget
  // for one legitimately slow network load during the chain.
  if (spinnerSightings > 2) failures.push(`spinner flashed ${spinnerSightings}x during rapid skips (debounce not effective)`);
} catch (e) {
  failures.push(String(e));
} finally {
  await browser.close();
}

console.log('SMOOTHNESS_REPORT', JSON.stringify(report, null, 2));
if (failures.length) {
  console.error('SMOOTHNESS_FAIL', failures.join(' | '));
  process.exit(1);
}
console.log('SMOOTHNESS_OK');
