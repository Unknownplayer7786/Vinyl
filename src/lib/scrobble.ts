import type { Settings, Track } from './types';

const LASTFM_API = 'https://ws.audioscrobbler.com/2.0/';

/**
 * Pure RFC-1321 MD5 over UTF-8 bytes (required by Last.fm Web Services API `api_sig`).
 */
export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = ((56 - ((bytes.length + 1) % 64)) + 64) % 64;
  const total = bytes.length + 1 + padLen + 8;
  const buf = new Uint8Array(total);
  buf.set(bytes, 0);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, bitLen >>> 0, true);
  view.setUint32(total - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < total; offset += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F = 0, g = 0;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const sum = (A + F + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const rot = ((sum << S[i]) | (sum >>> (32 - S[i]))) >>> 0;
      B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return Array.from(out).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildLastFmSig(params: Record<string, string>, secret: string): string {
  const keys = Object.keys(params).filter((k) => k !== 'format' && k !== 'callback').sort();
  const concat = keys.map((k) => `${k}${params[k]}`).join('') + secret;
  return md5Hex(concat);
}

async function postLastFm(params: Record<string, string>, secret: string): Promise<any> {
  const api_sig = buildLastFmSig(params, secret);
  const body = new URLSearchParams({ ...params, api_sig, format: 'json' });
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 6000);
  try {
    const r = await fetch(LASTFM_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString(),
      signal: c.signal,
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || data?.error) throw new Error(data?.message || `Last.fm HTTP ${r.status}`);
    return data;
  } finally {
    clearTimeout(t);
  }
}

export async function authenticateLastFm(
  username: string,
  password: string,
  apiKey: string,
  apiSecret: string,
): Promise<{ key: string; name: string }> {
  const cleanUser = username.trim();
  const cleanKey = apiKey.trim();
  const cleanSecret = apiSecret.trim();
  if (!cleanUser || !password || !cleanKey || !cleanSecret) {
    throw new Error('Enter username, password, API key, and shared secret');
  }
  const data = await postLastFm(
    {
      method: 'auth.getMobileSession',
      username: cleanUser,
      password,
      api_key: cleanKey,
    },
    cleanSecret,
  );
  const key = data?.session?.key;
  const name = data?.session?.name || cleanUser;
  if (!key) throw new Error('Last.fm did not return a session key');
  return { key: String(key), name: String(name) };
}

export async function dispatchNowPlaying(track: Track, s: Settings): Promise<void> {
  if (!track || track.source === 'local') return;
  const jobs: Promise<any>[] = [];

  if (s.listenbrainzEnabled && s.listenbrainzToken.trim()) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 5000);
    jobs.push(
      fetch('https://api.listenbrainz.org/1/submit-listens', {
        method: 'POST',
        signal: c.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${s.listenbrainzToken.trim()}` },
        body: JSON.stringify({
          listen_type: 'playing_now',
          payload: [{ track_metadata: { artist_name: track.artist, track_name: track.title, release_name: track.album } }],
        }),
      }).catch(() => {}).finally(() => clearTimeout(t)),
    );
  }

  if (s.lastfmEnabled && s.lastfmApiKey.trim() && s.lastfmApiSecret.trim() && s.lastfmSessionKey.trim()) {
    const params: Record<string, string> = {
      method: 'track.updateNowPlaying',
      artist: track.artist,
      track: track.title,
      api_key: s.lastfmApiKey.trim(),
      sk: s.lastfmSessionKey.trim(),
    };
    if (track.album) params.album = track.album;
    if (track.duration > 0) params.duration = String(Math.round(track.duration));
    jobs.push(postLastFm(params, s.lastfmApiSecret.trim()).catch(() => {}));
  }

  if (jobs.length) await Promise.allSettled(jobs);
}

export async function dispatchScrobble(track: Track, seconds: number, startedAtMs: number, s: Settings): Promise<void> {
  if (!track || track.source === 'local') return;
  const tsSec = Math.max(1, Math.floor((startedAtMs || Date.now()) / 1000));
  const jobs: Promise<any>[] = [];

  if (s.listenbrainzEnabled && s.listenbrainzToken.trim()) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 5000);
    jobs.push(
      fetch('https://api.listenbrainz.org/1/submit-listens', {
        method: 'POST',
        signal: c.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${s.listenbrainzToken.trim()}` },
        body: JSON.stringify({
          listen_type: 'single',
          payload: [{
            listened_at: tsSec,
            track_metadata: {
              artist_name: track.artist,
              track_name: track.title,
              release_name: track.album,
              additional_info: { duration_ms: Math.round(seconds * 1000) },
            },
          }],
        }),
      }).catch(() => {}).finally(() => clearTimeout(t)),
    );
  }

  if (s.lastfmEnabled && s.lastfmApiKey.trim() && s.lastfmApiSecret.trim() && s.lastfmSessionKey.trim()) {
    const params: Record<string, string> = {
      method: 'track.scrobble',
      'artist[0]': track.artist,
      'track[0]': track.title,
      'timestamp[0]': String(tsSec),
      api_key: s.lastfmApiKey.trim(),
      sk: s.lastfmSessionKey.trim(),
    };
    if (track.album) params['album[0]'] = track.album;
    if (track.duration > 0) params['duration[0]'] = String(Math.round(track.duration));
    jobs.push(postLastFm(params, s.lastfmApiSecret.trim()).catch(() => {}));
  }

  if (jobs.length) await Promise.allSettled(jobs);
}
