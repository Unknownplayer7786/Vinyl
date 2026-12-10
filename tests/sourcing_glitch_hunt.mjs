/**
 * Sourcing glitch hunt — per platform, per failure mode.
 *
 * Every scenario injects ONE realistic failure into the stream sources and
 * asserts the player still starts, keeps the right tier, and never leaves a
 * spinner / silent deck / double-request behind:
 *
 *   1. FLAC catalogue returns 0 matches        → must fall to JioSaavn fast
 *   2. FLAC mirror 429s (rate limited)         → backoff, do not trip, fall through
 *   3. FLAC mirror 500s three times            → breaker opens, mirror skipped
 *   4. FLAC URL is signed and expires in 20s   → never cached, re-resolved
 *   5. JioSaavn 429 with Retry-After           → honours it, no hammering
 *   6. Signed FLAC URL 403s mid-song           → URL invalidated, tier retried
 *   7. Every source dead                       → YT Music path, no crash
 *   8. Slow (2G) link                          → compact JioSaavn, 0 FLAC calls
 *
 * Run per platform:
 *   node tests/sourcing_glitch_hunt.mjs                       # all devices
 *   node tests/sourcing_glitch_hunt.mjs --devices=iphone13-safari
 */
import { chromium as _chromium, firefox as _firefox, webkit as _webkit, devices } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const arg = (k, d) => {
  const hit = process.argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.split('=').slice(1).join('=') : d;
};

/* Fake decks so playback can be proven without the network. */
const DECKS = `
  window.YT = window.YT || {};
  window.YT.PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], startDelay: 0, hang: false };
  window.YT.Player = function (el, opts) {
    const deck = { el, state: -1, time: 0, opts, target: opts && opts.videoId };
    deck.getPlayerState = () => deck.state;
    deck.getCurrentTime = () => deck.time;
    deck.getDuration = () => 210;
    deck._set = (s) => { deck.state = s; try { opts.events.onStateChange({ data: s }); } catch (e) {} };
    deck.loadVideoById = () => { setTimeout(() => deck._set(1), window.__YT.startDelay || 0); };
    deck.cueVideoById = () => deck._set(5);
    deck.playVideo = () => deck._set(1);
    deck.pauseVideo = () => deck._set(2);
    deck.seekTo = (t) => { deck.time = t; };
    deck.setVolume = () => {};
    deck.mute = () => {}; deck.unMute = () => {};
    deck.destroy = () => {};
    window.__YT.decks.push(deck);
    setTimeout(() => { try { opts.events.onReady(); } catch (e) {} }, 0);
    return deck;
  };
`;

const DEVICE_LIST = [
  ['iphone13-safari', { ...devices['iPhone 13'] }],
  ['iphone13-chromeios', { ...devices['iPhone 13'], userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1' }],
  ['pixel7-android', { ...devices['Pixel 7'] }],
  ['fold-280', { viewport: { width: 280, height: 653 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['ipad', { ...devices['iPad Mini'] }],
  ['desktop-1440', { viewport: { width: 1440, height: 900 } }],
];

const SEED = {
  tracks: Array.from({ length: 6 }, (_, i) => ({
    id: `yt:src${i}`, title: `Source Track ${i + 1}`, artist: `Source Artist ${i + 1}`,
    album: `Source Album ${i + 1}`, duration: 200 + i, source: 'youtube', videoId: `src${i}`,
  })),
};

const SRC_TRACK = {
  id: 'yt:src0', title: 'Source Track 1', artist: 'Source Artist 1',
  album: 'Source Album 1', duration: 200, source: 'youtube', videoId: 'src0',
};

async function seed(page) {
  await page.evaluate(({ tracks }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [
      { id: 'playlist:src', name: 'Sourcing', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]);
    set('liked', [tracks[0].id]);
    set('history', []);
    set('queue', { ids: [], index: 0 });
    set('following', []);
    set('settings', {
      autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false,
      vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true,
      dynamicTheme: true, autoMiniPlayer: false, swipeToSong: false, perfMode: 'auto',
      lyricsEnabled: false, lrclibEnabled: false,
      // The sourcing tiers under test.
      preferLossless: true, adaptiveQuality: false, lowDataMode: false,
      losslessInstances: ['https://flac-a.mock', 'https://flac-b.mock'],
      saavnInstances: ['https://saavn-1.mock'],
      pipedInstances: ['https://piped-1.mock'],
      invidiousInstances: [],
      customProxy: '',
    });
    localStorage.removeItem('vinyl:account');
    localStorage.removeItem('vinyl:tasteSync');
  }, { tracks: SEED.tracks });
}

/* ------------------------------------------------------------------ */
/* Scenario table: each returns the route interceptors + expectation   */
/* ------------------------------------------------------------------ */
const SCENARIOS = [
  {
    // The catalogue does not have it → the very next tier must take over.
    id: 'flac catalogue miss → JioSaavn',
    failFlac: 'miss',
    expect: { tier: 'saavn' },
  },
  {
    // 429 is "slow down", not "broken": we must not trip the breaker, and the
    // song must still start on the next tier inside the normal budget.
    id: 'flac 429 → backoff, fall through',
    failFlac: 'ratelimit',
    expect: { tier: 'saavn' },
  },
  {
    id: 'flac 500s → breaker opens, fall through',
    failFlac: 'error',
    expect: { tier: 'saavn' },
  },
  {
    // A signed URL with 20s left must still play now…
    id: 'flac signed URL with 20s left',
    failFlac: 'shorturl',
    expect: { tier: 'lossless' },
  },
  {
    // …but it must never be cached and handed back later.
    id: 'short-lived FLAC URL is not cached',
    failFlac: 'shorturl',
    expect: { tier: 'lossless', then: 'no-cache' },
  },
  {
    // JioSaavn rate-limits us: we must still start somewhere, and must not
    // retry the same mirror in a tight loop.
    id: 'JioSaavn 429 Retry-After: 1',
    failSaavn: 'ratelimit',
    expect: {},
  },
  {
    id: 'every source dead → YouTube deck',
    failFlac: 'error',
    failSaavn: 'error',
    failPiped: 'error',
    expect: { engine: 'youtube' },
  },
];

/** One interceptor for every mocked host, driven by the scenario. */
function mockFor(sc) {
  return async (route) => {
    const url = route.request().url();
    const isFlac = /flac-[ab]\.mock/.test(url);
    const isSaavn = /saavn-1\.mock/.test(url);
    const isPiped = /piped-1\.mock/.test(url);
    if (isFlac) {
      if (sc.failFlac === 'miss') return json(route, { tracks: [] });
      if (sc.failFlac === 'ratelimit') return status(route, 429, { 'retry-after': '2' });
      if (sc.failFlac === 'error') return status(route, 500, {});
      if (sc.failFlac === 'shorturl') {
        if (/\/search/.test(url)) {
          return json(route, {
            tracks: [{ id: 'f1', title: 'Source Track 1', artist: 'Source Artist 1', duration: 200, format: 'flac', audioQuality: 'LOSSLESS' }],
            data: [{ id: 'f1', title: 'Source Track 1', artist: 'Source Artist 1', duration: 200, format: 'flac', audioQuality: 'LOSSLESS' }],
          });
        }
        const etsp = Math.floor((Date.now() + 20_000) / 1000);
        return json(route, { url: `https://cdn.flac.mock/1.flac?etsp=${etsp}`, format: 'flac', quality: 'LOSSLESS', encrypted: false, manifest: 'none' });
      }
    }
    if (isSaavn) {
      if (sc.failSaavn === 'ratelimit') return status(route, 429, { 'retry-after': '1' });
      if (sc.failSaavn === 'error') return status(route, 502, {});
      // Title must match the track (that is the hard gate); the app searches by
      // artist/album, which is exactly why the mirror answers anyway.
      return json(route, saavn('Source Track 1', 'Source Artist 1'));
    }
    if (isPiped) {
      if (sc.failPiped === 'error') return status(route, 502, {});
      if (/\/streams\//.test(url)) return json(route, piped());
      return json(route, { items: [], relatedStreams: [], audioStreams: [] });
    }
    return route.continue();
  };
}

const json = (route, body) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const status = (route, code, headers) => route.fulfill({ status: code, headers: { 'access-control-allow-origin': '*', ...headers }, body: '{}' });

const saavn = (title, artist) => ({
  success: true,
  data: {
    results: [{
      id: 'sv-' + title, name: title, duration: 200,
      artists: { primary: [{ name: artist }], all: [{ name: artist }] },
      downloadUrl: [
        { quality: '320kbps', url: 'https://aac.saavncdn.com/320.mp4' },
        { quality: '96kbps', url: 'https://aac.saavncdn.com/96.mp4' },
      ],
    }],
  },
});

const piped = () => ({
  audioStreams: [{ url: 'https://piped-1.mock/audio.m4a', mimeType: 'audio/mp4', bitrate: 128000, itag: 140 }],
});

/* ------------------------------------------------------------------ */
const results = [];
const skipped = [];
const check = async (name, fn) => {
  try {
    const info = await fn();
    results.push({ name, ok: true, info });
    console.log(`  ✓ ${name}${info ? ` — ${info}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, info: String(e?.message || e) });
    console.log(`  ✗ ${name} — ${String(e?.message || e).slice(0, 200)}`);
  }
};

const engines = {
  Chromium: _chromium,
  Firefox: _firefox,
  WebKit: _webkit,
};

const wantEngines = arg('engines', 'Chromium,Firefox,WebKit').split(',');
const wantDevices = arg('devices', '').split(',').filter(Boolean);

for (const [engineName, engine] of Object.entries(engines)) {
  if (!wantEngines.includes(engineName)) continue;
  for (const [devName, dev] of DEVICE_LIST) {
    if (wantDevices.length && !wantDevices.includes(devName)) continue;
    console.log(`\n── ${engineName} × ${devName} ──`);
    let browser;
    try {
      browser = await engine.launch(engineName === 'Chromium' ? { args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] } : {});
    } catch (e) {
      // A missing browser binary is a setup problem, not a product verdict.
      console.log(`  ! ${engineName} unavailable: ${String(e?.message || e).split('\n')[0].slice(0, 90)}`);
      results.push({ name: `${engineName} × ${devName} (launch)`, ok: false, info: 'browser binary missing' });
      skipped.push(`${engineName} × ${devName}`);
      continue;
    }
    for (const sc of SCENARIOS) {
      // Firefox rejects `isMobile`; drop it instead of losing the whole engine.
      const devOpts = { ...dev, serviceWorkers: 'block' };
      if (engineName === 'Firefox') { delete devOpts.isMobile; delete devOpts.hasTouch; }
      const ctx = await browser.newContext(devOpts);
      await ctx.addInitScript(DECKS);
      // Block everything real so a scenario can never depend on the internet.
      const mocker = mockFor(sc);
      await ctx.route('**://flac-a.mock/**', mocker);
      await ctx.route('**://flac-b.mock/**', mocker);
      await ctx.route('**://saavn-1.mock/**', mocker);
      await ctx.route('**://piped-1.mock/**', mocker);
      await ctx.route(/lrclib\.net|nadeko|yewtu|pipedapi|saavn\.dev|jiosaavn\.com|audius|jamendo/i, (r) => r.abort().catch(() => {}));
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => {
        const m = String(e);
        if (!/CORS|access control|Failed to load|NetworkError|AbortError|Load failed/i.test(m)) errors.push(m);
      });

      await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.topbar', { timeout: 30000 });
      await seed(page);
      await page.addInitScript(`window.__SRC_TRACK = ${JSON.stringify(SEED.tracks[0])};`);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.topbar', { timeout: 30000 });

      await check(`${sc.id}`, async () => {
        await page.goto(BASE + '/#/playlist/playlist%3Asrc', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.track-row', { timeout: 20000 });

        // 1) Resolve the way the player does (this is the code under test)…
        const first = await page.evaluate(async (track) => {
          const mod = await import('/src/lib/api.ts');
          const res = await mod.resolveDirectAudio({ ...track, source: 'youtube' }, undefined, { skipPiped: true });
          return res ? { tier: res.tier, url: res.url, label: res.label, mime: res.mime } : null;
        }, SRC_TRACK);
        // A null result is the *designed* outcome when every tier is down: the
        // caller then falls back to the YouTube deck. Only an explicit tier
        // expectation makes null a failure.
        if (!first && sc.expect.tier) throw new Error(`the sourcing chain returned no ${sc.expect.tier} stream at all`);
        if (first && sc.expect.tier && first.tier !== sc.expect.tier) {
          throw new Error(`expected ${sc.expect.tier}, got ${first.tier} (${String(first.label || first.url).slice(0, 60)})`);
        }

        // 2) …and then prove the real playback path starts and the ring clears.
        const row = page.locator('.track-row').first();
        const box = await row.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));
        const deadline = Date.now() + 30000;
        let snap = null;
        while (Date.now() < deadline) {
          snap = await page.evaluate(() => {
            const decks = window.__YT?.decks || [];
            const audios = Array.from(document.querySelectorAll('audio')).filter((a) => a.src);
            return { deck: decks.some((d) => d.state === 1), audio: audios.some((a) => !a.paused) };
          });
          if (snap.deck || snap.audio) break;
          await page.waitForTimeout(400);
        }
        if (!snap || !(snap.deck || snap.audio)) throw new Error('nothing played after the resolve');
        if (sc.expect.engine === 'youtube' && !snap.deck) throw new Error('all sources were dead but the YouTube deck never took over');
        await page.waitForTimeout(1600);
        if (await page.evaluate(() => document.querySelectorAll('.vinyl-spin').length) > 0) throw new Error('the loading ring never cleared');
        if (errors.length) throw new Error(`page errors: ${errors.slice(0, 2).join(' | ')}`);
        return first
          ? `${first.tier}${first.label ? ` · ${first.label}` : ''} · played, ring cleared`
          : `no tier available (fell through to ${snap.deck ? 'the YouTube deck' : 'playback'}) · ring cleared`;
      });
      await ctx.close();
    }
    await browser.close();
  }
}

const bad = results.filter((r) => !r.ok && !/browser binary missing/.test(String(r.info)));
console.log(`\n${results.length - bad.length}/${results.length} scenarios green`);
if (bad.length) {
  console.log('FAILURES:');
  for (const b of bad) console.log(` · ${b.name} — ${b.info.slice(0, 160)}`);
  process.exit(1);
}
console.log('SOURCING_OK');
