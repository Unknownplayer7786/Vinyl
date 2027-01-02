import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { Track, PlayerSnapshot, RepeatMode } from '../lib/types';
import { AudioEngine } from './audio';
import { YouTubeEngine, StalePlayback } from './youtube';
import { ListenTracker } from './listen';
import { library } from '../state/library';
import { publishLiveActivity } from '../lib/liveActivity';
import { syncDocumentTitle } from '../lib/title';
import { toast } from '../state/toast';
import { resolveDirectAudio, relatedTracks, directStreamsEnabled, search, invalidateStreamUrl } from '../lib/api';
import { resolveAudiusStreamUrl, resolveJamendoStreamUrl } from '../lib/openmusic';
import { resolveMediaServerStream } from '../lib/mediaserver';
import { fileUrl, getFile, putFile } from '../lib/storage';
import { fetchSponsorSegments, segmentAt, type SbSegment } from '../lib/sponsorblock';
import { clamp } from '../lib/format';
import { loadJSON, saveJSON } from '../lib/storage';
import { buildTasteProfile, scoreTrackForTaste } from '../lib/taste';
import { smartShufflePicks, SMART_SHUFFLE_MIN_TRACKS } from '../lib/smartShuffle';
import { networkMonitor, type NetworkTier } from '../lib/network';
import { computeEffectiveEq } from '../lib/autoeq';
import { dispatchNowPlaying, dispatchScrobble } from '../lib/scrobble';
import { moodContinuation } from '../lib/continueQueue';

/** Who asked for this track: a person, or the queue rolling on by itself. */
type Origin = 'user' | 'auto';

interface ResolvedEntry {
  url: string;
  mime: string;
  engine: 'audio' | 'youtube';
  codec: string;
  corsSafe: boolean;
  tier: 'local' | 'lossless' | 'saavn' | 'piped' | 'youtube';
}

const norm = (s: string) => s.toLowerCase().replace(/[([{].*?[)\]}]/g, ' ').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

class PlayerController {
  private audio = new AudioEngine();
  private yt = new YouTubeEngine();
  private listeners = new Set<() => void>();
  private pollTimer: any = null;
  private playToken = 0;
  /** Clears a spinner that no engine event ever resolved (dead CDN, Safari
   *  audio element that never fires `playing`). Without this the ring in the
   *  play button could rotate forever on a paused/dead track. */
  private loadingWatchdog: any = null;
  /** Who asked for the track that is currently loaded — an engine error
   *  arriving later must be attributed to the same origin, or a user's own
   *  pick would be silently skipped. */
  private playOrigin: Origin = 'user';
  /** Tracks whether the user still wants playback — prevents an in-flight
   *  resolve or buffering deck from unpausing after Pause was pressed. */
  private wantPlaying = false;
  private autoSkipTimer: any = null;
  private sbSegments: SbSegment[] = [];
  private sbLastSkip = 0;
  private sbKey = '';
  private errorCount = 0;
  // A seek is optimistic: the engine (YouTube especially) keeps reporting the
  // old position until it completes. Without this guard the 250ms poll would
  // snap the progress bar back and make `prev()` misread where we are.
  private seekGuard: { target: number; until: number } | null = null;
  private crossfadeTimer: any = null;
  private shuffleSeed: number[] = [];
  private state: PlayerSnapshot;
  private resolvedCache = new Map<string, ResolvedEntry>();
  private inflightResolve = new Map<string, Promise<Awaited<ReturnType<typeof resolveDirectAudio>>>>();
  private sourceConfigKey = '';
  private lastNetTier: NetworkTier = networkMonitor.getSnapshot().tier;
  private prewarmedNextId = '';

  // ---- listening session (taste + scrobbling) ----
  private listen = new ListenTracker();
  private sessionTrack: Track | null = null;
  private sessionDuration = 0;
  private lastFlushSeconds = 0;
  private lastScrobbledAt = 0;
  /** One alternative-upload attempt per track, so a retry can never loop. */
  private altTried = new Set<string>();
  private altIds = new Map<string, string>();

  constructor() {
    const settings = library.getSnapshot().settings;
    const savedQueue = loadJSON<{ ids: string[]; index: number }>('queue', { ids: [], index: 0 });
    const queue = library.getTracks(savedQueue.ids);
    const index = clamp(savedQueue.index, 0, Math.max(0, queue.length - 1));
    this.state = {
      queue,
      index,
      current: queue[index] || null,
      playing: false,
      loading: false,
      time: 0,
      duration: queue[index]?.duration || 0,
      volume: settings.volume,
      muted: false,
      shuffle: loadJSON('shuffle', false),
      repeat: loadJSON<RepeatMode>('repeat', 'off'),
      engine: 'none',
      error: null,
      sleepRemaining: 0,
      sleepEndOfTrack: false,
      crossfading: false,
      codec: '',
    };
    this.audio.on((e) => this.handleEngineEvent(e, 'audio'));
    this.yt.on((e) => this.handleEngineEvent(e, 'youtube'));
    library.subscribe(() => this.applySettings());
    networkMonitor.subscribe(() => this.onNetworkChange());
    this.applySettings();
    this.setupMediaSession();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.recover());
      window.addEventListener('pagehide', () => this.flushListen(true));
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        // A backgrounded tab is throttled; settle the books on the way out and
        // re-read the engine on the way back in.
        if (document.hidden) this.flushListen(false);
        else this.poll();
      });
    }
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = (): PlayerSnapshot => this.state;

  /**
   * What the current track is *actually* playing through — the Stream info
   * sheet reads this instead of guessing from the badge string. Null before
   * the first resolve of the loaded track.
   */
  getSourceInfo(): {
    tier: 'local' | 'lossless' | 'saavn' | 'piped' | 'youtube';
    engine: 'audio' | 'youtube';
    host: string;
    mime: string;
    corsSafe: boolean;
    codec: string;
  } | null {
    const t = this.state.current;
    if (!t) return null;
    const r = this.resolvedCache.get(t.id);
    if (!r) return null;
    let host = '';
    if (r.url) {
      if (r.url.startsWith('blob:')) host = 'blob: local buffer';
      else {
        try { host = new URL(r.url, window.location.href).origin; } catch { host = ''; }
      }
    }
    return { tier: r.tier, engine: r.engine, host, mime: r.mime, corsSafe: r.corsSafe, codec: r.codec };
  }
  private set(patch: Partial<PlayerSnapshot>) {
    // No-change guard: the 250ms poll calls set({time, duration, bufferedAhead})
    // even while paused, with identical values. Without this guard every tick
    // minted a fresh snapshot and re-rendered the whole app — App, the routed
    // page and every subscribed row — four times a second, forever.
    let changed = false;
    for (const k in patch) {
      if (!Object.is((patch as any)[k], (this.state as any)[k])) { changed = true; break; }
    }
    if (!changed) return;
    const wasLoading = this.state.loading;
    this.state = { ...this.state, ...patch };
    if ('loading' in patch && Boolean(patch.loading) !== wasLoading) this.trackLoading(patch);
    this.listeners.forEach((fn) => fn());
  }

  private onNetworkChange() {
    const nextTier = networkMonitor.getSnapshot().tier;
    if (nextTier === this.lastNetTier) return;
    const prevTier = this.lastNetTier;
    this.lastNetTier = nextTier;
    const s = library.getSnapshot().settings;
    if (!s.adaptiveQuality) return;
    // When connectivity improves back to 'fast', evict temporary JioSaavn fallback
    // entries so upcoming plays automatically regain Lossless FLAC!
    if (nextTier === 'fast' && prevTier !== 'fast') {
      for (const [id, entry] of this.resolvedCache.entries()) {
        if (entry.tier === 'saavn') this.resolvedCache.delete(id);
      }
      this.prewarmedNextId = '';
    } else if (nextTier !== 'fast' && prevTier === 'fast') {
      for (const [id, entry] of this.resolvedCache.entries()) {
        if (entry.tier === 'lossless') this.resolvedCache.delete(id);
      }
      this.prewarmedNextId = '';
    }
  }

  private applySettings() {
    const s = library.getSnapshot().settings;
    const cfgKey = `${s.preferLossless}|${s.adaptiveQuality}|${s.losslessQuality}|${s.lowDataMode}|${(s.losslessInstances || []).join(',')}|${(s.saavnInstances || []).join(',')}|${s.pipedInstances.join(',')}|${s.customProxy}|${s.mediaServer?.url || ''}|${s.mediaServer?.enabled || false}`;
    if (this.sourceConfigKey && this.sourceConfigKey !== cfgKey) {
      this.resolvedCache.clear();
      this.prewarmedNextId = '';
    }
    this.sourceConfigKey = cfgKey;
    this.audio.setVolume(this.state.volume, this.state.muted);
    this.yt.setVolume(this.state.volume, this.state.muted);
    const effEq = computeEffectiveEq(s.eq, s.autoEqProfile, s.autoEqCustom);
    this.audio.setEq(effEq.enabled, effEq.bands, effEq.preamp);
    this.audio.setNormalize(s.normalize, s.loudnessMode);
    this.audio.setRate(s.tempo * s.pitch, s.preservesPitch);
    this.yt.setRate(s.tempo);
    // SponsorBlock applies strictly when playing YouTube's video/audio timeline
    // (`engine === 'youtube'` or `tier === 'piped'`), never on studio FLAC / JioSaavn masters
    // whose duration omits music-video skits.
    const cur = this.state.current;
    const resolvedTier = cur ? this.resolvedCache.get(cur.id)?.tier : undefined;
    const isYtTimeline = this.state.engine === 'youtube' || resolvedTier === 'piped' || resolvedTier === 'youtube';
    const key = s.sponsorblockEnabled && cur?.videoId && isYtTimeline
      ? `${cur.videoId}|${s.sponsorblockApiUrl}|${s.sponsorblockCategories.join(',')}`
      : '';
    if (key === this.sbKey) return;
    this.sbKey = key;
    if (!key) {
      this.sbSegments = [];
      this.set({ sbSegments: [] });
      return;
    }
    const videoId = cur!.videoId!;
    fetchSponsorSegments(videoId, s.sponsorblockApiUrl, s.sponsorblockCategories, cur!.duration || 0).then((segs) => {
      if (this.sbKey === key) {
        this.sbSegments = segs;
        this.set({ sbSegments: segs });
      }
    });
  }

  private setupMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    // Browsers support different action sets; an unsupported name throws, and
    // one throw used to abort the whole handler registration.
    const bind = (action: MediaSessionAction, fn: (d: MediaSessionActionDetails) => void) => {
      try { ms.setActionHandler(action, fn as any); } catch { /* unsupported here */ }
    };
    bind('play', () => this.resume());
    bind('pause', () => this.pause());
    bind('previoustrack', () => this.prev());
    bind('nexttrack', () => this.next());
    bind('seekto', (d) => { if (d.seekTime != null) this.seek(d.seekTime); });
    bind('seekbackward', (d) => this.seek(this.state.time - (d.seekOffset || 10)));
    bind('seekforward', (d) => this.seek(this.state.time + (d.seekOffset || 10)));
    bind('stop', () => this.pause());
    try {
      (ms as any).setActionHandler('enterpictureinpicture', () => {
        if (library.getSnapshot().settings.autoMiniPlayer) {
          window.dispatchEvent(new CustomEvent('vinyl:auto-pip'));
        }
      });
    } catch { /* unsupported here */ }
  }

  /**
   * Media Session / lock-screen publishing.
   *
   * This used to run from every poll tick — four times a second, for the whole
   * session — and allocated a fresh `MediaMetadata` each time. On a PC left
   * playing for hours that is hundreds of thousands of objects handed to the OS
   * media bridge plus a `setPositionState` per tick: steady main-thread churn
   * that shows up as the UI going sluggish and eventually unresponsive.
   *
   * Now the expensive part (metadata, artwork map, live-activity payload) is
   * rebuilt only when the track, its artwork or the play/pause state actually
   * changes; the cheap position update is throttled to twice a second.
   */
  private updateMediaSession(force = false) {
    // The tab/taskbar title is a browser platform surface of its own. Sync it
    // BEFORE the MediaSession guard so it also works where mediaSession is
    // missing, and so a queue that empties through this path resets the title.
    // syncDocumentTitle only writes on change, so the 2 Hz keepalive costs a
    // string compare.
    syncDocumentTitle(this.state.current);
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !this.state.current) return;
    const t = this.state.current;
    try {
      if ((navigator as any).audioSession && (navigator as any).audioSession.type !== 'playback') {
        (navigator as any).audioSession.type = 'playback';
      }
      const basePath = typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}`
        : './';
      const inferMime = (src: string): string | undefined => {
        if (/\.webp(\?|$)/i.test(src)) return 'image/webp';
        if (/\.jpe?g(\?|$)/i.test(src)) return 'image/jpeg';
        if (/\.png(\?|$)/i.test(src)) return 'image/png';
        return undefined;
      };
      // Dynamic Island / Lock Screen / Android media pill artwork. Real track art
      // is advertised at every size the OS may ask for, and the guaranteed-local
      // PWA icons are ALWAYS appended so a blocked or 403ing CDN can never leave
      // the lock screen with a blank tile.
      const localArtwork: MediaImage[] = [
        { src: `${basePath}apple-touch-icon.png`, sizes: '180x180', type: 'image/png' },
        { src: `${basePath}icon-192.png`, sizes: '192x192', type: 'image/png' },
        { src: `${basePath}icon-512.png`, sizes: '512x512', type: 'image/png' },
      ];
      let artwork: MediaImage[];
      if (t.thumbnail && !t.thumbnail.endsWith('.svg')) {
        const mime = inferMime(t.thumbnail);
        artwork = ['96x96', '192x192', '256x256', '384x384', '512x512'].map((sizes) =>
          mime ? { src: t.thumbnail!, sizes, type: mime } : { src: t.thumbnail!, sizes },
        );
        artwork.push(...localArtwork);
      } else {
        artwork = localArtwork;
      }
      const playState = this.state.playing ? 'playing' : 'paused';
      const metaKey = `${t.id}|${t.thumbnail || ''}|${t.title}|${t.artist}|${t.album || ''}|${playState}`;
      if (force || metaKey !== this.lastMetaKey) {
        const canReuse =
          this.lastMetaKey.split('|').slice(0, 5).join('|') === metaKey.split('|').slice(0, 5).join('|') &&
          navigator.mediaSession.metadata;
        if (!canReuse) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: t.title,
            artist: t.artist,
            album: t.album || 'Vinyl',
            artwork,
          });
        }
        navigator.mediaSession.playbackState = playState;
        this.lastMetaKey = metaKey;
      }
      // The island / lock-screen surface reads the *system* media session, so
      // the app flag follows it exactly — that is what the tests assert.
      if (force || metaKey !== this.lastLiveKey) {
        this.lastLiveKey = metaKey;
      publishLiveActivity({
        title: t.title,
        artist: t.artist,
        album: t.album,
        artwork: t.thumbnail && !t.thumbnail.endsWith('.svg') ? t.thumbnail : undefined,
        duration: this.state.duration || t.duration || 0,
        position: this.state.time,
        playing: this.state.playing && !this.state.loading,
        canNext: true,
        canPrev: true,
      });
      }
      const dur = this.state.duration || t.duration || 0;
      const now = Date.now();
      if (dur > 0 && (force || now - this.lastPositionAt >= 500) && typeof navigator.mediaSession.setPositionState === 'function') {
        this.lastPositionAt = now;
        const s = library.getSnapshot().settings;
        const rate = Math.max(0.25, Math.min(4, (s.tempo || 1) * (s.pitch || 1)));
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: rate,
          position: clamp(this.state.time, 0, dur),
        });
      }
    } catch { /* ignore */ }
  }

  private async resolve(track: Track, videoId?: string, opts?: { skipLossless?: boolean; skipSaavn?: boolean }): Promise<ResolvedEntry> {
    if (!opts?.skipLossless && !opts?.skipSaavn) {
      const cached = this.resolvedCache.get(track.id);
      if (cached) return cached;
    }
    const settings = library.getSnapshot().settings;
    if (track.source === 'local') {
      let url = track.url || '';
      if (url.startsWith('idb:')) {
        const u = await fileUrl(url.slice(4));
        if (!u) throw new Error('Local file missing');
        url = u;
      }
      const r: ResolvedEntry = { url, mime: track.mime || 'audio/mpeg', engine: 'audio', codec: track.mime || 'local', corsSafe: true, tier: 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    // Offline cache first for any remote track
    const offline = await getFile(`audio:${track.id}`);
    if (offline) {
      const url = URL.createObjectURL(offline);
      const r: ResolvedEntry = { url, mime: offline.type || 'audio/mp4', engine: 'audio', codec: 'offline cache', corsSafe: true, tier: 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (track.source === 'audius') {
      const url = await resolveAudiusStreamUrl(track);
      if (!url) throw new Error('Audius stream unavailable');
      const r: ResolvedEntry = { url, mime: 'audio/mpeg', engine: 'audio', codec: 'Audius · 320kbps', corsSafe: true, tier: 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (track.source === 'jamendo') {
      const url = await resolveJamendoStreamUrl(track, settings.jamendoClientId, settings.lowDataMode);
      if (!url) throw new Error('Jamendo stream unavailable');
      const proxy = settings.customProxy.trim();
      const finalUrl = proxy && proxy.includes('{url}') ? proxy.replace('{url}', encodeURIComponent(url)) : url;
      const r: ResolvedEntry = {
        url: finalUrl,
        mime: 'audio/mpeg',
        engine: 'audio',
        codec: settings.lowDataMode ? 'Jamendo · 96kbps' : 'Jamendo · MP3',
        corsSafe: Boolean(proxy && proxy.includes('{url}')),
        tier: 'local',
      };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (track.source === 'subsonic' || track.source === 'jellyfin') {
      const srv = await resolveMediaServerStream(track, settings.mediaServer, settings.lowDataMode);
      if (!srv.url) throw new Error('Media server stream unavailable');
      const r: ResolvedEntry = { url: srv.url, mime: srv.mime, engine: 'audio', codec: srv.codec, corsSafe: srv.corsSafe || Boolean(settings.customProxy.trim()), tier: 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    // Direct-URL shortcut — but NOT when the user prefers lossless and this
    // URL isn't already lossless: Saavn-sourced tracks carry their CDN MP4 in
    // `track.url`, and taking the shortcut unconditionally meant "Lossless
    // FLAC on" never even raced the FLAC tier for those tracks (they played
    // as tier 'local' MP4 while the resolver had a proven FLAC winner ready).
    // Falling through costs one tier race (usually prewarmed to ~0ms); the
    // Saavn tier re-resolves the same recording when FLAC truly misses.
    const directIsLossless = /flac|alac|x-flac/i.test(track.mime || '');
    const wantLosslessFirst = Boolean(
      !opts?.skipLossless && settings.preferLossless && !settings.lowDataMode && directStreamsEnabled(),
    );
    if (track.url && !track.url.startsWith('idb:') && (directIsLossless || !wantLosslessFirst)) {
      const r: ResolvedEntry = { url: track.url, mime: track.mime || 'audio/mp4', engine: 'audio', codec: track.sourceLabel || track.mime || 'direct', corsSafe: true, tier: 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (directStreamsEnabled()) {
      // Every resolution (selection AND prefetch) goes through one in-flight
      // map. Prefetching track N+1 used to fire a second, independent HQ resolve
      // while the current song was still streaming, doubling the bytes pulled
      // from the lossless mirrors — the "FLAC mode lags" symptom on slow links.
      const inKey = `${track.id}|${videoId || ''}`;
      let pending = this.inflightResolve.get(inKey);
      if (!pending) {
        pending = resolveDirectAudio(track, videoId, opts).finally(() => {
          this.inflightResolve.delete(inKey);
        });
        this.inflightResolve.set(inKey, pending);
      }
      const stream = await pending;
      if (stream) {
        const codec = stream.label || `${stream.source} ${stream.bitrate ? Math.round(stream.bitrate / 1000) + 'kbps' : ''}`.trim();
        const r: ResolvedEntry = {
          url: stream.url,
          mime: stream.mime,
          engine: 'audio',
          codec,
          corsSafe: stream.corsSafe !== false,
          tier: stream.tier || 'piped',
        };
        this.resolvedCache.set(track.id, r);
        return r;
      }
    }
    const r: ResolvedEntry = { url: '', mime: '', engine: 'youtube', codec: 'YT Music · YouTube', corsSafe: true, tier: 'youtube' };
    this.resolvedCache.set(track.id, r);
    return r;
  }

  /**
   * Escalate cleanly down the remaining direct-audio tiers before falling back
   * to YT Music / YouTube:
   *   Default (FLAC) -> 1st (JioSaavn) -> 2nd (Piped/Invidious) -> 3rd (YT Music)
   */
  private async escalateDirectFallback(
    failedTier: ResolvedEntry['tier'] | undefined,
    track: Track,
    altId: string | undefined,
    token: number,
    startAt = 0,
  ): Promise<boolean> {
    const steps: { skipLossless: boolean; skipSaavn?: boolean; skipPiped?: boolean }[] = [];
    if (failedTier === 'lossless') {
      steps.push({ skipLossless: true });
      steps.push({ skipLossless: true, skipSaavn: true });
    } else if (failedTier === 'saavn') {
      steps.push({ skipLossless: true, skipSaavn: true });
    } else if (failedTier === 'piped') {
      // One fresh Piped/Invidious resolve (URLs expire), then the embed.
      steps.push({ skipLossless: true, skipSaavn: true });
    }
    for (const step of steps) {
      try {
        const rNext = await this.resolve(track, altId, step);
        if (token !== this.playToken) return true;
        if (!this.wantPlaying) return true;
        if (rNext.engine !== 'audio') break;
        this.yt.stop();
        this.set({ engine: 'audio', codec: rNext.codec, loading: true, playing: true, error: null });
        await this.audio.play(rNext.url, rNext.mime, 0, rNext.corsSafe, startAt);
        if (token !== this.playToken) return true;
        if (!this.wantPlaying) { this.audio.pause(); this.set({ loading: false, playing: false }); return true; }
        this.errorCount = 0;
        if (startAt > 0.2) {
          this.seekGuard = { target: startAt, until: Date.now() + 2000 };
          this.listen.rebase(Date.now(), startAt);
        } else {
          this.listen.start(Date.now(), 0);
        }
        this.set({ loading: false, playing: true, error: null, time: startAt > 0.2 ? startAt : this.state.time });
        this.startPolling();
        this.updateMediaSession(true);
        this.prefetchNext();
        if (startAt <= 0.2) this.scrobbleNowPlaying(track);
        this.applySettings();
        return true;
      } catch (err: any) {
        if (token !== this.playToken || err instanceof StalePlayback) return true;
        const latest = this.resolvedCache.get(track.id);
        if (latest?.tier === 'piped') break;
      }
    }
    return false;
  }

  async playTracks(tracks: Track[], startIndex = 0) {
    if (!tracks.length) return;
    this.flushListen(true);
    library.addTracks(tracks);
    const index = clamp(startIndex, 0, tracks.length - 1);
    this.errorCount = 0;
    this.set({ queue: tracks, index, current: tracks[index], error: null });
    this.queueInsertCursor = null;
    this.saveQueue();
    // Smart Shuffle (Spotify's playlist algorithm): with shuffle ON, one
    // taste pick per three playlist tracks rides along (playlists >15) —
    // appended BEHIND, so the queue protocol is untouched and the shuffle
    // order scatters them through the session.
    if (this.state.shuffle && tracks.length >= SMART_SHUFFLE_MIN_TRACKS) this.smartShuffleAugment(tracks);
    // A specific single song keeps going with its own kind (user directive):
    // similar tracks are appended BEHIND it — never in front, never instead of
    // the choice — so the queue already holds what follows before it plays.
    if (tracks.length === 1) this.ensureMoodTail([tracks[index]], 8);
    this.prewarmQueueEntry(this.state.queue[index + 1]?.id);
    await this.playCurrent(0, 'user');
  }

  async playTrack(track: Track) {
    const existing = this.state.queue.findIndex((t) => t.id === track.id);
    if (existing >= 0) {
      this.flushListen(true);
      this.errorCount = 0;
      this.set({ index: existing, current: track });
      this.saveQueue();
      await this.playCurrent(0, 'user');
      return;
    }
    await this.playTracks([track], 0);
  }

  /**
   * Start the current track.
   *
   * Every await is followed by a token check: clicking a second song while the
   * first is still resolving used to let the older run finish last and start a
   * song the user had already navigated away from.
   */
  private async playCurrent(crossfade: number, origin: Origin = 'auto', isRetry = false): Promise<void> {
    const token = ++this.playToken;
    this.playOrigin = origin;
    this.wantPlaying = true;
    clearTimeout(this.autoSkipTimer);
    this.autoSkipTimer = null;
    this.seekGuard = null;
    if (!isRetry) this.flushListen(true);

    const track = this.state.current;
    if (!track) return;
    // A new song starts a fresh add-run: prioritised adds target index+1 again.
    this.queueInsertCursor = null;
    // Loudness album continuity (LastWave parity): same album keeps the gain,
    // a new album or 'track' mode re-clamps to unity.
    this.audio.setLoudnessTrack(track.album ? `${track.album}|${track.artist}` : `${track.id}`);
    // A brand-new (user-initiated) song must not inherit the previous engine's
    // timeupdate/ended events. Crossfades keep the old deck alive on purpose.
    if (crossfade <= 0) {
      try { this.audio.stop(); } catch { /* ignore */ }
      try { this.yt.stop(); } catch { /* ignore */ }
      this.stopPolling();
    }
    this.set({ loading: true, playing: true, error: null, time: 0, duration: track.duration || 0, crossfading: crossfade > 0 });
    this.sessionTrack = track;
    this.sessionDuration = track.duration || 0;
    this.lastFlushSeconds = 0;
    this.sbSegments = [];
    this.sbKey = '';
    const altId = this.altIds.get(track.id);
    const effective = altId ? { ...track, videoId: altId } : track;

    let resolved: ResolvedEntry | null = null;
    try {
      const prevEngine = this.state.engine;
      const r = await this.resolve(track, altId);
      resolved = r;
      if (token !== this.playToken) return;
      if (!this.wantPlaying) { this.set({ loading: false, playing: false, crossfading: false }); return; }
      const effectiveCf = prevEngine === r.engine ? crossfade : 0;
      let confirmed = true;
      if (r.engine === 'audio') {
        this.yt.stop();
        this.set({ engine: 'audio', codec: r.codec, crossfading: effectiveCf > 0 });
        await this.audio.play(r.url, r.mime, effectiveCf, r.corsSafe);
      } else {
        this.audio.stop();
        this.set({ engine: 'youtube', codec: altId ? 'YouTube · alt upload' : r.codec, crossfading: effectiveCf > 0 });
        confirmed = await this.yt.play(effective, effectiveCf);
      }
      if (token !== this.playToken) return;
      if (!this.wantPlaying) {
        this.audio.pause();
        this.yt.pause();
        this.set({ loading: false, playing: false, crossfading: false });
        return;
      }
      this.errorCount = 0;
      if (r.engine === 'youtube' && !confirmed && !this.yt.hasDeck()) {
        // No deck at all (the embed could not be created: offline, blocked,
        // no iframe API). Never show a silent "playing" song — report it so
        // Retry appears. An already-armed deck that is still buffering keeps
        // its spinner on a live Pause button, as before.
        throw new Error('YouTube player could not start this track');
      }
      // "playing" is the intent the user asked for; "loading" stays on until the
      // engine confirms sound, so a slow CDN shows a spinner on a live Pause
      // button rather than a player that looks dead.
      this.set({ loading: !confirmed, playing: true });
      this.listen.start(Date.now(), 0);
      this.startPolling();
      this.updateMediaSession();
      this.prefetchNext();
      this.scrobbleNowPlaying(track);
      this.applySettings();
      if (effectiveCf > 0) {
        clearTimeout(this.crossfadeTimer);
        this.crossfadeTimer = setTimeout(() => { if (token === this.playToken) this.set({ crossfading: false }); }, effectiveCf * 1000);
      }
    } catch (e: any) {
      if (token !== this.playToken || e instanceof StalePlayback) return;
      if (!this.wantPlaying) {
        this.set({ loading: false, playing: false, crossfading: false });
        return;
      }
      this.set({ loading: true, playing: true, crossfading: false });

      // Rescue open/self-hosted streams if a reverse proxy omitted CORS headers on audio bytes
      if (
        resolved?.engine === 'audio' &&
        resolved.corsSafe &&
        track.source !== 'youtube' &&
        track.source !== 'local'
      ) {
        try {
          this.resolvedCache.set(track.id, { ...resolved, corsSafe: false });
          this.set({ engine: 'audio', codec: resolved.codec, loading: true, playing: true, error: null });
          await this.audio.play(resolved.url, resolved.mime, 0, false);
          if (token !== this.playToken) return;
          if (!this.wantPlaying) { this.audio.pause(); this.set({ loading: false, playing: false }); return; }
          this.errorCount = 0;
          this.set({ loading: false, playing: true, error: null });
          this.listen.start(Date.now(), 0);
          this.startPolling();
          this.updateMediaSession();
          this.scrobbleNowPlaying(track);
          this.applySettings();
          return;
        } catch { /* fall through to error handler */ }
      }

      // Escalate cleanly down remaining direct tiers: FLAC -> 1st: JioSaavn -> 2nd: Piped/Invidious
      if (track.source === 'youtube' && (resolved?.tier === 'lossless' || resolved?.tier === 'saavn')) {
        const recovered = await this.escalateDirectFallback(resolved.tier, track, altId, token);
        if (recovered) return;
      }

      // 3rd fallback: YT Music / YouTube on the exact same song
      if (track.source === 'youtube' && this.state.engine === 'audio') {
        try {
          this.audio.stop();
          this.resolvedCache.set(track.id, { url: '', mime: '', engine: 'youtube', codec: 'YT Music · YouTube', corsSafe: true, tier: 'youtube' });
          this.set({ engine: 'youtube', codec: altId ? 'YT Music · alt' : 'YT Music · YouTube' });
          const ok = await this.yt.play(effective, 0);
          if (token !== this.playToken) return;
          if (!this.wantPlaying) { this.yt.pause(); this.set({ loading: false, playing: false }); return; }
          this.errorCount = 0;
          this.set({ playing: true, loading: !ok, error: null });
          this.listen.start(Date.now(), 0);
          this.startPolling();
          this.updateMediaSession();
          this.prefetchNext();
          this.scrobbleNowPlaying(track);
          this.applySettings();
          return;
        } catch (e2: any) {
          if (token !== this.playToken || e2 instanceof StalePlayback) return;
        }
      }
      await this.handleFailure(track, token, origin, e?.message || 'Playback failed');
    }
  }

  /**
   * A track that will not play must never be replaced by a *different song*.
   * We look for another upload of the same recording, and if there is none we
   * stop on the chosen track with a clear error. Only a queue that is rolling
   * on its own may move past a failure.
   */
  private async handleFailure(track: Track, token: number, origin: Origin, message: string) {
    if (token !== this.playToken) return;
    if (track.source === 'youtube' && !this.altTried.has(track.id)) {
      this.altTried.add(track.id);
      const alt = await this.findAlternative(track);
      console.warn('[vinyl-fail]', message, 'alt=', alt || 'none', 'videoId=', track.videoId || 'MISSING');
      if (token !== this.playToken) return;
      if (alt) {
        this.altIds.set(track.id, alt);
        this.resolvedCache.delete(track.id);
        // alt-upload retry stays silent too: the codec badge reflects the switch
        await this.playCurrent(0, origin, true);
        return;
      }
    }
    if (token !== this.playToken) return;
    this.audio.stop();
    this.yt.stop();
    this.set({ engine: 'none', loading: false, playing: false, error: message });
    this.stopPolling();
    toast(`Couldn't play “${track.title}”`, 'error', {
      label: 'Retry',
      onClick: () => {
        this.altTried.delete(track.id);
        this.altIds.delete(track.id);
        this.resolvedCache.delete(track.id);
        this.playCurrent(0, 'user');
      },
    });
    if (origin === 'auto') {
      this.errorCount++;
      if (this.errorCount < 3) {
        clearTimeout(this.autoSkipTimer);
        this.autoSkipTimer = setTimeout(() => {
          this.autoSkipTimer = null;
          if (token === this.playToken) this.next(true);
        }, 1200);
      }
    }
  }

  /** Another upload of the *same* recording — never a different song. */
  private async findAlternative(track: Track): Promise<string | null> {
    if (!track.videoId) return null;
    const wantTitle = norm(track.title);
    const wantArtist = norm(track.artist);
    const titleWords = new Set(wantTitle.split(' ').filter((w) => w.length > 1));
    if (!titleWords.size) return null;
    try {
      const results = await search(`${track.artist} ${track.title}`.trim(), 'songs');
      let best: { id: string; score: number } | null = null;
      for (const r of results) {
        const c = r.track;
        if (!c?.videoId || c.videoId === track.videoId) continue;
        const gotTitle = norm(c.title);
        const words = new Set(gotTitle.split(' ').filter((w) => w.length > 1));
        let hit = 0;
        for (const w of titleWords) if (words.has(w)) hit++;
        let score = hit / titleWords.size;
        const gotArtist = norm(c.artist);
        if (wantArtist && (gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist))) score += 0.25;
        else score -= 0.3;
        if (track.duration && c.duration) {
          const off = Math.abs(c.duration - track.duration) / track.duration;
          if (off > 0.25) score -= 0.4;
        }
        if (/\b(live|cover|karaoke|instrumental|remix|slowed|sped up|reaction)\b/.test(gotTitle) && !/\b(live|cover|karaoke|instrumental|remix|slowed|sped up|reaction)\b/.test(wantTitle)) score -= 0.5;
        if (score >= 0.75 && (!best || score > best.score)) best = { id: c.videoId, score };
      }
      return best?.id || null;
    } catch { return null; }
  }

  private handleEngineEvent(e: any, source: 'audio' | 'youtube') {
    if (source !== this.state.engine) return;
    if (e.type === 'ended') this.onEnded();
    else if (e.type === 'playing') {
      if (!this.wantPlaying) {
        this.audio.pause();
        this.yt.pause();
        this.set({ playing: false, loading: false });
        return;
      }
      this.set({ playing: true, loading: false });
      if (!this.listen.active) this.beginSession();
      else this.listen.resume(Date.now(), this.engineTime());
    }
    else if (e.type === 'paused') { this.listen.pause(Date.now(), this.engineTime()); this.flushListen(false); this.set({ playing: false }); }
    else if (e.type === 'buffering') this.set({ loading: true });
    else if (e.type === 'stalled-stream') {
      const token = this.playToken;
      const track = this.state.current;
      if (!track || this.state.engine !== 'audio') return;
      const cached = this.resolvedCache.get(track.id);
      const resumeAt = Math.max(0, Number(e.time) || this.engineTime());
      // Recovery follows the ACTIVE resolved tier for any public-source track
      // (audit F-06): Piped/Invidious/Audius/Jamendo stalls enter the same
      // bounded path; private media-server tracks never silently switch.
      const recoverableTier = cached && (cached.tier === 'lossless' || cached.tier === 'saavn' || cached.tier === 'piped');
      const privateSource = track.source === 'subsonic' || track.source === 'jellyfin' || track.source === 'local';
      if (recoverableTier && !privateSource) {
        // The URL that just died must never be handed back by the sourcing
        // cache. Dropping it here means the recovery re-resolves a *fresh* URL
        // from the same tier; if the provider keeps failing, the next attempt
        // fails fast and the escalation below actually runs (before this, a
        // cached dead URL came straight back and the song looped on it).
        invalidateStreamUrl(cached.url);
        this.resolvedCache.delete(track.id);
        if (cached.tier === 'lossless') {
          networkMonitor.noteFlacStall();
          // Adaptive OFF: a stall is re-buffered on the same FLAC stream instead
          // of being demoted. Only a genuinely dead source escalates.
          const strict = library.getSnapshot().settings.preferLossless
            && !library.getSnapshot().settings.lowDataMode
            && !library.getSnapshot().settings.adaptiveQuality;
          if (strict) {
            try {
              this.audio.resume();
              this.set({ loading: true });
              return;
            } catch { /* fall through to normal recovery */ }
          }
        }
        const altId = this.altIds.get(track.id);
        void (async () => {
          const recovered = await this.escalateDirectFallback(cached.tier, track, altId, token, resumeAt);
          if (recovered) return; // source switches are silent — the codec badge already shows what is playing
          if (token !== this.playToken || !this.wantPlaying) {
            if (token === this.playToken && !this.wantPlaying) this.set({ playing: false, loading: false });
            return;
          }
          this.audio.stop();
          this.resolvedCache.set(track.id, { url: '', mime: '', engine: 'youtube', codec: 'YT Music · YouTube', corsSafe: true, tier: 'youtube' });
          this.set({ engine: 'youtube', codec: altId ? 'YT Music · alt' : 'YT Music · YouTube', loading: true });
          this.yt.play(altId ? { ...track, videoId: altId } : track, 0)
            .then((ok) => {
              if (token !== this.playToken) return;
              if (!this.wantPlaying) { this.yt.pause(); this.set({ playing: false, loading: false }); return; }
              if (resumeAt > 1) this.yt.seek(resumeAt);
              this.set({ playing: true, loading: !ok, error: null });
              this.startPolling();
              this.updateMediaSession();
            })
            .catch(() => { if (token === this.playToken) this.handleFailure(track, token, this.playOrigin, 'Stream stalled'); });
        })();
      }
    }
    else if (e.type === 'error') {
      const token = this.playToken;
      const track = this.state.current;
      if (!track) return;
      if (this.state.engine === 'audio') {
        const cached = this.resolvedCache.get(track.id);
        const resumeAt = Math.max(0, (this.state.time || this.audio.getTime() || 0) - 0.15);
        this.audio.stop();
        const altId = this.altIds.get(track.id);
        (async () => {
          const errRecoverable = cached && (cached.tier === 'lossless' || cached.tier === 'saavn' || cached.tier === 'piped');
          const errPrivate = track.source === 'subsonic' || track.source === 'jellyfin' || track.source === 'local';
          if (errRecoverable && !errPrivate) {
            const recovered = await this.escalateDirectFallback(cached.tier, track, altId, token, resumeAt > 1 ? resumeAt : 0);
            if (recovered) return;
          }
          if (token !== this.playToken || !this.wantPlaying) {
            if (token === this.playToken && !this.wantPlaying) this.set({ playing: false, loading: false });
            return;
          }
          this.resolvedCache.set(track.id, { url: '', mime: '', engine: 'youtube', codec: 'YT Music · YouTube', corsSafe: true, tier: 'youtube' });
          this.set({ engine: 'youtube', codec: altId ? 'YT Music · alt' : 'YT Music · YouTube', loading: true });
          this.yt.play(altId ? { ...track, videoId: altId } : track, 0)
            .then((ok) => {
              if (token !== this.playToken) return;
              if (!this.wantPlaying) { this.yt.pause(); this.set({ playing: false, loading: false }); return; }
              this.set({ playing: true, loading: !ok, error: null });
              this.startPolling();
              this.updateMediaSession();
            })
            .catch(() => { if (token === this.playToken) this.handleFailure(track, token, this.playOrigin, e.message || `Playback error ${e.code || ''}`); });
        })();
      } else {
        this.handleFailure(track, token, this.playOrigin, e.message || `Playback error ${e.code || ''}`);
      }
    }
  }

  private onEnded() {
    if (this.state.sleepEndOfTrack) { this.flushListen(true); this.pause(); this.set({ sleepEndOfTrack: false }); return; }
    if (this.state.repeat === 'one') {
      this.flushListen(true);
      this.seek(0);
      this.beginSession();
      this.resume();
      return;
    }
    this.next(true);
  }

  async next(auto = false) {
    const { queue, index, shuffle, repeat } = this.state;
    if (!queue.length) return;
    // Settle the outgoing song against the track it belongs to, before the
    // current track pointer moves.
    if (!auto) {
      const { seconds } = this.listen.snapshot();
      const dur = this.sessionDuration || this.state.duration || 0;
      const quick = seconds > 0 && seconds < Math.min(20, (dur || 20) * 0.3) && this.state.time < (dur || 1) * 0.6;
      this.flushListen(true, quick);
    } else this.flushListen(true);

    const tokenAtEntry = this.playToken;
    let nextIndex = index + 1;
    if (shuffle) {
      if (!this.shuffleSeed.length || this.shuffleSeed.length !== queue.length) this.shuffleSeed = this.makeShuffleOrder(queue.length, index);
      const pos = this.shuffleSeed.indexOf(index);
      nextIndex = this.shuffleSeed[(pos + 1) % this.shuffleSeed.length];
    }
    if (nextIndex >= queue.length) {
      if (repeat === 'all') nextIndex = 0;
      else if (library.getSnapshot().settings.automix && this.state.current) {
        await this.extendAutomix(tokenAtEntry);
        if (tokenAtEntry !== this.playToken) return;
        if (auto && !this.wantPlaying) return;
        nextIndex = index + 1;
        if (nextIndex >= this.state.queue.length) { this.pause(); return; }
      } else { this.pause(); return; }
    }
    this.set({ index: nextIndex, current: this.state.queue[nextIndex] });
    this.saveQueue();
    const crossfade = auto ? library.getSnapshot().settings.crossfade : 0;
    await this.playCurrent(crossfade, auto ? 'auto' : 'user');
  }

  async prev() {
    if (this.state.time > 3) { this.seek(0); return; }
    const { queue, index } = this.state;
    if (!queue.length) return;
    this.flushListen(true);
    const prevIndex = index <= 0 ? (library.getSnapshot().settings.gapless ? queue.length - 1 : 0) : index - 1;
    this.set({ index: prevIndex, current: queue[prevIndex] });
    this.saveQueue();
    await this.playCurrent(0, 'user');
  }

  private makeShuffleOrder(n: number, current: number): number[] {
    const arr = Array.from({ length: n }, (_, i) => i).filter((i) => i !== current);
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return [current, ...arr];
  }

  private async extendAutomix(expectedToken = this.playToken) {
    const cur = this.state.current;
    if (!cur) return;
    try {
      const rel = await relatedTracks(cur.videoId || '', `${cur.artist} ${cur.title}`);
      if (expectedToken !== this.playToken) return;
      const existing = new Set(this.state.queue.map((t) => t.id));
      const libSnap = library.getSnapshot();
      const profile = buildTasteProfile(libSnap);
      const recent = new Set(this.state.queue.slice(-30).map((t) => t.id));
      const fresh = rel.filter((t) => !existing.has(t.id))
        .map((t) => ({ t, s: scoreTrackForTaste(t, profile, { recentIds: recent, discovery: libSnap.settings.discoveryIntensity, hideExplicit: libSnap.settings.hideExplicit }) }))
        .sort((a, b) => b.s - a.s).slice(0, 10).map((x) => x.t);
      if (fresh.length) {
        library.addTracks(fresh);
        this.set({ queue: [...this.state.queue, ...fresh] });
        this.saveQueue();
        toast(`Auto-mix added ${fresh.length} more track${fresh.length === 1 ? '' : 's'}`, 'info');
      }
    } catch { /* ignore */ }
  }

  /**
   * Resolve (and byte-warm) an upcoming queue entry. Called for the next track
   * after every start, and for the top of the queue whenever a list is loaded,
   * which is what removes the "first play always buffers" stall.
   */
  prewarmQueueEntry(trackId?: string) {
    const s = library.getSnapshot().settings;
    if (!s.prefetch) return;
    const track = trackId
      ? this.state.queue.find((t) => t.id === trackId)
      : this.state.queue[this.state.index + 1];
    if (!track || track.id === this.state.current?.id) return;
    if (track.source === 'local') return;
    this.resolve(track, this.altIds.get(track.id))
      .then((r) => {
        if (r.engine === 'audio' && r.url && !this.prewarmedNextId) {
          this.prewarmedNextId = track.id;
          this.audio.prewarm(r.url, r.corsSafe);
        }
      })
      .catch(() => {});
  }

  private prefetchNext(_warmBytes = false) {
    const s = library.getSnapshot().settings;
    if (!s.prefetch) return;
    const next = this.state.queue[this.state.index + 1];
    if (!next) return;
    // Never start a second network pull for the same track that is already
    // being resolved by the active play path.
    if (this.inflightResolve.has(`${next.id}|`)) return;
    // ...and never prefetch while the current track is still buffering: on a
    // slow link that is exactly when the extra request steals the bandwidth.
    if (this.state.loading) return;
    this.resolve(next, this.altIds.get(next.id))
      .then((r) => {
        if (r.engine === 'audio' && r.url && this.prewarmedNextId !== next.id) {
          this.prewarmedNextId = next.id;
          this.audio.prewarm(r.url, r.corsSafe);
        }
      })
      .catch(() => {});
  }

  toggle() { if (this.state.playing) this.pause(); else this.resume(); }
  pause() {
    this.wantPlaying = false;
    // An explicit pause is a *paused* live activity, never a frozen "playing"
    // one: the island must show the pause immediately.
    try {
      if (typeof navigator !== 'undefined' && (navigator as any).mediaSession) (navigator as any).mediaSession.playbackState = 'paused';
      if (typeof document !== 'undefined') document.documentElement.dataset.liveActivity = 'paused';
    } catch { /* ignore */ }
    if (this.state.engine === 'audio') this.audio.pause();
    else if (this.state.engine === 'youtube') this.yt.pause();
    this.listen.pause(Date.now(), this.engineTime());
    this.flushListen(false);
    this.set({ playing: false, loading: false });
    this.stopPolling();
    this.updateMediaSession();
  }
  resume() {
    if (!this.state.current) { if (this.state.queue.length) this.playCurrent(0, 'user'); return; }
    // A queue restored from storage has no engine yet: pressing play has to
    // load the track, not just flip the icon to "playing".
    if (this.state.engine === 'none' || this.state.error) { this.playCurrent(0, 'user'); return; }
    this.wantPlaying = true;
    if (this.state.engine === 'audio') this.audio.resume();
    else if (this.state.engine === 'youtube') this.yt.resume();
    if (!this.listen.active) this.beginSession();
    else this.listen.resume(Date.now(), this.engineTime());
    this.set({ playing: true });
    this.startPolling();
    this.updateMediaSession();
  }
  seek(t: number) {
    const d = this.state.duration || this.state.current?.duration || 0;
    const time = clamp(t, 0, d || t);
    if (this.state.engine === 'audio') this.audio.seek(time);
    else if (this.state.engine === 'youtube') this.yt.seek(time);
    this.seekGuard = { target: time, until: Date.now() + 2000 };
    this.listen.rebase(Date.now(), time);
    this.set({ time });
    this.updateMediaSession();
  }
  setVolume(v: number) {
    const volume = clamp(v, 0, 1);
    this.set({ volume, muted: false });
    library.updateSettings({ volume });
    this.audio.setVolume(volume, false);
    this.yt.setVolume(volume, false);
  }
  toggleMute() {
    const muted = !this.state.muted;
    this.set({ muted });
    this.audio.setVolume(this.state.volume, muted);
    this.yt.setVolume(this.state.volume, muted);
  }
  setShuffle(on: boolean) { this.set({ shuffle: on }); this.shuffleSeed = []; saveJSON('shuffle', on); }
  setRepeat(mode: RepeatMode) { this.set({ repeat: mode }); saveJSON('repeat', mode); }

  /** Where successive prioritised adds land, so A then B plays A, B (FIFO). */
  private queueInsertCursor: number | null = null;

  /**
   * `prioritised` (default, user action): land right after the current song —
   * the queue-priority directive. `append` (background top-ups from category
   * queues) fills in BEHIND the music so it never displaces the opening list.
   */
  addToQueue(tracks: Track[], mode: 'prioritised' | 'append' = 'prioritised') {
    if (!tracks.length) return;
    library.addTracks(tracks);
    if (!this.state.queue.length || !this.state.current) {
      this.set({ queue: tracks.slice(), index: 0, current: tracks[0] });
      this.queueInsertCursor = null;
    } else if (mode === 'append') {
      this.set({ queue: [...this.state.queue, ...tracks] });
    } else {
      // Prioritised adds: land directly after the current song so they play
      // the moment it finishes, before the rest of the queue continues.
      const q = this.state.queue.slice();
      const at = resolveQueueInsert(this.queueInsertCursor, this.state.index, q.length);
      q.splice(at, 0, ...tracks);
      this.queueInsertCursor = at + tracks.length;
      this.set({ queue: q });
    }
    this.saveQueue();
    if (mode !== 'append') toast(`Added ${tracks.length} to queue — plays after this song`, 'success');
    // Mood-matched followers for what was just added (user directive): the add
    // itself kept the old protocol above — this only tops the TAIL up, and
    // only when the upcoming depth is thin, so repeated adds never snowball.
    if (mode !== 'append') this.ensureMoodTail(tracks, 6);
  }
  playNext(tracks: Track[]) {
    if (!tracks.length) return;
    library.addTracks(tracks);
    if (!this.state.queue.length || !this.state.current) {
      void this.playTracks(tracks, 0);
      return;
    }
    const q = this.state.queue.slice();
    q.splice(this.state.index + 1, 0, ...tracks);
    this.queueInsertCursor = this.state.index + 1 + tracks.length;
    this.set({ queue: q });
    this.saveQueue();
    toast(`Playing next: ${tracks[0]?.title || ''}`, 'success');
    // Same tail rule as an add: followers match the mood of what was queued.
    this.ensureMoodTail(tracks, 6);
  }

  /**
   * Keep the mood being built alive at the tail of the queue (user directive):
   * a single-song start continues with similar kind, and an add/play-next
   * brings followers that match the mood of what was just queued. Fill is
   * append-only — the opening list and every earlier add keep their exact
   * positions — and it only tops up while the upcoming depth is below
   * `minUpcoming`, so nothing here can displace or snowball the queue.
   */
  /** Smart Shuffle's taste picks, appended behind a shuffled playlist. */
  private smartShuffleAugment(playlist: Track[]) {
    try {
      const snap = library.getSnapshot();
      const profile = buildTasteProfile(snap);
      const recentIds = new Set(snap.history.slice(0, 16).map((h) => h.trackId));
      const picks = smartShufflePicks(playlist, Object.values(snap.tracks), {
        taste: (t) => {
          const s = scoreTrackForTaste(t, profile, {
            recentIds,
            discovery: snap.settings.discoveryIntensity,
            hideExplicit: snap.settings.hideExplicit,
          });
          return s > 0 ? s : 0;
        },
        hideExplicit: snap.settings.hideExplicit,
      });
      if (picks.length) this.addToQueue(picks, 'append');
    } catch {
      /* taste inputs unavailable — shuffle stays pure */
    }
  }

  private ensureMoodTail(seeds: Track[], minUpcoming: number) {
    if (!seeds.length) return;
    const snap = library.getSnapshot();
    const queue = this.state.queue;
    const upcoming = queue.length - this.state.index - 1;
    if (upcoming >= minUpcoming) return;
    const exclude = new Set(queue.map((t) => t.id));
    const batch = moodContinuation(seeds, {
      tracks: Object.values(snap.tracks),
      exclude,
      limit: minUpcoming - upcoming,
      hideExplicit: snap.settings.hideExplicit,
      // Flow Engine signals: sessions/transitions learn from history, the
      // taste ensemble from profile inputs — all from the same snapshot.
      history: snap.history,
      stats: snap.stats,
      liked: snap.liked,
      searchHistory: snap.searchHistory,
      following: snap.following,
      playlists: snap.playlists,
      settings: snap.settings,
    });
    if (batch.length) this.addToQueue(batch, 'append');
  }
  removeFromQueue(index: number) {
    const q = this.state.queue.slice();
    const removingCurrent = index === this.state.index;
    if (removingCurrent) this.flushListen(true);
    q.splice(index, 1);
    let idx = this.state.index;
    if (index < idx) idx--;
    if (index === idx) idx = Math.max(0, Math.min(idx, q.length - 1));
    this.set({ queue: q, index: idx, current: q[idx] || null });
    this.saveQueue();
    if (removingCurrent) {
      if (q[idx]) this.playCurrent(0, 'user');
      else { this.pause(); this.listen.clear(); this.sessionTrack = null; }
    }
  }
  reorderQueue(from: number, to: number) {
    const q = this.state.queue.slice();
    const [m] = q.splice(from, 1);
    q.splice(to, 0, m);
    let idx = this.state.index;
    if (from === idx) idx = to;
    else if (from < idx && to >= idx) idx--;
    else if (from > idx && to <= idx) idx++;
    this.set({ queue: q, index: idx, current: q[idx] || null });
    this.saveQueue();
  }
  clearQueue() {
    this.flushListen(true);
    this.pause();
    this.playToken++;
    clearTimeout(this.autoSkipTimer);
    this.autoSkipTimer = null;
    this.sessionTrack = null;
    this.listen.clear();
    this.set({ queue: [], index: 0, current: null, time: 0, duration: 0 });
    this.saveQueue();
    syncDocumentTitle(null);
  }
  async jumpTo(index: number) {
    if (index < 0 || index >= this.state.queue.length) return;
    this.flushListen(true);
    this.errorCount = 0;
    this.set({ index, current: this.state.queue[index] });
    this.saveQueue();
    await this.playCurrent(0, 'user');
  }

  private saveQueue() {
    saveJSON('queue', { ids: this.state.queue.map((t) => t.id), index: this.state.index });
  }

  /** A spinner is a promise: it must always end. Started on every `loading:true`
   *  transition, cleared when the engine reports playing (or after the budget
   *  for that engine runs out, which then behaves exactly like a real stall). */
  private armLoadingWatchdog() {
    if (typeof window === 'undefined') return;
    if (this.loadingWatchdog) return;
    // The YouTube iframe can legitimately take ~8s on a slow mobile link; a
    // direct audio stream that has not started by then is not going to.
    const budget = this.state.engine === 'youtube' ? 12000 : 9000;
    this.loadingWatchdog = setTimeout(() => {
      this.loadingWatchdog = null;
      if (!this.state.loading) return;
      if (!this.wantPlaying) { this.set({ loading: false, playing: false }); return; }
      const track = this.state.current;
      if (track && this.state.engine === 'youtube') {
        // The deck exists but never confirmed sound: keep the user's intent,
        // drop the endless ring, and let the poll/pip watch take over.
        this.set({ loading: false });
        return;
      }
      if (track) {
        const token = this.playToken;
        this.handleEngineEvent({ type: 'stalled-stream', time: this.engineTime() }, this.state.engine === 'youtube' ? 'youtube' : 'audio');
        // If the recovery path also stalls, fail loudly instead of spinning.
        setTimeout(() => {
          if (token === this.playToken && this.state.loading) this.set({ loading: false });
        }, 8000);
      } else {
        this.set({ loading: false });
      }
    }, budget);
  }
  private clearLoadingWatchdog() {
    if (this.loadingWatchdog) { clearTimeout(this.loadingWatchdog); this.loadingWatchdog = null; }
  }
  /** Every state write goes through set(); that is the single place that knows
   *  when a loading phase began and when it ended. */
  private trackLoading(next: Partial<PlayerSnapshot>) {
    if (!('loading' in next)) return;
    if (next.loading) this.armLoadingWatchdog();
    else this.clearLoadingWatchdog();
  }

  private startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => this.poll(), 250);
  }
  private stopPolling() { clearInterval(this.pollTimer); this.pollTimer = null; }

  /** Open a listening session for the current track if none is running. */
  private beginSession() {
    if (!this.state.current) return;
    this.sessionTrack = this.state.current;
    this.sessionDuration = this.state.duration || this.state.current.duration || 0;
    this.lastFlushSeconds = 0;
    this.listen.start(Date.now(), this.engineTime());
  }

  private engineTime(): number {
    return this.state.engine === 'audio' ? this.audio.getTime() : this.state.engine === 'youtube' ? this.yt.getTime() : 0;
  }

  private poll() {
    if (!this.state.current) return;
    const reported = this.engineTime();
    let time = reported;
    if (this.seekGuard) {
      // Hold the requested position until the engine catches up (or the guard
      // expires, so a failed seek can never freeze the clock).
      if (Math.abs(reported - this.seekGuard.target) <= 1.5 || Date.now() > this.seekGuard.until) this.seekGuard = null;
      else time = this.seekGuard.target;
    }
    const duration = (this.state.engine === 'audio' ? this.audio.getDuration() : this.state.engine === 'youtube' ? this.yt.getDuration() : 0) || this.state.current.duration || 0;
    if (duration > 0) this.sessionDuration = duration;
    // Wall-clock listening, immune to background timer throttling.
    this.listen.tick(Date.now(), this.state.playing && !this.state.loading, this.seekGuard ? null : reported);
    const heard = this.listen.snapshot().seconds;
    if (heard - this.lastFlushSeconds >= 10) { this.lastFlushSeconds = heard; this.flushListen(false); }
    const bufferedAhead = this.state.engine === 'audio' ? this.audio.getBufferedAhead() : 0;
    if (this.state.engine === 'audio' && this.state.playing && !this.state.loading) {
      networkMonitor.noteHealthyBufferProgress(bufferedAhead);
    }
    this.set({ time, duration, bufferedAhead });
    // Pre-warm next track's audio bytes once current track is settled (> 14s in)
    const s = library.getSnapshot().settings;
    if (s.prefetch && !this.state.loading && time > 14) {
      this.prefetchNext(true);
    }
    // SponsorBlock
    if (s.sponsorblockEnabled && this.sbSegments.length && Date.now() - this.sbLastSkip > 1500) {
      const seg = segmentAt(this.sbSegments, time);
      if (seg) { this.sbLastSkip = Date.now(); this.seek(seg.end); toast(`Skipped ${seg.category.replace('_', ' ')}`, 'info'); }
    }
    // Crossfade & trailing-silence Auto-Mix trigger — never while still loading, and never re-entrant.
    const cf = s.crossfade;
    let tailSilent = false;
    if (
      s.automix &&
      s.gapless &&
      this.state.engine === 'audio' &&
      this.state.playing &&
      !this.state.loading &&
      duration > 35 &&
      time >= duration - Math.max(cf + 7, 13)
    ) {
      const db = this.audio.getSignalDb();
      if (db !== null && db < -45) {
        this.tailSilenceTicks = (this.tailSilenceTicks || 0) + 1;
        if (this.tailSilenceTicks >= 5) tailSilent = true;
      } else {
        this.tailSilenceTicks = 0;
      }
    } else {
      this.tailSilenceTicks = 0;
    }
    const shouldTransition =
      !this.state.loading &&
      !this.state.crossfading &&
      this.state.repeat !== 'one' &&
      ((cf > 0 && duration > cf + 2 && time >= duration - cf) || tailSilent);
    if (shouldTransition) {
      const nextIndex = this.state.index + 1;
      if (nextIndex < this.state.queue.length || this.state.repeat === 'all' || s.automix) {
        this.tailSilenceTicks = 0;
        this.set({ crossfading: true });
        this.next(true);
      }
    }
    // Sleep timer
    if (this.state.sleepRemaining > 0) {
      const remaining = this.state.sleepRemaining - 0.25;
      if (remaining <= 0) { this.pause(); this.set({ sleepRemaining: 0 }); toast('Sleep timer finished', 'info'); }
      else this.set({ sleepRemaining: remaining });
    }
    // The position state is throttled inside updateMediaSession; this call keeps
    // the OS clock fresh without rebuilding metadata.
    this.updateMediaSession();
  }

  private tailSilenceTicks = 0;
  /** Media-session de-duplication (see updateMediaSession). */
  private lastMetaKey = '';
  private lastLiveKey = '';
  private lastPositionAt = 0;

  setSleepTimer(minutes: number, endOfTrack = false) {
    this.set({ sleepRemaining: minutes * 60, sleepEndOfTrack: endOfTrack });
    if (minutes > 0) toast(`Sleep timer: ${minutes} min`, 'success');
    else if (endOfTrack) toast('Will pause at end of track', 'success');
  }
  cancelSleepTimer() { this.set({ sleepRemaining: 0, sleepEndOfTrack: false }); }

  /**
   * Write the listening session to the library. The history entry is upserted
   * under a stable timestamp, so a long song updates the taste profile while it
   * plays instead of only when it ends — and a paused or closed tab still
   * counts what was actually heard.
   */
  private flushListen(final: boolean, skipped = false) {
    const cur = this.sessionTrack;
    if (!cur || !this.listen.active) return;
    const { at, seconds } = this.listen.snapshot();
    if (seconds < 1) { if (final) { this.listen.clear(); this.sessionTrack = null; } return; }
    const duration = this.sessionDuration || cur.duration || 0;
    const s = library.getSnapshot().settings;
    const threshold = Math.min(s.scrobbleThreshold, duration || s.scrobbleThreshold);
    const completed = duration > 0 ? clamp(seconds / duration, 0, 1) : (seconds >= threshold ? 1 : 0.5);
    if (skipped) {
      library.recordListen(cur, { at, seconds, duration, completed, skipped: true });
    } else if (seconds >= threshold) {
      library.recordListen(cur, { at, seconds, duration, completed, skipped: false });
      if (this.lastScrobbledAt !== at) { this.lastScrobbledAt = at; void this.scrobbleListen(cur, seconds, at); }
    }
    if (final) { this.listen.clear(); this.sessionTrack = null; }
  }

  private async scrobbleNowPlaying(track: Track) {
    const s = library.getSnapshot().settings;
    await dispatchNowPlaying(track, s);
  }
  private async scrobbleListen(track: Track, seconds: number, startedAtMs = Date.now()) {
    const s = library.getSnapshot().settings;
    await dispatchScrobble(track, seconds, startedAtMs, s);
  }

  async downloadTrackSilent(track: Track): Promise<boolean> {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), 25000);
    try {
      const altId = this.altIds.get(track.id);
      let r = await this.resolve(track, altId);
      if (r.engine === 'audio' && !r.corsSafe) {
        r = await this.resolve(track, altId, { skipLossless: true });
      }
      if (r.engine !== 'audio' || !r.url) return false;
      const res = await fetch(r.url, { signal: c.signal });
      if (!res.ok) return false;
      const blob = await res.blob();
      if (!blob || blob.size < 1024) return false;
      await putFile(`audio:${track.id}`, blob);
      library.updateTrack(track.id, { offline: true });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async downloadTrack(track: Track): Promise<boolean> {
    const ok = await this.downloadTrackSilent(track);
    if (ok) toast(`Saved “${track.title}” offline`, 'success');
    else toast('Offline download needs a reachable direct audio stream', 'error');
    return ok;
  }

  private recover() {
    if (this.state.current && !this.state.playing && this.state.error) {
      this.resolvedCache.delete(this.state.current.id);
      this.playCurrent(0, 'user');
    }
  }

  isBitPerfect(): boolean { return this.state.engine === 'audio' && this.audio.isBitPerfect(); }
  getAnalyser(): AnalyserNode | null { return this.state.engine === 'audio' ? this.audio.activeAnalyser() : null; }
}

/**
 * Where a prioritised `addToQueue` batch lands: right after the current song,
 * then FIFO behind earlier pending adds (the cursor walks forward). The cursor
 * is re-targeted whenever it would collide with the current index — e.g. after
 * the queue advanced — so an add never lands behind the song that is playing.
 * Pure and exported so the semantics are unit-testable without an audio deck.
 */
export function resolveQueueInsert(cursor: number | null, index: number, length: number): number {
  if (cursor == null || cursor <= index || cursor > length) return index + 1;
  return cursor;
}

export const player = new PlayerController();

/*
 * Read-only diagnostic hook. The sourcing tests (tests/sourcing_glitch_hunt.mjs)
 * need to know which tier the player actually chose; parsing the UI for that is
 * brittle (the badge is not always painted on a 280 px phone). This exposes only
 * a snapshot — no mutators — and is a no-op outside a browser.
 */
if (typeof window !== 'undefined') {
  (window as unknown as { __vinylPlayerSnapshot?: () => unknown }).__vinylPlayerSnapshot = () => {
    const s = player.getSnapshot();
    return { engine: s.engine, codec: s.codec, playing: s.playing, loading: s.loading, time: s.time, error: s.error };
  };
}

export function usePlayer(): PlayerSnapshot {
  return useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
}

/**
 * Selector subscription: re-renders only when the selected slice changes.
 * The result is cached against the state identity, so getSnapshot returns a
 * stable value between notifications (the useSyncExternalStore contract).
 * List items use this for their current/playing flags — with plain
 * usePlayer() every poll tick re-rendered every row on the page, which is
 * what made a playing playlist feel heavy while scrolling.
 */
export function usePlayerSelector<T>(selector: (s: PlayerSnapshot) => T): T {
  const selRef = useRef(selector);
  selRef.current = selector;
  const cacheRef = useRef<{ state: PlayerSnapshot; value: T } | null>(null);
  const getSnapshot = useCallback((): T => {
    const state = player.getSnapshot();
    const cached = cacheRef.current;
    if (cached && cached.state === state) return cached.value;
    const value = selRef.current(state);
    cacheRef.current = { state, value };
    return value;
  }, []);
  return useSyncExternalStore(player.subscribe, getSnapshot, getSnapshot);
}
