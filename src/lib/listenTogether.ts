import { useSyncExternalStore } from 'react';
import { guardRoomPacket, PacketRateLimiter, randomId, roomCodeFrom, type RoomPacket } from './roomGuard';
import { player } from '../player/controller';
import { library } from '../state/library';
import { toast } from '../state/toast';

export type RoomSyncPayload = RoomPacket;

export interface ListenRoomState {
  active: boolean;
  code: string;
  role: 'host' | 'guest' | null;
  nickname: string;
  peers: number;
  transport: 'idle' | 'local' | 'p2p';
  lastReaction: { emoji: string; from: string; at: number } | null;
}

const PEER_WS_BASE = 'wss://0.peerjs.com/peerjs?key=peerjs';
const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

let state: ListenRoomState = {
  active: false,
  code: '',
  role: null,
  nickname: 'Listener',
  peers: 0,
  transport: 'idle',
  lastReaction: null,
};

const listeners = new Set<() => void>();
const selfId = randomId(8); // crypto.getRandomValues — room identity must not be guessable

let bc: BroadcastChannel | null = null;
let ws: WebSocket | null = null;
let unsubPlayer: (() => void) | null = null;
let heartbeatTimer: any = null;
let applyingRemoteUntil = 0;
let lastBroadcastSnap = '';

const rateLimiter = new PacketRateLimiter();
const dataChannels = new Map<string, RTCDataChannel>();
const peerConns = new Map<string, RTCPeerConnection>();
const knownLocalPeers = new Map<string, number>();

function emit(patch: Partial<ListenRoomState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function getListenRoomSnapshot(): ListenRoomState {
  return state;
}

export function useListenRoom(): ListenRoomState {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => state,
    () => state,
  );
}

export function generateRoomCode(): string {
  return roomCodeFrom(6);
}

export function computeExpectedRemoteTime(remoteTime: number, playing: boolean, sentAt: number, now = Date.now()): number {
  if (!playing) return Math.max(0, remoteTime || 0);
  const transitSec = Math.max(0, Math.min(3, (now - (sentAt || now)) / 1000));
  return Math.max(0, (remoteTime || 0) + transitSec);
}

function recountPeers() {
  const now = Date.now();
  for (const [id, seenAt] of knownLocalPeers.entries()) {
    if (now - seenAt > 16000) knownLocalPeers.delete(id);
  }
  const count = new Set([...knownLocalPeers.keys(), ...dataChannels.keys()]).size;
  emit({
    peers: count,
    transport: dataChannels.size > 0 ? 'p2p' : state.active ? 'local' : 'idle',
  });
}

function sendPacket(pkt: RoomSyncPayload) {
  const raw = JSON.stringify(pkt);
  try { bc?.postMessage(raw); } catch { /* ignore */ }
  for (const [peerId, dc] of dataChannels.entries()) {
    if (dc.readyState === 'open') {
      try { dc.send(raw); } catch { dataChannels.delete(peerId); }
    }
  }
}

function broadcastCurrentPlayerState(force = false) {
  if (!state.active || Date.now() < applyingRemoteUntil) return;
  const snap = player.getSnapshot();
  const sig = `${snap.current?.id || ''}|${snap.playing ? 1 : 0}|${Math.round(snap.time / 2)}`;
  if (!force && sig === lastBroadcastSnap) return;
  lastBroadcastSnap = sig;

  if (state.role !== 'host') return; // guests are "Synced to room": only the host drives
  sendPacket({
    type: 'state',
    senderId: selfId,
    senderName: state.nickname,
    sentAt: Date.now(),
    role: 'host',
    track: snap.current,
    queue: snap.queue.slice(0, 40),
    playing: snap.playing,
    time: snap.time,
  });
}

async function handleIncomingPacket(raw: string, channelPeerId?: string) {
  // Cheap pre-gate: size + shape + per-sender rate limit BEFORE the full
  // validation walk, so a spammer cannot use validation itself as the DoS.
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2 * 1024 * 1024 || !state.active) return;
  let probe: any;
  try { probe = JSON.parse(raw); } catch { return; }
  if (!probe || typeof probe.senderId !== 'string' || probe.senderId.length > 64) return;
  if (!rateLimiter.allow(probe.senderId)) return;

  const guarded = guardRoomPacket(raw, {
    selfId,
    active: state.active,
    myRole: state.role,
    channelPeerId,
    hostPeerId: state.code ? `vinylrm-${state.code.toLowerCase()}-host` : undefined,
  });
  if (!guarded.ok) return;
  const pkt = guarded.pkt;

  knownLocalPeers.set(pkt.senderId, Date.now());
  recountPeers();

  if (pkt.type === 'hello') {
    if (state.role === 'host') broadcastCurrentPlayerState(true);
    return;
  }

  if (pkt.type === 'reaction' && pkt.emoji) {
    emit({ lastReaction: { emoji: pkt.emoji, from: pkt.senderName || 'Friend', at: Date.now() } });
    toast(`${pkt.emoji} ${pkt.senderName || 'Friend'}`, 'info');
    return;
  }

  if (pkt.type === 'state' && pkt.track) {
    applyingRemoteUntil = Date.now() + 1100;
    const snap = player.getSnapshot();
    const targetTime = computeExpectedRemoteTime(pkt.time || 0, Boolean(pkt.playing), pkt.sentAt);

    if (snap.current?.id !== pkt.track.id) {
      const queue = Array.isArray(pkt.queue) && pkt.queue.length ? pkt.queue : [pkt.track];
      library.addTracks(queue);
      const idx = Math.max(0, queue.findIndex((t) => t.id === pkt.track!.id));
      await player.playTracks(queue, idx);
      if (targetTime > 1.5) player.seek(targetTime);
      if (!pkt.playing) player.pause();
      return;
    }

    if (pkt.playing && !snap.playing) player.resume();
    else if (!pkt.playing && snap.playing) player.pause();

    if (Math.abs((snap.time || 0) - targetTime) > 1.8) {
      player.seek(targetTime);
    }
  }
}

function wireDataChannel(remotePeerId: string, dc: RTCDataChannel) {
  dc.onopen = () => {
    dataChannels.set(remotePeerId, dc);
    recountPeers();
    if (state.role === 'host') broadcastCurrentPlayerState(true);
    else sendPacket({ type: 'hello', senderId: selfId, senderName: state.nickname, sentAt: Date.now(), role: 'guest' });
  };
  dc.onmessage = (ev) => {
    // The channel's peer id is the identity the host-authority check needs:
    // it is assigned by the signalling room, not chosen by the sender.
    if (typeof ev.data === 'string') void handleIncomingPacket(ev.data, remotePeerId);
  };
  dc.onclose = () => {
    dataChannels.delete(remotePeerId);
    recountPeers();
  };
}

function connectPeerSignaling(code: string, role: 'host' | 'guest') {
  if (typeof WebSocket === 'undefined' || typeof RTCPeerConnection === 'undefined') return;
  const hostPeerId = `vinylrm-${code.toLowerCase()}-host`;
  const myPeerId = role === 'host' ? hostPeerId : `vinylrm-${code.toLowerCase()}-${selfId}`;
  const token = randomId(8);

  try {
    const sock = new WebSocket(`${PEER_WS_BASE}&id=${encodeURIComponent(myPeerId)}&token=${encodeURIComponent(token)}&version=1.5.4`);
    ws = sock;

    const sendSig = (type: string, dst: string, payload: any) => {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify({ type, dst, payload }));
      }
    };

    const getOrMakePc = (remoteId: string, initiator: boolean): RTCPeerConnection => {
      const existing = peerConns.get(remoteId);
      if (existing) return existing;
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peerConns.set(remoteId, pc);
      const connectionId = `dc_${initiator ? myPeerId : remoteId}`;

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendSig('CANDIDATE', remoteId, { candidate: ev.candidate, type: 'data', connectionId });
        }
      };
      if (initiator) {
        const dc = pc.createDataChannel('vinyl-sync', { ordered: true });
        wireDataChannel(remoteId, dc);
      } else {
        pc.ondatachannel = (ev) => wireDataChannel(remoteId, ev.channel);
      }
      return pc;
    };

    sock.onmessage = async (ev) => {
      let msg: any;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (!msg?.type) return;

      if (msg.type === 'OPEN' && role === 'guest') {
        try {
          const pc = getOrMakePc(hostPeerId, true);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendSig('OFFER', hostPeerId, {
            sdp: offer,
            type: 'data',
            connectionId: `dc_${myPeerId}`,
            serialization: 'none',
            reliable: true,
          });
        } catch { /* ignore */ }
      } else if (msg.type === 'OFFER' && msg.src) {
        try {
          const pc = getOrMakePc(msg.src, false);
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendSig('ANSWER', msg.src, {
            sdp: answer,
            type: 'data',
            connectionId: msg.payload.connectionId,
          });
        } catch { /* ignore */ }
      } else if (msg.type === 'ANSWER' && msg.src) {
        try {
          const pc = peerConns.get(msg.src);
          if (pc && msg.payload?.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
          }
        } catch { /* ignore */ }
      } else if (msg.type === 'CANDIDATE' && msg.src && msg.payload?.candidate) {
        try {
          const pc = peerConns.get(msg.src);
          if (pc) await pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate));
        } catch { /* ignore */ }
      }
    };

    sock.onerror = () => { /* graceful local fallback */ };
  } catch {
    /* WebSocket blocked or offline — BroadcastChannel still works locally */
  }
}

export function startListenRoom(opts: { code?: string; role: 'host' | 'guest'; nickname?: string }) {
  leaveListenRoom(true);
  const cleanCode = (opts.code || generateRoomCode()).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (cleanCode.length < 4) {
    toast('Enter a valid 4–8 character room code', 'error');
    return;
  }
  const nickname = (opts.nickname || state.nickname || 'Listener').trim().slice(0, 24) || 'Listener';
  const optsRoleRef: 'host' | 'guest' = opts.role;

  emit({
    active: true,
    code: cleanCode,
    role: opts.role,
    nickname,
    peers: 0,
    transport: 'local',
    lastReaction: null,
  });

  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(`vinyl:room:${cleanCode}`);
    bc.onmessage = (ev) => {
      if (typeof ev.data === 'string') void handleIncomingPacket(ev.data);
    };
  }

  connectPeerSignaling(cleanCode, opts.role);

  unsubPlayer = player.subscribe(() => {
    broadcastCurrentPlayerState(false);
  });

  heartbeatTimer = setInterval(() => {
    sendPacket({ type: 'hello', senderId: selfId, senderName: nickname, sentAt: Date.now(), role: optsRoleRef });
    if (state.role === 'host') broadcastCurrentPlayerState(true);
    recountPeers();
  }, 4500);

  // Initial announce
  setTimeout(() => {
    sendPacket({ type: 'hello', senderId: selfId, senderName: nickname, sentAt: Date.now(), role: optsRoleRef });
    if (opts.role === 'host') broadcastCurrentPlayerState(true);
  }, 80);

  toast(
    opts.role === 'host'
      ? `Listen-Together room ${cleanCode} live — share code with friends`
      : `Joined Listen-Together room ${cleanCode}`,
    'success',
  );
}

export function sendRoomReaction(emoji: string) {
  if (!state.active) return;
  const pkt: RoomSyncPayload = {
    type: 'reaction',
    senderId: selfId,
    senderName: state.nickname,
    sentAt: Date.now(),
    role: state.role ?? undefined,
    emoji,
  };
  sendPacket(pkt);
  emit({ lastReaction: { emoji, from: 'You', at: Date.now() } });
}

export function leaveListenRoom(silent = false) {
  const wasActive = state.active;
  clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  unsubPlayer?.();
  unsubPlayer = null;
  try { bc?.close(); } catch { /* ignore */ }
  bc = null;
  try { ws?.close(); } catch { /* ignore */ }
  ws = null;
  for (const dc of dataChannels.values()) { try { dc.close(); } catch { /* ignore */ } }
  dataChannels.clear();
  for (const pc of peerConns.values()) { try { pc.close(); } catch { /* ignore */ } }
  peerConns.clear();
  knownLocalPeers.clear();
  rateLimiter.reset();
  lastBroadcastSnap = '';

  emit({
    active: false,
    code: '',
    role: null,
    peers: 0,
    transport: 'idle',
    lastReaction: null,
  });

  if (wasActive && !silent) toast('Left Listen-Together room', 'info');
}
