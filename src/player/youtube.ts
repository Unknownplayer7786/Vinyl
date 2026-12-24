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
  settle: ((started: boolean, err?: Error) => void) | null;
  startTimer: any;
  watchdog: any;
  sawState: boolean;
  sawPlaying: boolean;
  nudges: number;
  /** Transient error-5 reloads already spent for the current play(). */
  ytRetries: number;
}

export type YtEvent = { type: 'ended' } | { type: 'error'; code: number } | { type: 'playing' } | { type: 'paused' } | { type: 'buffering' };

/** Thrown when a newer play() superseded this one; callers must ignore it. */
export class StalePlayback extends Error {
  constructor() { super('Superseded by a newer track'); this.name = 'StalePlayback'; }
}

/** No reaction at all from the deck within this window means it is dead. */
const LOAD_TIMEOUT = 12000;
/** Loaded but never produced sound: offer another upload instead of hanging. */
const SILENT_TIMEOUT = 30000;
/** Autoplay stalls are common (Edge tracking prevention, ad breaks). Nudge twice. */
const MAX_NUDGES = 2;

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
  private expectPlaying = false;
  private listeners = new Set<(e: YtEvent) => void>();
  private container!: HTMLDivElement;
  private created = false;

  constructor() {
    if (typeof document === 'undefined') return;
    this.container = document.createElement('div');
    this.container.setAttribute('aria-hidden', 'true');
    // Kept in the layout (not display:none) — Chromium suspends decoding for
    // display:none iframes — but invisible, non-interactive and behind the app.
    //
    // On iOS the compositor still paints a video iframe as an opaque BLACK box
    // even at opacity 0 (WebKit promotes media layers and ignores the alpha).
    // That black 320x180 rectangle appearing the moment a song starts — and
    // vanishing as soon as the page scrolls — is exactly the "big black blob"
    // users reported. The deck must therefore be *inside the viewport box but
    // fully clipped away*: clip-path is honoured by every engine that paints
    // the layer, and the containing-block trick keeps it from leaking.
    this.container.style.cssText = [
      'position:fixed', 'right:0', 'bottom:0',
      'width:320px', 'height:180px',
      'opacity:0', 'pointer-events:none',
      'z-index:-1',
      'overflow:hidden',
      'clip-path:inset(100%)',
      '-webkit-clip-path:inset(100%)',
      'contain:strict',
      'transform:translateZ(0)',
      'border:0', 'background:transparent',
      'visibility:hidden',
    ].join(';') + ';';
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
      const deck: Deck = { player: null, ready: false, videoId: null, el, retired: true, settle: null, startTimer: null, watchdog: null, sawState: false, sawPlaying: false, nudges: 0, ytRetries: 0 };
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

  private settle(deck: Deck, started: boolean, err?: Error) {
    clearTimeout(deck.startTimer);
    deck.startTimer = null;
    const fn = deck.settle;
    deck.settle = null;
    fn?.(started, err);
  }

  private clearTimers(deck: Deck) {
    clearTimeout(deck.startTimer); deck.startTimer = null;
    clearTimeout(deck.watchdog); deck.watchdog = null;
  }

  private onState(deck: Deck, state: number) {
    const PS = window.YT.PlayerState;
    deck.sawState = true;
    if (state === PS.PLAYING) {
      deck.sawPlaying = true;
      deck.nudges = 0;
      this.clearTimers(deck);
      this.settle(deck, true);
      if (this.isCurrent(deck) && !this.expectPlaying) {
        try { deck.player.pauseVideo(); } catch { /* ignore */ }
        return;
      }
      // The incoming deck is live: begin the fade and retire the outgoing one.
      if (this.isCurrent(deck) && this.fadeFrom) this.startFade(deck, this.fadeFrom);
      if (this.isCurrent(deck)) this.emit({ type: 'playing' });
      return;
    }
    // A retired deck is on its way out. Its pause/end/buffer events must never
    // reach the controller — that is what used to advance the queue twice at
    // every crossfade when the incoming deck was slow to start.
    if (!this.isCurrent(deck)) return;
    if (state === PS.BUFFERING) {
      // The deck accepted the video. That is enough to hand control back to the
      // user: an ad break or a slow CDN must not look like a dead player.
      if (deck.settle) this.settle(deck, false);
      this.emit({ type: 'buffering' });
      return;
    }
    if (state === PS.PAUSED) { this.emit({ type: 'paused' }); return; }
    if (state === PS.ENDED) { this.emit({ type: 'ended' }); return; }
    if (state === PS.UNSTARTED || state === PS.CUED) {
      // The player stopped itself while we asked it to play (autoplay policy,
      // an ad that could not render, tracking prevention). Ask it again.
      if (!this.expectPlaying || deck.settle || deck.nudges >= MAX_NUDGES) return;
      deck.nudges++;
      setTimeout(() => {
        if (!this.isCurrent(deck) || !this.expectPlaying) return;
        try { deck.player.playVideo(); } catch { /* ignore */ }
      }, 500);
    }
  }

  private onDeckError(deck: Deck, code: number) {
    this.clearTimers(deck);
    // YouTube's error 5 ("player configuration error") is TRANSIENT: the
    // same perfectly-embeddable videoId fails with ERR5 during player-quota
    // blips and plays on the very next attempt (verified side-by-side:
    // ERR5 → reload → STATE playing). One quick reload of the SAME upload
    // before we call the deck dead — non-transient codes (100/150/101 …)
    // skip straight to the normal failure path.
    if (deck.settle && code === 5 && deck.videoId && deck.ytRetries < 1) {
      deck.ytRetries += 1;
      const vid = deck.videoId;
      setTimeout(() => {
        if (!deck.settle || deck.retired) return;
        try {
          deck.sawState = false;
          deck.sawPlaying = false;
          deck.player.loadVideoById(vid);
          deck.player.playVideo();
          deck.startTimer = setTimeout(() => {
            if (deck.settle) this.settle(deck, false, new Error('This track took too long to load'));
          }, LOAD_TIMEOUT);
        } catch (e: any) {
          this.settle(deck, false, new Error(e?.message || 'Could not load the video'));
        }
      }, 1000);
      return;
    }
    if (deck.settle) {
      const msg = code < 0 ? 'This upload would not start' : `YouTube error ${code}`;
      console.warn('[vinyl-yt]', msg, 'videoId=', deck.videoId, 'retries=', deck.ytRetries);
      this.settle(deck, false, new Error(msg)); return;
    }
    // Mid-play form of the same transient blip: the deck had already
    // resolved play() (settle cleared) when error 5 lands a second into the
    // video. Reload the SAME upload at the current position instead of
    // killing the track; a second error5 (ytRetries spent) falls through to
    // the normal failure path below.
    if (code === 5 && deck.videoId && !deck.retired && this.isCurrent(deck) && deck.ytRetries < 1) {
      deck.ytRetries += 1;
      const vid = deck.videoId;
      let at = 0;
      try { at = deck.player.getCurrentTime() || 0; } catch { /* ignore */ }
      console.warn('[vinyl-yt-reload]', vid, 'at=', at);
      setTimeout(() => {
        if (deck.retired || !this.isCurrent(deck)) return;
        try {
          deck.player.loadVideoById(vid, at);
          deck.player.playVideo();
        } catch {
          if (this.isCurrent(deck)) this.emit({ type: 'error', code });
        }
      }, 1000);
      return;
    }
    console.warn('[vinyl-yt-emit]', 'code=', code, 'videoId=', deck.videoId, 'retired=', deck.retired, 'current=', this.isCurrent(deck), 'hasPlay=', !!deck.settle);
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
  /** Resolves true once sound is confirmed, false when the deck is still warming up. */
  async play(track: Track, crossfade = 0): Promise<boolean> {
    if (!track.videoId) throw new Error('No YouTube video id');
    await this.ensure();
    const gen = ++this.generation;
    clearInterval(this.fadeTimer);
    this.fadeTimer = null;

    const nextIdx = 1 - this.active;
    const deck = this.decks[nextIdx];
    const oldDeck = this.decks[this.active];

    // Abort anything still pending on either deck.
    for (const d of this.decks) { this.clearTimers(d); if (d.settle) this.settle(d, false, new StalePlayback()); }

    oldDeck.retired = true;
    deck.retired = false;
    deck.videoId = track.videoId;
    // The controller always addresses the incoming deck, even mid-crossfade,
    // so seek/pause/time never act on the song that is fading out.
    this.active = nextIdx;
    this.fadeFrom = crossfade > 0 ? oldDeck : null;
    this.fadeSeconds = crossfade;

    deck.sawState = false;
    deck.sawPlaying = false;
    deck.nudges = 0;
    deck.ytRetries = 0;
    this.expectPlaying = true;
    const started = new Promise<boolean>((resolve, reject) => {
      deck.settle = (ok, err) => (err ? reject(err) : resolve(ok));
    });
    deck.startTimer = setTimeout(() => {
      if (deck.settle) this.settle(deck, false, new Error('This track took too long to load'));
    }, LOAD_TIMEOUT);
    // Loaded, but never made a sound: try another upload rather than hang.
    clearTimeout(deck.watchdog);
    deck.watchdog = setTimeout(() => {
      if (!this.isCurrent(deck) || deck.sawPlaying) return;
      let t = 0;
      try { t = deck.player.getCurrentTime() || 0; } catch { /* ignore */ }
      if (t > 0.5) return;
      this.onDeckError(deck, -1);
    }, SILENT_TIMEOUT);

    try { deck.player.setVolume(crossfade > 0 ? 0 : (this.muted ? 0 : this.volume * 100)); } catch { /* ignore */ }
    try { deck.player.setPlaybackRate(this.rate); } catch { /* ignore */ }
    try {
      deck.player.loadVideoById(track.videoId);
      deck.player.playVideo();
    } catch (e: any) {
      this.settle(deck, false, new Error(e?.message || 'Could not load the video'));
    }
    if (crossfade <= 0) { try { oldDeck.player.stopVideo(); } catch { /* ignore */ } }

    let result = false;
    try {
      result = await started;
    } finally {
      clearTimeout(deck.startTimer);
      deck.startTimer = null;
    }
    if (gen !== this.generation) throw new StalePlayback();
    return result;
  }

  /** The live deck: never the one that is fading out. */
  private live(): Deck | undefined { return this.decks[this.active]; }

  /** True when at least one deck exists (the iframe API is alive). */
  hasDeck(): boolean { return this.decks.some((d) => !!d && !d.retired); }

  pause() {
    this.expectPlaying = false;
    const d = this.live();
    if (d?.watchdog) { clearTimeout(d.watchdog); d.watchdog = null; }
    try { d?.player.pauseVideo(); } catch { /* ignore */ }
  }
  resume() { this.expectPlaying = true; try { this.live()?.player.playVideo(); } catch { /* ignore */ } }
  stop() {
    this.generation++;
    this.expectPlaying = false;
    clearInterval(this.fadeTimer);
    this.fadeTimer = null;
    this.fadeFrom = null;
    this.decks.forEach((d) => {
      d.retired = true;
      this.clearTimers(d);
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
