import { EQ_FREQS } from '../lib/defaults';
import { equalPowerCurve } from '../lib/fadeCurve';
import { canPlayMime } from '../lib/saavn';
import { transcodeAacToWavUrl } from '../lib/aacFallback';
import { isIOSDevice } from '../lib/perf';
import { StalePlayback } from './youtube';

function configurePlaybackAudioSession() {
  try {
    const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
    if (nav?.audioSession && nav.audioSession.type !== 'playback') {
      nav.audioSession.type = 'playback';
    }
  } catch { /* ignore */ }
}

export interface AudioEvent {
  type: 'playing' | 'paused' | 'ended' | 'buffering' | 'error' | 'stalled-stream';
  message?: string;
  time?: number;
}

interface Deck {
  kind: 'webaudio' | 'direct';
  audio: HTMLAudioElement;
  gain: GainNode | null;
  source: MediaElementAudioSourceNode | null;
  url: string | null;
  mime: string | undefined;
  /** Retired decks are either idle or fading out — their DOM events must never
   *  impersonate the active track. */
  retired: boolean;
  /** True while `play()` is still awaiting initial `audio.play()` — errors in
   *  this window are surfaced via the rejected promise, never double-emitted. */
  settling: boolean;
  /** Crossfade envelope (0..1) for bit-perfect direct `<audio>` decks. */
  fadeFactor: number;
  /** Mid-stream Range socket reconnect attempts on this track load. */
  reconnects: number;
  stallTimer: any;
}

function bufferedAheadOf(audio: HTMLAudioElement, refTime?: number): number {
  const t = refTime ?? (audio.currentTime || 0);
  try {
    const b = audio.buffered;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) <= t + 0.5 && b.end(i) > t) {
        return Math.max(0, b.end(i) - t);
      }
    }
  } catch { /* ignore */ }
  return 0;
}

/**
 * Dual-path, dual-deck HTML5 + Web Audio engine with anti-buffer cushion,
 * mid-stream Cloudflare/CDN Range socket auto-heal, and next-track byte prewarming:
 *  - WebAudio DSP decks (`corsSafe !== false`): 5-band parametric EQ, preamp,
 *    dynamics compressor/normalizer, FFT analyser, and sample-accurate gain crossfade.
 *  - Bit-perfect Direct `<audio>` decks (`corsSafe === false`): plays cross-origin
 *    lossless FLAC streams natively in hardware without CORS restrictions.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private webDecks: Deck[] = [];
  private directDecks: Deck[] = [];
  private warmer: HTMLAudioElement | null = null;
  private warmedUrl = '';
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
  private normalize = false;
  private loudnessMode: 'track' | 'album' = 'track';
  private leveller: GainNode | null = null;
  private loudnessTap: AnalyserNode | null = null;
  private loudnessTimer: ReturnType<typeof setInterval> | null = null;
  private loudnessGainDb = 0;
  private loudnessAlbumKey: string | null = null;
  private loudnessBuf = new Float32Array(1024);
  private listeners = new Set<(e: AudioEvent) => void>();
  private fadeTimer: any = null;
  private fadeInterval: any = null;
  /**
   * Blob URLs handed to the media element. A decoded AAC track is replaced by a
   * full-length WAV blob (tens of MB for a 4-minute song), so these must be
   * revoked when they fall out of use — keeping every one for the session was a
   * steady memory climb on browsers without native AAC (Firefox on Windows and
   * Linux), which is exactly the "PC gets slow after a while" report.
   */
  private objectUrls: string[] = [];
  private static readonly MAX_OBJECT_URLS = 3;

  private trackObjectUrl(url: string) {
    this.objectUrls.push(url);
    while (this.objectUrls.length > AudioEngine.MAX_OBJECT_URLS) {
      const old = this.objectUrls.shift();
      if (old && old !== this.currentDeck?.url) {
        try { URL.revokeObjectURL(old); } catch { /* ignore */ }
      }
    }
  }
  private expectPlaying = false;
  private lastBgTransitionAt = 0;
  private rmsScratch: Float32Array<ArrayBuffer> | null = null;

  constructor() {
    if (typeof document === 'undefined') return;
    configurePlaybackAudioSession();
    for (let i = 0; i < 2; i++) {
      this.webDecks.push(this.makeDeck('webaudio'));
      this.directDecks.push(this.makeDeck('direct'));
    }
    const w = document.createElement('audio');
    w.preload = 'auto';
    w.muted = true;
    w.volume = 0;
    w.setAttribute('playsinline', '');
    w.setAttribute('webkit-playsinline', '');
    w.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;';
    document.body.appendChild(w);
    this.warmer = w;

    // Keep iOS / mobile playback alive across Safari close, app switch, and lock screen
    const onBgChange = () => {
      this.lastBgTransitionAt = Date.now();
      if (!this.expectPlaying) return;
      configurePlaybackAudioSession();
      if (this.ctx && (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted')) {
        this.ctx.resume().catch(() => {});
      }
      const live = this.live();
      if (live && live.audio.paused && !live.audio.ended && !live.settling) {
        live.audio.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onBgChange);
    window.addEventListener('pagehide', onBgChange);
    window.addEventListener('pageshow', onBgChange);
    // Release every transcoded blob when the page goes away. A bfcache restore
    // re-creates them on demand, so nothing is lost — and a reload of a long
    // session no longer starts with the previous session's decoded audio pinned.
    window.addEventListener('pagehide', () => {
      for (const u of this.objectUrls) {
        if (u !== this.currentDeck?.url) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
      }
      this.objectUrls = this.objectUrls.filter((u) => u === this.currentDeck?.url);
    });
  }

  private clearStallWatch(deck: Deck) {
    if (deck.stallTimer) {
      clearTimeout(deck.stallTimer);
      deck.stallTimer = null;
    }
  }

  private armStallWatch(deck: Deck) {
    this.clearStallWatch(deck);
    if (!this.expectPlaying || deck.retired || deck.settling) return;
    const isRemote = Boolean(deck.url && /^https?:\/\//i.test(deck.url));
    if (!isRemote) return;
    const snapTime = deck.audio.currentTime || 0;
    deck.stallTimer = setTimeout(() => {
      deck.stallTimer = null;
      if (this.currentDeck !== deck || deck.retired || deck.settling || !this.expectPlaying) return;
      const progressed = (deck.audio.currentTime || 0) - snapTime;
      const ahead = bufferedAheadOf(deck.audio);
      if (progressed > 0.25 || ahead > 1.5) return;

      const resumeAt = deck.audio.currentTime || snapTime;
      // Attempt #1: re-open a fresh HTTP 206 Range socket at resumeAt to heal
      // dropped Cloudflare Worker / proxy streams without losing FLAC quality.
      if (deck.reconnects < 1 && resumeAt > 0.4 && deck.url) {
        deck.reconnects += 1;
        this.healRangeSocket(deck, resumeAt);
        return;
      }
      // Attempt #2: escalate to controller so FLAC can hot-swap to JioSaavn at exact timestamp
      this.emit({ type: 'stalled-stream', time: resumeAt });
    }, 2000);
  }

  private healRangeSocket(deck: Deck, resumeAt: number) {
    const src = deck.url;
    if (!src) return;
    try {
      deck.settling = true;
      deck.audio.pause();
      deck.audio.src = src;
      deck.audio.load();

      let done = false;
      const failOver = () => {
        if (done) return;
        done = true;
        cleanup();
        deck.settling = false;
        if (this.currentDeck === deck && !deck.retired) {
          this.emit({ type: 'stalled-stream', time: resumeAt });
        }
      };
      const timer = setTimeout(failOver, 2200);
      const onMeta = () => {
        if (done) return;
        done = true;
        cleanup();
        if (deck.retired || this.currentDeck !== deck) return;
        try { deck.audio.currentTime = resumeAt; } catch { /* ignore */ }
        deck.settling = false;
        if (this.expectPlaying) {
          deck.audio.play().catch(failOver);
          this.armStallWatch(deck);
        }
      };
      const cleanup = () => {
        clearTimeout(timer);
        deck.audio.removeEventListener('loadedmetadata', onMeta);
        deck.audio.removeEventListener('error', failOver);
      };
      deck.audio.addEventListener('loadedmetadata', onMeta, { once: true });
      deck.audio.addEventListener('error', failOver, { once: true });
    } catch {
      deck.settling = false;
      this.emit({ type: 'stalled-stream', time: resumeAt });
    }
  }

  private makeDeck(kind: 'webaudio' | 'direct'): Deck {
    const audio = document.createElement('audio');
    audio.preload = 'auto';
    (audio as any).playsInline = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.setAttribute('x-webkit-airplay', 'allow');
    if (kind === 'webaudio') audio.crossOrigin = 'anonymous';
    audio.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;';
    document.body.appendChild(audio);
    const deck: Deck = {
      kind,
      audio,
      gain: null,
      source: null,
      url: null,
      mime: undefined,
      retired: true,
      settling: false,
      fadeFactor: 1,
      reconnects: 0,
      stallTimer: null,
    };
    const isCurrent = () => this.currentDeck === deck && !deck.retired;
    audio.addEventListener('ended', () => {
      this.clearStallWatch(deck);
      if (isCurrent()) this.emit({ type: 'ended' });
    });
    audio.addEventListener('error', () => {
      this.clearStallWatch(deck);
      if (isCurrent() && !deck.settling) {
        const at = audio.currentTime || 0;
        // Mid-song socket close on a remote stream -> try seamless Range reconnect first!
        if (at > 0.8 && deck.reconnects < 1 && deck.url && /^https?:\/\//i.test(deck.url)) {
          deck.reconnects += 1;
          this.healRangeSocket(deck, at);
          return;
        }
        if (at > 0.8 && deck.mime && /flac/i.test(deck.mime)) {
          this.emit({ type: 'stalled-stream', time: at });
          return;
        }
        this.emit({ type: 'error', message: audio.error?.message || 'Audio error' });
      }
    });
    audio.addEventListener('playing', () => {
      this.clearStallWatch(deck);
      if (!isCurrent()) return;
      if (!this.expectPlaying) {
        try { audio.pause(); } catch { /* ignore */ }
        return;
      }
      this.emit({ type: 'playing' });
    });
    audio.addEventListener('timeupdate', () => {
      if (isCurrent() && bufferedAheadOf(audio) > 1.0) {
        this.clearStallWatch(deck);
      }
    });
    audio.addEventListener('waiting', () => {
      if (isCurrent() && !deck.settling) {
        this.emit({ type: 'buffering' });
        this.armStallWatch(deck);
      }
    });
    audio.addEventListener('stalled', () => {
      if (isCurrent() && !deck.settling) {
        this.armStallWatch(deck);
      }
    });
    audio.addEventListener('pause', () => {
      this.clearStallWatch(deck);
      // HTML5 media fires `pause` right before `ended` when a track finishes
      // naturally — suppress that so we don't flicker paused before advancing.
      if (!isCurrent() || deck.settling || audio.ended) return;
      // On iOS Safari, swiping home or locking the phone can emit a transient
      // browser-initiated pause while `expectPlaying` is still true (whereas
      // lock-screen / Dynamic Island Pause calls player.pause() first, setting
      // `expectPlaying = false`). Immediately reclaim playback so music never stops!
      const bgWindow = (typeof document !== 'undefined' && document.visibilityState === 'hidden')
        || (Date.now() - this.lastBgTransitionAt < 1600);
      if (this.expectPlaying && bgWindow && isIOSDevice()) {
        configurePlaybackAudioSession();
        audio.play().catch(() => {
          if (isCurrent() && !deck.settling && !audio.ended) this.emit({ type: 'paused' });
        });
        return;
      }
      this.emit({ type: 'paused' });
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

  public getBufferedAhead(): number {
    const d = this.live();
    return d ? bufferedAheadOf(d.audio) : 0;
  }

  /**
   * Pre-warm the next track's HTTP connection & initial audio frames in the
   * background while the current track is nearing completion, eliminating
   * cold-origin FLAC startup stalls on gapless transitions.
   */
  public prewarm(url: string, corsSafe = true) {
    if (!this.warmer || !url || !/^https?:\/\//i.test(url)) return;
    if (this.warmedUrl === url) return;
    // Only prewarm when current track already has healthy buffer headroom (>= 6s)
    const live = this.live();
    if (live && bufferedAheadOf(live.audio) < 6 && (live.audio.duration || 0) > 20) return;
    try {
      this.warmedUrl = url;
      if (corsSafe) this.warmer.crossOrigin = 'anonymous';
      else this.warmer.removeAttribute('crossorigin');
      this.warmer.preload = 'auto';
      this.warmer.src = url;
      this.warmer.load();
    } catch { /* ignore */ }
  }

  private stopWarmer() {
    if (!this.warmer || !this.warmedUrl) return;
    try {
      this.warmedUrl = '';
      this.warmer.pause();
      this.warmer.removeAttribute('src');
      this.warmer.load();
    } catch { /* ignore */ }
  }

  private ensureCtx() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    this.ctx = new Ctx();
    this.ctx.addEventListener?.('statechange', () => {
      if (this.expectPlaying && this.ctx && (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted')) {
        this.ctx.resume().catch(() => {});
      }
    });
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
    // Loudness stage (ported from LastWave's LoudnessStage): a pre-master tap
    // measures level, a leveller gain glides toward -14 LUFS ≈ -18 dBFS RMS.
    this.loudnessTap = this.ctx.createAnalyser();
    this.loudnessTap.fftSize = 1024;
    this.loudnessBuf = new Float32Array(this.loudnessTap.fftSize);
    this.leveller = this.ctx.createGain();
    let node: AudioNode = this.preamp;
    for (const f of this.filters) { node.connect(f); node = f; }
    node.connect(this.compressor);
    this.compressor.connect(this.loudnessTap);
    this.loudnessTap.connect(this.leveller);
    this.leveller.connect(this.master);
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

  /** True when the EQ/normaliser is bypassed and no deck needs the WebAudio graph. */
  private dspNeededByOtherDecks(): boolean {
    return Boolean(this.eqEnabled || this.normalize);
  }

  /** Parks the AudioContext while a bit-perfect deck plays on its own thread. */
  private suspendIdleCtx() {
    this.stopLoudnessMeter();
    if (!this.ctx) return;
    try {
      if (this.ctx.state === 'running' && !this.dspNeededByOtherDecks()) void this.ctx.suspend().catch(() => {});
    } catch { /* ignore */ }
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
      // The leveller does the loudness work; the compressor is only a safety
      // limiter catching peaks the +6 dB-capped boost could still clip.
      this.compressor.threshold.value = -8;
      this.compressor.knee.value = 10;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.2;
      this.startLoudnessMeter();
      this.applyLoudnessGain(true);
    } else {
      this.compressor.threshold.value = 0;
      this.compressor.ratio.value = 1;
      this.compressor.knee.value = 0;
      this.stopLoudnessMeter();
      this.loudnessGainDb = 0;
      if (this.leveller) this.leveller.gain.setTargetAtTime(1, this.ctx.currentTime, 0.05);
    }
  }

  /** 120 ms meter loop: glide the leveller toward -18 dBFS RMS (≈ -14 LUFS). */
  private startLoudnessMeter() {
    if (this.loudnessTimer || !this.loudnessTap) return;
    this.loudnessTimer = setInterval(() => this.tickLoudness(), 120);
  }

  private stopLoudnessMeter() {
    if (this.loudnessTimer) {
      clearInterval(this.loudnessTimer);
      this.loudnessTimer = null;
    }
  }

  private applyLoudnessGain(immediate = false) {
    if (!this.leveller || !this.ctx) return;
    const g = Math.pow(10, this.loudnessGainDb / 20);
    if (immediate) this.leveller.gain.value = g;
    else this.leveller.gain.setTargetAtTime(g, this.ctx.currentTime, 0.3);
  }

  private tickLoudness() {
    if (!this.normalize || !this.loudnessTap || !this.ctx || !this.leveller) return;
    if (this.ctx.state !== 'running') return;
    this.loudnessTap.getFloatTimeDomainData(this.loudnessBuf);
    let sum = 0;
    for (let i = 0; i < this.loudnessBuf.length; i++) sum += this.loudnessBuf[i] * this.loudnessBuf[i];
    const rms = Math.sqrt(sum / this.loudnessBuf.length);
    // Silence: hold the current gain — boosting the noise floor (or a quiet
    // intro) up to target would slam into the drop, exactly what LastWave's
    // LoudnessStage guards against.
    if (rms < 1e-4) return;
    const dbfs = 20 * Math.log10(rms);
    // +6 dB cap matches LastWave's MAX_MEASURED_BOOST_DB.
    const target = Math.max(-12, Math.min(6, -18 - dbfs));
    const rate = target > this.loudnessGainDb ? 0.12 : 0.05; // fast up, slow down
    this.loudnessGainDb += (target - this.loudnessGainDb) * rate;
    this.applyLoudnessGain();
  }

  /**
   * Called from the controller at every track start. 'track' mode re-clamps
   * the boost to ≤ 0 dB so a new song never starts louder than unity; 'album'
   * mode keeps the gain while consecutive tracks share one album key.
   */
  setLoudnessTrack(albumKey: string | null) {
    if (!this.normalize) return;
    if (this.loudnessMode === 'album') {
      if (albumKey !== this.loudnessAlbumKey) {
        this.loudnessAlbumKey = albumKey;
        this.loudnessGainDb = Math.min(this.loudnessGainDb, 0);
        this.applyLoudnessGain();
      }
    } else {
      this.loudnessAlbumKey = null;
      this.loudnessGainDb = Math.min(this.loudnessGainDb, 0);
      this.applyLoudnessGain();
    }
  }

  private unloadDeck(deck: Deck) {
    this.clearStallWatch(deck);
    try {
      deck.audio.pause();
      deck.audio.removeAttribute('src');
      deck.audio.load();
    } catch { /* ignore */ }
  }

  /**
   * Wait briefly for a safe initial PCM/FLAC buffer cushion before starting
   * playback so bursty upstream proxies (e.g. Cloudflare Workers delivering
   * 40MB FLAC files in 1s bursts) don't underrun immediately after `canplay`.
   */
  private waitForFlacCushion(audio: HTMLAudioElement, startAt: number, seq: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let cushionStart = 0;
      const done = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const fail = (err: any) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      // Crisp 2.1s startup cap: if a FLAC host hasn't delivered playable data
      // quickly, fail fast so pre-resolved JioSaavn starts immediately!
      const hardTimer = setTimeout(() => {
        if (audio.readyState >= 2) done();
        else fail(new Error('Lossless stream startup timed out'));
      }, 2100);

      const check = () => {
        if (seq !== this.playSeq) { fail(new StalePlayback()); return; }
        if (audio.error) { fail(new Error(audio.error.message || 'FLAC decode error')); return; }
        if (audio.readyState >= 3) {
          if (!cushionStart) cushionStart = Date.now();
          const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 180;
          const targetSec = dur <= 15 ? Math.min(0.8, dur * 0.25) : 1.8;
          const ahead = bufferedAheadOf(audio, startAt);
          if (ahead >= targetSec || (audio.readyState >= 4 && ahead >= 1.2) || Date.now() - cushionStart >= 420) {
            done();
          }
        }
      };

      const poll = setInterval(check, 60);
      const onError = () => fail(new Error(audio.error?.message || 'FLAC error'));
      const onMeta = () => {
        if (startAt > 0.2) {
          try { audio.currentTime = startAt; } catch { /* ignore */ }
        }
        check();
      };
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('canplay', check);
      audio.addEventListener('canplaythrough', check);
      audio.addEventListener('progress', check);
      audio.addEventListener('error', onError);

      const cleanup = () => {
        clearTimeout(hardTimer);
        clearInterval(poll);
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('canplay', check);
        audio.removeEventListener('canplaythrough', check);
        audio.removeEventListener('progress', check);
        audio.removeEventListener('error', onError);
      };
      check();
    });
  }

  async play(url: string, mime: string | undefined, crossfade = 0, corsSafe = true, startAt = 0): Promise<void> {
    const seq = ++this.playSeq;
    this.expectPlaying = true;
    configurePlaybackAudioSession();
    // Free warmer bandwidth so 100% of connection capacity goes to active track
    this.stopWarmer();

    let playUrl = url;
    let playMime = mime;
    // CRITICAL iOS BACKGROUND CONTINUITY:
    // iOS Safari suspends AudioContext (`createMediaElementSource`) when closing
    // or backgrounding the browser, muting webDecks until Control Center is used.
    // Using native hardware `directDecks` on iOS whenever EQ/Normalize DSP is off
    // keeps `AVAudioSessionCategoryPlayback` uninterrupted across browser close & lock!
    // A bit-perfect direct deck must NOT get an AudioContext: creating one (even
    // with nothing routed through it) leaves an extra 44.1→48kHz resample stage
    // and a permanently running audio thread on iOS/Android, which is what made
    // long FLAC-only listening stutter and drain the battery. WebAudio is only
    // opened when the EQ or normalisation actually needs it.
    const wantsDsp = this.eqEnabled || this.normalize;
    const useWebAudio = corsSafe && (!isIOSDevice() || wantsDsp);
    if (!useWebAudio) this.suspendIdleCtx();

    if (corsSafe) {
      const needsWasmAac =
        Boolean(mime && /mp4|aac|m4a/i.test(mime)) &&
        !url.startsWith('data:') &&
        !canPlayMime('audio/mp4; codecs="mp4a.40.2"');
      if (needsWasmAac) {
        playUrl = await transcodeAacToWavUrl(url);
        this.trackObjectUrl(playUrl);
        playMime = 'audio/wav';
        if (seq !== this.playSeq) {
          URL.revokeObjectURL(playUrl);
          this.objectUrls = this.objectUrls.filter((u) => u !== playUrl);
          throw new StalePlayback();
        }
      }
    }

    if (useWebAudio) {
      this.ensureCtx();
      if (this.ctx!.state === 'suspended' || (this.ctx!.state as string) === 'interrupted') {
        try { await this.ctx!.resume(); } catch { /* ignore */ }
      }
      if (seq !== this.playSeq) throw new StalePlayback();
    }

    clearTimeout(this.fadeTimer);
    clearInterval(this.fadeInterval);

    const oldDeck = this.currentDeck;
    let deck: Deck;
    if (useWebAudio) {
      this.webIdx = 1 - this.webIdx;
      deck = this.webDecks[this.webIdx];
    } else {
      this.directIdx = 1 - this.directIdx;
      deck = this.directDecks[this.directIdx];
    }

    // The previous deck always survives the handover window: a full
    // crossfade blends over `crossfade` seconds, a manual skip gets a
    // click-free 60ms equal-power ramp instead of a hard cut (task 35 —
    // buttery skips). Every other deck is dropped immediately.
    const rampSec = crossfade > 0 ? crossfade : 0.06;
    for (const d of this.allDecks()) {
      if (d !== deck) {
        d.retired = true;
        d.settling = false;
        this.clearStallWatch(d);
        if (d !== oldDeck) {
          this.unloadDeck(d);
        }
      }
    }

    deck.retired = false;
    deck.settling = true;
    deck.reconnects = 0;
    deck.mime = playMime;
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
    deck.audio.preload = 'auto';
    deck.audio.src = playUrl;
    deck.audio.playbackRate = this.rate;
    (deck.audio as any).preservesPitch = this.preservesPitch;
    deck.audio.load();

    // Set up gain / volume crossfade across either WebAudio or Direct decks.
    // Everything starts at 0 and ramps over `rampSec` — 6s for a natural
    // auto-advance, 60ms for a manual skip — so no transition ever clicks.
    if (deck.kind === 'webaudio' && this.ctx && deck.gain) {
      const now = this.ctx.currentTime;
      deck.gain.gain.cancelScheduledValues(now);
      // Equal-power value curve: the new deck rises on sin while the old
      // falls on cos (below) — total power stays flat, no −3 dB mid-fade
      // dip (the linear ramp this replaces was audible on long fades).
      deck.gain.gain.setValueCurveAtTime(equalPowerCurve(true), now, rampSec);
    } else {
      deck.fadeFactor = 0;
    }

    const oldStartFade = oldDeck && oldDeck !== deck ? oldDeck.fadeFactor : 0;
    if (oldDeck && oldDeck !== deck) {
      if (oldDeck.kind === 'webaudio' && this.ctx && oldDeck.gain) {
        const now = this.ctx.currentTime;
        const startGain = oldDeck.gain.gain.value;
        oldDeck.gain.gain.cancelScheduledValues(now);
        oldDeck.gain.gain.setValueCurveAtTime(equalPowerCurve(false, 24, startGain || oldStartFade || 1), now, rampSec);
      }
      // A direct old deck is ramped down by the interval below (equal-power).
    }
    this.syncDirectVolumes();

    if (deck.kind === 'direct' || (oldDeck && oldDeck !== deck && oldDeck.kind === 'direct')) {
      const started = Date.now();
      const totalMs = rampSec * 1000;
      this.fadeInterval = setInterval(() => {
        const p = Math.min(1, (Date.now() - started) / totalMs);
        // Equal-power sin/cos envelope prevents mid-crossfade loudness dip
        if (deck.kind === 'direct' && !deck.retired) deck.fadeFactor = Math.sin(p * Math.PI * 0.5);
        if (oldDeck && oldDeck !== deck && oldDeck.kind === 'direct') oldDeck.fadeFactor = oldStartFade * Math.cos(p * Math.PI * 0.5);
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

    const isRemoteHttp = /^https?:\/\//i.test(playUrl);
    const isFlac = Boolean(playMime && /flac/i.test(playMime) && isRemoteHttp);

    try {
      if (isFlac) {
        // Build initial buffer shock-absorber (up to 850ms for ~3.2s cushion) + fast 3.4s dead-host timeout
        await this.waitForFlacCushion(deck.audio, startAt, seq);
        if (seq !== this.playSeq) throw new StalePlayback();
        if (startAt > 0.2 && Math.abs((deck.audio.currentTime || 0) - startAt) > 1) {
          try { deck.audio.currentTime = startAt; } catch { /* ignore */ }
        }
        await deck.audio.play();
      } else if (isRemoteHttp) {
        const applyStart = () => {
          if (startAt > 0.2 && !deck.retired && this.currentDeck === deck && Math.abs((deck.audio.currentTime || 0) - startAt) > 0.6) {
            try { deck.audio.currentTime = startAt; } catch { /* ignore */ }
          }
        };
        if (startAt > 0.2) {
          if (deck.audio.readyState >= 1) applyStart();
          else deck.audio.addEventListener('loadedmetadata', applyStart, { once: true });
          deck.audio.addEventListener('canplay', applyStart, { once: true });
        }
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Direct stream timed out')), 4200);
          deck.audio.play().then(
            () => { clearTimeout(timer); applyStart(); resolve(); },
            (err) => { clearTimeout(timer); reject(err); },
          );
        });
      } else {
        if (startAt > 0.2) {
          try { deck.audio.currentTime = startAt; } catch { /* ignore */ }
        }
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

    if (oldDeck && oldDeck !== deck) {
      this.fadeTimer = setTimeout(() => {
        if (oldDeck.retired) this.unloadDeck(oldDeck);
      }, rampSec * 1000 + 100);
    }
  }

  pause() {
    this.expectPlaying = false;
    const d = this.live();
    if (d) this.clearStallWatch(d);
    try { d?.audio.pause(); } catch { /* ignore */ }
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
    this.stopWarmer();
    clearTimeout(this.fadeTimer);
    clearInterval(this.fadeInterval);
    this.currentDeck = null;
    for (const d of this.allDecks()) {
      d.retired = true;
      d.settling = false;
      this.unloadDeck(d);
    }
  }
  seek(t: number) {
    try {
      const d = this.live();
      if (d) {
        this.clearStallWatch(d);
        d.audio.currentTime = t;
      }
    } catch { /* ignore */ }
  }
  getTime(): number { return this.live()?.audio.currentTime || 0; }
  getDuration(): number { const d = this.live()?.audio.duration; return d !== undefined && isFinite(d) ? d : 0; }
  setVolume(v: number, muted: boolean) { this.volume = v; this.muted = muted; this.applyVolume(); }
  setRate(r: number, preservesPitch: boolean) {
    this.rate = r; this.preservesPitch = preservesPitch;
    this.allDecks().forEach((d) => { d.audio.playbackRate = r; (d.audio as any).preservesPitch = preservesPitch; });
  }
  setEq(enabled: boolean, bands: number[], preamp: number) { this.eqEnabled = enabled; this.eqBands = bands; this.eqPreamp = preamp; this.applyEq(); }
  setNormalize(on: boolean, mode: 'track' | 'album' = 'track') {
    const modeChanged = mode !== this.loudnessMode;
    this.loudnessMode = mode;
    const wasOn = this.normalize;
    this.normalize = on;
    if (on && (!wasOn || modeChanged)) {
      // A new mode starts from a safe point: never above unity.
      this.loudnessGainDb = Math.min(this.loudnessGainDb, 0);
      this.loudnessAlbumKey = null;
    }
    this.applyNormalize();
  }
  isPlaying(): boolean { const a = this.live()?.audio; return !!a && !a.paused && !a.ended; }
  /**
   * Real-time RMS signal level in dBFS for the active WebAudio deck, or `null`
   * when bit-perfect direct `<audio>` is active (since it bypasses AnalyserNode).
   */
  getSignalDb(): number | null {
    const d = this.live();
    if (!d || d.kind !== 'webaudio' || !this.analyser || d.audio.paused) return null;
    try {
      const len = this.analyser.fftSize || 512;
      if (!this.rmsScratch || this.rmsScratch.length !== len) {
        this.rmsScratch = new Float32Array(new ArrayBuffer(len * 4));
      }
      this.analyser.getFloatTimeDomainData(this.rmsScratch);
      let sum = 0;
      for (let i = 0; i < len; i++) {
        const v = this.rmsScratch[i];
        sum += v * v;
      }
      const rms = Math.sqrt(sum / len);
      return rms <= 1e-6 ? -100 : 20 * Math.log10(rms);
    } catch {
      return null;
    }
  }
  destroy() { this.stop(); this.objectUrls.forEach((u) => URL.revokeObjectURL(u)); this.ctx?.close(); }
}
