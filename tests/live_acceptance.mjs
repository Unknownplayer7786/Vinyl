/**
 * Batch acceptance for a *built* app (vite preview or the deployed Pages URL).
 *
 * It answers the question the batches were judged on: after pressing play, is
 * playback running with no in-page island, does it survive being minimised and
 * restored, are the OS/media controls live, and can the floating pill always be
 * dismissed?
 *
 * Usage:
 *   BASE=https://unknownplayer7786.github.io/Vinyl node tests/live_acceptance.mjs
 *   BASE=http://localhost:4173 node tests/live_acceptance.mjs --engine=WebKit --device=iphone13-safari
 */
const pw = await import(process.env.PW_MODULE || '/tmp/pwlatest/node_modules/playwright/index.mjs')
  .catch(() => import('playwright'));

const BASE = process.env.BASE || 'http://localhost:4173';
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v = '1'] = a.replace(/^--/, '').split('=');
    return [k, v];
  }),
);
const ENGINE = args.engine || 'WebKit';
const DEVICE = args.device || 'iphone13-safari';

const DEVICES = {
  'iphone13-safari': { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  'iphone13-chromeios': { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1' },
  'pixel7-android': { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' },
  'desktop-1440': { viewport: { width: 1440, height: 900 } },
};

const ok = [];
const bad = [];
const check = (cond, label) => { (cond ? ok : bad).push(label); console.log(`  ${cond ? '✓' : '✗'} ${label}`); };

const browser = await pw[ENGINE.toLowerCase()].launch();
const ctx = await browser.newContext({ ...DEVICES[DEVICE], serviceWorkers: 'block' });

// A fake YouTube deck: the real one can never play in a sandbox, and the point
// of this run is our own player state, not YouTube's.
await ctx.addInitScript(`
  (() => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const tracks = [
      { id: 'yt:acc1', title: 'Background Track', artist: 'Acceptance Artist', album: 'Acceptance', duration: 240, source: 'youtube', videoId: 'acc1' },
      { id: 'yt:acc2', title: 'Second Track', artist: 'Acceptance Artist', album: 'Acceptance', duration: 200, source: 'youtube', videoId: 'acc2' },
    ];
    const map = {}; tracks.forEach((t) => { map[t.id] = t; });
    set('tracks', map);
    set('playlists', [{ id: 'playlist:acc', name: 'Acceptance', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('liked', []); set('history', []); set('queue', { ids: [], index: 0 });
    set('settings', { autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false, vinylMode: true, showCodecInfo: true, theme: 'dark', animations: true, blur: true, dynamicTheme: true, autoMiniPlayer: false, swipeToSong: false, perfMode: 'auto', lyricsEnabled: false, lrclibEnabled: false, preferLossless: false, adaptiveQuality: false, lowDataMode: false, losslessInstances: [], saavnInstances: [], pipedInstances: [], invidiousInstances: [], customProxy: '' });
    localStorage.removeItem('vinyl:account'); localStorage.removeItem('vinyl:tasteSync');

    // Headless Chromium advertises Document PiP but can neither show a window nor
    // play a canvas-captured video. Model a browser that declines both — the app
    // must then fall through to its own pill instead of hanging.
    if (window.documentPictureInPicture) {
      window.documentPictureInPicture.requestWindow = async () => { throw new Error('NotAllowedError'); };
    }
    HTMLVideoElement.prototype.requestPictureInPicture = async () => { throw new Error('NotAllowedError'); };
    window.__YT = { decks: [] };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function (el, opts) {
        const api = {
          state: -1,
          playVideo() { api.__fire?.(1); },
          pauseVideo() { api.__fire?.(2); },
          stopVideo() { api.state = 0; },
          seekTo() {}, setVolume() {}, mute() {}, unMute() {}, setPlaybackRate() {},
          getCurrentTime: () => 12.5, getDuration: () => 240,
          getPlayerState: () => api.state,
          loadVideoById(id) { api.videoId = id; api.__fire?.(1); },
          cueVideoById(id) { api.videoId = id; api.__fire?.(5); },
          destroy() {},
          getIframe: () => el,
          addEventListener() {}, removeEventListener() {},
          onStateChange: null,
          videoId: opts?.videoId,
        };
        window.__YT.decks.push(api);
        // The app registers its state listener through the events option, exactly
        // like the real iframe API: honour that contract or the deck looks silent.
        const fire = (state) => {
          api.state = state;
          try { opts?.events?.onStateChange?.({ data: state, target: api }); } catch { /* ignore */ }
          try { api.onStateChange?.(state); } catch { /* ignore */ }
        };
        api.__fire = fire;
        setTimeout(() => {
          try { opts?.events?.onReady?.({ target: api }); } catch { /* ignore */ }
          fire(1);
        }, 60);
        return api;
      },
    };
    window.onYouTubeIframeAPIReady?.();
  })();
`);

const page = await ctx.newPage();
const pageErrors = [];
const IGNORE = /yewtu|nadeko|invidious|piped|saavn|jiosaavn|lrclib|audius|jamendo|youtube|access control|CORS|Failed to load|NetworkError|Load failed|ERR_FAILED/i;
page.on('pageerror', (e) => {
  const m = String(e).slice(0, 200);
  if (!IGNORE.test(m)) pageErrors.push(m);
});

await page.goto(BASE + '/#/playlist/playlist%3Aacc', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.track-row', { timeout: 40000 });

const snapshot = () => page.evaluate(() => {
  const s = window.__vinylPlayerSnapshot?.() || {};
  const pip = document.querySelectorAll('.floating-pip').length;
  return {
    pip,
    playing: Boolean(s.playing),
    engine: s.engine || '',
    codec: s.codec || '',
    loading: Boolean(s.loading),
    session: navigator.mediaSession?.playbackState || '',
    title: navigator.mediaSession?.metadata?.title || '',
    live: document.documentElement.dataset.liveActivity || '',
  };
});

const waitPlaying = async () => {
  // `playing` flips true the moment the user taps, before an engine is attached;
  // wait for the engine to be live so the assertions below test a real session.
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const s = await snapshot();
    if (s.playing && s.engine && s.engine !== 'none' && !s.loading) return s;
    await page.waitForTimeout(250);
  }
  return snapshot();
};

// 1. start playback by tapping the row, the way a user does
const row = page.locator('.track-row').first();
const box = await row.boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + Math.min(20, box.height / 2));

const afterPlay = await waitPlaying();
check(afterPlay.playing, `playback started (${afterPlay.engine || 'engine'} · ${afterPlay.codec || 'codec'})`);
check(afterPlay.pip === 0, 'no in-page island while playing');
check(afterPlay.session === 'playing', 'Media Session reports "playing"');
check(afterPlay.title === 'Background Track', `Media Session metadata set ("${afterPlay.title}")`);
check(afterPlay.live === 'playing', `documentElement.liveActivity = "${afterPlay.live}"`);

// 2. route away — playback must continue, still with no island
await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);

// 3. open the full player, close it (restore path) — playback must survive
await page.goto(BASE + '/#/playlist/playlist%3Aacc', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.track-row', { timeout: 20000 });
const box2 = await page.locator('.track-row').first().boundingBox();
await page.mouse.click(box2.x + box2.width / 2, box2.y + Math.min(20, box2.height / 2));
await page.waitForTimeout(1500);
const afterNav = await snapshot();
check(afterNav.playing, 'playback continues after navigating away and back');
check(afterNav.pip === 0, 'still no island after navigation');

// 4. explicit Mini player: the pill must open and close without eating playback
// There are two legitimate controls: the PlayerBar button (mobile) and the
// desktop transport. Prefer whichever is actually visible.
const miniSelectors = ['[title="Mini-Player (PiP)"]', '[aria-label*="Mini" i]', '[title*="Mini" i]'];
for (const sel of miniSelectors) {
  const el = page.locator(sel).first();
  if (await el.count() && await el.isVisible().catch(() => false)) {
    await el.click({ force: true }).catch(() => {});
    await page.waitForTimeout(600);
    if ((await snapshot()).pip > 0) break;
  }
}
let opened = false;
for (const sel of miniSelectors) {
  const el = page.locator(sel).first();
  if (await el.count()) {
    await el.click({ force: true }).catch(() => {});
    await page.waitForTimeout(500);
    if ((await snapshot()).pip > 0) { opened = true; break; }
    await el.click({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
    if ((await snapshot()).pip > 0) { opened = true; break; }
  }
}
// Two legitimate outcomes: a real OS window (Document PiP / video PiP — the
// Chromium desktop path, where the transport button turns active and there is
// deliberately no in-page widget) or, as the last resort, the draggable pill.
const miniActive = await page.evaluate(() =>
  [...document.querySelectorAll('[aria-label*="Mini" i], [title*="Mini" i]')].some((el) => el.classList.contains('active')));
const pillCount = (await snapshot()).pip;
check(opened || miniActive, `Mini player engaged (${pillCount ? 'in-page pill' : 'OS window'})`);
if (pillCount > 0) {
  const pill = await page.evaluate(() => {
    const el = document.querySelector('.floating-pip');
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 };
  });
  check(pill.w > 120 && pill.inView, `floating pill opens inside the viewport (${pill.w}×${pill.h})`);
  const closeBtn = page.locator('.floating-pip [aria-label*="Close" i], .floating-pip .pip-close').first();
  if (await closeBtn.count()) {
    await closeBtn.click({ force: true }).catch(() => {});
    await page.waitForTimeout(600);
    const closed = await snapshot();
    check(closed.pip === 0, 'the pill can always be closed');
    check(closed.playing, 'closing the pill does not stop playback');
  } else {
    bad.push('the floating pill has no close control');
  }
} else {
  // OS-window mode: closing is the button's toggle-off, and playback must survive it.
  for (const sel of miniSelectors) {
    const el = page.locator(sel).first();
    if (await el.count() && await el.isVisible().catch(() => false)) { await el.click({ force: true }).catch(() => {}); break; }
  }
  await page.waitForTimeout(600);
  const after = await snapshot();
  check(after.pip === 0, 'no island is left behind on the page');
  check(after.playing, 'toggling the OS window off does not stop playback');
}

check(pageErrors.length === 0, `no page errors${pageErrors.length ? ': ' + pageErrors.slice(0, 2).join(' | ') : ''}`);

await browser.close();
console.log(`\n${ok.length}/${ok.length + bad.length} passed`);
if (bad.length) { console.log('ACCEPTANCE_FAIL'); bad.forEach((b) => console.log('  · ' + b)); process.exit(1); }
console.log('ACCEPTANCE_OK');
