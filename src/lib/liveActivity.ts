/**
 * Dynamic-Island / Live-Activity bridge.
 *
 * What a web app can and cannot do on an iPhone:
 *  - It can NOT paint inside Apple's Dynamic Island. Only a native app using
 *    ActivityKit can do that, and a PWA has no ActivityKit bridge.
 *  - It CAN keep a live now-playing activity in the OS media controls (the
 *    island/notch live area, the lock screen and the Control-Center tile all
 *    render the *system* media session). That is the whole job of this module:
 *    the app draws no widget of its own (the in-page capsule was removed
 *    because it stranded the mini-player).
 *
 * So this module does the two things that are actually possible, and does them
 * on the platform the user is on (Chrome on iOS = Blink + iPhone UA, which is
 * the profile the stress suite drives):
 *
 *  1. Media Session: title / artist / artwork / playback state / position, with
 *     hardware next/prev/play/pause/seek handlers wired to the real engine. On
 *     iOS this is what the island and the lock screen actually display.
 *  2. `data-live-activity` on <html>, so the page (and the tests) can see what
 *     the OS surface is showing without asking the OS.
 *
 * Everything is written only when a value actually changes: a live activity
 * that re-publishes identical metadata every 250ms is exactly what makes the
 * OS throttle or drop the session.
 */

export interface LiveActivityMeta {
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  duration?: number;
  position?: number;
  playing: boolean;
  canNext?: boolean;
  canPrev?: boolean;
}


let lastKey = '';
let lastPosUpdate = 0;

/** Publishes the now-playing state to the OS media surface (island/lock screen). */
export function publishLiveActivity(meta: LiveActivityMeta): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const key = `${meta.title}|${meta.artist}|${meta.playing}|${meta.artwork || ''}`;
  const changed = key !== lastKey;
  lastKey = key;

  // 1. app-level flag: CSS and tests read this, and the in-app capsule uses it
  //    to know it is mirroring a live activity.
  root.dataset.liveActivity = meta.title ? (meta.playing ? 'playing' : 'paused') : 'none';

  const ms = typeof navigator !== 'undefined' ? (navigator as any).mediaSession : null;
  if (!ms || typeof MediaMetadata === 'undefined') return;

  if (changed) {
    try {
      ms.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.artist,
        album: meta.album || 'Vinyl',
        artwork: meta.artwork
          ? [
              { src: meta.artwork, sizes: '96x96', type: 'image/jpeg' },
              { src: meta.artwork, sizes: '256x256', type: 'image/jpeg' },
              { src: meta.artwork, sizes: '512x512', type: 'image/jpeg' },
            ]
          : [{ src: './icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
    } catch { /* older engines have no MediaMetadata constructor */ }
  }
  try { ms.playbackState = meta.playing ? 'playing' : 'paused'; } catch { /* ignore */ }

  // Position is throttled: iOS shows a progress ring in the island, and it
  // interpolates by itself between writes.
  const now = Date.now();
  if (changed || now - lastPosUpdate > 4000) {
    lastPosUpdate = now;
    try {
      ms.setPositionState?.({
        duration: Math.max(1, meta.duration || 0) || 1,
        playbackRate: meta.playing ? 1 : 0,
        position: Math.min(Math.max(0, meta.position || 0), Math.max(1, meta.duration || 1) - 0.5),
      });
    } catch { /* an out-of-range position throws on some engines */ }
  }
}

export interface LiveActivityHandlers {
  play(): void;
  pause(): void;
  next(): void;
  prev(): void;
  seek(time: number): void;
  stop(): void;
}

let wired = false;
/** The island's transport buttons are *system* buttons: they must reach the
 *  real engine, or the OS shows a session that does nothing when tapped. */
export function wireLiveActivity(h: LiveActivityHandlers): () => void {
  const ms = typeof navigator !== 'undefined' ? (navigator as any).mediaSession : null;
  if (!ms || typeof ms.setActionHandler !== 'function' || wired) return () => {};
  wired = true;
  const set = (action: string, fn: ((details?: any) => void) | null) => {
    try { fn ? ms.setActionHandler(action as any, fn as any) : ms.setActionHandler(action as any, null); } catch { /* unsupported action */ }
  };
  set('play', h.play);
  set('pause', h.pause);
  set('nexttrack', h.next);
  set('previoustrack', h.prev);
  set('stop', h.stop);
  set('seekto', (details: any) => { if (!details) return; h.seek(typeof details.seekTime === 'number' ? details.seekTime : 0); });
  set('seekbackward', (d: any) => h.seek(-(d?.seekOffset || 10)));
  set('seekforward', (d: any) => h.seek(d?.seekOffset || 10));
  return () => { wired = false; };
}

