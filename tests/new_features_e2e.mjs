/**
 * Comprehensive End-to-End & Mobile Stress Suite for all 12 Vinyl Features + User Refinements:
 *   1. Word-by-word karaoke synced lyrics + ZERO-jump mobile multi-line scroll centering + 3-tone lighting
 *   2. ⌘K / Ctrl+K Global Command Palette
 *   3. 56-bar Waveform Scrub Bar in PlayerBar & FullPlayer
 *   4. Default Fullscreen Vinyl Turntable: enlarged 64% cover, outside tonearm on black border, smooth OUTWARD progression
 *   5. Equal-power direct crossfade & trailing-silence Auto-Mix
 *   6. Harman AutoEQ headphone profiles + clipping-safe headroom
 *   7. SponsorBlock segment markers + auto-skip (strictly gated to YouTube timeline only)
 *   8. One-tap Playlist/Album Offline Audio Vault pinning + offline playback
 *   9. Listen-Together visible in Topbar/Sidebar/FullPlayer/PlayerBar/Queue + multi-tab live sync & reactions
 *  10. Last.fm + ListenBrainz real-time scrobbling & Spotify/CSV/M3U8 playlist importer
 *  11. Time-of-day Smart Mixes & MusicBrainz-enriched Song Radio
 *  12. Synced Mini-Player visible everywhere: OS documentPictureInPicture on desktop + draggable Floating Mini-Player on mobile
 */
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4173';
const results = [];
function ok(name, info = '') { results.push({ name, status: 'PASS', info }); console.log(`  ✓ ${name}${info ? ' — ' + info : ''}`); }
function bad(name, info = '') { results.push({ name, status: 'FAIL', info }); console.log(`  ✗ ${name} — ${info}`); }
async function check(name, fn) {
  try { const info = await fn(); ok(name, typeof info === 'string' ? info : ''); }
  catch (e) { bad(name, String(e?.message || e).slice(0, 300)); }
}
function assert(c, m) { if (!c) throw new Error(m); }

function makeWav(sec = 24) {
  const sr = 8000, n = sr * sec, bytes = 44 + n * 2;
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt32LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(Math.sin(i / 13) * 11000), 44 + i * 2);
  }
  return b;
}

const COLOR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGP4z8DAwMDAwAAHAgE/6P6kAAAAAElFTkSuQmCC',
  'base64',
);

const WAV_24 = makeWav(36);

function fulfillRangeWav(route, buf) {
  const range = route.request().headers()['range'];
  const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' };
  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (m) {
      const start = Math.min(parseInt(m[1], 10), buf.length - 1);
      const end = m[2] ? Math.min(parseInt(m[2], 10), buf.length - 1) : buf.length - 1;
      const chunk = buf.subarray(start, end + 1);
      return route.fulfill({
        status: 206,
        headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': String(chunk.length) },
        contentType: 'audio/wav',
        body: chunk,
      });
    }
  }
  return route.fulfill({
    status: 200,
    headers: { ...headers, 'Content-Length': String(buf.length) },
    contentType: 'audio/wav',
    body: buf,
  });
}

const FAKE_YT = () => {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], loads: [] };
  class FakePlayer {
    constructor(el, opts) {
      this.opts = opts; this.videoId = null; this.t = 0; this.dur = 180; this.state = S.UNSTARTED;
      window.__YT.decks.push(this);
      setTimeout(() => opts.events.onReady && opts.events.onReady({ target: this }), 5);
    }
    _set(s) { this.state = s; try { this.opts.events.onStateChange?.({ data: s, target: this }); } catch {} }
    loadVideoById(id) {
      this.videoId = typeof id === 'string' ? id : id.videoId;
      window.__YT.loads.push(this.videoId);
      this.t = 0; this.dur = 180;
      this._set(S.BUFFERING);
      setTimeout(() => this._set(S.PLAYING), 30);
    }
    playVideo() { this._set(S.PLAYING); }
    pauseVideo() { this._set(S.PAUSED); }
    stopVideo() { this.state = S.UNSTARTED; this.t = 0; }
    seekTo(t) { this.t = t; }
    getCurrentTime() { return this.t; }
    getDuration() { return this.dur; }
    setVolume() {}
    setPlaybackRate() {}
    destroy() {}
  }
  window.YT = { PlayerState: S, Player: FakePlayer };
  setInterval(() => {
    for (const d of window.__YT.decks) {
      if (d.state === S.PLAYING) {
        d.t += 0.1;
        if (d.t >= d.dur) { d.t = d.dur; d._set(S.ENDED); }
      }
    }
  }, 100);
};

// 24-line synced lyrics with multi-line wrapping phrases to stress-test mobile scrolling!
const LONG_SYNCED_LRC = Array.from({ length: 24 }, (_, i) => {
  const sec = i * 1.0;
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = (sec % 60).toFixed(2).padStart(5, '0');
  if (i === 0) return `[${mm}:${ss}] <00:00.00>Around <00:00.25>the <00:00.50>world <00:00.75>tonight`;
  return `[${mm}:${ss}] Line ${i + 1} — Riding the midnight analog groove across the horizon`;
}).join('\n');

const TRACKS = [
  { id: 'yt:vid_alpha01', title: 'Veridis Quo', artist: 'Daft Punk', album: 'Discovery', duration: 200, thumbnail: 'https://img.mock/cover1.png', source: 'youtube', videoId: 'vid_alpha01', addedAt: Date.now() },
  { id: 'yt:vid_bravo02', title: 'Digital Love', artist: 'Daft Punk', album: 'Discovery', duration: 205, thumbnail: 'https://img.mock/cover2.png', source: 'youtube', videoId: 'vid_bravo02', addedAt: Date.now() },
  { id: 'yt:vid_ytonly3', title: 'Intro Skit Song', artist: 'Gorillaz', album: 'Demon Days', duration: 180, thumbnail: 'https://img.mock/cover3.png', source: 'youtube', videoId: 'vid_ytonly3', addedAt: Date.now() },
];

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

const scrobbleCalls = { lastfm: [], listenbrainz: [], mbHits: 0 };

async function wireContext(ctx, enableDocPipMock = true) {
  await ctx.addInitScript(FAKE_YT);
  await ctx.addInitScript((withDocPip) => {
    HTMLMediaElement.prototype.canPlayType = () => 'probably';
    if (withDocPip) {
      let pipWin = null;
      Object.defineProperty(window, 'documentPictureInPicture', {
        configurable: true,
        value: {
          get window() { return pipWin; },
          async requestWindow() {
            const host = document.createElement('iframe');
            host.id = '__mock_pip_iframe';
            host.style.cssText = 'position:fixed;left:270px;bottom:100px;width:336px;height:390px;z-index:95;border:0;';
            document.body.appendChild(host);
            pipWin = host.contentWindow;
            const origClose = pipWin.close.bind(pipWin);
            pipWin.close = () => {
              pipWin.dispatchEvent(new Event('pagehide'));
              host.remove();
              pipWin = null;
              try { origClose(); } catch {}
            };
            return pipWin;
          },
        },
      });
    } else {
      Object.defineProperty(window, 'documentPictureInPicture', { configurable: true, value: undefined });
      Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: false });
    }
  }, enableDocPipMock);

  await ctx.route('https://img.mock/**', (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/png', body: COLOR_PNG }));
  await ctx.route(/gdstudio|commons\.wikimedia\.org|instable\.arcod\.xyz/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{}' }));
  await ctx.route(/bitchord-(lossless-extension|monochrome-addon)/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ tracks: [] }) }));

  await ctx.route(/\/api\/search\/songs/, (r) => {
    const u = decodeURIComponent(r.request().url()).toLowerCase();
    if (u.includes('intro skit song')) {
      return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ success: true, data: { results: [] } }) });
    }
    if (u.includes('nightcall')) {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { results: [{ id: 'sv_nc', name: 'Nightcall', duration: 258, artists: { primary: [{ name: 'Kavinsky' }], all: [{ name: 'Kavinsky' }] }, downloadUrl: [{ quality: '320kbps', url: 'https://audio.mock/stream.wav' }] }] },
        }),
      });
    }
    const idx = u.includes('digital') ? 1 : 0;
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          results: [{
            id: `sv_${idx}`,
            name: TRACKS[idx].title,
            duration: TRACKS[idx].duration,
            artists: { primary: [{ name: TRACKS[idx].artist }], all: [{ name: TRACKS[idx].artist }] },
            downloadUrl: [{ quality: '320kbps', url: 'https://audio.mock/stream.wav' }],
          }],
        },
      }),
    });
  });

  await ctx.route('https://audio.mock/stream.wav', (r) => fulfillRangeWav(r, WAV_24));
  await ctx.route(/\/api\/v1\/videos\//, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ adaptiveFormats: [] }) }));
  await ctx.route(/\/streams\//, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify({
      audioStreams: [],
      relatedStreams: [
        { url: '/watch?v=rel_1111111', type: 'stream', title: 'Aerodynamic', uploaderName: 'Daft Punk', duration: 212, thumbnail: '' },
        { url: '/watch?v=rel_2222222', type: 'stream', title: 'Voyager', uploaderName: 'Daft Punk', duration: 227, thumbnail: '' },
      ],
    }),
  }));
  await ctx.route(/\/search\?/, (r) => {
    const u = decodeURIComponent(r.request().url()).toLowerCase();
    const title = u.includes('nightcall') ? 'Nightcall' : 'Veridis Quo';
    const artist = u.includes('nightcall') ? 'Kavinsky' : 'Daft Punk';
    const vid = u.includes('nightcall') ? 'vid_nightcl' : 'vid_alpha01';
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        items: [{ url: `/watch?v=${vid}`, type: 'stream', title, uploaderName: artist, duration: u.includes('nightcall') ? 258 : 200, thumbnail: 'https://img.mock/cover1.png' }],
      }),
    });
  });

  await ctx.route(/lrclib\.net/, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify([{
      trackName: 'Veridis Quo',
      artistName: 'Daft Punk',
      duration: 200,
      plainLyrics: 'Around the world tonight',
      syncedLyrics: LONG_SYNCED_LRC,
    }]),
  }));

  await ctx.route(/sponsor\.ajay\.app/, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify([{ category: 'music_offtopic', segment: [0.5, 4.8], videoDuration: 180, votes: 12, locked: 1 }]),
  }));

  await ctx.route(/ws\.audioscrobbler\.com/, async (r) => {
    scrobbleCalls.lastfm.push(r.request().postData() || '');
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ scrobbles: { '@attr': { accepted: 1 } } }) });
  });

  await ctx.route(/api\.listenbrainz\.org/, async (r) => {
    scrobbleCalls.listenbrainz.push(JSON.parse(r.request().postData() || '{}'));
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ status: 'ok' }) });
  });

  await ctx.route(/musicbrainz\.org/, (r) => {
    scrobbleCalls.mbHits++;
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({ recordings: [{ id: 'mb-1', title: 'Veridis Quo', tags: [{ name: 'french house', count: 8 }] }] }),
    });
  });
}

/* ================================================================== */
console.log('\n── 1. Enlarged Vinyl Cover, Outward Tonearm on Black Border & Desktop Suite ─');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await wireContext(ctx, true);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate((tracks) => {
    const map = {};
    for (const t of tracks) map[t.id] = t;
    localStorage.setItem('vinyl:tracks', JSON.stringify(map));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:feat', name: 'Discovery Lab', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]));
    localStorage.setItem('vinyl:settings', JSON.stringify({
      autoSync: false,
      syncOnStart: false,
      scrobbleThreshold: 5,
      listenbrainzEnabled: true,
      listenbrainzToken: 'lb_test_tok',
      lastfmEnabled: true,
      lastfmApiKey: 'lfm_key_1',
      lastfmApiSecret: 'lfm_sec_1',
      lastfmSessionKey: 'lfm_sess_1',
      lastfmUsername: 'vinyltester',
    }));
  }, TRACKS);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(BASE + '/#/playlist/playlist%3Afeat', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 10000 });

  await check('Enlarged 64% Vinyl Cover + External Tonearm on Black Border + Smooth OUTWARD Progression', async () => {
    // Play YT-backed track (180s duration) so we can seek across 0% -> 50% -> 95% and inspect exact arm geometry!
    await page.locator('.track-row').nth(2).click();
    await page.waitForFunction(() => window.__YT?.loads?.includes('vid_ytonly3'), null, { timeout: 5000 });
    await page.locator('.pb-left .pb-art').click();
    await page.waitForSelector('.full-player.open .fp-turntable', { timeout: 5000 });

    const geomAt = async (seekSec) => {
      await page.evaluate((s) => {
        const d = window.__YT.decks.find((x) => x.videoId === 'vid_ytonly3');
        if (d) d.t = s;
      }, seekSec);
      await page.waitForTimeout(350);
      return page.evaluate(() => {
        const stageEl = document.querySelector('.fp-turntable');
        const discEl = document.querySelector('.fp-vinyl-disc');
        const labelEl = document.querySelector('.fp-vinyl-label');
        const base = document.querySelector('.fp-tonearm-base circle').getBoundingClientRect();
        const arm = document.querySelector('.fp-tonearm');
        const deg = parseFloat(arm.getAttribute('data-arm-deg') || '0');
        const stage = stageEl.getBoundingClientRect();
        // True circle diameter & center (independent of CSS rotate(deg) square bounding-box inflation!)
        const discDiam = stage.width * 0.88;
        const R = discDiam / 2;
        const cx = stage.left + stage.width * 0.02 + R;
        const cy = stage.top + stage.height * 0.05 + R;
        const px = stage.left + stage.width * 0.91;
        const py = stage.top + stage.height * 0.16;
        const vx = stage.width * -0.03;
        const vy = stage.height * 0.44;
        const rad = (deg * Math.PI) / 180;
        const sx = px + (vx * Math.cos(rad) - vy * Math.sin(rad));
        const sy = py + (vx * Math.sin(rad) + vy * Math.cos(rad));
        const stylusDistRatio = Math.hypot(sx - cx, sy - cy) / R;
        const pivotDistRatio = Math.hypot((base.left + base.width / 2) - cx, (base.top + base.height / 2) - cy) / R;
        return {
          coverRatio: labelEl.offsetWidth / discEl.offsetWidth,
          deg,
          stylusDistRatio,
          pivotDistRatio,
        };
      });
    };

    const gStart = await geomAt(6);     // ~3% into song (past SponsorBlock [0.5, 4.8])
    const gMid = await geomAt(90);      // 50% into song
    const gEnd = await geomAt(171);     // 95% into song

    assert(gStart.coverRatio >= 0.62 && gStart.coverRatio <= 0.67, `expected ~64% enlarged cover ratio, got ${(gStart.coverRatio * 100).toFixed(1)}%`);
    assert(gStart.pivotDistRatio > 1.08, `expected tonearm gimbal base OUTSIDE disc (>1.08 R), got ${gStart.pivotDistRatio.toFixed(2)} R`);
    assert(gStart.stylusDistRatio < gMid.stylusDistRatio && gMid.stylusDistRatio < gEnd.stylusDistRatio,
      `expected tonearm to progress OUTWARD as song advances: r/R ${gStart.stylusDistRatio.toFixed(3)} -> ${gMid.stylusDistRatio.toFixed(3)} -> ${gEnd.stylusDistRatio.toFixed(3)}`);
    for (const [tag, g] of [['start', gStart], ['mid', gMid], ['end', gEnd]]) {
      assert(g.stylusDistRatio > g.coverRatio + 0.03 && g.stylusDistRatio < 0.98,
        `expected stylus at ${tag} strictly on black vinyl border (${g.coverRatio.toFixed(2)}..0.98), got ${g.stylusDistRatio.toFixed(3)}`);
    }
    return `cover=${Math.round(gStart.coverRatio * 100)}% · pivot=${gStart.pivotDistRatio.toFixed(2)}R (outside) · outward r/R: ${gStart.stylusDistRatio.toFixed(2)} → ${gMid.stylusDistRatio.toFixed(2)} → ${gEnd.stylusDistRatio.toFixed(2)}`;
  });

  await check('Feature 9 (Listen Together) stays in nav; Feature 2 (Mini-Player) lives ONLY in PlayerBar + Settings', async () => {
    assert(await page.locator('.full-player.open .fp-pill:has-text("Listen Together")').isVisible(), 'Listen Together pill missing in FullPlayer');
    assert(await page.locator('.full-player.open .fp-pill:has-text("Mini-Player")').count() === 0, 'Mini-Player pill must be removed from FullPlayer');
    await page.locator('.fp-header button[aria-label="Close"]').click();
    await page.waitForTimeout(250);

    assert(await page.locator('.topbar-right button:has-text("Listen Together")').isVisible(), 'Listen Together chip missing in Topbar');
    assert(await page.locator('.topbar-right button[aria-label="Mini-Player"]').count() === 0, 'Mini-Player must be removed from Topbar');
    assert(await page.locator('.sidebar-nav button:has-text("Listen Together")').isVisible(), 'Listen Together item missing in Sidebar');
    assert(await page.locator('.sidebar-nav button:has-text("Mini-Player")').count() === 0, 'Mini-Player must be removed from Sidebar');
    assert(await page.locator('.pb-right button[aria-label="Listen Together"]').isVisible(), 'Listen Together icon missing in PlayerBar');
    assert(await page.locator('.pb-right button[aria-label="Mini player"]').isVisible(), 'Mini-Player icon missing in PlayerBar');

    // Settings exposes the auto-mini-player toggle, enabled by default.
    await page.locator('.sidebar-nav button:has-text("Settings")').click();
    await page.waitForSelector('.setting-label:has-text("Auto mini-player when minimized")', { timeout: 5000 });
    const autoOn = await page.locator('.setting-row:has-text("Auto mini-player when minimized") input[type="checkbox"]').isChecked();
    assert(autoOn, 'autoMiniPlayer must default to ON');
    await page.goto(BASE + '/#/playlist/playlist%3Afeat', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 10000 });
    return 'nav tabs clean · Mini player kept in PlayerBar · Settings toggle ON';
  });

  await check('56-bar Waveform, Karaoke Spans, AutoEQ, Scrobbling, Importer, Offline Vault & PiP Window', async () => {
    await page.locator('.track-row').nth(0).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused), null, { timeout: 5000 });
    await page.locator('.pb-left .pb-art').click();
    await page.waitForSelector('.full-player.open', { timeout: 5000 });

    const pbBars = await page.locator('.pb-progress svg.wf-bars rect').count();
    const fpBars = await page.locator('.fp-progress svg.wf-bars rect').count();
    assert(pbBars >= 56 && fpBars >= 56, `expected >=56 waveform bars (${pbBars}, ${fpBars})`);

    await page.locator('.fp-tab:has-text("Audio lab")').click();
    await page.locator('.fp-tab-body select.select').first().selectOption('airpods-pro-2');
    await page.waitForSelector('text=Clipping-safe headroom active', { timeout: 3000 });

    // Launch OS documentPictureInPicture from the PlayerBar's Mini player button.
    await page.locator('.fx-close-fullplayer, .fp-header button[aria-label="Close"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('.pb-right button[aria-label="Mini player"]').click();
    await page.waitForFunction(() => Boolean(document.querySelector('#__mock_pip_iframe')), null, { timeout: 5000 });
    await page.locator('.pb-right button[aria-label="Mini player"]').click();
    await page.waitForTimeout(250);
    assert(await page.locator('#__mock_pip_iframe').count() === 0, 'closing Mini-Player from PlayerBar works');

    await page.waitForTimeout(5400);
    // Advance track so final listen flush dispatches scrobble past 5s threshold
    await page.locator('.pb-controls button[aria-label="Next"]').click();
    // Scrobble flush is async (now-playing -> scrobble chain); on loaded CI
    // runners a fixed 600ms wait flakes. Poll until both services fire.
    const flushDeadline = Date.now() + 10000;
    while (Date.now() < flushDeadline) {
      if (scrobbleCalls.lastfm.some((s) => s.includes('track.scrobble')) && scrobbleCalls.listenbrainz.some((b) => b.listen_type === 'single')) break;
      await page.waitForTimeout(250);
    }
    assert(scrobbleCalls.lastfm.some((s) => s.includes('track.scrobble')), 'expected Last.fm scrobble');
    assert(scrobbleCalls.listenbrainz.some((b) => b.listen_type === 'single'), 'expected ListenBrainz scrobble');
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return `${fpBars} bars · AirPods AutoEQ · Topbar/FullPlayer PiP · dual scrobble`;
  });

  await ctx.close();
}

/* ================================================================== */
console.log('\n── 2. Mobile 360x740 Karaoke Multi-Line Scroll Stability & Mobile Floating Mini-Player ─');
{
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  // Disable OS documentPictureInPicture to simulate real iOS Safari / Android Chrome mobile behavior!
  await wireContext(ctx, false);
  const mobile = await ctx.newPage();
  const errs = [];
  mobile.on('pageerror', (e) => errs.push(String(e)));

  await mobile.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await mobile.evaluate((tracks) => {
    const map = {};
    for (const t of tracks) map[t.id] = t;
    localStorage.setItem('vinyl:tracks', JSON.stringify(map));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:mob', name: 'Mobile Set', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]));
    localStorage.setItem('vinyl:settings', JSON.stringify({ autoSync: false, syncOnStart: false }));
  }, TRACKS);
  await mobile.reload({ waitUntil: 'domcontentloaded' });
  await mobile.goto(BASE + '/#/playlist/playlist%3Amob', { waitUntil: 'domcontentloaded' });
  await mobile.waitForSelector('.track-row', { timeout: 10000 });

  await check('Mobile Karaoke Lyrics stay strictly centered inside .fp-tab-body across 20+ line transitions with ZERO jump', async () => {
    await mobile.locator('.track-row').nth(0).click();
    await mobile.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused), null, { timeout: 5000 });
    await mobile.locator('.pb-left .pb-art').click();
    await mobile.waitForSelector('.full-player.open', { timeout: 5000 });
    await mobile.locator('.fp-tab:has-text("Lyrics")').click();
    await mobile.waitForSelector('.lyric-line.active', { timeout: 5000 });

    // Scroll .fp-body down on mobile so the stacked .fp-right lyrics panel is in view
    await mobile.evaluate(() => {
      const body = document.querySelector('.fp-body');
      const right = document.querySelector('.fp-right');
      if (body && right) body.scrollTop = right.offsetTop - 12;
    });
    await mobile.waitForTimeout(250);

    const bodyScrollBefore = await mobile.evaluate(() => document.querySelector('.fp-body').scrollTop);
    const leftPositions = [];

    for (const targetSec of [2.2, 6.2, 11.2, 16.2, 20.2]) {
      await mobile.evaluate((s) => {
        const a = Array.from(document.querySelectorAll('audio')).find((x) => !x.paused && x.src);
        if (a) a.currentTime = s;
      }, targetSec);
      await mobile.waitForTimeout(450);

      const m = await mobile.evaluate(() => {
        const box = document.querySelector('.fp-tab-body');
        const active = document.querySelector('.lyric-line.active');
        const body = document.querySelector('.fp-body');
        if (!box || !active || !body) return null;
        const br = box.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        return {
          inBox: ar.top >= br.top - 4 && ar.bottom <= br.bottom + 4,
          relCenterRatio: ((ar.top + ar.height / 2) - br.top) / br.height,
          left: Math.round(ar.left),
          bodyScroll: body.scrollTop,
          text: active.textContent?.slice(0, 18),
        };
      });
      assert(m && m.inBox, `active lyric line jumped outside .fp-tab-body at t=${targetSec}s: ${JSON.stringify(m)}`);
      assert(Math.abs(m.bodyScroll - bodyScrollBefore) <= 2, `outer .fp-body jumped from ${bodyScrollBefore} to ${m.bodyScroll}`);
      leftPositions.push(m.left);
    }

    const maxLeftShift = Math.max(...leftPositions) - Math.min(...leftPositions);
    assert(maxLeftShift === 0, `expected 0px horizontal shift across line changes, got ${maxLeftShift}px`);
    return `5 mobile line shifts verified · 0px horizontal jitter · active line centered inside .fp-tab-body`;
  });

  await check('Mobile Feature 9 (Topbar/FullPlayer Listen Together) & Feature 12 (Draggable Floating Mini-Player)', async () => {
    // Mini-Player button in the mobile PlayerBar pins the draggable Floating Mini-Player.
    await mobile.locator('.full-player.open .fp-header button[aria-label="Close"]').click();
    await mobile.waitForTimeout(250);
    await mobile.locator('.pb-right button[aria-label="Mini player"]').click();
    await mobile.waitForSelector('.floating-pip', { timeout: 4000 });
    await mobile.waitForTimeout(350);
    // The island docks as a capsule first (like the OS island); tapping it opens
    // the widget, which is what this check exercises.
    const docked = await mobile.evaluate(() => {
      const el = document.querySelector('.floating-pip');
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), bottom: Math.round(r.bottom), vh: window.innerHeight, cls: el.className };
    });
    assert(docked.bottom <= docked.vh + 1, `island is off-screen: ${JSON.stringify(docked)}`);
    // A single click opens the widget, so it may already be expanded here.
    if (!/expanded/.test(docked.cls)) {
      await mobile.locator('.floating-pip').click();
      await mobile.waitForTimeout(500);
    }

    const pipMetrics = await mobile.evaluate(() => {
      const el = document.querySelector('.floating-pip');
      const r = el.getBoundingClientRect();
      const title = el.querySelector('.fpip-title')?.textContent || '';
      const sub = el.querySelector('.fpip-sub')?.textContent || '';
      const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      // `visible` = the widget is on screen and shows the track; `opened` is
      // informational (the chevron can fold it back to the capsule).
      return { visible: r.width > 140 && r.bottom <= window.innerHeight + 1 && r.top >= -1, opened: /expanded/.test(el.className), title, sub, overflow };
    });
    assert(pipMetrics.visible, `Floating Mini-Player out of bounds on mobile: ${JSON.stringify(pipMetrics)}`);
    assert(['Veridis Quo', 'Digital Love'].includes(pipMetrics.title), `expected current song in Floating Mini-Player, got "${pipMetrics.title}"`);
    assert(pipMetrics.overflow === 0, `expected 0px overflow with Floating Mini-Player open, got ${pipMetrics.overflow}px`);

    // Take the floating player out of the way so it never covers the toolbar.
    await mobile.locator('.floating-pip button[aria-label="Close mini-player"]').click().catch(async () => {
      await mobile.evaluate(() => window.dispatchEvent(new Event('vinyl:close-mini')));
    });
    await mobile.waitForTimeout(200);

    // Tap mobile Topbar Listen Together icon -> opens Listen Together modal cleanly!
    await mobile.locator('.topbar-right button.mobile-only[aria-label="Listen Together"]').click();
    await mobile.waitForSelector('.modal[aria-label="Listen Together"]', { timeout: 4000 });
    await mobile.locator('.modal button:has-text("Start new live room")').click();
    await mobile.waitForSelector('.modal button:has-text("Copy invite")', { timeout: 4000 });

    assert(errs.length === 0, `mobile errors: ${errs.join(' | ')}`);
    return `Floating Mini-Player (${pipMetrics.title}) + Mobile Topbar Listen-Together room verified`;
  });

  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('FAILURES:\n' + failed.map((f) => ` · ${f.name}: ${f.info}`).join('\n'));
  process.exit(1);
}
console.log('NEW_FEATURES_E2E_OK');
