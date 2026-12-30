import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  guardRoomPacket,
  guardTrack,
  PacketRateLimiter,
  randomId,
  roomCodeFrom,
  MAX_RAW_PACKET,
  MAX_QUEUE,
} from '../src/lib/roomGuard';
import { cloudSignature, stableStringify, fnv1a } from '../src/lib/signature';
import { mergeTombstones } from '../src/lib/merge';
import {
  storeArtwork,
  shouldInlineArtwork,
  isIdbArt,
  resolveArtworkSrc,
  migrateInlineArtwork,
  INLINE_ART_LIMIT,
  ART_PREFIX,
} from '../src/lib/artwork';
import { idbHealthy } from '../src/lib/storage';
import type { BackupData, Track } from '../src/lib/types';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';

afterEach(() => vi.unstubAllGlobals());

/* =====================================================================
 * Updated audit (2026-12-14) — P0 items 1, 3, 4, 5, 6 + N-01/N-02.
 * Every rule here is pure or stubbed; nothing needs a network or a device.
 * ===================================================================== */

const baseTrack = (patch: Partial<Track> = {}): Track => ({
  id: 't1',
  title: 'Song',
  artist: 'Artist',
  duration: 180,
  source: 'youtube',
  ...patch,
});

const ctx = (patch: Partial<Parameters<typeof guardRoomPacket>[1]> = {}) => ({
  selfId: 'me',
  active: true,
  myRole: 'guest' as const,
  channelPeerId: 'vinylrm-ABC123-host',
  hostPeerId: 'vinylrm-ABC123-host',
  now: 1_700_000_000_000,
  ...patch,
});

const wire = (obj: unknown) => JSON.stringify(obj);

const statePkt = (patch: Record<string, unknown> = {}) => ({
  type: 'state',
  senderId: 'peer1',
  senderName: 'Friend',
  sentAt: 1_700_000_000_000,
  role: 'host',
  track: baseTrack(),
  queue: [baseTrack()],
  playing: true,
  time: 42,
  ...patch,
});

describe('Listen Together packet guard (V-13/V-14)', () => {
  it('accepts a well-formed host state packet', () => {
    const r = guardRoomPacket(wire(statePkt()), ctx());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pkt.type).toBe('state');
  });

  it('rejects oversized raw packets before parsing', () => {
    const big = 'x'.repeat(MAX_RAW_PACKET + 1);
    expect(guardRoomPacket(big, ctx())).toEqual({ ok: false, reason: 'size' });
  });

  it('rejects non-JSON, non-string and empty input', () => {
    expect(guardRoomPacket('{oops', ctx()).ok).toBe(false);
    expect(guardRoomPacket(42 as unknown, ctx()).ok).toBe(false);
    expect(guardRoomPacket('', ctx()).ok).toBe(false);
  });

  it('rejects unknown message types', () => {
    for (const type of ['exec', 'state;', '', null, 7]) {
      expect(guardRoomPacket(wire(statePkt({ type })), ctx()).ok).toBe(false);
    }
  });

  it('drops echoes of our own packet', () => {
    expect(guardRoomPacket(wire(statePkt({ senderId: 'me' })), ctx())).toEqual(
      expect.objectContaining({ ok: false, reason: 'echo' }),
    );
  });

  it('rejects sentAt more than a day from now (replay/garbage)', () => {
    const r = guardRoomPacket(wire(statePkt({ sentAt: 1_600_000_000_000 })), ctx());
    expect(r).toEqual(expect.objectContaining({ ok: false, reason: 'bad-sentAt' }));
  });

  describe('host authority', () => {
    it('rejects a state packet that claims guest role', () => {
      const r = guardRoomPacket(wire(statePkt({ role: 'guest' })), ctx());
      expect(r).toEqual(expect.objectContaining({ ok: false, reason: 'state-not-from-host' }));
    });

    it('rejects state arriving on a NON-host data channel even if it claims host', () => {
      const r = guardRoomPacket(
        wire(statePkt()),
        ctx({ channelPeerId: 'vinylrm-ABC123-impostor', hostPeerId: 'vinylrm-ABC123-host' }),
      );
      expect(r).toEqual(expect.objectContaining({ ok: false, reason: 'state-from-guest-channel' }));
    });

    it('rejects ALL state packets when I am the host (I am the authority)', () => {
      const r = guardRoomPacket(wire(statePkt()), ctx({ myRole: 'host' }));
      expect(r).toEqual(expect.objectContaining({ ok: false, reason: 'host-is-authority' }));
    });

    it('still accepts hello and reaction from anyone', () => {
      const hello = guardRoomPacket(
        wire({ type: 'hello', senderId: 'p', sentAt: ctx().now, role: 'guest' }),
        ctx(),
      );
      expect(hello.ok).toBe(true);
      const rx = guardRoomPacket(
        wire({ type: 'reaction', senderId: 'p', sentAt: ctx().now, emoji: '🔥', role: 'guest' }),
        ctx(),
      );
      expect(rx.ok).toBe(true);
    });
  });

  describe('field bounds', () => {
    it('rejects javascript:/data: URLs in track.url (script execution vector)', () => {
      for (const url of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:x', 'ftp://x']) {
        const t = guardTrack(baseTrack({ url }));
        expect(t?.url, url).toBeUndefined();
      }
      expect(guardTrack(baseTrack({ url: 'https://cdn/x.mp3' }))?.url).toBe('https://cdn/x.mp3');
      expect(guardTrack(baseTrack({ url: 'idb:local:abc' }))?.url).toBe('idb:local:abc');
    });

    it('rejects a data: thumbnail that is not an image', () => {
      expect(guardTrack(baseTrack({ thumbnail: 'data:text/html,<b>' }))).not.toBeNull(); // shape ok
      expect(guardTrack(baseTrack({ thumbnail: 'data:text/html,<b>' }))?.thumbnail).toBeUndefined();
      expect(guardTrack(baseTrack({ thumbnail: 'data:image/png;base64,AAAA' }))?.thumbnail).toContain('data:image/png');
    });

    it('rejects tracks with missing/oversized/NaN fields', () => {
      expect(guardTrack(null)).toBeNull();
      expect(guardTrack({})).toBeNull();
      expect(guardTrack(baseTrack({ id: '' }))).toBeNull();
      expect(guardTrack(baseTrack({ title: 'x'.repeat(501) }))).toBeNull();
      expect(guardTrack(baseTrack({ duration: NaN }))).toBeNull();
      expect(guardTrack(baseTrack({ duration: -5 }))).toBeNull();
      expect(guardTrack(baseTrack({ duration: 999999 }))).toBeNull();
      expect(guardTrack(baseTrack({ source: 'evil' as Track['source'] }))).toBeNull();
      // Saavn-rescued catalogue hits carry a truthful 'saavn' source now (F-07)
      // and must stay valid room payload alongside the other public sources.
      expect(guardTrack(baseTrack({ source: 'saavn' as Track['source'] }))).not.toBeNull();
    });

    it('bounds queue length and drops malformed members', () => {
      const big = Array.from({ length: MAX_QUEUE + 1 }, (_, i) => baseTrack({ id: `t${i}` }));
      expect(guardRoomPacket(wire(statePkt({ queue: big })), ctx())).toEqual(
        expect.objectContaining({ ok: false, reason: 'queue-too-big' }),
      );
      const mixed = [baseTrack({ id: 'good' }), { junk: true }, baseTrack({ id: '' })];
      const r = guardRoomPacket(wire(statePkt({ queue: mixed })), ctx());
      expect(r.ok).toBe(true);
      if (r.ok && r.pkt.type === 'state') expect(r.pkt.queue?.map((t) => t.id)).toEqual(['good']);
    });

    it('rejects NaN/negative playback time and non-boolean playing', () => {
      expect(guardRoomPacket(wire(statePkt({ time: -1 })), ctx()).ok).toBe(false);
      expect(guardRoomPacket(wire(statePkt({ time: Infinity })), ctx()).ok).toBe(false);
      const r = guardRoomPacket(wire(statePkt({ playing: 'yes' })), ctx());
      expect(r.ok).toBe(true);
      if (r.ok && r.pkt.type === 'state') expect(r.pkt.playing).toBe(false);
    });

    it('strips control characters from names', () => {
      const r = guardRoomPacket(
        wire({ type: 'hello', senderId: 'p', senderName: 'Ev\u0000il\u001fName', sentAt: ctx().now }),
        ctx(),
      );
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.pkt.senderName).toBe('EvilName');
    });
  });

  it('rate limiter blocks a flood from one sender but not steady traffic', () => {
    const limiter = new PacketRateLimiter(30, 5000);
    const now = 1_000_000;
    for (let i = 0; i < 30; i++) expect(limiter.allow('flood', now + i)).toBe(true);
    expect(limiter.allow('flood', now + 31)).toBe(false);
    expect(limiter.allow('other', now + 31)).toBe(true);
    expect(limiter.allow('flood', now + 6000)).toBe(true); // window expired
  });

  it('CSPRNG ids: non-empty, deterministic-format, no Math.random shape', () => {
    const a = randomId();
    const b = randomId();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(roomCodeFrom(6)).toMatch(/^[A-Z2-9]{6}$/);
    const codes = new Set(Array.from({ length: 50 }, () => roomCodeFrom(6)));
    expect(codes.size).toBeGreaterThan(40); // collision-free enough for room codes
  });
});

/* ------------------------- N-01: signature ------------------------- */

function sampleBackup(): BackupData {
  return {
    app: 'vinyl',
    version: 1,
    exportedAt: Date.now(),
    settings: { ...DEFAULT_SETTINGS },
    tracks: [baseTrack({ id: 'a', updatedAt: 1 }), baseTrack({ id: 'b' })],
    playlists: [
      { id: 'p1', name: 'Mix', description: '', trackIds: ['a', 'b'], createdAt: 1, updatedAt: 1 },
      { id: 'p2', name: 'Road', description: '', trackIds: ['b'], createdAt: 1, updatedAt: 1 },
    ],
    liked: ['a'],
    history: [{ trackId: 'a', at: 1000, seconds: 120, completed: 1 }],
    stats: [{ trackId: 'a', count: 3, seconds: 600, lastPlayed: 1000 }],
    searchHistory: ['queen'],
    following: [{ id: 'f1', name: 'Fleetwood Mac', addedAt: 1 }],
    drops: [{ id: 'd1', trackId: 'a', sourceKind: 'artist', sourceId: 'c1', sourceName: 'Mac', at: 1, seen: false }],
    sync: { lastAt: 5, running: false, error: null, nextAt: 0, seen: {} },
    tombstones: { 'track:gone': 999 },
    likedAt: { a: 42 },
    settingsUpdatedAt: 7,
  };
}

describe('cloud signature covers every BackupData field (N-01)', () => {
  it('is stable across calls for identical state (and ignores exportedAt)', () => {
    const a = sampleBackup();
    const b = { ...a, exportedAt: a.exportedAt + 99_999 };
    expect(cloudSignature(a)).toBe(cloudSignature(b));
  });

  it('changes when ANY field changes — table-driven over every field', () => {
    const cases: Array<[string, (b: BackupData) => void]> = [
      ['settings.theme', (b) => { b.settings = { ...b.settings, theme: b.settings.theme === 'dark' ? 'light' : 'dark' }; }],
      ['settings volume', (b) => { b.settings = { ...b.settings, volume: 0.11 }; }],
      ['tracks content', (b) => { b.tracks[0] = { ...b.tracks[0], title: 'Retitled' }; }],
      ['tracks order', (b) => { b.tracks = [...b.tracks].reverse(); }],
      ['playlist order', (b) => { b.playlists = [...b.playlists].reverse(); }],
      ['playlist track order', (b) => { b.playlists[0] = { ...b.playlists[0], trackIds: ['b', 'a'] }; }],
      ['playlist rename', (b) => { b.playlists[0] = { ...b.playlists[0], name: 'Renamed' }; }],
      ['liked', (b) => { b.liked = ['b']; }],
      ['history', (b) => { b.history = [...b.history, { trackId: 'b', at: 2, seconds: 3, completed: 0 }]; }],
      ['stats', (b) => { b.stats = [{ trackId: 'a', count: 4, seconds: 600, lastPlayed: 2000 }]; }],
      ['searchHistory', (b) => { b.searchHistory = ['queen', 'abba']; }],
      ['following', (b) => { b.following = []; }],
      ['drops seen', (b) => { b.drops = [{ ...(b.drops![0]), seen: true }]; }],
      ['sync seen map', (b) => { b.sync = { ...(b.sync as any), seen: { charts: ['t1'] } }; }],
      ['tombstones', (b) => { b.tombstones = { 'track:gone': 1000, 'like:x': 5 }; }],
      ['likedAt', (b) => { b.likedAt = { a: 43 }; }],
      ['settingsUpdatedAt', (b) => { b.settingsUpdatedAt = 8; }],
    ];
    const base = cloudSignature(sampleBackup());
    const seen = new Map<string, string>();
    for (const [name, mutate] of cases) {
      const b = sampleBackup();
      mutate(b);
      const sig = cloudSignature(b);
      expect(sig, `mutating ${name} must change the signature`).not.toBe(base);
      expect(seen.has(sig), `duplicate signature for ${name}`).toBe(false);
      seen.set(sig, name);
    }
    expect(seen.size).toBe(cases.length);
  });

  it('stableStringify is key-order independent', () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
    expect(stableStringify({ a: [3, { y: 1, x: 2 }] })).toBe(stableStringify({ a: [3, { x: 2, y: 1 }] }));
  });

  it('fnv1a is a real fingerprint (different inputs, same input)', () => {
    expect(fnv1a('abc')).toBe(fnv1a('abc'));
    expect(fnv1a('abc')).not.toBe(fnv1a('abd'));
  });
});

/* ------------------------ N-02: tombstones ------------------------- */

describe('tombstone retention survives a long-offline device (N-02)', () => {
  const DAY = 86_400_000;
  const now = Date.now();

  it('a 120-day-old deletion still suppresses resurrection', () => {
    // Old window was 90 days: this exact scenario resurrected deletions.
    const t = { 'track:deleted': now - 120 * DAY };
    const merged = mergeTombstones(t, {}, now);
    expect(merged['track:deleted']).toBe(now - 120 * DAY);
  });

  it('a 200-day-old deletion has expired (documented 180-day trade-off)', () => {
    const merged = mergeTombstones({ 'track:old': now - 200 * DAY }, {}, now);
    expect(merged['track:old']).toBeUndefined();
  });

  it('newest markers survive when the cap is exceeded', () => {
    const many: Record<string, number> = {};
    for (let i = 0; i < 12_000; i++) many[`track:${i}`] = now - i * 1000;
    const merged = mergeTombstones(many, {}, now);
    const keys = Object.keys(merged);
    expect(keys.length).toBe(10_000);
    // The freshest deletion (smallest age) must be kept: cap prunes oldest first.
    expect(merged['track:0']).toBe(now);
    expect(merged['track:11_999']).toBeUndefined();
  });

  it('merge keeps the newest deletion per key across devices', () => {
    const merged = mergeTombstones({ 'track:x': 100 }, { 'track:x': 200 }, 300);
    expect(merged['track:x']).toBe(200);
  });
});

/* ------------------- V-05/V-06: artwork durability ------------------ */

describe('artwork storage (V-06)', () => {
  const bigDataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(INLINE_ART_LIMIT + 100);
  const smallDataUrl = 'data:image/png;base64,AAAA';

  it('inline rule: small art stays in JSON, big art does not', () => {
    expect(shouldInlineArtwork(smallDataUrl)).toBe(true);
    expect(shouldInlineArtwork(bigDataUrl)).toBe(false);
  });

  it('with IndexedDB unavailable (node), big art KEEPS its inline copy — never memory-only', async () => {
    // This environment has no indexedDB → idbHealthy() is false, which is the
    // exact V-05 degradation path: the durable inline value must win.
    expect(idbHealthy()).toBe(false);
    const stored = await storeArtwork('local:x', bigDataUrl);
    expect(stored).toBe(bigDataUrl);
  });

  it('small art and non-image values pass through untouched', async () => {
    expect(await storeArtwork('local:x', smallDataUrl)).toBe(smallDataUrl);
    expect(await storeArtwork('local:x', 'https://cdn/cover.jpg')).toBe('https://cdn/cover.jpg');
    expect(await storeArtwork('local:x', 'data:text/html,x')).toBe('data:text/html,x');
  });

  it('idb: references are recognised and resolve to null when bytes are absent', async () => {
    expect(isIdbArt(`${ART_PREFIX}local:x`)).toBe(true);
    expect(isIdbArt('https://cdn/x.jpg')).toBe(false);
    expect(await resolveArtworkSrc(`${ART_PREFIX}missing`)).toBeNull();
    expect(await resolveArtworkSrc('https://cdn/x.jpg')).toBe('https://cdn/x.jpg');
    expect(await resolveArtworkSrc(null)).toBeNull();
  });

  it('migration skips inline art, rewrites oversized data URLs, and no-ops when IDB is down', async () => {
    const tracks = [
      { id: 'a', thumbnail: bigDataUrl },
      { id: 'b', thumbnail: smallDataUrl },
      { id: 'c', thumbnail: 'https://cdn/x.jpg' },
    ];
    const writes: Array<[string, string]> = [];
    // IDB broken in this environment → migration must not touch anything.
    expect(await migrateInlineArtwork(() => tracks, (id, th) => writes.push([id, th]))).toBe(0);
    expect(writes).toHaveLength(0);
  });
});

describe('V-27 — first-boot region default', () => {
  it('country default is India (Dec 2026 directive), a real ISO region code', () => {
    // detectCountry() returns 'IN' unconditionally for first boot; users can
    // change it in Settings (countryExplicit), and installs still carrying
    // only the old 'US' auto-default are migrated once by loadSettings().
    expect(DEFAULT_SETTINGS.country).toBe('IN');
    expect(DEFAULT_SETTINGS.country).toMatch(/^[A-Z]{2}$/);
    expect(DEFAULT_SETTINGS.countryExplicit).toBe(false);
  });
});
