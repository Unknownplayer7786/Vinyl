import { EQ_FREQS } from '../lib/defaults';
import { canPlayMime } from '../lib/saavn';
import { transcodeAacToWavUrl } from '../lib/aacFallback';
import { StalePlayback } from './youtube';

export interface AudioEvent {
  type: 'playing' | 'paused' | 'ended' | 'buffering' | 'error';
  message?: string;
}

interface Deck {
  kind: 'webaudio' | 'direct';
  audio: HTMLAudioElement;
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
  url: string | null;
  /** Retired decks are either idle or fading out — their DOM events must never
   *  impersonate the active track. */
  retired: boolean;
  /** True while `play()` is still awaiting initial `audio.play()` — errors in
   *  this window are surfaced via the rejected promise, never double-emitted. */
  settling: boolean;
  /** Crossfade envelope (0..1) for bit-perfect direct `<audio>` decks. */
  fadeFactor: number;
}

/**
 * Dual-path, dual-deck HTML5 + Web Audio engine:
 *  - WebAudio DSP decks (`corsSafe !== false`): 5-band parametric EQ, preamp,
 *    dynamics compressor/normalizer, FFT analyser, and sample-accurate gain crossfade.
 *  - Bit-perfect Direct `<audio>` decks (`corsSafe === false`): plays cross-origin
 *    lossless FLAC streams (e.g. `tracks.monochrome.st`) natively in hardware
 *    without `createMediaElementSource` / CORS restrictions, while preserving
 *    volume, mute, tempo/pitch, seek, and smooth dual-deck crossfading.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private webDecks: Deck[] = [];
  private directDecks: Deck[] = [];
  private webIdx = 0;
  private directIdx = 0;
  private currentDeck: Deck | null = null;
  private playSeq = 0;
  private preamp: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  public analyser: AnalyserNode | null = null;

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
  private fadeInterval: any = null;
  private objectUrls: string[] = [];
  private expectPlaying = false;

  constructor() {
    if (typeof document === 'undefined') return;
    for (let i = 0; i < 2; i++) {
      this.webDecks.push(this.makeDeck('webaudio'));
      this.directDecks.push(this.makeDeck('direct'));
    }
  }

  private makeDeck(kind: 'webaudio' | 'direct'): Deck {
    const audio = document.createElement('audio');
    audio.preload = 'auto';
    if (kind === 'webaudio') audio.crossOrigin = 'anonymous';
    audio.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;';
    document.body.appendChild(audio);
    const deck: Deck = {
      kind,
      audio,
      gain: null,
      source: null,
      url: null,
      retired: true,
      settling: false,
      fadeFactor: 1,
    };
    const isCurrent = () => this.currentDeck === deck && !deck.retired;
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
    return deck;
  }

  private allDecks(): Deck[] { return [...this.webDecks, ...this.directDecks]; }

  on(fn: (e: AudioEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: AudioEvent) { this.listeners.forEach((fn) => fn(e)); }
  private live(): Deck | null {
    return this.currentDeck && !this.currentDeck.retired ? this.currentDeck : null;
  }

  public activeAnalyser(): AnalyserNode | null {
    return this.live()?.kind === 'webaudio' ? this.analyser : null;
  }

  public isBitPerfect(): boolean {
    return this.live()?.kind === 'direct';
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
    for (const deck of this.webDecks) {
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

  private syncDirectVolumes() {
    const base = this.muted ? 0 : Math.max(0, Math.min(1, this.volume));
    for (const d of this.directDecks) {
      d.audio.muted = this.muted;
      d.audio.volume = Math.max(0, Math.min(1, base * d.fadeFactor));
    }
  }

  private applyVolume() {
    if (this.master && this.ctx) {
      const v = this.muted ? 0 : this.volume;
      this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
    this.syncDirectVolumes();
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

  async play(url: string, mime: string | undefined, crossfade = 0, corsSafe = true): Promise<void> {
    const seq = ++this.playSeq;
    this.expectPlaying = true;

    let playUrl = url;
    let playMime = mime;

    if (corsSafe) {
      this.ensureCtx();
      if (this.ctx!.state === 'suspended') {
        try { await this.ctx!.resume(); } catch { /* ignore */ }
      }
      if (seq !== this.playSeq) throw new StalePlayback();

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
    }

    clearTimeout(this.fadeTimer);
    clearInterval(this.fadeInterval);

    const oldDeck = this.currentDeck;
    let deck: Deck;
    if (corsSafe) {
      this.webIdx = 1 - this.webIdx;
      deck = this.webDecks[this.webIdx];
    } else {
      this.directIdx = 1 - this.directIdx;
      deck = this.directDecks[this.directIdx];
    }

    for (const d of this.allDecks()) {
      if (d !== deck) {
        d.retired = true;
        d.settling = false;
        if (crossfade <= 0 || d !== oldDeck) {
          this.unloadDeck(d);
        }
      }
    }

    deck.retired = false;
    deck.settling = true;
    this.currentDeck = deck;

    if (deck.url && deck.url.startsWith('blob:') && deck.url !== playUrl) {
      URL.revokeObjectURL(deck.url);
      this.objectUrls = this.objectUrls.filter((u) => u !== deck.url);
    }
    deck.url = playUrl;

    if (deck.kind === 'webaudio') {
      if (playUrl.startsWith('blob:') || playUrl.startsWith('data:')) {
        deck.audio.removeAttribute('crossorigin');
      } else {
        deck.audio.crossOrigin = 'anonymous';
      }
    } else {
      deck.audio.removeAttribute('crossorigin');
    }
    if (playMime) deck.audio.setAttribute('type', playMime);
    deck.audio.src = playUrl;
    deck.audio.playbackRate = this.rate;
    (deck.audio as any).preservesPitch = this.preservesPitch;
    deck.audio.load();

    // Set up gain / volume crossfade across either WebAudio or Direct decks
    if (deck.kind === 'webaudio' && this.ctx && deck.gain) {
      const now = this.ctx.currentTime;
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(crossfade > 0 ? 0 : 1, now);
      if (crossfade > 0) deck.gain.gain.linearRampToValueAtTime(1, now + crossfade);
    } else {
      deck.fadeFactor = crossfade > 0 ? 0 : 1;
    }

    const oldStartFade = oldDeck && oldDeck !== deck ? oldDeck.fadeFactor : 0;
    if (oldDeck && oldDeck !== deck) {
      if (oldDeck.kind === 'webaudio' && this.ctx && oldDeck.gain) {
        const now = this.ctx.currentTime;
        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueAtTime(oldDeck.gain.gain.value, now);
        if (crossfade > 0) oldDeck.gain.gain.linearRampToValueAtTime(0, now + crossfade);
        else oldDeck.gain.gain.setValueAtTime(0, now);
      } else if (crossfade <= 0) {
        oldDeck.fadeFactor = 0;
      }
    }
    this.syncDirectVolumes();

    if (crossfade > 0 && (deck.kind === 'direct' || (oldDeck && oldDeck !== deck && oldDeck.kind === 'direct'))) {
      const started = Date.now();
      const totalMs = crossfade * 1000;
      this.fadeInterval = setInterval(() => {
        const p = Math.min(1, (Date.now() - started) / totalMs);
        if (deck.kind === 'direct' && !deck.retired) deck.fadeFactor = p;
        if (oldDeck && oldDeck !== deck && oldDeck.kind === 'direct') oldDeck.fadeFactor = oldStartFade * (1 - p);
        this.syncDirectVolumes();
        if (p >= 1) clearInterval(this.fadeInterval);
      }, 40);
    }

    if (!this.expectPlaying) {
      deck.fadeFactor = 1;
      this.syncDirectVolumes();
      deck.settling = false;
      return;
    }

    try {
      if (!corsSafe && /^https?:\/\//i.test(playUrl)) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Lossless stream timed out')), 8000);
          deck.audio.play().then(
            () => { clearTimeout(timer); resolve(); },
            (err) => { clearTimeout(timer); reject(err); },
          );
        });
      } else {
        await deck.audio.play();
      }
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
    if (this.live()?.kind === 'webaudio') this.ctx?.resume().catch(() => {});
    const d = this.live();
    if (d) d.audio.play().catch(() => {});
  }
  stop() {
    this.expectPlaying = false;
    this.playSeq++;
    clearTimeout(this.fadeTimer);
    clearInterval(this.fadeInterval);
    this.currentDeck = null;
    for (const d of this.allDecks()) {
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
    this.allDecks().forEach((d) => { d.audio.playbackRate = r; (d.audio as any).preservesPitch = preservesPitch; });
  }
  setEq(enabled: boolean, bands: number[], preamp: number) { this.eqEnabled = enabled; this.eqBands = bands; this.eqPreamp = preamp; this.applyEq(); }
  setNormalize(on: boolean) { this.normalize = on; this.applyNormalize(); }
  isPlaying(): boolean { const a = this.live()?.audio; return !!a && !a.paused && !a.ended; }
  destroy() { this.stop(); this.objectUrls.forEach((u) => URL.revokeObjectURL(u)); this.ctx?.close(); }
}
