import { EQ_FREQS } from '../lib/defaults';
import { canPlayMime } from '../lib/saavn';
import { transcodeAacToWavUrl } from '../lib/aacFallback';
import { StalePlayback } from './youtube';

export type AudioEvent =
  | { type: 'ended' }
  | { type: 'error'; message: string }
  | { type: 'playing' }
  | { type: 'paused' }
  | { type: 'buffering' };

interface Deck {
  audio: HTMLAudioElement;
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
  url: string | null;
  /** Outgoing or stopped deck: its events must never drive controller state. */
  retired: boolean;
  /** True while `play()` is awaiting initial media start — errors reject the
   *  promise directly instead of also firing an async engine error event. */
  settling: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private decks: Deck[] = [];
  private active = 0;
  private playSeq = 0;
  private master: GainNode | null = null;
  private preamp: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  analyser: AnalyserNode | null = null;
  private volume = 0.85;
  private muted = false;
  private rate = 1;
  private preservesPitch = true;
  private eqEnabled = false;
  private eqBands = [0, 0, 0, 0, 0];
  private eqPreamp = 0;
  private normalize = true;
  private listeners = new Set<(e: AudioEvent) => void>();
  private fadeTimer: any = null;
  private objectUrls: string[] = [];
  private expectPlaying = false;

  constructor() {
    for (let i = 0; i < 2; i++) {
      const audio = document.createElement('audio');
      audio.preload = 'auto';
      audio.crossOrigin = 'anonymous';
      audio.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;';
      document.body.appendChild(audio);
      const deck: Deck = { audio, gain: null, source: null, url: null, retired: true, settling: false };
      const isCurrent = () => this.decks[this.active] === deck && !deck.retired;
      audio.addEventListener('ended', () => {
        if (isCurrent()) this.emit({ type: 'ended' });
      });
      audio.addEventListener('error', () => {
        if (isCurrent() && !deck.settling) {
          this.emit({ type: 'error', message: audio.error?.message || 'Audio error' });
        }
      });
      audio.addEventListener('playing', () => {
        if (!isCurrent()) return;
        if (!this.expectPlaying) {
          try { audio.pause(); } catch { /* ignore */ }
          return;
        }
        this.emit({ type: 'playing' });
      });
      audio.addEventListener('waiting', () => {
        if (isCurrent() && !deck.settling) this.emit({ type: 'buffering' });
      });
      audio.addEventListener('pause', () => {
        // HTML5 media fires `pause` right before `ended` when a track finishes
        // naturally — suppress that so we don't flicker paused before advancing.
        if (isCurrent() && !deck.settling && !audio.ended) {
          this.emit({ type: 'paused' });
        }
      });
      this.decks.push(deck);
    }
  }

  on(fn: (e: AudioEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: AudioEvent) { this.listeners.forEach((fn) => fn(e)); }
  private live(): Deck | null {
    const d = this.decks[this.active];
    return d && !d.retired ? d : null;
  }

  private ensureCtx() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    this.ctx = new Ctx();
    this.preamp = this.ctx.createGain();
    this.filters = EQ_FREQS.map((f, i) => {
      const filter = this.ctx!.createBiquadFilter();
      filter.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      filter.frequency.value = f;
      filter.Q.value = 1;
      filter.gain.value = 0;
      return filter;
    });
    this.compressor = this.ctx.createDynamicsCompressor();
    this.master = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    // chain: preamp -> filters -> compressor -> master -> analyser -> destination
    let node: AudioNode = this.preamp;
    for (const f of this.filters) { node.connect(f); node = f; }
    node.connect(this.compressor);
    this.compressor.connect(this.master);
    this.master.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    for (const deck of this.decks) {
      deck.source = this.ctx.createMediaElementSource(deck.audio);
      deck.gain = this.ctx.createGain();
      deck.gain.gain.value = 0;
      deck.source.connect(deck.gain);
      deck.gain.connect(this.preamp);
    }
    this.applyEq();
    this.applyNormalize();
    this.applyVolume();
  }

  private applyVolume() {
    if (!this.master || !this.ctx) return;
    const v = this.muted ? 0 : this.volume;
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  private applyEq() {
    if (!this.ctx) return;
    this.filters.forEach((f, i) => {
      const g = this.eqEnabled ? (this.eqBands[i] || 0) : 0;
      f.gain.setTargetAtTime(g, this.ctx!.currentTime, 0.02);
    });
    if (this.preamp) this.preamp.gain.setTargetAtTime(Math.pow(10, (this.eqEnabled ? this.eqPreamp : 0) / 20), this.ctx.currentTime, 0.02);
  }

  private applyNormalize() {
    if (!this.compressor || !this.ctx) return;
    if (this.normalize) {
      this.compressor.threshold.value = -18;
      this.compressor.knee.value = 20;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.01;
      this.compressor.release.value = 0.25;
    } else {
      this.compressor.threshold.value = 0;
      this.compressor.ratio.value = 1;
      this.compressor.knee.value = 0;
    }
  }

  private unloadDeck(deck: Deck) {
    try {
      deck.audio.pause();
      deck.audio.removeAttribute('src');
      deck.audio.load();
    } catch { /* ignore */ }
  }

  async play(url: string, mime: string | undefined, crossfade = 0): Promise<void> {
    const seq = ++this.playSeq;
    this.expectPlaying = true;
    this.ensureCtx();
    if (this.ctx!.state === 'suspended') {
      try { await this.ctx!.resume(); } catch { /* ignore */ }
    }
    if (seq !== this.playSeq) throw new StalePlayback();

    let playUrl = url;
    let playMime = mime;
    const needsWasmAac =
      Boolean(mime && /mp4|aac|m4a/i.test(mime)) &&
      !url.startsWith('data:') &&
      !canPlayMime('audio/mp4; codecs="mp4a.40.2"');
    if (needsWasmAac) {
      playUrl = await transcodeAacToWavUrl(url);
      this.objectUrls.push(playUrl);
      playMime = 'audio/wav';
      if (seq !== this.playSeq) {
        URL.revokeObjectURL(playUrl);
        this.objectUrls = this.objectUrls.filter((u) => u !== playUrl);
        throw new StalePlayback();
      }
    }

    clearTimeout(this.fadeTimer);
    const nextIdx = 1 - this.active;
    const deck = this.decks[nextIdx];
    const oldDeck = this.decks[this.active];

    oldDeck.retired = true;
    oldDeck.settling = false;
    deck.retired = false;
    deck.settling = true;
    this.active = nextIdx;

    if (crossfade <= 0 && oldDeck !== deck) {
      this.unloadDeck(oldDeck);
    }

    if (deck.url && deck.url.startsWith('blob:') && deck.url !== playUrl) {
      URL.revokeObjectURL(deck.url);
      this.objectUrls = this.objectUrls.filter((u) => u !== deck.url);
    }
    deck.url = playUrl;
    if (playUrl.startsWith('blob:') || playUrl.startsWith('data:')) {
      deck.audio.removeAttribute('crossorigin');
    } else {
      deck.audio.crossOrigin = 'anonymous';
    }
    if (playMime) deck.audio.setAttribute('type', playMime);
    deck.audio.src = playUrl;
    deck.audio.playbackRate = this.rate;
    (deck.audio as any).preservesPitch = this.preservesPitch;
    deck.audio.load();

    const target = 1;
    const now = this.ctx!.currentTime;
    deck.gain!.gain.cancelScheduledValues(now);
    deck.gain!.gain.setValueAtTime(crossfade > 0 ? 0 : target, now);
    if (crossfade > 0) deck.gain!.gain.linearRampToValueAtTime(target, now + crossfade);
    if (oldDeck && oldDeck !== deck) {
      oldDeck.gain!.gain.cancelScheduledValues(now);
      oldDeck.gain!.gain.setValueAtTime(oldDeck.gain!.gain.value, now);
      if (crossfade > 0) oldDeck.gain!.gain.linearRampToValueAtTime(0, now + crossfade);
      else oldDeck.gain!.gain.setValueAtTime(0, now);
    }

    if (!this.expectPlaying) {
      deck.settling = false;
      return;
    }

    try {
      await deck.audio.play();
    } catch (e: any) {
      deck.settling = false;
      if (seq !== this.playSeq) throw new StalePlayback();
      deck.retired = true;
      this.unloadDeck(deck);
      throw e;
    }

    deck.settling = false;
    if (seq !== this.playSeq) {
      deck.retired = true;
      this.unloadDeck(deck);
      throw new StalePlayback();
    }

    if (crossfade > 0 && oldDeck && oldDeck !== deck) {
      this.fadeTimer = setTimeout(() => {
        if (oldDeck.retired) this.unloadDeck(oldDeck);
      }, crossfade * 1000 + 100);
    }
  }

  pause() {
    this.expectPlaying = false;
    try { this.live()?.audio.pause(); } catch { /* ignore */ }
  }
  resume() {
    this.expectPlaying = true;
    this.ctx?.resume().catch(() => {});
    const d = this.live();
    if (d) d.audio.play().catch(() => {});
  }
  stop() {
    this.expectPlaying = false;
    this.playSeq++;
    clearTimeout(this.fadeTimer);
    for (const d of this.decks) {
      d.retired = true;
      d.settling = false;
      this.unloadDeck(d);
    }
  }
  seek(t: number) { try { const d = this.live(); if (d) d.audio.currentTime = t; } catch { /* ignore */ } }
  getTime(): number { return this.live()?.audio.currentTime || 0; }
  getDuration(): number { const d = this.live()?.audio.duration; return d !== undefined && isFinite(d) ? d : 0; }
  setVolume(v: number, muted: boolean) { this.volume = v; this.muted = muted; this.applyVolume(); }
  setRate(r: number, preservesPitch: boolean) {
    this.rate = r; this.preservesPitch = preservesPitch;
    this.decks.forEach((d) => { d.audio.playbackRate = r; (d.audio as any).preservesPitch = preservesPitch; });
  }
  setEq(enabled: boolean, bands: number[], preamp: number) { this.eqEnabled = enabled; this.eqBands = bands; this.eqPreamp = preamp; this.applyEq(); }
  setNormalize(on: boolean) { this.normalize = on; this.applyNormalize(); }
  isPlaying(): boolean { const a = this.live()?.audio; return !!a && !a.paused && !a.ended; }
  destroy() { this.stop(); this.objectUrls.forEach((u) => URL.revokeObjectURL(u)); this.ctx?.close(); }
}
