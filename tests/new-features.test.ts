import { describe, it, expect } from 'vitest';
import { parseLRC } from '../src/lib/lyrics';
import { AUTOEQ_PROFILES, getAutoEqProfile, computeEffectiveEq } from '../src/lib/autoeq';
import { syntheticWaveform, peaksFromChannelData } from '../src/lib/waveform';
import { md5Hex, buildLastFmSig } from '../src/lib/scrobble';
import { parsePlaylistInput } from '../src/lib/importer';
import { extractPalette } from '../src/lib/color';
import { parseSpotifyNextData, readSpotifyEmbed } from '../src/lib/tasteSync';

describe('Word-by-Word Karaoke & Enhanced LRC Parser', () => {
  it('parses Enhanced LRC <mm:ss.xx> inline word timestamps accurately', () => {
    const raw = [
      '[00:10.00] <00:10.00>Hello <00:10.60>darkness <00:11.40>my <00:11.80>old <00:12.20>friend',
      '[00:14.00] <00:14.00>I\'ve <00:14.50>come <00:15.00>to <00:15.30>talk <00:15.90>with <00:16.30>you <00:16.80>again',
    ].join('\n');

    const lines = parseLRC(raw);
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe('Hello darkness my old friend');
    expect(lines[0].words).toBeDefined();
    expect(lines[0].words).toHaveLength(5);
    expect(lines[0].words![0]).toMatchObject({ text: 'Hello', start: 10.0, end: 10.6 });
    expect(lines[0].words![1]).toMatchObject({ text: 'darkness', start: 10.6, end: 11.4 });
    expect(lines[0].words![4].text).toBe('friend');
    expect(lines[0].words![4].end).toBeGreaterThan(12.2);
    expect(lines[0].words![4].end).toBeLessThanOrEqual(14.0);
  });

  it('synthesizes monotonic syllable-weighted word spans for standard LRC without inline tags', () => {
    const raw = [
      '[00:05.00] Wait a minute, let me catch my breath',
      '[00:09.20] Remind me how it feels to hear your voice',
      '[00:13.50] ♪',
    ].join('\n');

    const lines = parseLRC(raw);
    expect(lines).toHaveLength(3);
    const words = lines[0].words!;
    expect(words.map((w) => w.text).join(' ')).toBe('Wait a minute, let me catch my breath');
    for (let i = 0; i < words.length; i++) {
      expect(Number.isFinite(words[i].start)).toBe(true);
      expect(Number.isFinite(words[i].end)).toBe(true);
      expect(words[i].end).toBeGreaterThan(words[i].start);
      if (i > 0) expect(words[i].start).toBeCloseTo(words[i - 1].end, 2);
    }
    expect(words[0].start).toBeGreaterThanOrEqual(5.0);
    expect(words[words.length - 1].end).toBeLessThanOrEqual(9.2);
    // Punctuation word "minute," should get noticeably longer timing than short "a"
    const durA = words[1].end - words[1].start;
    const durMinute = words[2].end - words[2].start;
    expect(durMinute).toBeGreaterThan(durA * 1.5);
  });

  it('handles Unicode scripts, 3-digit ms, out-of-order lines, and malformed input safely', () => {
    const raw = '[00:20.125] 東京の夜空に輝く星\n[00:04.05] First line\nnot a timestamp\n[99:bad] broken';
    const lines = parseLRC(raw);
    expect(lines).toHaveLength(2);
    expect(lines[0].time).toBeCloseTo(4.05, 2);
    expect(lines[1].time).toBeCloseTo(20.125, 3);
    expect(lines[1].words?.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Harman AutoEQ Profiles & Clipping-Safe Headroom', () => {
  it('exposes valid 5-band Harman curves for all built-in headphone models', () => {
    expect(AUTOEQ_PROFILES.length).toBeGreaterThanOrEqual(12);
    for (const p of AUTOEQ_PROFILES) {
      expect(p.bands).toHaveLength(5);
      p.bands.forEach((b) => {
        expect(Number.isFinite(b)).toBe(true);
        expect(b).toBeGreaterThanOrEqual(-12);
        expect(b).toBeLessThanOrEqual(12);
      });
    }
    expect(getAutoEqProfile('unknown-id-xyz').id).toBe('none');
  });

  it('combines AutoEQ + manual 5-band EQ with automatic anti-clipping headroom attenuation', () => {
    const flat = computeEffectiveEq({ enabled: false, bands: [0, 0, 0, 0, 0], preamp: 0 }, 'none');
    expect(flat.enabled).toBe(false);
    expect(flat.bands).toEqual([0, 0, 0, 0, 0]);
    expect(flat.preamp).toBe(0);

    const airpods = computeEffectiveEq({ enabled: true, bands: [3, 0, 0, 0, 2], preamp: 0 }, 'airpods-pro-2');
    expect(airpods.enabled).toBe(true);
    expect(airpods.bands[0]).toBeCloseTo(4.5, 2); // 1.5 + 3.0
    expect(airpods.bands[4]).toBeCloseTo(4.5, 2); // 2.5 + 2.0
    expect(airpods.preamp).toBeLessThan(-2.5);
  });
});

describe('Waveform Generator & PCM Peak Extractor', () => {
  it('generates deterministic, normalized 56-bar waveforms for any seed', () => {
    const a = syntheticWaveform('track-123:Daft Punk', 56);
    const b = syntheticWaveform('track-123:Daft Punk', 56);
    const c = syntheticWaveform('track-999:Ambient', 56);
    expect(a).toHaveLength(56);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    for (const v of a) {
      expect(v).toBeGreaterThanOrEqual(0.12);
      expect(v).toBeLessThanOrEqual(1.0);
    }
  });

  it('extracts normalized RMS/peak envelopes from WebAudio PCM channel data safely', () => {
    expect(peaksFromChannelData(new Float32Array(0), 32)).toHaveLength(32);
    expect(peaksFromChannelData(new Float32Array(1024), 32).every((v) => v >= 0.14 && v <= 1)).toBe(true);

    const pcm = new Float32Array(4096);
    for (let i = 0; i < pcm.length; i++) {
      const env = i / pcm.length;
      pcm[i] = Math.sin(i * 0.15) * env;
    }
    const bars = peaksFromChannelData(pcm, 16);
    expect(bars).toHaveLength(16);
    expect(bars[15]).toBeGreaterThan(bars[0]);
    expect(Math.max(...bars)).toBeCloseTo(1, 2);
  });
});

describe('RFC-1321 MD5 & Last.fm Signature Engine', () => {
  it('matches official RFC-1321 MD5 test vectors and UTF-8 multi-byte strings', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('a')).toBe('0cc175b9c0f1b6a831c399e269772661');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(md5Hex('abcdefghijklmnopqrstuvwxyz')).toBe('c3fcd3d76192e4007dfb496cca67e13b');
    expect(md5Hex('Björk — Jóga')).toHaveLength(32);
  });

  it('computes sorted Last.fm api_sig excluding format & callback', () => {
    const sig1 = buildLastFmSig(
      { method: 'track.scrobble', artist: 'Daft Punk', track: 'One More Time', api_key: 'k123', format: 'json' },
      'sec999',
    );
    const sig2 = buildLastFmSig(
      { track: 'One More Time', api_key: 'k123', method: 'track.scrobble', artist: 'Daft Punk' },
      'sec999',
    );
    expect(sig1).toBe(sig2);
    expect(sig1).toBe(md5Hex('api_keyk123artistDaft Punkmethodtrack.scrobbletrackOne More Timesec999'));
  });
});

describe('Universal Playlist Importer (Spotify/YT URLs, CSV, M3U8, JSON, Plain Text)', () => {
  it('detects Spotify & YouTube Music playlist/album URLs accurately', () => {
    const sp = parsePlaylistInput('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abcd');
    expect(sp.format).toBe('spotify-url');
    expect(sp.spotifyId).toEqual({ kind: 'playlist', id: '37i9dQZF1DXcBWIGoYBM5M' });

    const yt = parsePlaylistInput('https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
    expect(yt.format).toBe('youtube-url');
    expect(yt.youtubeListId).toBe('PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI');
  });

  it('parses Exportify / Spotify CSV files with quoted commas & durations', () => {
    const csv = [
      '"Track URI","Track Name","Artist Name(s)","Album Name","Duration (ms)"',
      '"spotify:track:1","Instant Crush (feat. Julian Casablancas)","Daft Punk, Julian Casablancas","Random Access Memories","337560"',
      '"spotify:track:2","Midnight City","M83","Hurry Up, We\'re Dreaming","243960"',
    ].join('\n');

    const res = parsePlaylistInput(csv);
    expect(res.format).toBe('csv');
    expect(res.seeds).toHaveLength(2);
    expect(res.seeds[0]).toMatchObject({
      title: 'Instant Crush (feat. Julian Casablancas)',
      // Exportify puts every credited artist in one comma-separated field; the
      // first credit is the one search needs, and it is never truncated to "Daft".
      artist: 'Daft Punk, Julian Casablancas',
      album: 'Random Access Memories',
      duration: 338,
    });
    expect(res.seeds[1]).toMatchObject({
      title: 'Midnight City',
      artist: 'M83',
      duration: 244,
    });
  });

  it('parses Extended M3U / M3U8 playlists with #PLAYLIST and #EXTINF directives', () => {
    const m3u = [
      '#EXTM3U',
      '#PLAYLIST:Synthwave Classics',
      '#EXTINF:258,Kavinsky - Nightcall',
      '/Music/Kavinsky/Nightcall.flac',
      '#EXTINF:215,College & Electric Youth - A Real Hero',
      'https://example.com/stream/real-hero.mp3',
    ].join('\n');

    const res = parsePlaylistInput(m3u);
    expect(res.format).toBe('m3u');
    expect(res.suggestedName).toBe('Synthwave Classics');
    expect(res.seeds).toHaveLength(2);
    expect(res.seeds[0]).toMatchObject({ artist: 'Kavinsky', title: 'Nightcall', duration: 258 });
    expect(res.seeds[1]).toMatchObject({ artist: 'College & Electric Youth', title: 'A Real Hero', duration: 215 });
  });

  it('parses JSON exports and plain-text numbered tracklists gracefully', () => {
    const json = JSON.stringify({
      name: 'Indie Gems',
      items: [
        { track: { name: 'Myth', artists: [{ name: 'Beach House' }], album: { name: 'Bloom' }, duration_ms: 258000 } },
      ],
    });
    const r1 = parsePlaylistInput(json);
    expect(r1.format).toBe('json');
    expect(r1.suggestedName).toBe('Indie Gems');
    expect(r1.seeds[0]).toMatchObject({ title: 'Myth', artist: 'Beach House', album: 'Bloom', duration: 258 });

    const txt = '1. Fleetwood Mac — Dreams [04:17]\n2. Tame Impala - Let It Happen (07:46)\n';
    const r2 = parsePlaylistInput(txt);
    expect(r2.seeds).toHaveLength(2);
    expect(r2.seeds[0]).toMatchObject({ artist: 'Fleetwood Mac', title: 'Dreams' });
    expect(r2.seeds[1]).toMatchObject({ artist: 'Tame Impala', title: 'Let It Happen' });

    expect(parsePlaylistInput('   \n  ').seeds).toEqual([]);
  });

  it('parses a pasted Exportify CSV with CRLF, BOM, blank rows and a missing optional column', () => {
    const csv = '\uFEFF"Track URI","Track Name","Artist Name(s)","Album Name","Duration (ms)"\r\n'
      + '"spotify:track:1","DtMF","Bad Bunny","Un Verano Sin Ti","237000"\r\n'
      + '\r\n'
      + '"spotify:track:2","Housewife","Tate McRae","So Close To What","180000"\r\n'
      + ',,,,,,\r\n';
    const res = parsePlaylistInput(csv);
    expect(res.format).toBe('csv');
    expect(res.seeds.map((s) => s.title)).toEqual(['DtMF', 'Housewife']);
    expect(res.seeds[0]).toMatchObject({ artist: 'Bad Bunny', album: 'Un Verano Sin Ti', duration: 237 });
    expect(res.seeds[1].duration).toBe(180);
  });

  it('returns null safely from extractPalette when Image/DOM is unavailable in headless Node', async () => {
    expect(await extractPalette('')).toBeNull();
  });
});

describe('Dataset, Storage & Formatter Fallbacks', () => {
  it('guards formatTime, formatDurationLong, formatDate, formatRelative, and clamp against NaN/Infinity', async () => {
    const { formatTime, formatDurationLong, formatDate, formatRelative, clamp, shuffleArray, cleanTitle } = await import('../src/lib/format');
    expect(formatTime(NaN)).toBe('0:00');
    expect(formatTime(Infinity)).toBe('0:00');
    expect(formatTime(-12)).toBe('0:00');
    expect(formatDurationLong(NaN)).toBe('0s');
    expect(formatDurationLong(Infinity)).toBe('0s');
    expect(formatDate(NaN)).toBe('');
    expect(formatRelative(NaN)).toBe('');
    expect(clamp(NaN, 5, 10)).toBe(5);
    expect(shuffleArray(null as any)).toEqual([]);
    expect(cleanTitle(null as any)).toBe('');
  });

  it('stores and retrieves audio Blobs via in-memory fallback when IndexedDB is unavailable in Node', async () => {
    const { putFile, getFile, listFileIds, deleteFile, parseBackup } = await import('../src/lib/storage');
    const blob = new Blob(['test-audio'], { type: 'audio/wav' });
    await putFile('audio:test1', blob);
    expect(await listFileIds()).toContain('audio:test1');
    const out = await getFile('audio:test1');
    expect(out?.size).toBe(blob.size);
    await deleteFile('audio:test1');
    expect(await getFile('audio:test1')).toBeUndefined();

    const sanitized = parseBackup(JSON.stringify({
      app: 'vinyl',
      version: 1,
      tracks: [null, { id: 'yt:1', title: 'One', artist: 'A' }],
      playlists: [null, { id: 'pl:1', name: '', trackIds: [null, 'yt:1', 99] }],
      liked: [null, 'yt:1', 42],
      history: 'corrupt',
      stats: [],
    }));
    expect(sanitized.tracks).toHaveLength(1);
    expect(sanitized.playlists[0]).toMatchObject({ id: 'pl:1', name: 'Playlist', trackIds: ['yt:1'] });
    expect(sanitized.liked).toEqual(['yt:1']);
    expect(sanitized.history).toEqual([]);
    expect(sanitized.stats).toEqual({});
  });
});

describe('Spotify playlist import (batch 6 regression)', () => {
  it('parses the real embed __NEXT_DATA__ shape into name + tracklist', () => {
    const html = '<html><body><script id="__NEXT_DATA__" type="application/json">'
      + JSON.stringify({
        props: { pageProps: { state: { data: { entity: {
          name: "Today's Top Hits",
          trackList: [
            { title: 'DtMF', subtitle: 'Bad Bunny', duration: 237000 },
            { title: 'Housewife', subtitle: 'Tate\u00a0McRae', duration: 180000 },
            { subtitle: 'no title — must be dropped' },
          ],
        } } } } },
      })
      + '</script></body></html>';
    const res = parseSpotifyNextData(html);
    expect(res).not.toBeNull();
    expect(res!.name).toBe("Today's Top Hits");
    expect(res!.tracks).toEqual([
      { title: 'DtMF', artist: 'Bad Bunny' },
      { title: 'Housewife', artist: 'Tate McRae' },
    ]);
  });

  it('returns null (never throws) for the JS-less Spotify shell and for junk', () => {
    expect(parseSpotifyNextData('<html><body><div id="main"></div></body></html>')).toBeNull();
    expect(parseSpotifyNextData('<script id="__NEXT_DATA__">{not json</script>')).toBeNull();
    expect(parseSpotifyNextData('')).toBeNull();
  });

  it('the cache-warming reader either returns real __NEXT_DATA__ or an honest null — never garbage', async () => {
    // Node has no browser cache, so the realistic answer is null. What must never
    // happen is a throw, a hang, or a half-parsed body handed to the importer.
    const started = Date.now();
    const out = await readSpotifyEmbed('https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M');
    expect(Date.now() - started).toBeLessThan(9000);
    if (out !== null) {
      expect(out).toContain('__NEXT_DATA__');
      const parsed = parseSpotifyNextData(out);
      expect(parsed).not.toBeNull();
    }
  });

  it('the error path names the playlist and offers the CSV/proxy routes — no silent empty success', async () => {
    // The message the user actually sees (importer source, read as raw text).
    const src = await import('../src/lib/importer.ts?raw');
    const text = String((src as any).default || '');
    expect(text).toMatch(/Spotify no longer exposes a playlist's track list/);
    expect(text).toMatch(/Exportify/);
    expect(text).toMatch(/Custom proxy/);
    // An unreadable playlist must throw, not report success with zero tracks.
    expect(text).toMatch(/oembed/);
    expect(text).not.toMatch(/onProgress\(1, 1, 'Spotify playlist read · 0 tracks'\)/);
  });
});
