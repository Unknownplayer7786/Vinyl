/**
 * Runtime validation for Listen Together packets (audit V-13/V-14).
 *
 * The room protocol carries untrusted network data: a peer is just another
 * browser that anyone with the room code can become. TypeScript casts prove
 * nothing at runtime, so every packet crosses this gate before the app touches
 * it:
 *
 *  - bounded raw size and JSON depth-by-construction (no nesting walk needed:
 *    every consumed field is read explicitly, unknown fields are ignored),
 *  - a closed set of message types,
 *  - every string field length-capped, control characters stripped,
 *  - numeric fields range-checked (no NaN/Infinity/negative seeks),
 *  - URL fields restricted to http(s)/idb — `javascript:` and `data:` in a
 *    track URL is script execution the moment something does `audio.src = url`,
 *  - artwork restricted to http(s) or `data:image/*` (a `data:text/html`
 *    thumbnail in an <img> is not inert on every engine),
 *  - **host authority**: only the host may drive playback. Guests are
 *    "Synced to room" in the UI; their state packets must not move anyone
 *    else's player. Over a data channel the claim is checked against the
 *    channel's peer id (`vinylrm-<code>-host`), which the remote side cannot
 *    forge; over the same-origin BroadcastChannel the sender's claim is the
 *    only identity available and is trusted at same-origin level.
 *
 * Everything here is pure so the rules can be table-tested without a network,
 * a peer connection or the player.
 */

import type { Track } from './types';

export const MAX_RAW_PACKET = 2 * 1024 * 1024; // covers Base64 artwork in a state packet
export const MAX_QUEUE = 50;
export const MAX_CLOCK_SKEW = 24 * 3600 * 1000; // sentAt more than a day off = garbage
const MAX_TRACK_SECS = 24 * 3600; // longest accepted track: 24 h (audiobook-scale)

const SOURCES = new Set(['youtube', 'saavn', 'local', 'audius', 'jamendo', 'subsonic', 'jellyfin']);
const URL_SCHEMES = /^(https?:|idb:)/i;
const THUMB_SCHEMES = /^(https?:|idb:|data:image\/)/i;

export interface RoomPacket {
  type: 'state' | 'reaction' | 'hello';
  senderId: string;
  senderName: string;
  sentAt: number;
  role?: 'host' | 'guest';
  track?: Track | null;
  queue?: Track[];
  playing?: boolean;
  time?: number;
  emoji?: string;
}

export interface GuardContext {
  selfId: string;
  active: boolean;
  myRole: 'host' | 'guest' | null;
  /** Remote peer id of the data channel the packet arrived on; omitted for
   *  the same-origin BroadcastChannel path. */
  channelPeerId?: string;
  /** Derives the host's peer id: `vinylrm-<code>-host`. */
  hostPeerId?: string;
  now?: number;
}

export type GuardResult =
  | { ok: true; pkt: RoomPacket }
  | { ok: false; reason: string };

const cap = (v: unknown, max: number): string =>
  String(v).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);

function boundedStr(v: unknown, min: number, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, '');
  if (s.length < min || s.length > max) return null;
  return s;
}

function boundedNum(v: unknown, min: number, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v < min || v > max) return null;
  return v;
}

function isTrackShape(t: unknown): t is Record<string, unknown> {
  return !!t && typeof t === 'object' && !Array.isArray(t);
}

/**
 * Validate one track object. Returns a cleaned copy or null. Unknown fields
 * are dropped (the receiver re-adds through its own library anyway, and a
 * future field must not smuggle unbounded data today).
 */
export function guardTrack(input: unknown): Track | null {
  if (!isTrackShape(input)) return null;
  const id = boundedStr(input.id, 1, 200);
  const title = boundedStr(input.title, 1, 500);
  const artist = boundedStr(input.artist, 1, 500);
  if (!id || !title || !artist) return null;
  const duration = boundedNum(input.duration, 0, MAX_TRACK_SECS);
  if (duration === null) return null;
  if (typeof input.source !== 'string' || !SOURCES.has(input.source)) return null;

  const out: Track = {
    id,
    title,
    artist,
    duration,
    source: input.source as Track['source'],
  };
  const album = boundedStr(input.album ?? '', 0, 500);
  if (album) out.album = album;

  if (typeof input.url === 'string' && input.url.length <= 2048 && URL_SCHEMES.test(input.url)) {
    out.url = input.url;
  } // else: drop the URL — an unplayable track beats a scripted one
  if (typeof input.videoId === 'string' && /^[\w-]{1,32}$/.test(input.videoId)) out.videoId = input.videoId;
  if (typeof input.serverId === 'string' && input.serverId.length <= 200) out.serverId = input.serverId;
  if (typeof input.mime === 'string' && input.mime.length <= 120 && /^[\w.+-]+\/[\w.+-]+$/.test(input.mime)) out.mime = input.mime;
  if (typeof input.thumbnail === 'string' && input.thumbnail.length <= MAX_RAW_PACKET - 64 * 1024 && THUMB_SCHEMES.test(input.thumbnail)) {
    out.thumbnail = input.thumbnail;
  }
  const addedAt = boundedNum(input.addedAt ?? 0, 0, Number.MAX_SAFE_INTEGER);
  if (addedAt) out.addedAt = addedAt;
  const updatedAt = boundedNum(input.updatedAt ?? 0, 0, Number.MAX_SAFE_INTEGER);
  if (updatedAt) out.updatedAt = updatedAt;
  if (input.offline === true) out.offline = true;
  return out;
}

/**
 * Parse, bound and authorise one raw packet. `raw` is the exact string that
 * came off the wire.
 */
export function guardRoomPacket(raw: unknown, ctx: GuardContext): GuardResult {
  const now = ctx.now ?? Date.now();
  if (typeof raw !== 'string') return { ok: false, reason: 'not-a-string' };
  if (raw.length === 0 || raw.length > MAX_RAW_PACKET) return { ok: false, reason: 'size' };
  if (!ctx.active) return { ok: false, reason: 'not-in-room' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'bad-json' };
  }
  if (!isTrackShape(parsed)) return { ok: false, reason: 'not-an-object' };

  const type = parsed.type;
  if (type !== 'state' && type !== 'reaction' && type !== 'hello') return { ok: false, reason: 'bad-type' };

  const senderId = boundedStr(parsed.senderId, 1, 64);
  if (!senderId) return { ok: false, reason: 'bad-sender' };
  if (senderId === ctx.selfId) return { ok: false, reason: 'echo' };

  const senderName = boundedStr(parsed.senderName ?? 'Friend', 0, 64) ?? 'Friend';
  const sentAt = boundedNum(parsed.sentAt, 0, Number.MAX_SAFE_INTEGER);
  if (sentAt === null || Math.abs(sentAt - now) > MAX_CLOCK_SKEW) return { ok: false, reason: 'bad-sentAt' };

  const role = parsed.role === 'host' || parsed.role === 'guest' ? parsed.role : undefined;

  if (type === 'hello') {
    return { ok: true, pkt: { type: 'hello', senderId, senderName, sentAt, role } };
  }

  if (type === 'reaction') {
    const emoji = boundedStr(parsed.emoji ?? '', 1, 16);
    if (!emoji) return { ok: false, reason: 'bad-emoji' };
    return { ok: true, pkt: { type: 'reaction', senderId, senderName, sentAt, role, emoji } };
  }

  // ---- type === 'state': playback authority lives here ----
  if (role !== 'host') return { ok: false, reason: 'state-not-from-host' };
  if (ctx.myRole === 'host') return { ok: false, reason: 'host-is-authority' }; // I drive; nobody else
  if (ctx.channelPeerId !== undefined) {
    // Data channel: the peer id is assigned by the signalling room, not the
    // sender — only the actual host holds `vinylrm-<code>-host`.
    if (!ctx.hostPeerId || ctx.channelPeerId !== ctx.hostPeerId) {
      return { ok: false, reason: 'state-from-guest-channel' };
    }
  }
  // BroadcastChannel path (same browser): same-origin, host claim accepted.

  const track = guardTrack(parsed.track);
  if (!track) return { ok: false, reason: 'bad-track' };

  const playing = parsed.playing === true;
  // Absent time means 0; a PRESENT but non-numeric time is rejected — note
  // JSON turns Infinity/NaN into null on the wire, so null must not coerce
  // to a valid 0 via `??`.
  const time = parsed.time === undefined ? 0 : boundedNum(parsed.time, 0, MAX_TRACK_SECS * 7);
  if (time === null) return { ok: false, reason: 'bad-time' };

  let queue: Track[] | undefined;
  if (Array.isArray(parsed.queue)) {
    if (parsed.queue.length > MAX_QUEUE) return { ok: false, reason: 'queue-too-big' };
    const cleaned: Track[] = [];
    for (const item of parsed.queue) {
      const t = guardTrack(item);
      if (t) cleaned.push(t);
    }
    queue = cleaned;
  }

  return {
    ok: true,
    pkt: { type: 'state', senderId, senderName, sentAt, role, track, queue, playing, time },
  };
}

/**
 * Per-sender token bucket: a hostile or buggy peer must not be able to make
 * the main thread parse megabytes at line rate. 30 packets per 5 s window,
 * burst-tolerant, pruned as it goes.
 */
export class PacketRateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly limit = 30,
    private readonly windowMs = 5000,
  ) {}
  allow(senderId: string, now = Date.now()): boolean {
    const arr = (this.hits.get(senderId) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(senderId, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(senderId, arr);
    if (this.hits.size > 256) {
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
  reset(): void {
    this.hits.clear();
  }
}

/** Deterministic ids from the platform CSPRNG (audit: Math.random is not one). */
export function randomId(bytes = 8): string {
  const a = new Uint8Array(bytes);
  (globalThis.crypto || ({} as Crypto)).getRandomValues?.(a);
  if (!a.some((b) => b !== 0)) {
    // Environments without crypto (very old engines): fall back, never crash.
    for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

export function roomCodeFrom(bytes = 4): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = new Uint8Array(bytes);
  (globalThis.crypto || ({} as Crypto)).getRandomValues?.(a);
  let out = '';
  for (let i = 0; i < 6; i++) {
    const b = a[i] ?? Math.floor(Math.random() * 256);
    out += chars[b % chars.length];
  }
  return out;
}

/** Exposed for the sender-side sanitiser used by reactions. */
export function sanitizeName(name: string): string {
  return cap(name, 64) || 'Listener';
}
