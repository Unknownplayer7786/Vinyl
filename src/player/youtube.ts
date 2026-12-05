import type { Track } from '../lib/types';

declare global {
  interface Window { YT: any; onYouTubeIframeAPIReady?: () => void; }
}

let apiPromise: Promise<void> | null = null;
function loadYouTubeAPI(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error('Failed to load YouTube IFrame API')); };
    document.head.appendChild(s);
    setTimeout(() => {
      if (window.YT?.Player) resolve();
      else { apiPromise = null; reject(new Error('YouTube API timeout')); }
    }, 15000);
  });
  return apiPromise;
}

interface Deck {
  player: any;
  ready: boolean;
  videoId: string | null;
  el: HTMLDivElement;
  /** A retired deck is fading out or stopped: its events drive nothing. */
  retired: boolean;
  settle: ((ok: boolean, err?: Error) => void) | null;
  startTimer: any;
}

export type YtEvent = { type: 'ended' } | { type: 'error'; code: number } | { type: 'playing' } | { type: 'paused' } | { type: 'buffering' };

/** Thrown when a newer play() superseded this one; callers must ignore it. */
export class StalePlayback extends Error {
  constructor() { super('Superseded by a newer track'); this.name = 'StalePlayback'; }
}

/** How long to wait for a deck to actually start before giving up. */
const START_TIMEOUT = 25000;

export class YouTubeEngine {
  private decks: Deck[] = [];
  private active = 0;
  private volume = 0.85;
  private muted = false;
  private rate = 1;
  private fadeTimer: any = null;
  private fadeFrom: Deck | null = null;
  private fadeSeconds = 0;
  private generation = 0;
  private listeners = new Set<(e: YtEvent) => void>();
  private container: HTMLDivElement;
  private created = false;

  constructor() {
    this.container = document.createElement('div');
    this.container.setAttribute('aria-hidden', 'true');
    // Kept in the layout (not display:none) — Chromium suspends decoding for
    // display:none iframes — but invisible, non-interactive and behind the app.
    this.container.style.cssText = 'position:fixed;right:0;bottom:0;width:320px;height:180px;opacity:0;pointer-events:none;z-index:-1;';
    document.body.appendChild(this.container);
  }

  on(fn: (e: YtEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: YtEvent) { this.listeners.forEach((fn) => fn(e)); }

  private async ensure(): Promise<void> {
    if (this.created) return;
    await loadYouTubeAPI();
    const make = (idx: number) => new Promise<void>((resolve) => {
      const el = document.createElement('div');
      this.container.appendChild(el);
      const deck: Deck = { player: null, ready: false, videoId: null, el, retired: true, settle: null, startTimer: null };
      this.decks[idx] = deck;
      deck.player = new window.YT.Player(el, {
        width: 320, height: 180,
        host: 'https://www.youtube-nocookie.com',
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, modestbranding: 1, rel: 0, iv_load_policy: 3, fs: 0, origin: location.origin },
        events: {
          onReady: () => { deck.ready = true; try { deck.player.setVolume(this.muted ? 0 : this.volume * 100); } catch { /* ignore */ } resolve(); },
          onStateChange: (ev: any) => this.onState(deck, ev.data),
          onError: (ev: any) => this.onDeckError(deck, ev.data),
        },
      });
    });
    await Promise.all([make(0), make(1)]);
    this.created = true;
  }

  private isCurrent(deck: Deck) { return this.decks[this.active] === deck && !deck.retired; }

  private settle(deck: Deck, ok: boolean, err?: Error) {
    clearTimeout(deck.startTimer);
    deck.startTimer = null;
    const fn = deck.settle;
    deck.settle = null;
    fn?.(ok, err);
  }

  private onState(deck: Deck, state: number) {
    const PS = window.YT.PlayerState;
    if (state === PS.PLAYING) {
      this.settle(deck, true);
      // The incoming deck is live: begin the fade and retire the outgoing one.
      if (this.isCurrent(deck) && this.fadeFrom) this.startFade(deck, this.fadeFrom);
      if (this.isCurrent(deck)) this.emit({ type: 'playing' });
      return;
    }
    // A retired deck is on its way out. Its pause/end/buffer events must never
    // reach the controller — that is what used to advance the queue twice at
    // every crossfade when the incoming deck was slow to start.
    if (!this.isCurrent(deck)) return;
    if (state === PS.PAUSED) this.emit({ type: 'paused' });
    else if (state === PS.BUFFERING) this.emit({ type: 'buffering' });
    else if (state === PS.ENDED) this.emit({ type: 'ended' });
  }

  private onDeckError(deck: Deck, code: number) {
    if (deck.settle) { this.settle(deck, false, new Error(`YouTube error ${code}`)); return; }
    if (this.isCurrent(deck)) this.emit({ type: 'error', code });
  }

  private startFade(newDeck: Deck, oldDeck: Deck) {
    this.fadeFrom = null;
    const target = this.muted ? 0 : this.volume * 100;
    const seconds = this.fadeSeconds;
    clearInterval(this.fadeTimer);
    if (seconds <= 0 || oldDeck === newDeck) {
      try { newDeck.player.setVolume(target); } catch { /* ignore */ }
      try { oldDeck.player.stopVideo(); } catch { /* ignore */ }
      return;
    }
    const steps = Math.max(1, Math.round(seconds * 10));
    let i = 0;
    this.fadeTimer = setInterval(() => {
      i++;
      const p = Math.min(1, i / steps);
      try { newDeck.player.setVolume(target * p); } catch { /* ignore */ }
      try { oldDeck.player.setVolume(target * (1 - p)); } catch { /* ignore */ }
      if (p >= 1) {
        clearInterval(this.fadeTimer);
        this.fadeTimer = null;
        try { oldDeck.player.stopVideo(); } catch { /* ignore */ }
      }
    }, 100);
  }

  /**
   * Load a track and resolve only once the deck really started, so the
   * controller never reports "playing" for a video that then errors out.
   */
  async play(track: Track, crossfade = 0): Promise<void> {
    if (!track.videoId) throw new Error('No YouTube video id');
    await this.ensure();
    const gen = ++this.generation;
    clearInterval(this.fadeTimer);
    this.fadeTimer = null;

    const nextIdx = 1 - this.active;
    const deck = this.decks[nextIdx];
    const oldDeck = this.decks[this.active];

    // Abort anything still pending on either deck.
    for (const d of this.decks) if (d.settle) this.settle(d, false, new StalePlayback());

    oldDeck.retired = true;
    deck.retired = false;
    deck.videoId = track.videoId;
    // The controller always addresses the incoming deck, even mid-crossfade,
    // so seek/pause/time never act on the song that is fading out.
    this.active = nextIdx;
    this.fadeFrom = crossfade > 0 ? oldDeck : null;
    this.fadeSeconds = crossfade;

    const started = new Promise<void>((resolve, reject) => {
      deck.settle = (ok, err) => (ok ? resolve() : reject(err || new Error('Playback failed')));
    });
    deck.startTimer = setTimeout(() => {
      if (deck.settle) this.settle(deck, false, new Error('This track took too long to start'));
    }, START_TIMEOUT);

    try { deck.player.setVolume(crossfade > 0 ? 0 : (this.muted ? 0 : this.volume * 100)); } catch { /* ignore */ }
    try { deck.player.setPlaybackRate(this.rate); } catch { /* ignore */ }
    try {
      deck.player.loadVideoById(track.videoId);
      deck.player.playVideo();
    } catch (e: any) {
      this.settle(deck, false, new Error(e?.message || 'Could not load the video'));
    }
    if (crossfade <= 0) { try { oldDeck.player.stopVideo(); } catch { /* ignore */ } }

    try {
      await started;
    } finally {
      clearTimeout(deck.startTimer);
      deck.startTimer = null;
    }
    if (gen !== this.generation) throw new StalePlayback();
  }

  /** The live deck: never the one that is fading out. */
  private live(): Deck | undefined { return this.decks[this.active]; }

  pause() { try { this.live()?.player.pauseVideo(); } catch { /* ignore */ } }
  resume() { try { this.live()?.player.playVideo(); } catch { /* ignore */ } }
  stop() {
    this.generation++;
    clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    this.fadeFrom = null;
    this.decks.forEach((d) => {
      d.retired = true;
      if (d.settle) this.settle(d, false, new StalePlayback());
      try { d.player.stopVideo(); } catch { /* ignore */ }
    });
  }
  seek(t: number) { try { this.live()?.player.seekTo(t, true); } catch { /* ignore */ } }
  getTime(): number { try { return this.live()?.player.getCurrentTime() || 0; } catch { return 0; } }
  getDuration(): number { try { return this.live()?.player.getDuration() || 0; } catch { return 0; } }
  setVolume(v: number, muted: boolean) {
    this.volume = v; this.muted = muted;
    // While fading, the fade owns the incoming deck's volume.
    if (this.fadeTimer) return;
    try { this.live()?.player.setVolume(muted ? 0 : v * 100); } catch { /* ignore */ }
  }
  setRate(r: number) { this.rate = r; try { this.live()?.player.setPlaybackRate(r); } catch { /* ignore */ } }
  destroy() { this.stop(); this.decks.forEach((d) => { try { d.player.destroy(); } catch { /* ignore */ } }); this.container.remove(); }
}
