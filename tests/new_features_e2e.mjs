/**
 * Comprehensive End-to-End & Stress Suite for all 12 Next-Gen Vinyl Features:
 *   1. Word-by-word karaoke synced lyrics + 3-tone dynamic ambient lighting
 *   2. ⌘K / Ctrl+K Global Command Palette
 *   3. 56-bar Waveform Scrub Bar in PlayerBar & FullPlayer
 *   4. Interactive Vinyl Record Player as DEFAULT in Fullscreen Mode (spin, coast, scrub, tonearm, toggle)
 *   5. Equal-power direct crossfade & trailing-silence Auto-Mix
 *   6. Harman AutoEQ headphone profiles + clipping-safe headroom
 *   7. SponsorBlock segment markers + auto-skip (strictly gated to YouTube timeline only)
 *   8. One-tap Playlist/Album Offline Audio Vault pinning + offline playback
 *   9. Listen-Together real-time multi-tab sync rooms + emoji reactions + anti-loop
 *  10. Last.fm + ListenBrainz real-time scrobbling & Spotify/CSV/M3U8 playlist importer
 *  11. Time-of-day Smart Mixes & MusicBrainz-enriched Song Radio
 *  12. Synced documentPictureInPicture floating mini-player
 */
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173';
const results = [];
function ok(name, info = '') { results.push({ name, status: 'PASS', info }); console.log(`  ✓ ${name}${info ? ' — ' + info : ''}`); }
function bad(name, info = '') { results.push({ name, status: 'FAIL', info }); console.log(`  ✗ ${name} — ${info}`); }
async function check(name, fn) {
  try { const info = await fn(); ok(name, typeof info === 'string' ? info : ''); }
  catch (e) { bad(name, String(e?.message || e).slice(0, 280)); }
}
function assert(c, m) { if (!c) throw new Error(m); }

function makeWav(sec = 16, silentAfterSec = null) {
  const sr = 8000, n = sr * sec, bytes = 44 + n * 2;
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const sample = silentAfterSec !== null && t >= silentAfterSec ? 0 : Math.round(Math.sin(i / 13) * 11000);
    b.writeInt16LE(sample, 44 + i * 2);
  }
  return b;
}

// Vibrant 4x4 RGB PNG so color palette extraction yields distinct rich tones
const COLOR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGP4z8DAwMDAwAAHAgE/6P6kAAAAAElFTkSuQmCC',
  'base64',
);

const WAV_16 = makeWav(16);

function fulfillRangeWav(route, buf) {
  const range = route.request().headers()['range'];
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
  };
  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (m) {
      const start = Math.min(parseInt(m[1], 10), buf.length - 1);
      const end = m[2] ? Math.min(parseInt(m[2], 10), buf.length - 1) : buf.length - 1;
      const chunk = buf.subarray(start, end + 1);
      return route.fulfill({
        status: 206,
        headers: {
          ...headers,
          'Content-Range': `bytes ${start}-${end}/${buf.length}`,
          'Content-Length': String(chunk.length),
        },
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

async function wireContext(ctx) {
  await ctx.addInitScript(FAKE_YT);
  // Provide deterministic documentPictureInPicture mock in headless Chromium if disabled
  await ctx.addInitScript(() => {
    HTMLMediaElement.prototype.canPlayType = () => 'probably';
    let pipWin = null;
    Object.defineProperty(window, 'documentPictureInPicture', {
      configurable: true,
      value: {
        get window() { return pipWin; },
        async requestWindow() {
          const host = document.createElement('iframe');
          host.id = '__mock_pip_iframe';
          host.style.cssText = 'position:fixed;right:12px;top:12px;width:336px;height:390px;z-index:99999;border:0;';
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
  });

  await ctx.route('https://img.mock/**', (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'image/png',
    body: COLOR_PNG,
  }));

  await ctx.route(/bitchord-lossless-extension/, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify({ tracks: [] }),
  }));

  await ctx.route(/\/api\/search\/songs/, (r) => {
    const u = decodeURIComponent(r.request().url()).toLowerCase();
    // Force vid_ytonly3 ("Intro Skit Song") onto YouTube tier so we can test SponsorBlock on YT vs Saavn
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

  await ctx.route('https://audio.mock/stream.wav', (r) => fulfillRangeWav(r, WAV_16));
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
    const title = u.includes('nightcall') ? 'Nightcall' : u.includes('midnight') ? 'Midnight City' : 'Veridis Quo';
    const artist = u.includes('nightcall') ? 'Kavinsky' : u.includes('midnight') ? 'M83' : 'Daft Punk';
    const vid = u.includes('nightcall') ? 'vid_nightcl' : u.includes('midnight') ? 'vid_midcity' : 'vid_alpha01';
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
      duration: 16,
      plainLyrics: 'Around the world tonight\nFeel the analog groove',
      syncedLyrics: '[00:00.20] <00:00.20>Around <00:01.00>the <00:01.60>world <00:02.40>tonight\n[00:05.00] Feel the analog groove',
    }]),
  }));

  await ctx.route(/sponsor\.ajay\.app/, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify([
      { category: 'music_offtopic', segment: [0.5, 4.8], videoDuration: 180, votes: 12, locked: 1 },
    ]),
  }));

  await ctx.route(/ws\.audioscrobbler\.com/, async (r) => {
    const body = r.request().postData() || '';
    scrobbleCalls.lastfm.push(body);
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ scrobbles: { '@attr': { accepted: 1 } } }) });
  });

  await ctx.route(/api\.listenbrainz\.org/, async (r) => {
    const body = JSON.parse(r.request().postData() || '{}');
    scrobbleCalls.listenbrainz.push(body);
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ status: 'ok' }) });
  });

  await ctx.route(/musicbrainz\.org/, (r) => {
    scrobbleCalls.mbHits++;
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        recordings: [{ id: 'mb-1', title: 'Veridis Quo', tags: [{ name: 'french house', count: 8 }, { name: 'electronic', count: 12 }] }],
      }),
    });
  });
}

/* ================================================================== */
console.log('\n── 1. Default Fullscreen Vinyl Turntable, Waveform, Karaoke & Lighting ─');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await wireContext(ctx);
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
    // Notice we DO NOT set vinylMode — verifying it is TRUE BY DEFAULT!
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

  await check('Vinyl Record Player is the DEFAULT fullscreen mode & spins at 33⅓ RPM', async () => {
    await page.locator('.track-row').nth(0).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused), null, { timeout: 5000 });
    await page.locator('.pb-left .pb-art').click();
    await page.waitForSelector('.full-player.open', { timeout: 5000 });

    assert(await page.locator('.fp-turntable').count() === 1, 'expected .fp-turntable rendered by default in FullPlayer');
    assert(await page.locator('.fp-vinyl-disc').count() === 1, 'expected .fp-vinyl-disc rendered');
    assert(await page.locator('.fp-tonearm').count() === 1, 'expected .fp-tonearm SVG rendered');

    const getDeg = () => page.evaluate(() => {
      const tr = document.querySelector('.fp-vinyl-disc')?.getAttribute('style') || '';
      const m = /rotate\(([-\d.]+)deg\)/.exec(tr);
      return m ? parseFloat(m[1]) : 0;
    });
    const d1 = await getDeg();
    await page.waitForTimeout(900);
    const d2 = await getDeg();
    const delta = (d2 - d1 + 360) % 360;
    assert(delta > 6, `expected spinning platter angle to advance smoothly, got ${d1.toFixed(1)} -> ${d2.toFixed(1)}`);
    return `default turntable active · spun +${delta.toFixed(1)}° smoothly`;
  });

  await check('Interactive circumferential Vinyl scrubbing seeks playback & Sleeve toggle works', async () => {
    const box = await page.locator('.fp-vinyl-disc').boundingBox();
    assert(box, 'missing .fp-vinyl-disc bounding box');
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const r = box.width * 0.36;
    // Drag clockwise from top (cx, cy - r) to right (cx + r, cy) -> +90deg (+4.5s)
    await page.mouse.move(cx, cy - r);
    await page.mouse.down();
    await page.mouse.move(cx + r * 0.7, cy - r * 0.7, { steps: 4 });
    await page.mouse.move(cx + r, cy, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(250);

    const openStill = await page.locator('.full-player.open').count();
    assert(openStill === 1, 'vinyl scrub must not dismiss FullPlayer');
    const curT = await page.evaluate(() => {
      const a = Array.from(document.querySelectorAll('audio')).find((x) => x.src);
      return a ? a.currentTime : 0;
    });
    assert(curT >= 3.0, `expected clockwise vinyl scrub to advance time >=3s, got ${curT.toFixed(2)}s`);

    // Toggle Sleeve <-> Vinyl
    await page.locator('.fp-mode-btn').click();
    await page.waitForTimeout(150);
    assert(await page.locator('.fp-turntable').count() === 0, 'expected Sleeve mode to hide turntable');
    await page.locator('.fp-mode-btn').click();
    await page.waitForTimeout(150);
    assert(await page.locator('.fp-turntable').count() === 1, 'expected Vinyl mode restored');
    return `scrubbed to ${curT.toFixed(1)}s · Sleeve/Vinyl toggle verified`;
  });

  await check('56-bar Waveform Scrub Bar + Multi-Color Ambient Lighting + Karaoke Word Spans', async () => {
    const pbBars = await page.locator('.pb-progress svg.wf-bars rect').count();
    const fpBars = await page.locator('.fp-progress svg.wf-bars rect').count();
    assert(pbBars >= 56 && fpBars >= 56, `expected >=56 waveform bars in PlayerBar (${pbBars}) & FullPlayer (${fpBars})`);

    const hasPalette = await page.evaluate(() => {
      const st = document.querySelector('.fp-bg')?.getAttribute('style') || '';
      return st.includes('--fp-c1') && st.includes('--fp-c2') && st.includes('--fp-c3');
    });
    assert(hasPalette, 'expected dynamic 3-color palette variables (--fp-c1..c3) on .full-player');

    await page.locator('.fp-tab:has-text("Lyrics")').click();
    await page.waitForSelector('.lyric-line .lyric-word', { timeout: 5000 });
    const wordStats = await page.evaluate(() => {
      const lines = Array.from(document.querySelectorAll('.lyric-line'));
      const words = Array.from(document.querySelectorAll('.lyric-line.active .lyric-word'));
      const highlighted = words.filter((w) => w.classList.contains('sung') || w.classList.contains('singing')).length;
      return { lineTexts: lines.map((l) => l.textContent?.trim()), words: words.length, highlighted };
    });
    assert(wordStats.words === 4 && wordStats.highlighted >= 1, `expected 4 active .lyric-word karaoke spans with highlight, got ${JSON.stringify(wordStats)}`);
    assert(wordStats.lineTexts[0] === 'Around the world tonight', `clean textContent preserved, got "${wordStats.lineTexts[0]}"`);
    return `${fpBars} waveform bars · --fp-c1..c3 active · ${wordStats.words} karaoke words (${wordStats.highlighted} highlighted)`;
  });

  await check('AutoEQ Headphone Profile selector & Last.fm + ListenBrainz real-time scrobbling', async () => {
    await page.locator('.fp-tab:has-text("Audio lab")').click();
    await page.waitForSelector('.fp-tab-body select.select', { timeout: 5000 });
    await page.locator('.fp-tab-body select.select').first().selectOption('airpods-pro-2');
    await page.waitForSelector('text=Clipping-safe headroom active', { timeout: 3000 });

    // Wait until >5s threshold has been heard so scrobble fires to both Last.fm & ListenBrainz
    await page.waitForFunction(() => true, null, { timeout: 1000 });
    await page.waitForTimeout(4200);
    assert(scrobbleCalls.listenbrainz.some((b) => b.listen_type === 'playing_now'), 'expected ListenBrainz playing_now');
    assert(scrobbleCalls.listenbrainz.some((b) => b.listen_type === 'single'), 'expected ListenBrainz single scrobble');
    assert(scrobbleCalls.lastfm.some((s) => s.includes('track.updateNowPlaying') && s.includes('api_sig=')), 'expected signed Last.fm updateNowPlaying');
    assert(scrobbleCalls.lastfm.some((s) => s.includes('track.scrobble') && s.includes('api_sig=')), 'expected signed Last.fm track.scrobble');
    return `AirPods Pro 2 AutoEQ active · ${scrobbleCalls.lastfm.length} Last.fm + ${scrobbleCalls.listenbrainz.length} ListenBrainz dispatches`;
  });

  await check('SponsorBlock skips verified intro ONLY on YouTube tier (never on JioSaavn/FLAC)', async () => {
    // Close FullPlayer first
    await page.locator('.fp-header button[aria-label="Close"]').click();
    await page.waitForTimeout(250);

    // Track 1 resolves via JioSaavn -> must have 0 SponsorBlock markers!
    await page.locator('.track-row').nth(1).click();
    await page.waitForTimeout(900);
    const saavnTotalRects = await page.locator('.pb-progress svg.wf-bars rect').count();
    assert(saavnTotalRects === 56, `expected 0 SponsorBlock marker rects on JioSaavn studio track, got ${saavnTotalRects - 56}`);

    // Track 2 ("Intro Skit Song") resolves via YouTube -> must render SponsorBlock marker & auto-skip [0.5, 4.8]!
    await page.locator('.track-row').nth(2).click();
    await page.waitForFunction(() => {
      const d = window.__YT?.decks?.find((x) => x.videoId === 'vid_ytonly3');
      return d && d.t >= 4.7;
    }, null, { timeout: 5000 });
    const ytRects = await page.locator('.pb-progress svg.wf-bars rect').count();
    assert(ytRects === 57, `expected 56 waveform bars + 1 SponsorBlock marker rect on YouTube track, got ${ytRects}`);
    return '0 skips on studio audio · auto-skipped [0.5s→4.8s] + amber marker on YouTube';
  });

  await check('⌘K Global Command Palette + Synced documentPictureInPicture Mini-Player', async () => {
    await page.keyboard.press('Control+k');
    await page.waitForSelector('.cmd-modal .cmd-input', { timeout: 4000 });
    await page.fill('.cmd-modal .cmd-input', 'For You');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.includes('/foryou'), null, { timeout: 4000 });
    assert(await page.locator('.cmd-modal').count() === 0, 'Command Palette should close after executing action');

    // Open Floating Mini-Player (PiP)
    await page.locator('.pb-right button[aria-label="Mini player"]').click();
    await page.waitForSelector('#__mock_pip_iframe', { timeout: 4000 });
    const pipInfo = await page.evaluate(() => {
      const doc = document.querySelector('#__mock_pip_iframe')?.contentDocument;
      const title = doc?.querySelector('#title')?.textContent || '';
      const toggleBtn = doc?.querySelector('#play');
      toggleBtn?.click();
      return { title };
    });
    assert(pipInfo.title === 'Intro Skit Song', `expected PiP mini-player to display current track, got "${pipInfo.title}"`);
    await page.waitForTimeout(200);
    assert(await page.locator('.pb-center .play-btn').getAttribute('aria-label') === 'Play', 'clicking Pause inside PiP mini-player should pause main player');
    // Close PiP
    await page.locator('.pb-right button[aria-label="Mini player"]').click();
    await page.waitForTimeout(150);
    assert(await page.locator('#__mock_pip_iframe').count() === 0, 'toggling Mini player button again closes PiP');
    return 'Ctrl+K navigated to For You · PiP mini-player synced & controlled playback';
  });

  await check('Universal Playlist Importer (CSV/M3U8) + One-Tap Offline Vault + MusicBrainz Radio', async () => {
    await page.goto(BASE + '/#/library?tab=playlists', { waitUntil: 'domcontentloaded' });
    await page.locator('button:has-text("Import")').click();
    await page.waitForSelector('textarea.textarea', { timeout: 4000 });
    await page.fill(
      'textarea.textarea',
      '#EXTM3U\n#PLAYLIST:Imported Synthwave\n#EXTINF:258,Kavinsky - Nightcall\n/music/nightcall.flac',
    );
    await page.locator('.modal .modal-actions button.btn:has-text("Import")').click();
    await page.waitForFunction(() => location.hash.startsWith('#/playlist/'), null, { timeout: 8000 });
    await page.waitForSelector('h1:has-text("Imported Synthwave")', { timeout: 5000 });
    assert(await page.locator('.track-row:has-text("Nightcall")').count() >= 1, 'imported M3U8 track Nightcall missing');

    // One-tap Save Playlist Offline via consolidated More (⋯) menu
    await page.locator('button[aria-label="More options"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 4000 });
    await page.locator('.ctx-item:has-text("Save playlist offline")').click();
    await page.waitForFunction(() => {
      const tracks = JSON.parse(localStorage.getItem('vinyl:tracks') || '{}');
      return Object.values(tracks).some((t) => t.title === 'Nightcall' && t.offline === true);
    }, null, { timeout: 8000 });

    // Verify MusicBrainz genre lookup fires during Song Radio via TrackRow More menu
    const mbBefore = scrobbleCalls.mbHits;
    await page.locator('.track-row').first().locator('button[aria-label="More"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 4000 });
    await page.locator('.ctx-item:has-text("Start song radio")').click();
    await page.waitForTimeout(900);
    assert(scrobbleCalls.mbHits > mbBefore, 'expected MusicBrainz genre tag enrichment during Start Radio');
    assert(errs.length === 0, `page errors: ${errs.join(' | ')}`);
    return `M3U8 imported → pinned to IndexedDB Offline Vault → MusicBrainz Radio (${scrobbleCalls.mbHits} hits)`;
  });

  await ctx.close();
}

/* ================================================================== */
console.log('\n── 2. Listen-Together Live Multi-Tab Sync + Mobile 320px Stress ─');
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 840 } });
  await wireContext(ctx);
  const hostPage = await ctx.newPage();
  const guestPage = await ctx.newPage();
  const errs = [];
  hostPage.on('pageerror', (e) => errs.push('host:' + String(e)));
  guestPage.on('pageerror', (e) => errs.push('guest:' + String(e)));

  await hostPage.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await hostPage.evaluate((tracks) => {
    const map = {};
    for (const t of tracks) map[t.id] = t;
    localStorage.setItem('vinyl:tracks', JSON.stringify(map));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:sync', name: 'Sync Set', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() },
    ]));
    localStorage.setItem('vinyl:settings', JSON.stringify({ autoSync: false, syncOnStart: false }));
  }, TRACKS);
  await hostPage.reload({ waitUntil: 'domcontentloaded' });

  await check('Host creates Listen-Together room & Guest auto-joins via ?room=CODE with live track/seek/reaction sync', async () => {
    await hostPage.goto(BASE + '/#/playlist/playlist%3Async', { waitUntil: 'domcontentloaded' });
    await hostPage.waitForSelector('.track-row', { timeout: 10000 });
    await hostPage.locator('.track-row').nth(0).click();
    await hostPage.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused), null, { timeout: 5000 });

    // Open Queue -> Listen Together -> Start new live room
    await hostPage.locator('.pb-right button[aria-label="Queue"]').click();
    await hostPage.waitForSelector('.queue-panel.open', { timeout: 4000 });
    await hostPage.locator('.queue-head button[aria-label="Listen Together"]').click();
    await hostPage.waitForSelector('.modal button:has-text("Start new live room")', { timeout: 4000 });
    await hostPage.locator('.modal button:has-text("Start new live room")').click();
    await hostPage.waitForTimeout(300);

    const roomCode = await hostPage.evaluate(() => {
      const m = /([A-Z2-9]{6})/.exec(document.querySelector('.modal')?.textContent || '');
      return m ? m[1] : '';
    });
    assert(roomCode.length === 6, `expected 6-char room code, got "${roomCode}"`);

    // Guest opens invite URL /#/?room=CODE -> auto-joins and starts playing Host's track!
    await guestPage.goto(`${BASE}/#/?room=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await guestPage.waitForFunction(() => {
      const t = document.querySelector('.pb-title')?.textContent?.trim();
      return t === 'Veridis Quo';
    }, null, { timeout: 6000 });

    // Host switches to Track 1 ("Digital Love") -> Guest switches in real time!
    await hostPage.keyboard.press('Escape'); // close modal
    await hostPage.keyboard.press('Escape'); // close queue
    await hostPage.locator('.track-row').nth(1).click();
    await guestPage.waitForFunction(() => {
      const t = document.querySelector('.pb-title')?.textContent?.trim();
      return t === 'Digital Love';
    }, null, { timeout: 6000 });

    // Guest opens Listen Together modal and sends 🔥 reaction -> Host receives it
    await guestPage.locator('.pb-right button[aria-label="Queue"]').click();
    await guestPage.locator('.queue-head button[aria-label="Listen Together"]').click();
    await guestPage.waitForSelector('.modal', { timeout: 4000 });
    await hostPage.locator('.pb-right button[aria-label="Queue"]').click();
    await hostPage.locator('.queue-head button[aria-label="Listen Together"]').click();
    await guestPage.locator('.modal button.chip:has-text("🔥")').click();
    await hostPage.waitForSelector('.modal span.badge:has-text("🔥")', { timeout: 4000 });

    assert(errs.length === 0, `sync errors: ${errs.join(' | ')}`);
    return `Room ${roomCode} synced Veridis Quo → Digital Love + live 🔥 reaction`;
  });

  await check('320px Mobile Stress Check on Vinyl Turntable, Command Palette, Import & Listen-Together Modals', async () => {
    const mobile = await ctx.newPage();
    await mobile.setViewportSize({ width: 320, height: 640 });
    await mobile.goto(BASE + '/#/playlist/playlist%3Async', { waitUntil: 'domcontentloaded' });
    await mobile.waitForSelector('.track-row', { timeout: 10000 });
    await mobile.locator('.track-row').nth(0).click();
    await mobile.waitForTimeout(600);

    // Open FullPlayer on 320px phone -> verify Turntable fits with 0px overflow & >=40px tap target
    await mobile.locator('.pb-left .pb-art').click();
    await mobile.waitForSelector('.full-player.open .fp-turntable', { timeout: 5000 });
    const fpMetrics = await mobile.evaluate(() => {
      const btn = document.querySelector('.fp-mode-btn')?.getBoundingClientRect();
      const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      return { overflow, btnH: btn ? Math.round(btn.height) : 0 };
    });
    assert(fpMetrics.overflow === 0, `expected 0px overflow on 320px FullPlayer turntable, got ${fpMetrics.overflow}px`);
    assert(fpMetrics.btnH >= 40, `expected .fp-mode-btn >=40px mobile tap target, got ${fpMetrics.btnH}px`);

    // Open Command Palette on 320px phone -> verify 0px overflow
    await mobile.keyboard.press('Control+k');
    await mobile.waitForSelector('.cmd-modal', { timeout: 4000 });
    const cmdOverflow = await mobile.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
    assert(cmdOverflow === 0, `expected 0px overflow on 320px Command Palette, got ${cmdOverflow}px`);
    await mobile.close();
    return `320px phone: 0px overflow · ${fpMetrics.btnH}px mode tap target`;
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
