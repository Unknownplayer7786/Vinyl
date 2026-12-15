import { useSyncExternalStore } from 'react';
import { player } from '../player/controller';
import { library } from '../state/library';
import { fetchLyrics, activeLineIndex } from './lyrics';
import { formatTime } from './format';
import { toast } from '../state/toast';

export interface MiniPlayerState {
  open: boolean;
  mode: 'idle' | 'doc-pip' | 'video-pip' | 'floating';
  /** Legacy flag kept for stored code paths; the docked island no longer exists. */
  notchStyle?: boolean;
  /** True only after the user deliberately dragged the pill out. An automatic
   *  open never draws an in-page widget any more (see toggleMiniPlayer). */
  dragged?: boolean;
}

let docPipWin: Window | null = null;
let unsubPip: (() => void) | null = null;
let fallbackVideo: HTMLVideoElement | null = null;
let fallbackTimer: any = null;
let autoArmedVideo: HTMLVideoElement | null = null;
let autoArmedTimer: any = null;
let autoInitDone = false;
/** True when the in-page island was opened *by* the auto-mini logic while the
 *  tab was hidden. It has to be closed again on return: the user never asked
 *  for it, and a pill sitting on top of the player bar on the way back is
 *  exactly what felt like "the mini-player never closes". */
let autoOpenedFloating = false;
/** Mirrors the "did the user pause?" flag so a manual open can clear it. */
const pausedByUserRef = { current: false };
/** Watches the OS-owned window. Chrome/Safari sometimes close a Picture-in-
 *  Picture surface without firing `pagehide`/`leavepictureinpicture`, which
 *  used to leave Vinyl convinced the mini-player was still up — and that stale
 *  flag blocked every later auto-open. This interval is the source of truth. */
let pipWatchTimer: any = null;
/* V-16: these used to be anonymous inside startPipWatch(), so closeMiniPlayer
   could never remove them — every open/close cycle leaked two document/window
   listeners for the life of the tab. Named + bound-flag = symmetric lifecycle. */
const onPipVisibility = () => reconcileMiniState('visibility');
/** The video-PiP path used to add ANOTHER anonymous visibilitychange every time
 *  it opened (V-16 class) — stored ref so open/close stays balanced. */
let videoPiPVisHandler: (() => void) | null = null;
const onPipFocus = () => reconcileMiniState('focus');
let pipWatchBound = false;

let miniState: MiniPlayerState = { open: false, mode: 'idle', notchStyle: false, dragged: false };
const miniListeners = new Set<() => void>();

function setMiniState(patch: Partial<MiniPlayerState>) {
  miniState = { ...miniState, ...patch };
  miniListeners.forEach((fn) => fn());
}

export function getMiniPlayerSnapshot(): MiniPlayerState {
  return miniState;
}

export function subscribeMiniPlayer(fn: () => void): () => void {
  miniListeners.add(fn);
  return () => miniListeners.delete(fn);
}

export function useMiniPlayer(): MiniPlayerState {
  return useSyncExternalStore(subscribeMiniPlayer, getMiniPlayerSnapshot, getMiniPlayerSnapshot);
}

/** True only when a mini-player surface really exists right now. */
export function isMiniPlayerOpen(): boolean {
  if (docPipWin && docPipWin.closed) docPipWin = null;
  if (typeof document !== 'undefined' && document.pictureInPictureElement) return true;
  if (docPipWin) return true;
  if (fallbackVideo) {
    // iOS Safari exposes `webkitPresentationMode` instead of
    // `document.pictureInPictureElement`; an unknown mode means "gone".
    const mode = (fallbackVideo as any).webkitPresentationMode as string | undefined;
    if (typeof mode === 'string') return mode !== 'inline';
    return !fallbackVideo.paused;
  }
  if (miniState.mode === 'video-pip' || miniState.mode === 'doc-pip') return false;
  return miniState.open;
}

/** Drops any stale "open" flag whose OS window already disappeared. */
function reconcileMiniState(reason = 'reconcile'): boolean {
  if (miniState.mode === 'floating') {
    // The in-page island lives inside this document: whether the tab was hidden
    // for an hour or the phone locked the screen, it is still exactly where the
    // user left it. Nothing to reconcile — and critically, no state to lose.
    return false;
  }
  const docGone = Boolean(docPipWin && docPipWin.closed) || (miniState.mode === 'doc-pip' && !docPipWin);
  const pipGone =
    miniState.mode === 'video-pip' &&
    typeof document !== 'undefined' &&
    !document.pictureInPictureElement;
  const videoGone = miniState.mode === 'video-pip' && fallbackVideo === null;
  if (!docGone && !pipGone && !videoGone) return false;
  closeMiniPlayer();
  try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-closed', { detail: { reason } })); } catch { /* ignore */ }
  return true;
}

function startPipWatch() {
  if (pipWatchTimer) return;
  pipWatchTimer = setInterval(() => {
    if (!miniState.open) return;
    reconcileMiniState('watch');
  }, 700);
  if (!pipWatchBound) {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onPipVisibility);
    if (typeof window !== 'undefined') window.addEventListener('focus', onPipFocus);
    pipWatchBound = true;
  }
}

/** Exact inverse of startPipWatch — same refs, same targets. Used by both the
 *  close path and the auto-init disposer so neither can strand a listener. */
function stopPipWatch() {
  if (pipWatchTimer) { clearInterval(pipWatchTimer); pipWatchTimer = null; }
  if (pipWatchBound) {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onPipVisibility);
    if (typeof window !== 'undefined') window.removeEventListener('focus', onPipFocus);
    pipWatchBound = false;
  }
}

export function closeMiniPlayer() {
  autoOpenedFloating = false;
  stopPipWatch();
  if (videoPiPVisHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', videoPiPVisHandler);
  }
  videoPiPVisHandler = null;
  unsubPip?.();
  unsubPip = null;
  clearInterval(fallbackTimer);
  fallbackTimer = null;
  if (docPipWin && !docPipWin.closed) {
    try { docPipWin.close(); } catch { /* ignore */ }
  }
  docPipWin = null;
  if (typeof document !== 'undefined' && document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {});
  }
  if (fallbackVideo) {
    try { fallbackVideo.pause(); fallbackVideo.srcObject = null; fallbackVideo.remove(); } catch { /* ignore */ }
    fallbackVideo = null;
  }
  if (miniState.open || miniState.mode !== 'idle') {
    setMiniState({ open: false, mode: 'idle', notchStyle: false, dragged: false });
  }
}

const pipArtCache: { src: string; img: HTMLImageElement | null } = { src: '', img: null };

/** Cover art for the canvas PiP label, loaded once per track. */
function pipArt(): HTMLImageElement | null {
  const img = pipArtCache.img;
  if (!img || !img.complete || img.naturalWidth === 0) return null;
  return img;
}

function createPipCanvasStream(): { canvas: HTMLCanvasElement; stream: MediaStream; draw: () => void; stop: () => void } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof (canvas as any).captureStream !== 'function') return null;
  let angle = 0;
  const draw = () => {
    const snap = player.getSnapshot();
    const tr = snap.current;
    ctx.fillStyle = '#07060b';
    ctx.fillRect(0, 0, 480, 480);
    if (snap.playing && !snap.loading) angle = (angle + 1.8) % 360;
    ctx.save();
    ctx.translate(240, 175);
    // Rotate only the label. The disc body carries the artwork, so spinning the
    // whole platter would spin the photo — the old PiP used a flat orange disc
    // and hid the cover entirely.
    ctx.save();
    ctx.rotate((angle * Math.PI) / 180);
    ctx.beginPath();
    ctx.arc(0, 0, 118, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1726';
    ctx.fill();
    // Label, centred, drawn once per frame (drawImage handles the fallback).
    const labelSrc = tr?.thumbnail || '';
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, Math.PI * 2);
    ctx.fillStyle = '#ff7a59';
    ctx.fill();
    const art = labelSrc && pipArtCache.src === labelSrc ? pipArt() : null;
    if (art) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(art, -74, -74, 148, 148);
      ctx.restore();
    } else if (labelSrc && pipArtCache.src !== labelSrc) {
      pipArtCache.src = labelSrc;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => { pipArtCache.img = img; };
      img.src = labelSrc;
    }
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#07060b';
    ctx.fill();
    ctx.restore();
    ctx.restore();

    ctx.fillStyle = '#f5f2fb';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText((tr?.title || 'Vinyl').slice(0, 30), 240, 355);
    ctx.fillStyle = '#a89fbd';
    ctx.font = '18px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText((tr?.artist || 'Now Playing').slice(0, 36), 240, 386);
    const dur = snap.duration || tr?.duration || 0;
    const p = dur > 0 ? Math.min(1, snap.time / dur) : 0;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(60, 418, 360, 6);
    ctx.fillStyle = '#ff7a59';
    ctx.fillRect(60, 418, 360 * p, 6);
  };
  draw();
  const stream = (canvas as any).captureStream(12);
  const stop = () => { try { stream.getTracks().forEach((t: MediaStreamTrack) => t.stop()); } catch { /* ignore */ } };
  return { canvas, stream, draw, stop };
}

async function openDocPipWindow(): Promise<boolean> {
  const docPip = typeof window !== 'undefined' ? (window as any).documentPictureInPicture : null;
  if (!docPip || typeof docPip.requestWindow !== 'function') return false;
  try {
    const pipWin: Window = await docPip.requestWindow({ width: 336, height: 390 });
    docPipWin = pipWin;
    const doc = pipWin.document;
    const rootCs = getComputedStyle(document.documentElement);
    const accent = rootCs.getPropertyValue('--accent').trim() || '#ff7a59';
    const bg = rootCs.getPropertyValue('--bg').trim() || '#0b0a0f';
    const surface = rootCs.getPropertyValue('--surface').trim() || '#1a1723';
    const text = rootCs.getPropertyValue('--text').trim() || '#f5f2fb';
    const muted = rootCs.getPropertyValue('--muted').trim() || '#a89fbd';

    doc.head.innerHTML = `
      <title>Vinyl Mini</title>
      <style>
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif; }
        body {
          margin: 0; height: 100vh; overflow: hidden;
          background: radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, ${accent} 32%, transparent), transparent 65%), ${bg};
          color: ${text}; display: flex; flex-direction: column; align-items: center; justify-content: space-between;
          padding: 16px 18px 18px; user-select: none;
        }
        .disc {
          width: 156px; height: 156px; border-radius: 50%; position: relative;
          background: radial-gradient(circle, #2b2638 0%, #14111c 58%, #07060a 100%);
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 18px 40px -14px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.08);
        }
        .disc img { width: 64%; height: 64%; border-radius: 50%; object-fit: cover; background: ${surface}; box-shadow: 0 0 0 3px #100e17; }
        /* Only the label turns — the platter and the photo stay put. */
        .disc.spin img { animation: r 6.4s linear infinite; }
        @keyframes r { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @media (prefers-reduced-motion: reduce) { .disc.spin img { animation: none; } }
        .spindle { position: absolute; width: 10px; height: 10px; border-radius: 50%; background: #e8e4f2; box-shadow: inset 0 1px 2px rgba(0,0,0,.6); }
        .meta { text-align: center; width: 100%; }
        .title { font-weight: 800; font-size: 15.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .artist { font-size: 12.5px; color: ${muted}; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .lyric { font-size: 12.5px; font-weight: 600; color: ${accent}; min-height: 18px; text-align: center; width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .bar-wrap { width: 100%; display: flex; align-items: center; gap: 8px; font-size: 11px; color: ${muted}; font-variant-numeric: tabular-nums; }
        input[type=range] { flex: 1; accent-color: ${accent}; height: 4px; cursor: pointer; }
        .btns { display: flex; align-items: center; gap: 12px; }
        button { background: rgba(255,255,255,0.07); color: ${text}; border: 1px solid rgba(255,255,255,0.1); width: 38px; height: 38px; border-radius: 12px; cursor: pointer; font-size: 15px; display: inline-flex; align-items: center; justify-content: center; }
        button:hover { border-color: ${accent}; }
        button.play { width: 50px; height: 50px; border-radius: 999px; background: ${accent}; color: #14101a; font-weight: 800; border: none; font-size: 17px; }
        button.liked { color: ${accent}; border-color: ${accent}; }
      </style>
    `;

    doc.body.innerHTML = `
      <div class="disc" id="disc"><img id="art" alt="" /><div class="spindle"></div></div>
      <div class="meta"><div class="title" id="title">Nothing playing</div><div class="artist" id="artist">—</div></div>
      <div class="lyric" id="lyric"></div>
      <div class="bar-wrap"><span id="tcur">0:00</span><input id="seek" type="range" min="0" max="100" step="0.2" value="0" /><span id="tdur">0:00</span></div>
      <div class="btns">
        <button id="like" title="Like">♥</button>
        <button id="prev" title="Previous">⏮</button>
        <button id="play" class="play" title="Play / Pause">▶</button>
        <button id="next" title="Next">⏭</button>
      </div>
    `;

    const artEl = doc.getElementById('art') as HTMLImageElement;
    const discEl = doc.getElementById('disc')!;
    const titleEl = doc.getElementById('title')!;
    const artistEl = doc.getElementById('artist')!;
    const lyricEl = doc.getElementById('lyric')!;
    const seekEl = doc.getElementById('seek') as HTMLInputElement;
    const tCurEl = doc.getElementById('tcur')!;
    const tDurEl = doc.getElementById('tdur')!;
    const playBtn = doc.getElementById('play')!;
    const likeBtn = doc.getElementById('like')!;

    doc.getElementById('prev')!.onclick = () => player.prev();
    doc.getElementById('next')!.onclick = () => player.next();
    playBtn.onclick = () => player.toggle();
    likeBtn.onclick = () => {
      const cur = player.getSnapshot().current;
      if (cur) library.toggleLike(cur.id, cur);
    };
    seekEl.oninput = () => player.seek(Number(seekEl.value));

    let cachedTrackId = '';
    let cachedSynced: { time: number; text: string }[] = [];

    const render = () => {
      if (pipWin.closed) return;
      const snap = player.getSnapshot();
      const libSnap = library.getSnapshot();
      const tr = snap.current;
      const dur = snap.duration || tr?.duration || 0;
      titleEl.textContent = tr?.title || 'Nothing playing';
      artistEl.textContent = tr?.artist || 'Pick a song to start';
      const nextSrc = tr?.thumbnail || `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}apple-touch-icon.png`;
      if (artEl.dataset.src !== nextSrc) {
        artEl.dataset.src = nextSrc;
        artEl.src = nextSrc;
      }
      discEl.className = snap.playing && !snap.loading ? 'disc spin' : 'disc';
      playBtn.textContent = snap.playing ? '⏸' : '▶';
      const isLiked = tr ? libSnap.liked.includes(tr.id) : false;
      likeBtn.className = isLiked ? 'liked' : '';
      seekEl.max = String(dur || 100);
      seekEl.value = String(snap.time || 0);
      tCurEl.textContent = formatTime(snap.time || 0);
      tDurEl.textContent = formatTime(dur);

      if (tr && tr.id !== cachedTrackId) {
        cachedTrackId = tr.id;
        cachedSynced = [];
        lyricEl.textContent = '';
        fetchLyrics(tr, { lrclib: libSnap.settings.lrclibEnabled }).then((l) => {
          if (cachedTrackId === tr.id && l?.synced?.length) {
            cachedSynced = l.synced;
          }
        }).catch(() => {});
      }
      if (cachedSynced.length) {
        const idx = activeLineIndex(cachedSynced as any, snap.time);
        lyricEl.textContent = idx >= 0 ? cachedSynced[idx]?.text || '♪' : '';
      }
    };

    render();
    const u1 = player.subscribe(render);
    const u2 = library.subscribe(render);
    unsubPip = () => { u1(); u2(); };
    setMiniState({ open: true, mode: 'doc-pip', notchStyle: false });

    const teardown = () => {
      unsubPip?.();
      unsubPip = null;
      docPipWin = null;
      setMiniState({ open: false, mode: 'idle', notchStyle: false, dragged: false });
    };
    pipWin.addEventListener('pagehide', teardown);
    pipWin.addEventListener('unload', teardown);
    // Some Chromium builds never fire pagehide for doc-PiP — poll `closed`.
    const closeWatcher = setInterval(() => {
      if (!pipWin.closed) return;
      clearInterval(closeWatcher);
      teardown();
      try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-closed', { detail: { reason: 'doc-pip-closed' } })); } catch { /* ignore */ }
    }, 600);
    startPipWatch();
    return true;
  } catch {
    return false;
  }
}

async function openVideoPip(): Promise<boolean> {
  if (typeof document === 'undefined' || !(document as any).pictureInPictureEnabled) return false;
  try {
    const cs = createPipCanvasStream();
    if (!cs) return false;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('autopictureinpicture', '');
    (video as any).autoPictureInPicture = true;
    video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
    video.srcObject = cs.stream;
    document.body.appendChild(video);
    // A live canvas stream can leave `play()` pending on some engines (and PiP
    // can reject before the first frame lands). Never let that swallow the
    // user's request: fall through to the in-page island instead of hanging.
    const started = await Promise.race([
      (async () => {
        await video.play();
        await (video as any).requestPictureInPicture();
        return true;
      })().catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1200)),
    ]);
    if (!started) {
      try { video.pause(); video.srcObject = null; video.remove(); } catch { /* ignore */ }
      try { cs.stop(); } catch { /* ignore */ }
      return false;
    }
    fallbackVideo = video;
    // The canvas only needs ~10 fps; at 85 ms the draw loop plus compositing is
    // one of the heavier things Vinyl does on a weak laptop.
    fallbackTimer = setInterval(cs.draw, 100);
    setMiniState({ open: true, mode: 'video-pip', notchStyle: false });
    // Pause the ambient canvas loop while the tab is hidden AND PiP is embedded.
    if (typeof document !== 'undefined') {
      if (videoPiPVisHandler) document.removeEventListener('visibilitychange', videoPiPVisHandler);
      videoPiPVisHandler = () => {
        if (!fallbackVideo) return;
        if (document.visibilityState === 'hidden' && document.pictureInPictureElement) {
          clearInterval(fallbackTimer);
          fallbackTimer = setInterval(cs.draw, 400);
        } else if (document.visibilityState === 'visible') {
          clearInterval(fallbackTimer);
          fallbackTimer = setInterval(cs.draw, 100);
        }
      };
      document.addEventListener('visibilitychange', videoPiPVisHandler);
    }
    startPipWatch();
    video.addEventListener('leavepictureinpicture', () => {
      closeMiniPlayer();
      try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-closed', { detail: { reason: 'pip-closed' } })); } catch { /* ignore */ }
    });
    video.addEventListener('ended', () => closeMiniPlayer());
    return true;
  } catch {
    return false;
  }
}

export async function toggleMiniPlayer(silent = false): Promise<void> {
  reconcileMiniState('toggle');
  if (isMiniPlayerOpen()) {
    closeMiniPlayer();
    return;
  }

  // A real OS window first — that is the "keep playing while the app is
  // minimised" surface, and it is also the Dynamic Island / lock-screen control
  // on iOS: the Media Session metadata + action handlers publish themselves from
  // the player, so the OS draws the island, not us.
  if (await openDocPipWindow()) return;
  if (await openVideoPip()) return;

  // Last resort, and only when the user asks for it: an in-page pill they can
  // drag. The docked Dynamic-Island capsule is gone — it tangled with closing
  // the mini-player once the app was maximised, and the real island is the OS's
  // job (Media Session), not ours.
  setMiniState({ open: true, mode: 'floating', notchStyle: false, dragged: true });
  autoOpenedFloating = false;
  pausedByUserRef.current = false;
  try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-opened', { detail: { auto: false } })); } catch { /* ignore */ }
  if (!silent) toast('Mini-player pinned — drag it anywhere on screen', 'info');
}

/**
 * Automatically activates Mini-Player when the browser tab/window is minimized
 * while music is playing (controlled by `settings.autoMiniPlayer`, ON by default).
 * Also pre-arms `autoPictureInPicture` where supported by mobile/desktop browsers.
 */
export function initAutoMiniPlayer(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  if (autoInitDone) return () => {};
  autoInitDone = true;

  const syncAutoArmVideo = () => {
    const enabled = library.getSnapshot().settings.autoMiniPlayer;
    const snap = player.getSnapshot();
    const shouldArm = Boolean(enabled && snap.current && snap.playing && (document as any).pictureInPictureEnabled);
    if (!shouldArm) {
      if (autoArmedVideo && document.pictureInPictureElement !== autoArmedVideo) {
        clearInterval(autoArmedTimer);
        autoArmedTimer = null;
        try { autoArmedVideo.pause(); autoArmedVideo.srcObject = null; autoArmedVideo.remove(); } catch { /* ignore */ }
        autoArmedVideo = null;
      }
      return;
    }
    if (autoArmedVideo) return;
    const cs = createPipCanvasStream();
    if (!cs) return;
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('autopictureinpicture', '');
      (v as any).autoPictureInPicture = true;
      v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
      v.srcObject = cs.stream;
      document.body.appendChild(v);
      v.play().catch(() => {});
      autoArmedVideo = v;
      autoArmedTimer = setInterval(cs.draw, 250);
    } catch { /* ignore */ }
  };

  let manualMiniBeforeHide = false;
  const triggerAutoMini = () => {
    const s = library.getSnapshot().settings;
    if (!s.autoMiniPlayer) return;
    const snap = player.getSnapshot();
    if (!snap.current || !snap.playing) return;
    reconcileMiniState('auto');
    if (isMiniPlayerOpen()) return;
    // Background playback needs no in-app widget: the audio keeps playing and
    // the OS media surface (lock screen / Dynamic Island / notification) owns the
    // controls. Opening a pill here is what used to leave a panel sitting over
    // the player bar on the way back to the tab.
    void openDocPipWindow().then((ok) => { if (!ok) void openVideoPip(); });
  };

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      triggerAutoMini();
      return;
    }
    // Returning to the tab.
    //
    // 1. A surface the auto-mini logic opened *while the page was hidden* is
    //    closed again first: the user never asked for it, and on the way back it
    //    would sit on top of the player bar.
    if (miniState.open && autoOpenedFloating && !manualMiniBeforeHide) {
      closeMiniPlayer();
      manualMiniBeforeHide = false;
      try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-resumed')); } catch { /* ignore */ }
      return;
    }
    // 2. A surface the OS already closed is dropped (a stale flag used to block
    //    every later open).
    reconcileMiniState('tab-visible');
    // A manual surface stays exactly where the user left it — it is only
    // re-initialised below.
    // (the auto-opened case was handled above)
    // 3. Otherwise the surface is re-initialised: the island re-reads its
    //    geometry, re-clamps into the viewport (the safe area can change after
    //    a rotation) and resumes its animation loop, which WebKit suspends
    //    while a tab is in the background.
    if (miniState.open) {
      try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-reinit')); } catch { /* ignore */ }
    }
    manualMiniBeforeHide = miniState.open;
    try { window.dispatchEvent(new CustomEvent('vinyl:mini-player-resumed')); } catch { /* ignore */ }
  };

  const onAutoPipEvent = () => {
    triggerAutoMini();
  };

  // No island is drawn when a track starts any more: playback continues in the
  // background and the OS owns the live controls. This only keeps the hidden
  // canvas deck armed so a system-initiated Picture-in-Picture has a picture.
  const uPlayer = player.subscribe(() => { syncAutoArmVideo(); });
  const uLib = library.subscribe(() => {
    syncAutoArmVideo();
    if (!library.getSnapshot().settings.autoMiniPlayer && miniState.open && miniState.mode === 'floating') {
      // Keep explicit manual opens untouched unless user turned off setting while hidden
    }
  });

  const onMiniClosed = () => syncAutoArmVideo();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('vinyl:auto-pip', onAutoPipEvent);
  window.addEventListener('vinyl:mini-player-closed', onMiniClosed);

  return () => {
    autoInitDone = false;
    uPlayer();
    uLib();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('vinyl:auto-pip', onAutoPipEvent);
    window.removeEventListener('vinyl:mini-player-closed', onMiniClosed);
    stopPipWatch();
  };
}
