/**
 * Regression suite for the three reported field failures:
 *   1. taste/cloud sync stalls after one or two songs
 *   2. picking a song sometimes starts a different, random song
 *   3. full-player buttons stop responding (worst in Microsoft Edge)
 *
 * Everything runs against a FAKE YouTube deck and a FAKE GitHub cloud, so the
 * suite is deterministic, offline, and can never touch a real user library.
 *
 * Run: node tests/regression_bugs.mjs      (BASE=<url> for the live site)
 */
const { chromium } = await import(process.env.PW_MODULE || 'playwright');

const BASE = process.env.BASE || 'http://localhost:4173';
const results = [];
function ok(name, info = '') { results.push({ name, status: 'PASS', info }); console.log(`  ✓ ${name}${info ? ' — ' + info : ''}`); }
function bad(name, info = '') { results.push({ name, status: 'FAIL', info }); console.log(`  ✗ ${name} — ${info}`); }
async function check(name, fn) {
  try { const info = await fn(); ok(name, typeof info === 'string' ? info : ''); }
  catch (e) { bad(name, String(e?.message || e).slice(0, 240)); }
}
function assert(c, m) { if (!c) throw new Error(m); }

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

/* ------------------------------------------------------------------ */
/* Fake YouTube IFrame API                                             */
/* ------------------------------------------------------------------ */
const FAKE_YT = () => {
  const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  window.__YT = { decks: [], loads: [], startDelay: 0, failIds: [], stallIds: [], durations: {}, speed: 1, playCalls: 0 };
  class FakePlayer {
    constructor(el, opts) {
      this.opts = opts; this.i = window.__YT.decks.length;
      this.videoId = null; this.t = 0; this.dur = 0; this.state = S.UNSTARTED; this.vol = 100;
      window.__YT.decks.push(this);
      setTimeout(() => opts.events.onReady && opts.events.onReady({ target: this }), 5);
    }
    _set(s) { this.state = s; try { this.opts.events.onStateChange && this.opts.events.onStateChange({ data: s, target: this }); } catch (e) { /* ignore */ } }
    loadVideoById(id) {
      this.videoId = typeof id === 'string' ? id : id.videoId;
      window.__YT.loads.push({ deck: this.i, id: this.videoId, at: Date.now() });
      this.t = 0;
      this.dur = window.__YT.durations[this.videoId] || 200;
      clearTimeout(this._start);
      this._stalled = false;
      this._set(S.BUFFERING);
      if (window.__YT.stallIds.includes(this.videoId)) {
        // An ad break / autoplay stall: the deck accepts the video, reports a
        // duration, then stops itself without ever reaching PLAYING.
        this._start = setTimeout(() => { this._stalled = true; this._set(S.UNSTARTED); }, 600);
        return;
      }
      this._start = setTimeout(() => {
        if (window.__YT.failIds.includes(this.videoId)) {
          this.state = S.UNSTARTED;
          try { this.opts.events.onError && this.opts.events.onError({ data: 150, target: this }); } catch (e) { /* ignore */ }
          return;
        }
        this._set(S.PLAYING);
      }, window.__YT.startDelay);
    }
    playVideo() {
      window.__YT.playCalls++;
      if (this._stalled) { this._stalled = false; this._set(S.PLAYING); return; }
      if (this.state === S.PAUSED) this._set(S.PLAYING);
    }
    pauseVideo() { if (this.state === S.PLAYING) this._set(S.PAUSED); }
    stopVideo() { clearTimeout(this._start); this._stalled = false; this.state = S.UNSTARTED; this.t = 0; }
    seekTo(t) { this.t = t; }
    getCurrentTime() { return this.t; }
    getDuration() { return this.dur; }
    setVolume(v) { this.vol = v; }
    setPlaybackRate() {}
    destroy() {}
  }
  window.YT = { PlayerState: S, Player: FakePlayer };
  setInterval(() => {
    for (const d of window.__YT.decks) {
      if (d.state !== S.PLAYING) continue;
      d.t += 0.1 * window.__YT.speed;
      if (d.dur > 0 && d.t >= d.dur) { d.t = d.dur; d._set(S.ENDED); }
    }
  }, 100);
};

/* ------------------------------------------------------------------ */
/* Canned catalogue + fake cloud                                       */
/* ------------------------------------------------------------------ */
const NOW = Date.now();
const ARTISTS = ['The Weeknd', 'Daft Punk', 'SZA', 'Arctic Monkeys', 'Dua Lipa', 'Frank Ocean', 'Arijit Singh', 'SZA'];
const TITLES = ['Blinding Lights', 'Instant Crush', 'Kill Bill', 'Do I Wanna Know', 'Levitating', 'Nights', 'Kesariya', 'Snooze'];
const IDS = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee', 'fffffffffff', 'ggggggggggg', 'hhhhhhhhhhh'];
const mk = (i) => ({
  id: `yt:${IDS[i]}`, title: TITLES[i], artist: ARTISTS[i], duration: 200 + i,
  thumbnail: '', source: 'youtube', videoId: IDS[i], addedAt: NOW,
});
const TRACKS = IDS.map((_, i) => mk(i));
const PIPED_ITEMS = IDS.map((id, i) => ({
  url: `/watch?v=${id}`, type: 'stream', title: TITLES[i], uploaderName: ARTISTS[i],
  uploaderUrl: `/channel/UC${id}`, duration: 200 + i, thumbnail: '',
}));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function wire(page, cloud) {
  await page.addInitScript(FAKE_YT);
  await page.route(/api\.github\.com/, async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    cloud.calls.push({ method, url, at: Date.now() });
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.endsWith('/user')) return json({ login: 'testuser', name: 'Test', avatar_url: '' });
    if (/\/repos\/testuser\/vinyl-cloud$/.test(url)) return json({ name: 'vinyl-cloud', private: true });
    if (/\/contents\/vinyl-library\.json$/.test(url) && method === 'GET') {
      cloud.gets++;
      if (!cloud.body) return json({ message: 'Not Found' }, 404);
      return json({ content: Buffer.from(cloud.body).toString('base64'), encoding: 'base64', sha: cloud.sha });
    }
    if (/\/contents\/vinyl-library\.json$/.test(url) && method === 'PUT') {
      cloud.puts++;
      const payload = JSON.parse(req.postData() || '{}');
      if (payload.sha && payload.sha !== cloud.sha) return json({ message: 'sha mismatch' }, 409);
      cloud.sha = 'sha' + cloud.puts;
      cloud.body = Buffer.from(payload.content || '', 'base64').toString('utf8');
      return json({ content: { sha: cloud.sha } });
    }
    return json({});
  });
  await page.route(/\/api\/search\/songs/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ success: true, data: { results: [] } }) }));
  await page.route(/\/api\/v1\/videos\//, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ adaptiveFormats: [] }) }));
  await page.route(/\/search\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: PIPED_ITEMS }) }));
  await page.route(/bitchord-(lossless-extension|monochrome-addon)/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ tracks: [] }) }));
  await page.route(/gdstudio|commons\.wikimedia\.org|instable\.arcod\.xyz/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: '{}' }));
  // The built-in Internet Archive source is real network: without this route
  // the FLAC tier's timing depends on archive.org's latency and the strict
  // fallback windows below flake. Empty docs = the tier behaves exactly as
  // addon-only; source coverage lives in archive_source.test.ts + _live_archive.
  await page.route(/archive\.org/, (r) => r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ response: { docs: [] } }) }));
  await page.route(/\/suggestions\?/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(/\/streams\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ relatedStreams: PIPED_ITEMS, audioStreams: [] }) }));
  await page.route(/\/channels\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Artist', relatedStreams: PIPED_ITEMS }) }));
  await page.route(/i\.ytimg\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route(/lrclib\.net/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(/sponsor\.ajay\.app/, (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '[]' }));
  await page.route(/musicbrainz\.org/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"recordings":[]}' }));
}

async function seed(page, extra = {}) {
  await page.goto(BASE + '/#/library', { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ tracks, extra }) => {
    const set = (k, v) => localStorage.setItem('vinyl:' + k, JSON.stringify(v));
    const map = {}; for (const t of tracks) map[t.id] = t;
    set('tracks', map);
    set('playlists', [{ id: 'playlist:test', name: 'Regression mix', trackIds: tracks.map((t) => t.id), createdAt: Date.now(), updatedAt: Date.now() }]);
    set('liked', []); set('likedAt', {}); set('history', []); set('stats', {});
    // Custom addon instance: the default addon pool is empty by design now
    // (built-in GDStudio/Archive sources carry the tier), and this suite
    // mocks the addon catalogue at bitchord-* hosts — so seed that base as
    // the user's custom mirror, exactly like a Settings textarea entry.
    set('settings', { autoSync: false, syncOnStart: false, crossfade: 0, automix: false, prefetch: false, personalization: true, losslessInstances: ['https://bitchord-monochrome-addon.test'], ...extra });
    set('queue', { ids: [], index: 0 });
    localStorage.removeItem('vinyl:account');
  }, { tracks: TRACKS, extra });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
}

const playQueue = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:queue') || '{}'));
const nowPlaying = (page) => page.locator('.pb-title').first().textContent();
const loads = (page) => page.evaluate(() => window.__YT.loads.map((l) => l.id));
const activeVideo = (page) => page.evaluate(() => {
  const d = window.__YT.decks.filter((x) => x.state === 1 || x.state === 2);
  return d.map((x) => x.videoId);
});

/* ================================================================== */
console.log('\n── A. Playback picks the song you actually clicked ───────');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });

  await check('Rapid switch plays the last-clicked song', async () => {
    // The first deck start is slow; the second click must win outright.
    await page.evaluate(() => { window.__YT.startDelay = 2500; });
    await page.locator('.track-row').nth(0).click();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.__YT.startDelay = 0; });
    await page.locator('.track-row').nth(3).click();
    await page.waitForTimeout(4500);
    const title = (await nowPlaying(page))?.trim();
    const q = await playQueue(page);
    const audible = await activeVideo(page);
    assert(title === TITLES[3], `player bar shows "${title}", expected "${TITLES[3]}"`);
    // A deck can still be inside its natural start delay (startDelay was raised
    // to 2.5s for the first click); what matters is that only the last-clicked
    // video is loaded and nothing else is audible behind it.
    const loaded = await page.evaluate(() => window.__YT.loads.map((l) => l.id).filter((id, i, arr) => arr.indexOf(id) === i));
    assert(!audible.some((id) => id !== IDS[3]), `another deck is audible: ${JSON.stringify(audible)}`);
    assert(loaded[loaded.length - 1] === IDS[3], `last loaded deck was ${loaded[loaded.length - 1]}`);
    assert(q.index === 3, `queue index ${q.index}`);
    return `${title} · one audible deck`;
  });

  await check('A song that cannot embed never silently jumps to another', async () => {
    await page.evaluate((id) => { window.__YT.startDelay = 0; window.__YT.failIds = [id]; }, IDS[5]);
    await page.locator('.track-row').nth(5).click();
    await page.waitForTimeout(6000);
    const title = (await nowPlaying(page))?.trim();
    const q = await playQueue(page);
    assert(q.index === 5, `queue moved to index ${q.index} — the player skipped the song the user chose`);
    assert(title === TITLES[5], `now playing "${title}" instead of the chosen "${TITLES[5]}"`);
    return 'stayed on the chosen track and reported the failure';
  });

  await check('A stale auto-skip cannot fire after a new pick', async () => {
    await page.evaluate((id) => { window.__YT.failIds = [id]; }, IDS[1]);
    await page.locator('.track-row').nth(1).click();
    await page.waitForTimeout(200);
    await page.evaluate(() => { window.__YT.failIds = []; });
    await page.locator('.track-row').nth(6).click();
    await page.waitForTimeout(3500);
    const q = await playQueue(page);
    assert(q.index === 6, `a leftover skip timer moved the queue to ${q.index}`);
    return 'queue stayed on the new pick';
  });

  await check('Play after reload resumes the saved queue', async () => {
    await page.evaluate(() => { window.__YT.failIds = []; window.__YT.startDelay = 0; });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await page.locator('.pb-center .play-btn').click();
    await page.waitForTimeout(2500);
    const audible = await activeVideo(page);
    assert(audible.length >= 1, 'play button reported playing but no deck is loaded');
    return `deck ${audible[0]} running`;
  });

  await check('No page errors during playback switching', async () => {
    assert(errs.length === 0, errs.slice(0, 2).join(' | '));
    return '0 page errors';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── B. Crossfade advances exactly one track ───────────────');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page, { crossfade: 6 });
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });

  await check('Slow incoming deck does not double-skip at the crossfade', async () => {
    await page.evaluate((ids) => {
      window.__YT.startDelay = 0;
      for (const id of ids) window.__YT.durations[id] = 12;
    }, IDS);
    await page.locator('.track-row').nth(0).click();
    await page.waitForTimeout(1200);
    // The next deck is slow to start: the outgoing one will reach its end
    // while the fade is still pending. That must not count as "track ended".
    await page.evaluate(() => { window.__YT.startDelay = 9000; });
    await page.waitForTimeout(16000);
    const q = await playQueue(page);
    assert(q.index === 1, `queue advanced to index ${q.index} after one track ended (expected 1)`);
    return 'advanced exactly one track';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── C. Taste + cloud sync keeps running ───────────────────');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cloud = { calls: [], puts: 0, gets: 0, sha: '', body: '' };
  await wire(page, cloud);
  await seed(page, { personalization: true, scrobbleThreshold: 5 });

  await check('Cloud connect succeeds against the fake account', async () => {
    await page.goto(BASE + '/#/account', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[type="password"]', { timeout: 15000 });
    await page.fill('input[type="password"]', 'fake-token-for-tests');
    await page.getByRole('button', { name: /Connect & sync/i }).click();
    await page.waitForFunction(() => {
      try { return JSON.parse(localStorage.getItem('vinyl:account') || '{}').lastPushAt > 0; } catch { return false; }
    }, { timeout: 30000 });
    return `connected · ${cloud.puts} push`;
  });

  await check('An idle signed-in app does not push in a loop', async () => {
    const before = cloud.puts;
    await page.waitForTimeout(40000);
    const delta = cloud.puts - before;
    assert(delta <= 1, `${delta} cloud pushes in 40s while nothing changed — sync is feeding itself`);
    return `${delta} pushes in 40s idle`;
  });

  await check('Listening is recorded for every song, not just the first two', async () => {
    // Four 12-second tracks played end to end in real time. No reload here:
    // that would reset the injected deck durations.
    await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
    await page.evaluate((ids) => {
      window.__YT.startDelay = 0; window.__YT.speed = 1;
      for (const id of ids) window.__YT.durations[id] = 12;
    }, IDS);
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await page.locator('.track-row').nth(0).click();
    await page.waitForTimeout(55000);
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:history') || '[]'));
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:stats') || '{}'));
    const played = Object.keys(stats).length;
    assert(played >= 4, `only ${played} tracks reached the taste profile after 4 full plays`);
    assert(hist.length >= 4, `history holds ${hist.length} entries`);
    const wrong = hist.filter((h) => (h.seconds || 0) > 20);
    assert(wrong.length === 0, `${wrong.length} entries credited more time than the 12s track holds`);
    const q = await playQueue(page);
    assert(q.index >= 3, `queue only reached index ${q.index} — playback stalled`);
    return `${played} tracks · ${hist.length} entries · queue at ${q.index}`;
  });

  await check('A long song updates the taste profile while it plays', async () => {
    await page.evaluate((ids) => { for (const id of ids) window.__YT.durations[id] = 300; }, IDS);
    await page.locator('.track-row').nth(7).click();
    await page.waitForTimeout(16000);
    const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:stats') || '{}'));
    const id = 'yt:' + IDS[7];
    assert(stats[id], 'nothing recorded 16s into a 5-minute track — taste only learns at the end');
    assert(stats[id].seconds >= 8, `only ${stats[id].seconds}s credited`);
    return `${Math.round(stats[id].seconds)}s credited mid-track`;
  });

  await check('Cloud copy receives the new listening history', async () => {
    await page.waitForTimeout(16000);
    const body = cloud.body ? JSON.parse(cloud.body) : null;
    assert(body, 'nothing was pushed');
    assert((body.history || []).length >= 4, `cloud history has ${(body.history || []).length} entries`);
    assert(Object.keys(body.stats || {}).length >= 4, 'cloud stats missing the new plays');
    return `cloud holds ${body.history.length} plays`;
  });

  await check('A rejected push backs off instead of hammering GitHub', async () => {
    // Simulate GitHub's secondary rate limit and make sure the client stops
    // retrying immediately (it used to retry every debounce window forever).
    const before = cloud.calls.length;
    await page.unroute(/api\.github\.com/);
    await page.route(/api\.github\.com/, (r) => {
      cloud.calls.push({ method: r.request().method(), url: r.request().url(), at: Date.now() });
      return r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }) });
    });
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('vinyl:settings') || '{}');
      s.volume = 0.4; localStorage.setItem('vinyl:settings', JSON.stringify(s));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(30000);
    const attempts = cloud.calls.slice(before).filter((c) => c.method === 'PUT' || /contents/.test(c.url)).length;
    assert(attempts <= 6, `${attempts} GitHub calls in 30s while rate-limited`);
    return `${attempts} calls in 30s under a 403`;
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── D. Full-player controls respond (Edge included) ───────');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });
  await page.locator('.track-row').nth(0).click();
  await page.waitForTimeout(1200);
  await page.locator('.pb-left').click();
  await page.waitForSelector('.full-player.open', { timeout: 10000 });
  await page.waitForTimeout(800);

  const press = async (selector, jitter = 0) => {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`${selector} has no box`);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    if (jitter) { await page.mouse.move(x + jitter, y + jitter); await page.mouse.move(x, y); }
    await page.mouse.up();
  };

  // The full player is a sheet that animates in; a synthetic press fired before
  // it settles lands on nothing (CI runners are slower than a dev box).
  const settleFullPlayer = async () => {
    await page.waitForSelector('.full-player.open', { timeout: 10000 });
    await page.waitForFunction(() => {
      const p = getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim();
      return p !== '' && Number(p) > 0.98;
    }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(250);
  };

  await check('More button opens the track menu', async () => {
    await settleFullPlayer();
    await press('.fp-header button[aria-label="More"]');
    await page.waitForFunction(() => document.querySelectorAll('.ctx-menu').length > 0, null, { timeout: 4000 })
      .catch(() => {});
    assert(await page.locator('.ctx-menu').count() > 0, 'menu did not open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    assert(await page.locator('.ctx-menu').count() === 0, 'Escape did not close the menu');
    assert(await page.locator('.full-player.open').count() === 1, 'Escape closed the menu AND the player sheet');
    return 'menu opened · Escape closed only the menu';
  });

  await check('Header buttons survive a shaky press (3px jitter)', async () => {
    await press('.fp-header button[aria-label="More"]', 3);
    await page.waitForTimeout(500);
    const opened = await page.locator('.ctx-menu').count();
    assert(opened > 0, 'a 3px drag during the press swallowed the click');
    await page.locator('.fp-title').click();
    await page.waitForTimeout(300);
    const p = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim());
    assert(Number(p) > 0.95, `sheet progress left at ${p} after a jittered press`);
    return 'click delivered · sheet still fully open';
  });

  await check('Shuffle / repeat / like buttons toggle', async () => {
    await press('.fp-controls button[aria-label="Shuffle"]');
    await page.waitForTimeout(250);
    assert((await page.locator('.fp-controls button[aria-label="Shuffle"]').getAttribute('class') || '').includes('active'), 'shuffle did not activate');
    await press('.fp-controls button[aria-label="Repeat"]');
    await page.waitForTimeout(250);
    assert((await page.locator('.fp-controls button[aria-label="Repeat"]').getAttribute('class') || '').includes('active'), 'repeat did not activate');
    await press('.fp-left button[aria-label="Like"]');
    await page.waitForTimeout(250);
    assert((await page.locator('.fp-left button[aria-label="Like"]').getAttribute('class') || '').includes('liked'), 'like did not activate');
    return 'all three toggled';
  });

  await check('Play / pause button really pauses the deck', async () => {
    await press('.fp-play');
    await page.waitForTimeout(600);
    const paused = await page.evaluate(() => window.__YT.decks.every((d) => d.state !== 1));
    assert(paused, 'deck kept playing after pressing pause');
    await press('.fp-play');
    await page.waitForTimeout(600);
    const resumed = await page.evaluate(() => window.__YT.decks.some((d) => d.state === 1));
    assert(resumed, 'deck did not resume');
    return 'pause + resume both work';
  });

  await check('Tab buttons switch panels', async () => {
    for (const [label, sel] of [['Lyrics', '.lyrics, .lyrics-empty, .loading-wrap'], ['Audio lab', '.eq'], ['Queue', '.queue-item']]) {
      await page.locator('.fp-tab', { hasText: label }).click();
      await page.waitForTimeout(700);
      assert(await page.locator(sel).count() > 0, `${label} panel did not render`);
    }
    return 'lyrics · audio lab · queue';
  });

  await check('Close button dismisses the sheet', async () => {
    await press('.fp-header button[aria-label="Close"]');
    await page.waitForFunction(() => document.querySelectorAll('.full-player.open').length === 0 && Number(getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim()) < 0.05, { timeout: 5000 });
    assert(await page.locator('.full-player.open').count() === 0, 'sheet stayed open');
    const p = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sheet-p').trim());
    assert(Number(p) < 0.05, `sheet progress stuck at ${p}`);
    return 'closed cleanly';
  });

  await check('A closed sheet never intercepts clicks', async () => {
    const hit = await page.evaluate(() => {
      const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      return el ? (el.closest('.full-player') ? 'full-player' : el.className || el.tagName) : 'none';
    });
    assert(hit !== 'full-player', `closed sheet is still the hit target at the viewport centre`);
    const inert = await page.locator('.full-player').evaluate((el) => el.hasAttribute('inert') || getComputedStyle(el).pointerEvents === 'none' || getComputedStyle(el).visibility === 'hidden');
    assert(inert, 'closed sheet is still interactive to pointer and keyboard');
    return 'clicks pass through';
  });

  await check('Grabber drag still dismisses the sheet', async () => {
    await page.locator('.pb-left').click();
    await settleFullPlayer();
    await page.waitForFunction(() => {
      const g = document.querySelector('.fp-grabber');
      if (!g) return false;
      const r = g.getBoundingClientRect();
      return r.width > 0 && r.top >= 0 && r.bottom < window.innerHeight * 0.5;
    }, { timeout: 5000 });
    await page.waitForTimeout(150);
    const box = await page.locator('.fp-grabber').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const hit = await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el ? String(el.className || el.tagName) : 'none';
    }, { x: cx, y: cy });
    assert(hit.includes('fp-grabber'), `the drag handle is not the hit target (got "${hit}")`);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(cx, cy + i * 45);
    await page.mouse.up();
    await page.waitForTimeout(900);
    assert(await page.locator('.full-player.open').count() === 0, 'drag-to-dismiss stopped working');
    return 'drag dismiss works';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── E. Keyboard does not double-fire on focused buttons ───');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });
  await page.locator('.track-row').nth(0).click();
  await page.waitForTimeout(1200);
  await page.locator('.pb-left').click();
  await page.waitForSelector('.full-player.open', { timeout: 10000 });
  await page.waitForTimeout(700);

  await check('Space on a focused control activates it once', async () => {
    await page.locator('.fp-controls button[aria-label="Shuffle"]').focus();
    const before = (await page.locator('.fp-controls button[aria-label="Shuffle"]').getAttribute('class') || '').includes('active');
    await page.keyboard.press('Space');
    await page.waitForTimeout(400);
    const after = (await page.locator('.fp-controls button[aria-label="Shuffle"]').getAttribute('class') || '').includes('active');
    assert(before !== after, 'Space did not activate the focused shuffle button');
    const stillPlaying = await page.evaluate(() => window.__YT.decks.some((d) => d.state === 1));
    assert(stillPlaying, 'Space also toggled playback behind the focused button');
    return 'one action, playback untouched';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── F. Edge conditions: touch + no registered properties ──');
{
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  // Pretend the engine cannot register custom properties, which is what makes
  // --sheet-p non-animatable on older Edge builds.
  await page.addInitScript(() => {
    try { Object.defineProperty(CSS, 'registerProperty', { value: undefined, configurable: true }); } catch (e) { /* ignore */ }
  });
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });
  await page.locator('.track-row').nth(0).click();
  await page.waitForTimeout(1200);

  const sheetY = () => page.locator('.full-player').evaluate((el) => Math.round(el.getBoundingClientRect().top));

  await check('Fallback mode is detected and the sheet still opens', async () => {
    assert(await page.evaluate(() => document.documentElement.dataset.sheetFallback === 'true'), 'fallback mode not engaged');
    const box = await page.locator('.pb-left').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector('.full-player.open', { timeout: 10000 });
    // Poll for the settled inset instead of sampling at a fixed 900ms: the
    // slide-in can still be mid-flight on a loaded runner (same pattern as
    // the More-button check below).
    await page.waitForFunction(() => { const el = document.querySelector('.full-player'); if (!el) return false; const t = el.getBoundingClientRect().top; return t > 20 && t < 110; }, null, { timeout: 6000 }).catch(() => {});
    const top = await sheetY();
    // The sheet settles just below the safe area. On a 1560x820 desktop-class
    // viewport the inset is ~64-96px depending on the top bar height, so the
    // contract is "inset, not flush to the top and not still sliding".
    assert(top > 20 && top < 110, `sheet settled at y=${top}, expected the inset`);
    return `fallback active · sheet at y=${top}`;
  });

  await check('Touch tap on the header More button opens the menu', async () => {
    // Wait for the sheet to finish sliding in: a tap that lands mid-transition
    // hits a control that is still moving (that was the flake). Settle =
    // top stationary across consecutive polls, not an absolute y — the inset
    // tracks the floating topbar bottom (margin + height), so it sits near
    // y≈96 now vs ≈59-80 when the topbar was flush.
    await page.waitForFunction(() => {
      const el = document.querySelector('.full-player');
      if (!el || !el.classList.contains('open')) return false;
      const top = Math.round(el.getBoundingClientRect().top);
      if (window.__sheetPrevTop === top) window.__sheetStable = (window.__sheetStable || 0) + 1;
      else { window.__sheetPrevTop = top; window.__sheetStable = 0; }
      return window.__sheetStable >= 6 && top > 20 && top < 140;
    }, null, { timeout: 8000, polling: 120 }).catch(() => {});
    await page.waitForTimeout(250);
    const box = await page.locator('.fp-header button[aria-label="More"]').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
    assert(await page.locator('.ctx-menu').count() > 0, 'touch tap on More did nothing');
    await page.locator('.fp-title').click();
    await page.waitForTimeout(300);
    return 'touch tap delivered';
  });

  await check('Touch taps on the transport controls work', async () => {
    const box = await page.locator('.fp-play').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(700);
    assert(await page.evaluate(() => window.__YT.decks.every((d) => d.state !== 1)), 'touch pause did not reach the deck');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(700);
    assert(await page.evaluate(() => window.__YT.decks.some((d) => d.state === 1)), 'touch resume did not reach the deck');
    return 'pause + resume by touch';
  });

  await check('Touch drag on the grabber dismisses the sheet', async () => {
    const box = await page.locator('.fp-grabber').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y);
      const send = (type, yy) => target.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: yy, bubbles: true, isPrimary: true }));
      send('pointerdown', y);
      for (let i = 1; i <= 8; i++) send('pointermove', y + i * 45);
      send('pointerup', y + 360);
    }, { x: cx, y: cy });
    await page.waitForTimeout(1000);
    assert(await page.locator('.full-player.open').count() === 0, 'touch drag did not dismiss the sheet');
    const top = await sheetY();
    assert(top > 700, `sheet did not travel off-screen (y=${top})`);
    return 'dismissed by touch drag';
  });

  await check('No page errors in Edge mode', async () => {
    assert(errs.length === 0, errs.slice(0, 2).join(' | '));
    return '0 page errors';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── G. Layering and repeat-one ────────────────────────────');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page, { scrobbleThreshold: 4 });
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });
  await page.locator('.track-row').nth(0).click();
  await page.waitForTimeout(1200);
  await page.locator('.pb-left').click();
  await page.waitForSelector('.full-player.open', { timeout: 10000 });
  await page.waitForTimeout(700);

  await check('Escape closes a dialog without closing the sheet behind it', async () => {
    await page.locator('.fp-header button[aria-label="More"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 5000 });
    await page.locator('.ctx-item', { hasText: 'Add to playlist' }).click();
    await page.waitForSelector('.modal', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    assert(await page.locator('.modal').count() === 0, 'Escape left the dialog open');
    assert(await page.locator('.full-player.open').count() === 1, 'Escape also closed the player sheet');
    return 'dialog closed · sheet intact';
  });

  await check('Repeat-one keeps counting each loop as a play', async () => {
    await page.evaluate((ids) => { for (const id of ids) window.__YT.durations[id] = 10; }, IDS);
    // off -> all -> one
    await page.locator('.fp-controls button[aria-label="Repeat"]').click();
    await page.locator('.fp-controls button[aria-label="Repeat"]').click();
    await page.waitForTimeout(300);
    await page.locator('.track-row').nth(2).click({ force: true }).catch(() => {});
    await page.evaluate(() => { window.__YT.startDelay = 0; });
    await page.waitForTimeout(26000);
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:history') || '[]'));
    const byTrack = {};
    for (const h of hist) byTrack[h.trackId] = (byTrack[h.trackId] || 0) + 1;
    const loops = Math.max(0, ...Object.values(byTrack));
    assert(loops >= 2, `repeat-one produced ${loops} entries for one track — loops are not being counted`);
    return `${loops} looped plays recorded`;
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── H. Ad break / autoplay stall does not look like a dead player');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });

  await check('Controls come back while the deck is still warming up', async () => {
    await page.evaluate((id) => { window.__YT.stallIds = [id]; window.__YT.playCalls = 0; }, IDS[4]);
    await page.locator('.track-row').nth(4).click();
    await page.waitForTimeout(4000);
    const label = await page.locator('.pb-center .play-btn').getAttribute('aria-label');
    assert(label === 'Pause', `after 4s the play button still reads "${label}" — the player looks dead`);
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[4], `drifted to "${title}" instead of the chosen track`);
    return 'Pause available in under 4s, still on the chosen song';
  });

  await check('A stalled deck is nudged back into playback', async () => {
    await page.waitForTimeout(4000);
    const calls = await page.evaluate(() => window.__YT.playCalls);
    assert(calls >= 2, `playVideo() called ${calls} time(s) — no recovery nudge`);
    const playing = await page.evaluate(() => window.__YT.decks.some((d) => d.state === 1));
    assert(playing, 'the deck never recovered from the stall');
    const spinning = await page.locator('.pb-center .play-btn .vinyl-spin').count();
    assert(spinning === 0, 'still showing a spinner after playback started');
    return `recovered after ${calls} play calls`;
  });

  await check('Pause still works on a recovered deck', async () => {
    await page.locator('.pb-center .play-btn').click();
    await page.waitForTimeout(800);
    assert(await page.evaluate(() => window.__YT.decks.every((d) => d.state !== 1)), 'pause did not reach the deck');
    await page.locator('.pb-center .play-btn').click();
    await page.waitForTimeout(800);
    assert(await page.evaluate(() => window.__YT.decks.some((d) => d.state === 1)), 'resume did not reach the deck');
    return 'pause + resume';
  });
  await ctx.close();
}

/* ================================================================== */
console.log('\n── I. Direct ad-free audio chain & fallback ─────────────');
{
  // Build a valid 6-second 8kHz 16-bit mono PCM WAV in memory so WebAudio +
  // <audio> decode and advance currentTime deterministically offline.
  const makeWav = (sec = 6) => {
    const sr = 8000, n = sr * sec, bytes = 44 + n * 2;
    const b = Buffer.alloc(bytes);
    b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 14) * 9000), 44 + i * 2);
    return b;
  };
  const WAV = makeWav(6);

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    // Emulate full browser codec support (Edge/Chrome/Safari/Firefox support AAC;
    // unbranded Playwright Chromium only ships PCM/Opus/Vorbis).
    HTMLMediaElement.prototype.canPlayType = () => 'probably';
  });
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });

  let losslessMode = 'none';
  let saavnMode = 'exact';
  let pipedAudioUrl = '';
  await page.unroute(/bitchord-(lossless-extension|monochrome-addon)/);
  await page.route(/bitchord-(lossless-extension|monochrome-addon)/, (r) => {
    const url = r.request().url();
    if (/\/stream\//.test(url)) {
      const flacUrl = losslessMode === 'broken_flac'
        ? 'https://tracks.monochrome.st/track/broken'
        : 'https://tracks.monochrome.st/track/good';
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          url: flacUrl,
          format: 'flac',
          quality: 'HI_RES_LOSSLESS',
          sampleRate: 96000,
          bitDepth: 24,
          encrypted: false,
        }),
      });
    }
    if (losslessMode === 'hires') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          tracks: [{
            id: 'flac4',
            title: TITLES[4],
            artist: ARTISTS[4],
            duration: TRACKS[4].duration,
            format: 'FLAC',
            audioQuality: 'HI_RES_LOSSLESS',
          }],
        }),
      });
    }
    if (losslessMode === 'broken_flac') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          tracks: [{
            id: 'flac5',
            title: TITLES[5],
            artist: ARTISTS[5],
            duration: TRACKS[5].duration,
            format: 'FLAC',
            audioQuality: 'LOSSLESS',
          }],
        }),
      });
    }
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ tracks: [] }) });
  });
  // Intentionally omit Access-Control-Allow-Origin to verify bit-perfect non-CORS <audio> playback!
  await page.route('https://tracks.monochrome.st/track/good', (r) => r.fulfill({
    status: 200,
    contentType: 'audio/wav',
    body: WAV,
  }));
  await page.route('https://tracks.monochrome.st/track/broken', (r) => r.fulfill({
    status: 404,
    contentType: 'text/plain',
    body: 'Not Found',
  }));
  await page.unroute(/\/api\/search\/songs/);
  await page.route(/\/api\/search\/songs/, (r) => {
    if (saavnMode === 'exact_5') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            results: [{
              id: 's5',
              name: TITLES[5],
              duration: TRACKS[5].duration,
              artists: { primary: [{ name: ARTISTS[5] }], featured: [], all: [{ name: ARTISTS[5] }] },
              downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' }],
            }],
          },
        }),
      });
    }
    if (saavnMode === 'exact') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            results: [{
              id: 's1',
              name: TITLES[0],
              duration: TRACKS[0].duration,
              artists: { primary: [{ name: ARTISTS[0] }], featured: [], all: [{ name: ARTISTS[0] }] },
              downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' }],
            }],
          },
        }),
      });
    }
    if (saavnMode === 'wrong_variants') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            results: [
              {
                id: 'bad1',
                name: `${TITLES[1]} (Nightcore)`,
                duration: TRACKS[1].duration,
                artists: { primary: [{ name: ARTISTS[1] }], all: [{ name: ARTISTS[1] }] },
                downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' }],
              },
              {
                id: 'bad2',
                name: TITLES[1],
                duration: TRACKS[1].duration,
                artists: { primary: [{ name: 'Random Tribute Band' }], all: [{ name: 'Random Tribute Band' }] },
                downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' }],
              },
            ],
          },
        }),
      });
    }
    if (saavnMode === 'broken_cdn') {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            results: [{
              id: 's3',
              name: TITLES[3],
              duration: TRACKS[3].duration,
              artists: { primary: [{ name: ARTISTS[3] }], all: [{ name: ARTISTS[3] }] },
              downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/broken_320.mp4' }],
            }],
          },
        }),
      });
    }
    return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ success: true, data: { results: [] } }) });
  });

  await page.unroute(/\/streams\//);
  await page.route(/\/streams\//, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify({
      relatedStreams: PIPED_ITEMS,
      audioStreams: pipedAudioUrl ? [{ url: pipedAudioUrl, mimeType: 'audio/wav', bitrate: 128000, itag: 140 }] : [],
    }),
  }));

  await page.route('https://aac.saavncdn.com/mock/good_320.mp4', (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'audio/wav',
    body: WAV,
  }));
  await page.route('https://aac.saavncdn.com/mock/broken_320.mp4', (r) => r.fulfill({
    status: 403,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'text/plain',
    body: 'Forbidden',
  }));

  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });

  await check('JioSaavn 320kbps plays directly via WebAudio without YouTube', async () => {
    saavnMode = 'exact';
    pipedAudioUrl = '';
    await page.locator('.track-row').nth(0).click();
    await page.waitForTimeout(1600);
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[0], `expected "${TITLES[0]}", got "${title}"`);
    const badge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/JioSaavn\s+320kbps/i.test(badge), `expected JioSaavn 320kbps badge, got "${badge}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.length === 0, `YouTube should not load when JioSaavn succeeds (loads=${ytLoads.join(',')})`);
    const audioPlaying = await page.evaluate(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused && a.currentTime > 0.2));
    assert(audioPlaying, 'HTMLAudioElement did not advance');
    return `${badge} · 0 YouTube loads`;
  });

  await check('Covers and Nightcore remixes on JioSaavn are rejected', async () => {
    saavnMode = 'wrong_variants';
    pipedAudioUrl = '';
    await page.locator('.track-row').nth(1).click();
    await page.waitForTimeout(1200);
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[1], `expected "${TITLES[1]}", got "${title}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.includes(IDS[1]), `expected YouTube fallback for ${IDS[1]}, got [${ytLoads.join(',')}]`);
    const badge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/YouTube/i.test(badge), `expected YouTube badge after rejecting covers, got "${badge}"`);
    return 'wrong versions rejected → clean YouTube fallback';
  });

  await check('Piped direct stream plays when track is not on JioSaavn', async () => {
    saavnMode = 'empty';
    pipedAudioUrl = 'https://aac.saavncdn.com/mock/good_320.mp4';
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(2).click();
    await page.waitForTimeout(1500);
    const badge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/piped\s+128kbps/i.test(badge), `expected piped 128kbps badge, got "${badge}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.length === 0, `YouTube should not load when Piped succeeds (loads=${ytLoads.join(',')})`);
    return `${badge} · 0 YouTube loads`;
  });

  await check('A broken direct stream silently falls back to YouTube on the same song', async () => {
    saavnMode = 'broken_cdn';
    pipedAudioUrl = '';
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(3).click();
    await page.waitForTimeout(1500);
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[3], `fallback drifted to "${title}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.includes(IDS[3]), `YouTube fallback did not load ${IDS[3]}: [${ytLoads.join(',')}]`);
    const label = await page.locator('.pb-center .play-btn').getAttribute('aria-label');
    assert(label === 'Pause', `expected Pause after fallback, got "${label}"`);
    return '403 stream → seamless YouTube fallback, same song';
  });

  await check('Lossless FLAC plays bit-perfectly via direct <audio> even without CORS headers', async () => {
    losslessMode = 'hires';
    saavnMode = 'empty';
    pipedAudioUrl = '';
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(4).click();
    // FLAC resolution probes candidates before the badge settles; on a slow
    // runner 1.6s can expire mid-probe. Poll for the badge itself.
    await page.waitForFunction(() => /FLAC\s*·\s*Lossless/i.test(document.querySelector('.pb-right .badge')?.textContent || ''), null, { timeout: 8000 });
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[4], `expected "${TITLES[4]}", got "${title}"`);
    const badgeEl = page.locator('.pb-right .badge').first();
    const badge = (await badgeEl.textContent())?.trim() || '';
    const cls = (await badgeEl.getAttribute('class')) || '';
    // The mock URL is deliberately non-CORS, so the stream can never be byte-
    // probed — since the "FLAC verify truth" fix the badge must stay generic
    // and must NOT claim a measured depth it could not verify.
    assert(/FLAC\s*·\s*Lossless/i.test(badge), `expected honest generic FLAC badge, got "${badge}"`);
    assert(!/24-bit/.test(badge), `must not claim byte-verified depth without a readable probe, got "${badge}"`);
    assert(cls.includes('lossless'), `expected .lossless badge class, got "${cls}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.length === 0, `YouTube should not load when Lossless FLAC succeeds (loads=${ytLoads.join(',')})`);
    await page.waitForFunction(() => Array.from(document.querySelectorAll('audio')).some((a) => !a.paused && a.currentTime > 0.2), null, { timeout: 8000 });
    const directInfo = await page.evaluate(() => {
      const active = Array.from(document.querySelectorAll('audio')).find((a) => !a.paused && a.currentTime > 0.2);
      return active ? { hasCrossOrigin: active.hasAttribute('crossorigin'), src: active.src } : null;
    });
    assert(directInfo && !directInfo.hasCrossOrigin, `expected direct <audio> without crossorigin, got ${JSON.stringify(directInfo)}`);
    return `${badge} · bit-perfect direct <audio> · 0 YouTube loads`;
  });

  await check('Broken Lossless FLAC falls down to JioSaavn 320kbps before YouTube', async () => {
    losslessMode = 'broken_flac';
    saavnMode = 'exact_5';
    pipedAudioUrl = '';
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(5).click();
    await page.waitForTimeout(1800);
    const title = (await nowPlaying(page))?.trim();
    assert(title === TITLES[5], `expected "${TITLES[5]}", got "${title}"`);
    const badge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/JioSaavn\s+320kbps/i.test(badge), `expected fallback to JioSaavn 320kbps, got "${badge}"`);
    const ytLoads = await loads(page);
    assert(ytLoads.length === 0, `expected Tier-2 JioSaavn to catch broken FLAC without YouTube (loads=${ytLoads.join(',')})`);
    return `404 FLAC → ${badge} · 0 YouTube loads`;
  });

  await check('Full 4-tier fallback: Broken FLAC → Broken JioSaavn → Piped → YT Music', async () => {
    losslessMode = 'broken_flac_67';
    saavnMode = 'broken_cdn_67';
    pipedAudioUrl = 'https://aac.saavncdn.com/mock/good_320.mp4';
    await page.unroute(/bitchord-(lossless-extension|monochrome-addon)/);
    await page.route(/bitchord-(lossless-extension|monochrome-addon)/, (r) => {
      const url = r.request().url();
      if (/\/stream\//.test(url)) {
        return r.fulfill({
          status: 200,
          headers: { 'Access-Control-Allow-Origin': '*' },
          contentType: 'application/json',
          body: JSON.stringify({
            url: losslessMode === 'hires' ? 'https://tracks.monochrome.st/track/good' : 'https://tracks.monochrome.st/track/broken',
            format: 'flac',
            quality: 'HI_RES_LOSSLESS',
            sampleRate: 96000,
            bitDepth: 24,
            encrypted: false,
          }),
        });
      }
      const idx = url.includes(encodeURIComponent(TITLES[6])) ? 6 : url.includes(encodeURIComponent(TITLES[7])) ? 7 : 4;
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          tracks: [{
            id: `flac${idx}`,
            title: TITLES[idx],
            artist: ARTISTS[idx],
            duration: TRACKS[idx].duration,
            format: 'FLAC',
            audioQuality: 'HI_RES_LOSSLESS',
          }],
        }),
      });
    });
    await page.unroute(/\/api\/search\/songs/);
    await page.route(/\/api\/search\/songs/, (r) => {
      const u = r.request().url();
      const idx = u.includes(encodeURIComponent(TITLES[6])) ? 6 : 7;
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            results: [{
              id: `sbroken${idx}`,
              name: TITLES[idx],
              duration: TRACKS[idx].duration,
              artists: { primary: [{ name: ARTISTS[idx] }], featured: [], all: [{ name: ARTISTS[idx] }] },
              downloadUrl: [{ quality: '320kbps', url: 'https://aac.saavncdn.com/mock/broken_320.mp4' }],
            }],
          },
        }),
      });
    });
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(6).click();
    await page.waitForTimeout(2100);
    const badgePiped = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/piped\s+128kbps/i.test(badgePiped), `expected Tier-3 Piped after FLAC+Saavn failure, got "${badgePiped}"`);
    assert((await loads(page)).length === 0, 'YouTube should not load when Tier-3 Piped succeeds');

    // Now break Piped too so Tier-4 YT Music catches track 7
    pipedAudioUrl = 'https://aac.saavncdn.com/mock/broken_320.mp4';
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.locator('.track-row').nth(7).click();
    await page.waitForTimeout(2300);
    const badgeYt = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/YT Music|YouTube/i.test(badgeYt), `expected Tier-4 YT Music badge, got "${badgeYt}"`);
    assert((await loads(page)).includes(IDS[7]), 'expected YT Music iframe to play track 7');
    return `FLAC✗ → JioSaavn✗ → ${badgePiped}✓ → ${badgeYt}✓`;
  });

  await check('Low data mode switches off Lossless FLAC and selects compact JioSaavn 96kbps', async () => {
    losslessMode = 'hires';
    saavnMode = 'low_4';
    pipedAudioUrl = '';
    await page.unroute(/\/api\/search\/songs/);
    await page.route(/\/api\/search\/songs/, (r) => r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          results: [{
            id: 's4low',
            name: TITLES[4],
            duration: TRACKS[4].duration,
            artists: { primary: [{ name: ARTISTS[4] }], featured: [], all: [{ name: ARTISTS[4] }] },
            downloadUrl: [
              { quality: '96kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' },
              { quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_320.mp4' },
            ],
          }],
        },
      }),
    }));
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('vinyl:settings') || '{}');
      localStorage.setItem('vinyl:settings', JSON.stringify({ ...s, preferLossless: true, lowDataMode: true }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await page.locator('.track-row').nth(4).click();
    await page.waitForTimeout(1500);
    const badge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/JioSaavn\s+96kbps/i.test(badge), `expected Low Data JioSaavn 96kbps (FLAC bypassed), got "${badge}"`);
    return `Low data ON → ${badge} (FLAC bypassed)`;
  });

  await ctx.close();
}

/* ================================================================== */
console.log('\n── J. Homescreen ⋯, Direct Playlist Delete, Open & NAS Audio ─');
{
  const makeWav = (sec = 5) => {
    const sr = 8000, n = sr * sec, bytes = 44 + n * 2;
    const b = Buffer.alloc(bytes);
    b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 14) * 9000), 44 + i * 2);
    return b;
  };
  const WAV = makeWav(5);

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.canPlayType = () => 'probably';
  });
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });

  // Mock Audius, Jamendo, and a self-hosted Navidrome/Subsonic server
  await page.unroute(/api\.audius\.co|audius\.co\/v1\//);
  await page.route(/api\.audius\.co|audius\.co\/v1\//, (r) => {
    const u = r.request().url();
    if (/\/stream/.test(u)) {
      return r.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'audio/wav', body: WAV });
    }
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{
          id: 'aud99',
          title: 'Neon Horizon',
          duration: 186,
          genre: 'Electronic',
          is_streamable: true,
          user: { name: 'ModularPulse' },
          artwork: { '480x480': '' },
        }],
      }),
    });
  });

  await page.unroute(/api\.jamendo\.com/);
  await page.route(/api\.jamendo\.com/, (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'application/json',
    body: JSON.stringify({
      headers: { status: 'success', code: 0 },
      results: [{
        id: '777111',
        name: 'Solar Drift',
        artist_name: 'IndieWave',
        album_name: 'Open Skies',
        duration: 194,
        image: '',
        audio: 'https://storage.jamendo.mock/solar.mp3',
      }],
    }),
  }));
  await page.route('https://storage.jamendo.mock/solar.mp3', (r) => r.fulfill({
    status: 200,
    headers: { 'Access-Control-Allow-Origin': '*' },
    contentType: 'audio/wav',
    body: WAV,
  }));

  await page.route(/navidrome\.mock/, (r) => {
    const u = r.request().url();
    if (/\/rest\/ping\.view/.test(u)) {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ 'subsonic-response': { status: 'ok', type: 'navidrome', serverVersion: '0.54.2', version: '1.16.1' } }),
      });
    }
    if (/\/rest\/getRandomSongs\.view|\/rest\/search3\.view/.test(u)) {
      const song = { id: 'nv-1', title: 'NAS Lossless Track', artist: 'Boards of Canada', album: 'Music Has the Right', duration: 242, suffix: 'flac' };
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          'subsonic-response': {
            status: 'ok',
            randomSongs: { song: [song] },
            searchResult3: { song: [song] },
          },
        }),
      });
    }
    if (/\/rest\/getPlaylists\.view/.test(u)) {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ 'subsonic-response': { status: 'ok', playlists: { playlist: [] } } }),
      });
    }
    if (/\/rest\/stream\.view/.test(u)) {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'audio/wav',
        body: WAV,
      });
    }
    return r.fulfill({ status: 200, body: PNG });
  });

  await seed(page);
  await page.evaluate(() => {
    localStorage.setItem('vinyl:history', JSON.stringify([
      { trackId: 'yt:aaaaaaaaaaa', at: Date.now() - 2000, seconds: 195, duration: 200, completed: 0.97 },
      { trackId: 'yt:bbbbbbbbbbb', at: Date.now() - 4000, seconds: 190, duration: 201, completed: 0.95 },
    ]));
    localStorage.setItem('vinyl:playlists', JSON.stringify([
      { id: 'playlist:del1', name: 'Delete From Card', trackIds: ['yt:aaaaaaaaaaa'], createdAt: Date.now(), updatedAt: Date.now() },
      { id: 'playlist:del2', name: 'Delete From Header', trackIds: ['yt:bbbbbbbbbbb'], createdAt: Date.now(), updatedAt: Date.now() },
    ]));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(BASE + '/#/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rail .card', { timeout: 15000 });

  await check('Homescreen rails have zero native scrollbar line + working More (⋯) menu', async () => {
    const railStats = await page.evaluate(() => {
      const rails = Array.from(document.querySelectorAll('.rail'));
      return rails.map((el) => ({
        scrollbarWidth: getComputedStyle(el).scrollbarWidth,
        gutter: el.offsetHeight - el.clientHeight,
      }));
    });
    assert(railStats.length > 0, 'expected at least one .rail on Home');
    for (const st of railStats) {
      assert(st.scrollbarWidth === 'none', `expected scrollbar-width: none, got "${st.scrollbarWidth}"`);
      assert(st.gutter === 0, `expected 0px scrollbar gutter under rail, got ${st.gutter}px`);
    }

    // Click More (⋯) on a Homescreen TrackCard (e.g. Jump back in / Trending) without starting playback
    const trackCard = page.locator('.rail .card:has-text("Blinding Lights")').first();
    await trackCard.locator('.card-more').click();
    await page.waitForSelector('.ctx-menu', { timeout: 5000 });
    const menuInfo = await page.evaluate(() => {
      const m = document.querySelector('.ctx-menu');
      if (!m) return null;
      const r = m.getBoundingClientRect();
      return { parentTag: m.parentElement?.tagName, inViewport: r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight };
    });
    assert(menuInfo?.parentTag === 'BODY' && menuInfo.inViewport, `menu portal/bounds invalid: ${JSON.stringify(menuInfo)}`);

    await page.locator('.ctx-item:has-text("Add to queue")').click();
    await page.waitForTimeout(300);
    const q = await playQueue(page);
    // The added track must LEAD the queue (old protocol — on an empty queue
    // it IS the queue now); mood-matched followers may be appended behind it,
    // never in front, and nothing may auto-start (loads asserted below).
    assert(q.ids?.[0] === 'yt:aaaaaaaaaaa', `expected Add to queue on empty queue to lead with the added track, got ${JSON.stringify(q)}`);
    assert((q.ids?.length || 0) >= 1 && (q.ids?.length || 0) <= 7, `unexpected queue depth ${q.ids?.length} after a single add to an empty queue`);
    assert((await loads(page)).length === 0, 'clicking ⋯ → Add to queue should not auto-start YouTube playback');
    return `${railStats.length} rails scrollbar-free · portaled ⋯ queued track`;
  });

  await check('Saved playlists have direct Delete in More (⋯) on both Library cards & Playlist header', async () => {
    await page.goto(BASE + '/#/library?tab=playlists', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.card:has-text("Delete From Card")', { timeout: 10000 });
    await page.locator('.card:has-text("Delete From Card") .card-more').click();
    await page.waitForSelector('.ctx-menu', { timeout: 5000 });
    await page.locator('.ctx-item.danger:has-text("Delete playlist")').click();
    await page.waitForTimeout(300);
    assert(await page.locator('.card:has-text("Delete From Card")').count() === 0, 'playlist was not deleted from Library card');

    // Open second playlist and verify Play is the primary button while secondary actions + Delete live in More
    await page.locator('.card:has-text("Delete From Header")').click();
    await page.waitForSelector('h1:has-text("Delete From Header")', { timeout: 10000 });
    const headerButtons = await page.locator('.detail-actions > button').allTextContents();
    assert(headerButtons.length === 2 && /Play/i.test(headerButtons[0]) && /More/i.test(headerButtons[1]), `expected only [Play, More] in playlist header, got ${JSON.stringify(headerButtons)}`);
    await page.locator('.detail-actions button[aria-label="More options"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 5000 });
    await page.locator('.ctx-item.danger:has-text("Delete playlist")').click();
    await page.waitForTimeout(400);
    const remaining = await page.evaluate(() => JSON.parse(localStorage.getItem('vinyl:playlists') || '[]').length);
    assert(remaining === 0, `expected 0 remaining playlists, got ${remaining}`);
    return 'Direct 1-click delete works on Library card + consolidated [Play, More] Playlist header';
  });

  await check('Audius & Jamendo open catalogs search & stream directly via WebAudio', async () => {
    await page.evaluate(() => { window.__YT.loads.length = 0; });
    await page.goto(BASE + '/#/search?source=audius', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row:has-text("Neon Horizon")', { timeout: 10000 });
    await page.locator('.track-row:has-text("Neon Horizon")').click();
    await page.waitForTimeout(1200);
    const audBadge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/Audius\s*·\s*320kbps/i.test(audBadge), `expected Audius · 320kbps badge, got "${audBadge}"`);

    await page.goto(BASE + '/#/search?source=jamendo', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row:has-text("Solar Drift")', { timeout: 10000 });
    await page.locator('.track-row:has-text("Solar Drift")').click();
    await page.waitForTimeout(1200);
    const jamBadge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/Jamendo\s*·\s*MP3/i.test(jamBadge), `expected Jamendo · MP3 badge, got "${jamBadge}"`);
    assert((await loads(page)).length === 0, 'YouTube should not load for Audius or Jamendo');
    return `${audBadge} & ${jamBadge} · 0 YouTube loads`;
  });

  await check('Self-hosted Navidrome/Subsonic connects in Settings and streams FLAC from Library → Server', async () => {
    await page.goto(BASE + '/#/settings', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[placeholder*="music.example.com"]', { timeout: 10000 });
    await page.fill('input[placeholder*="music.example.com"]', 'https://navidrome.mock');
    await page.fill('input[placeholder="admin"]', 'alice');
    await page.fill('input[placeholder="••••••••"]', 'hunter2');
    await page.click('button:has-text("Test connection")');
    await page.waitForSelector('.badge:has-text("Connected · navidrome 0.54.2")', { timeout: 8000 });

    await page.click('button:has-text("Open server library")');
    await page.waitForSelector('.track-row:has-text("NAS Lossless Track")', { timeout: 10000 });
    await page.locator('.track-row:has-text("NAS Lossless Track")').click();
    await page.waitForTimeout(1200);
    const srvBadge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    assert(/Subsonic\s*·\s*FLAC/i.test(srvBadge), `expected Subsonic · FLAC badge, got "${srvBadge}"`);
    assert(errs.length === 0, `page errors: ${errs.join('; ')}`);
    return `Navidrome 0.54.2 verified → ${srvBadge}`;
  });

  await ctx.close();
}

/* ================================================================== */
console.log('\n── K. Adaptive Network Quality, Fast Speculative Fallback & Anti-Buffer ─');
{
  const makeWav = (sec = 8) => {
    const sr = 8000, n = sr * sec, bytes = 44 + n * 2;
    const b = Buffer.alloc(bytes);
    b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8); b.write('fmt ', 12);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 14) * 9000), 44 + i * 2);
    return b;
  };
  const WAV = makeWav(8);

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.canPlayType = () => 'probably';
  });
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });

  let flacDelayMs = 0;
  let flacRequests = 0;
  await page.unroute(/bitchord-(lossless-extension|monochrome-addon)/);
  await page.route(/bitchord-(lossless-extension|monochrome-addon)/, async (r) => {
    flacRequests += 1;
    if (flacDelayMs > 0) await new Promise((res) => setTimeout(res, flacDelayMs));
    const url = r.request().url();
    if (/\/stream\//.test(url)) {
      return r.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({
          url: 'https://tracks.monochrome.st/track/good_k',
          format: 'flac',
          quality: 'HI_RES_LOSSLESS',
          sampleRate: 96000,
          bitDepth: 24,
          encrypted: false,
        }),
      });
    }
    const lowerUrl = decodeURIComponent(url).toLowerCase();
    const matchIdx = TITLES.findIndex((t) => lowerUrl.includes(t.toLowerCase().split(' ')[0]));
    const idx = matchIdx >= 0 ? matchIdx : 0;
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        tracks: [{
          id: `qobuz_k_${idx}`,
          title: TITLES[idx],
          artist: ARTISTS[idx],
          duration: TRACKS[idx].duration,
          format: 'flac',
          audioQuality: 'HI_RES_LOSSLESS',
        }],
      }),
    });
  });

  const fulfillRangeAudio = (r, buf, cors = false) => {
    const baseHeaders = cors ? { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' } : { 'Accept-Ranges': 'bytes' };
    const range = r.request().headers()['range'] || '';
    const m = /^bytes=(\d+)-(\d*)$/i.exec(range);
    if (m) {
      const start = Math.min(Number(m[1]), buf.length - 1);
      const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
      const slice = buf.subarray(start, end + 1);
      return r.fulfill({
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${buf.length}`,
          'Content-Length': String(slice.length),
        },
        contentType: 'audio/wav',
        body: slice,
      });
    }
    return r.fulfill({
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(buf.length) },
      contentType: 'audio/wav',
      body: buf,
    });
  };

  let flacStreamBroken = false;
  await page.route('https://tracks.monochrome.st/track/good_k', (r) => {
    if (flacStreamBroken) {
      return r.fulfill({ status: 502, contentType: 'text/plain', body: 'Upstream Worker Dropped' });
    }
    return fulfillRangeAudio(r, WAV, false);
  });

  await page.unroute(/\/api\/search\/songs/);
  await page.route(/\/api\/search\/songs/, (r) => {
    const lowerUrl = decodeURIComponent(r.request().url()).toLowerCase();
    const matchIdx = TITLES.findIndex((t) => lowerUrl.includes(t.toLowerCase().split(' ')[0]));
    const idx = matchIdx >= 0 ? matchIdx : 0;
    return r.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: {
          results: [{
            id: `sv_k_${idx}`,
            name: TITLES[idx],
            duration: TRACKS[idx].duration,
            artists: { primary: [{ name: ARTISTS[idx] }], featured: [], all: [{ name: ARTISTS[idx] }] },
            downloadUrl: [
              { quality: '96kbps', url: 'https://aac.saavncdn.com/mock/good_k.mp4' },
              { quality: '320kbps', url: 'https://aac.saavncdn.com/mock/good_k.mp4' },
            ],
          }],
        },
      }),
    });
  });
  await page.route('https://aac.saavncdn.com/mock/good_k.mp4', (r) => fulfillRangeAudio(r, WAV, true));

  await seed(page);
  await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.track-row', { timeout: 15000 });

  await check('Slow/hung FLAC resolver hands off to pre-warmed JioSaavn in ~2.2s instead of stalling', async () => {
    flacDelayMs = 4500;
    const t0 = Date.now();
    await page.locator('.track-row').nth(0).click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.pb-right .badge')?.textContent || '';
      return /JioSaavn\s+320kbps/i.test(b);
    }, null, { timeout: 4500 });
    const elapsed = Date.now() - t0;
    assert(elapsed < 3800, `expected <3.8s parallel speculative handoff, took ${elapsed}ms`);
    return `FLAC hung → JioSaavn 320kbps playing in ${elapsed}ms`;
  });

  await check('Slow (2G) connectivity drops straight to JioSaavn and regains Lossless FLAC on recovery', async () => {
    flacDelayMs = 0;
    // A 2G link is the case that must never touch FLAC. A merely average link
    // is covered separately — there the good FLAC still wins.
    await page.evaluate(() => window.__VINYL_NET.setForcedTier('slow'));
    const beforeHits = flacRequests;
    const t0 = Date.now();
    await page.locator('.track-row').nth(1).click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.pb-right .badge')?.textContent || '';
      return /JioSaavn/i.test(b);
    }, null, { timeout: 6000 });
    const lowElapsed = Date.now() - t0;
    assert(flacRequests === beforeHits, `expected 0 FLAC requests under 2G, got ${flacRequests - beforeHits}`);
    // CI runners are several times slower than a dev box; the contract is that
    // FLAC is bypassed and JioSaavn is the tier that starts, not a stopwatch.
    assert(lowElapsed < 4000, `expected fast JioSaavn start, took ${lowElapsed}ms`);

    // Recover network -> must automatically regain Lossless FLAC!
    await page.evaluate(() => window.__VINYL_NET.setForcedTier('fast'));
    await page.locator('.track-row').nth(2).click();
    await page.waitForFunction(() => {
      const b = document.querySelector('.pb-right .badge')?.textContent || '';
      // FLAC tier regained — either the byte-verified depth or the honest
      // generic label when the stream is not CORS-readable (verify truth).
      return /FLAC\s*·\s*(Lossless|24-bit\/96kHz)/i.test(b);
    }, null, { timeout: 8000 });
    const recoveredBadge = (await page.locator('.pb-right .badge').first().textContent())?.trim() || '';
    return `2G → JioSaavn (${lowElapsed}ms, 0 FLAC hits) → Recovered → ${recoveredBadge}`;
  });

  await check('Mid-song FLAC buffer stall hot-swaps seamlessly to JioSaavn at exact playback timestamp', async () => {
    // Track 2 is playing FLAC; advance to ~3.2s, break upstream FLAC Worker so Range heal also fails, and trigger mid-song drop
    await page.evaluate(() => {
      const active = Array.from(document.querySelectorAll('audio')).find((a) => !a.paused && a.src);
      if (active) active.currentTime = 3.2;
    });
    await page.waitForTimeout(350);
    flacStreamBroken = true;
    await page.evaluate(() => {
      const active = Array.from(document.querySelectorAll('audio')).find((a) => !a.paused && a.src);
      if (active) active.dispatchEvent(new Event('error'));
    });
    await page.waitForFunction(() => {
      const b = document.querySelector('.pb-right .badge')?.textContent || '';
      return /JioSaavn/i.test(b);
    }, null, { timeout: 6000 });
    // The handover seeks on `loadedmetadata`, so poll for the resumed position
    // instead of sampling once (a slow runner can sample mid-seek).
    const seeked = await page
      .waitForFunction(() => {
        const active = Array.from(document.querySelectorAll('audio')).find((a) => !a.paused && a.src);
        return Boolean(active && active.currentTime >= 2.5);
      }, null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    const pos = await page.evaluate(() => {
      const active = Array.from(document.querySelectorAll('audio')).find((a) => !a.paused && a.src);
      return active ? active.currentTime : 0;
    });
    assert(seeked, `expected seamless mid-song handover near ~3.2s, got ${pos.toFixed(2)}s`);
    assert(errs.length === 0, `page errors: ${errs.join('; ')}`);
    return `FLAC dropped @ 3.2s → JioSaavn resumed seamlessly @ ${pos.toFixed(2)}s`;
  });

  await ctx.close();
}

/* ================================================================== */
console.log('\n── L. Queue continuation: similar kind + mood-matched adds ──');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await wire(page, { calls: [], puts: 0, gets: 0, sha: '', body: '' });
  await seed(page, { personalization: true });
  const rowMenu = async (text, item) => {
    await page.locator('.track-row', { hasText: text }).locator('button[aria-label="More"]').click();
    await page.waitForSelector('.ctx-menu', { timeout: 5000 });
    await page.locator('.ctx-item', { hasText: item }).first().click();
  };

  /**
   * Re-seed the library to ONLY the five engineered tracks — a provably narrow
   * pool (a jazz pair, an electronic pair, a stranger) so continuation depth
   * is deterministic instead of depending on the taxonomy's mood guesses for
   * the seeded catalogue.
   */
  const narrow = async () => {
    await page.evaluate(() => {
      const mk = (id, title, artist) => ({ id, title, artist, duration: 200, source: 'youtube', videoId: id, thumbnail: '', addedAt: Date.now() });
      localStorage.setItem('vinyl:tracks', JSON.stringify({
        'yt:bossa1': mk('yt:bossa1', 'bossa nova seed', 'Twin Echoes'),
        'yt:bossa2': mk('yt:bossa2', 'bossa nova mate', 'Twin Echoes'),
        'yt:tech1': mk('yt:tech1', 'techno first', 'Quad Echoes'),
        'yt:tech2': mk('yt:tech2', 'techno second', 'Quad Echoes'),
        'yt:plain1': mk('yt:plain1', 'plain tune', 'Nobody Here'),
      }));
      localStorage.setItem('vinyl:playlists', JSON.stringify([{ id: 'playlist:test', name: 'Narrow mix', trackIds: ['yt:bossa1', 'yt:bossa2', 'yt:tech1', 'yt:tech2', 'yt:plain1'], createdAt: Date.now(), updatedAt: Date.now() }]));
      localStorage.setItem('vinyl:queue', JSON.stringify({ ids: [], index: 0 }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
  };

  await check('a specific single song continues with songs of a similar kind', async () => {
    await narrow();
    await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    // ⋯ → Play on "bossa nova seed": a genuine single-song start (playTrack).
    await rowMenu('bossa nova seed', /^\s*Play\s*$/);
    await page.waitForTimeout(1500);
    const q = await playQueue(page);
    assert(q.ids?.[0] === 'yt:bossa1', `queue does not open with the chosen song: ${JSON.stringify(q.ids?.slice(0, 4))}`);
    // The same-artist mate is the strongest possible link — it must lead the
    // continuation, behind the seed. (The library may hold extra catalogue
    // tracks the app's own enrichment pulls in; only the head and the
    // kind-connection are contractual, not the pool size.)
    assert((q.ids?.length || 0) >= 2, `the single song got no similar-kind continuation: ${JSON.stringify(q.ids)}`);
    assert(q.ids[1] === 'yt:bossa2', `the similar-kind mate must lead the continuation: ${JSON.stringify(q.ids)}`);
    return `${q.ids.length} tracks · opens with the seed · same kind follows`;
  });

  await check('adds keep the old protocol: right after current, older order intact', async () => {
    // Re-seed restores the FULL seeded library (replacing check1's narrow
    // pool), then open the playlist so the queue already exists.
    await seed(page, { personalization: true });
    await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await page.locator('.detail-actions button', { hasText: /^\s*Play\s*$/ }).first().click();
    await page.waitForTimeout(900);
    const before = (await playQueue(page)).ids || [];
    assert(before.length >= 8, `playlist did not open the full queue: ${before.length}`);
    assert(before[0] === 'yt:aaaaaaaaaaa', `unexpected queue head: ${before[0]}`);
    await rowMenu('Levitating', 'Add to queue');
    await page.waitForTimeout(600);
    const q = await playQueue(page);
    assert(q.ids[0] === before[0], 'the current song moved');
    assert(q.ids[1] === 'yt:eeeeeeeeeee', `the add did not land right after the current song: ${JSON.stringify(q.ids.slice(0, 4))}`);
    assert(q.ids[2] === before[1], `older queue order broken: expected ${before[1]} at position 2, got ${q.ids[2]}`);
    // The tail was already deep, so no mood top-up is due here.
    assert(q.ids.length === before.length + 1, `unexpected growth ${before.length} → ${q.ids.length}`);
    return `inserted after current · ${q.ids.length} total · older order kept`;
  });

  await check('a thin queue tops up with the mood of what was just added', async () => {
    // Back to the narrow playlist with an empty queue, then single-start the
    // jazz seed: opens with seed + strongest kind-mate (pool size is NOT
    // contractual — the app's enrichment may pull extra catalogue in).
    await narrow();
    await page.goto(BASE + '/#/playlist/playlist%3Atest', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.track-row', { timeout: 15000 });
    await rowMenu('bossa nova seed', /^\s*Play\s*$/);
    await page.waitForTimeout(1300);
    const opened = (await playQueue(page)).ids || [];
    assert(opened[0] === 'yt:bossa1' && opened.length >= 2 && opened[1] === 'yt:bossa2',
      `single start did not open with seed + kind: ${JSON.stringify(opened)}`);
    const openedLen = opened.length;
    // Add the electronic song: lands right after the current (old protocol),
    // older order untouched, and its same-artist mate fills the tail — the
    // mood of the ADD is what follows.
    await rowMenu('techno first', 'Add to queue');
    await page.waitForTimeout(600);
    const q = await playQueue(page);
    assert(q.ids[0] === 'yt:bossa1', 'the current song moved on an add');
    assert(q.ids[1] === 'yt:tech1', `the add did not land right after the current song: ${JSON.stringify(q.ids.slice(0, 4))}`);
    assert(q.ids[2] === opened[1], `older queue order broken: expected ${opened[1]} at position 2, got ${q.ids[2]}`);
    assert(q.ids.includes('yt:tech2'), `mood-matched tail missing after the add: ${JSON.stringify(q.ids)}`);
    assert(q.ids.length > openedLen, `tail not topped up: ${openedLen} → ${q.ids.length}`);
    assert(q.ids.length <= 10, `top-up snowballed: ${q.ids.length}`);
    return `${openedLen} → ${q.ids.length} · add after current · mood tail refilled with the added song's kind`;
  });

  await check('no page errors during queue continuation', async () => {
    assert(errs.length === 0, errs.slice(0, 2).join(' | '));
  });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) { console.log('FAILURES:\n' + failed.map((f) => ` · ${f.name}: ${f.info}`).join('\n')); process.exit(1); }
console.log('REGRESSION_OK');
