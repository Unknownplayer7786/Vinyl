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
    s.onerror = () => reject(new Error('Failed to load YouTube IFrame API'));
    document.head.appendChild(s);
    setTimeout(() => { if (window.YT?.Player) resolve(); else reject(new Error('YouTube API timeout')); }, 15000);
  });
  return apiPromise;
}

interface Deck {
  player: any;
  ready: boolean;
  videoId: string | null;
  pending: boolean;
  el: HTMLDivElement;
}

export type YtEvent = { type: 'ended' } | { type: 'error'; code: number } | { type: 'playing' } | { type: 'paused' } | { type: 'buffering' };

export class YouTubeEngine {
  private decks: Deck[] = [];
  private active = 0;
  private volume = 0.85;
  private muted = false;
  private rate = 1;
  private fadeTimer: any = null;
  private listeners = new Set<(e: YtEvent) => void>();
  private container: HTMLDivElement;
  private created = false;

  constructor() {
    this.container = document.createElement('div');
    this.container.setAttribute('aria-hidden', 'true');
    this.container.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:180px;opacity:0.01;pointer-events:none;z-index:-1;';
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
      const deck: Deck = { player: null, ready: false, videoId: null, pending: false, el };
      this.decks[idx] = deck;
      deck.player = new window.YT.Player(el, {
        width: 320, height: 180,
        host: 'https://www.youtube-nocookie.com',
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, modestbranding: 1, rel: 0, iv_load_policy: 3, fs: 0, origin: location.origin },
        events: {
          onReady: () => { deck.ready = true; deck.player.setVolume(this.muted ? 0 : this.volume * 100); resolve(); },
          onStateChange: (ev: any) => {
            const state = ev.data;
            const isActive = this.decks[this.active] === deck;
            if (state === window.YT.PlayerState.PLAYING) {
              if (deck.pending) { deck.pending = false; this.startFade(deck); }
              if (isActive) this.emit({ type: 'playing' });
            } else if (state === window.YT.PlayerState.PAUSED) {
              if (isActive) this.emit({ type: 'paused' });
            } else if (state === window.YT.PlayerState.BUFFERING) {
              if (isActive) this.emit({ type: 'buffering' });
            } else if (state === window.YT.PlayerState.ENDED) {
              if (isActive && !deck.pending) this.emit({ type: 'ended' });
            }
          },
          onError: (ev: any) => { if (this.decks[this.active] === deck || deck.pending) this.emit({ type: 'error', code: ev.data }); },
        },
      });
    });
    await Promise.all([make(0), make(1)]);
    this.created = true;
  }

  private startFade(newDeck: Deck) {
    const oldIdx = this.active;
    const oldDeck = this.decks[oldIdx];
    const newIdx = this.decks.indexOf(newDeck);
    this.active = newIdx;
    const target = this.muted ? 0 : this.volume * 100;
    const seconds = this.fadeSeconds;
    if (seconds <= 0) {
      newDeck.player.setVolume(target);
      if (oldDeck && oldDeck !== newDeck) { try { oldDeck.player.stopVideo(); } catch { /* ignore */ } }
      return;
    }
    const steps = Math.max(1, Math.round(seconds * 10));
    let i = 0;
    clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => {
      i++;
      const p = Math.min(1, i / steps);
      try { newDeck.player.setVolume(target * p); } catch { /* ignore */ }
      try { if (oldDeck && oldDeck !== newDeck) oldDeck.player.setVolume(target * (1 - p)); } catch { /* ignore */ }
      if (p >= 1) {
        clearInterval(this.fadeTimer);
        try { if (oldDeck && oldDeck !== newDeck) oldDeck.player.stopVideo(); } catch { /* ignore */ }
      }
    }, 100);
  }

  private fadeSeconds = 0;

  async play(track: Track, crossfade = 0): Promise<void> {
    if (!track.videoId) throw new Error('No YouTube video id');
    await this.ensure();
    this.fadeSeconds = crossfade;
    const nextIdx = 1 - this.active;
    const deck = this.decks[nextIdx];
    const oldDeck = this.decks[this.active];
    deck.videoId = track.videoId;
    deck.pending = crossfade > 0;
    try { deck.player.setVolume(crossfade > 0 ? 0 : (this.muted ? 0 : this.volume * 100)); } catch { /* ignore */ }
    try { deck.player.setPlaybackRate(this.rate); } catch { /* ignore */ }
    deck.player.loadVideoById(track.videoId);
    try { deck.player.playVideo(); } catch { /* ignore */ }
    if (crossfade <= 0) {
      this.active = nextIdx;
      if (oldDeck && oldDeck !== deck) { try { oldDeck.player.stopVideo(); } catch { /* ignore */ } }
    }
  }

  pause() { try { this.decks[this.active]?.player.pauseVideo(); } catch { /* ignore */ } }
  resume() { try { this.decks[this.active]?.player.playVideo(); } catch { /* ignore */ } }
  stop() { clearInterval(this.fadeTimer); this.decks.forEach((d) => { try { d.player.stopVideo(); } catch { /* ignore */ } }); }
  seek(t: number) { try { this.decks[this.active]?.player.seekTo(t, true); } catch { /* ignore */ } }
  getTime(): number { try { return this.decks[this.active]?.player.getCurrentTime() || 0; } catch { return 0; } }
  getDuration(): number { try { return this.decks[this.active]?.player.getDuration() || 0; } catch { return 0; } }
  setVolume(v: number, muted: boolean) {
    this.volume = v; this.muted = muted;
    try { this.decks[this.active]?.player.setVolume(muted ? 0 : v * 100); } catch { /* ignore */ }
  }
  setRate(r: number) { this.rate = r; try { this.decks[this.active]?.player.setPlaybackRate(r); } catch { /* ignore */ } }
  destroy() { this.stop(); this.decks.forEach((d) => { try { d.player.destroy(); } catch { /* ignore */ } }); this.container.remove(); }
}
