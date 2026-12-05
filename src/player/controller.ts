import { useSyncExternalStore } from 'react';
import type { Track, PlayerSnapshot, RepeatMode } from '../lib/types';
import { AudioEngine } from './audio';
import { YouTubeEngine } from './youtube';
import { library } from '../state/library';
import { toast } from '../state/toast';
import { resolveStream, relatedTracks, directStreamsEnabled } from '../lib/api';
import { fileUrl, getFile, putFile } from '../lib/storage';
import { fetchSponsorSegments, segmentAt, type SbSegment } from '../lib/sponsorblock';
import { clamp } from '../lib/format';
import { loadJSON, saveJSON } from '../lib/storage';
import { buildTasteProfile, scoreTrackForTaste } from '../lib/taste';

class PlayerController {
  private audio = new AudioEngine();
  private yt = new YouTubeEngine();
  private listeners = new Set<() => void>();
  private pollTimer: any = null;
  private sleepTimer: any = null;
  private sbSegments: SbSegment[] = [];
  private sbLastSkip = 0;
  private playStartedAt = 0;
  private playedSeconds = 0;
  private errorCount = 0;
  // A seek is optimistic: the engine (YouTube especially) keeps reporting the
  // old position until it completes. Without this guard the 250ms poll would
  // snap the progress bar back and make `prev()` misread where we are.
  private seekGuard: { target: number; until: number } | null = null;
  private crossfadeTimer: any = null;
  private shuffleSeed: number[] = [];
  private state: PlayerSnapshot;
  private resolvedCache = new Map<string, { url: string; mime: string; engine: 'audio' | 'youtube'; codec: string }>();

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
    this.applySettings();
    this.setupMediaSession();
    window.addEventListener('online', () => this.recover());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.poll(); });
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = (): PlayerSnapshot => this.state;
  private set(patch: Partial<PlayerSnapshot>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private applySettings() {
    const s = library.getSnapshot().settings;
    this.audio.setVolume(this.state.volume, this.state.muted);
    this.yt.setVolume(this.state.volume, this.state.muted);
    this.audio.setEq(s.eq.enabled, s.eq.bands, s.eq.preamp);
    this.audio.setNormalize(s.normalize);
    this.audio.setRate(s.tempo * s.pitch, s.preservesPitch);
    this.yt.setRate(s.tempo);
    if (this.state.current?.videoId && s.sponsorblockEnabled) {
      fetchSponsorSegments(this.state.current.videoId, s.sponsorblockApiUrl, s.sponsorblockCategories).then((segs) => { this.sbSegments = segs; });
    } else this.sbSegments = [];
  }

  private setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => this.resume());
    ms.setActionHandler('pause', () => this.pause());
    ms.setActionHandler('previoustrack', () => this.prev());
    ms.setActionHandler('nexttrack', () => this.next());
    ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) this.seek(d.seekTime); });
    ms.setActionHandler('seekbackward', (d) => this.seek(this.state.time - (d.seekOffset || 10)));
    ms.setActionHandler('seekforward', (d) => this.seek(this.state.time + (d.seekOffset || 10)));
    ms.setActionHandler('stop', () => this.pause());
  }

  private updateMediaSession() {
    if (!('mediaSession' in navigator) || !this.state.current) return;
    const t = this.state.current;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artist,
        album: t.album || 'Vinyl',
        artwork: t.thumbnail ? [{ src: t.thumbnail, sizes: '512x512', type: 'image/png' }] : [],
      });
      navigator.mediaSession.playbackState = this.state.playing ? 'playing' : 'paused';
      if (this.state.duration > 0) {
        navigator.mediaSession.setPositionState({ duration: this.state.duration, playbackRate: 1, position: clamp(this.state.time, 0, this.state.duration) });
      }
    } catch { /* ignore */ }
  }

  private async resolve(track: Track): Promise<{ url: string; mime: string; engine: 'audio' | 'youtube'; codec: string }> {
    const cached = this.resolvedCache.get(track.id);
    if (cached) return cached;
    if (track.source === 'local') {
      let url = track.url || '';
      if (url.startsWith('idb:')) {
        const u = await fileUrl(url.slice(4));
        if (!u) throw new Error('Local file missing');
        url = u;
      }
      const r = { url, mime: track.mime || 'audio/mpeg', engine: 'audio' as const, codec: track.mime || 'local' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    // YouTube: offline cache first
    const offline = await getFile(`audio:${track.id}`);
    if (offline) {
      const url = URL.createObjectURL(offline);
      const r = { url, mime: offline.type || 'audio/mp4', engine: 'audio' as const, codec: 'offline cache' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (track.url && !track.url.startsWith('idb:')) {
      const r = { url: track.url, mime: track.mime || 'audio/mp4', engine: 'audio' as const, codec: track.mime || 'direct' };
      this.resolvedCache.set(track.id, r);
      return r;
    }
    if (directStreamsEnabled()) {
      const stream = await resolveStream(track.videoId || '');
      if (stream) {
        const r = { url: stream.url, mime: stream.mime, engine: 'audio' as const, codec: `${stream.source} ${stream.bitrate ? Math.round(stream.bitrate / 1000) + 'kbps' : ''}`.trim() };
        this.resolvedCache.set(track.id, r);
        return r;
      }
    }
    const r = { url: '', mime: '', engine: 'youtube' as const, codec: 'YouTube iframe' };
    this.resolvedCache.set(track.id, r);
    return r;
  }

  async playTracks(tracks: Track[], startIndex = 0) {
    if (!tracks.length) return;
    library.addTracks(tracks);
    const index = clamp(startIndex, 0, tracks.length - 1);
    this.set({ queue: tracks, index, current: tracks[index], error: null });
    this.saveQueue();
    await this.playCurrent(0);
  }

  async playTrack(track: Track) {
    const existing = this.state.queue.findIndex((t) => t.id === track.id);
    if (existing >= 0) { this.set({ index: existing, current: track }); await this.playCurrent(0); return; }
    await this.playTracks([track], 0);
  }

  private async playCurrent(crossfade: number) {
    this.seekGuard = null;   // a new track starts its own clock
    const track = this.state.current;
    if (!track) return;
    this.finishStats();
    this.set({ loading: true, error: null, time: 0, duration: track.duration || 0, crossfading: crossfade > 0 });
    this.playStartedAt = Date.now();
    this.playedSeconds = 0;
    this.sbSegments = [];
    try {
      const r = await this.resolve(track);
      if (r.engine === 'audio') {
        this.yt.stop();
        this.set({ engine: 'audio', codec: r.codec });
        await this.audio.play(r.url, r.mime, crossfade);
      } else {
        this.audio.stop();
        this.set({ engine: 'youtube', codec: r.codec });
        await this.yt.play(track, crossfade);
      }
      this.errorCount = 0;
      this.set({ loading: false, playing: true });
      this.startPolling();
      this.updateMediaSession();
      this.prefetchNext();
      this.scrobbleNowPlaying(track);
      const s = library.getSnapshot().settings;
      if (s.sponsorblockEnabled && track.videoId) {
        fetchSponsorSegments(track.videoId, s.sponsorblockApiUrl, s.sponsorblockCategories).then((segs) => { this.sbSegments = segs; });
      }
      if (crossfade > 0) {
        clearTimeout(this.crossfadeTimer);
        this.crossfadeTimer = setTimeout(() => this.set({ crossfading: false }), crossfade * 1000);
      }
    } catch (e: any) {
      this.set({ loading: false, playing: false, error: e?.message || 'Playback failed' });
      if (track.source === 'youtube' && this.state.engine === 'audio') {
        // fallback to iframe
        try {
          this.audio.stop();
          this.set({ engine: 'youtube', codec: 'YouTube iframe' });
          await this.yt.play(track, 0);
          this.set({ playing: true, error: null });
          this.startPolling();
          return;
        } catch { /* ignore */ }
      }
      toast(`Couldn't play “${track.title}”`, 'error');
      this.errorCount++;
      if (this.errorCount < 3) setTimeout(() => this.next(), 800);
    }
  }

  private handleEngineEvent(e: any, source: 'audio' | 'youtube') {
    if (source !== this.state.engine) return;
    if (e.type === 'ended') this.onEnded();
    else if (e.type === 'playing') this.set({ playing: true, loading: false });
    else if (e.type === 'paused') this.set({ playing: false });
    else if (e.type === 'buffering') this.set({ loading: true });
    else if (e.type === 'error') {
      if (this.state.engine === 'audio' && this.state.current?.source === 'youtube') {
        const track = this.state.current;
        this.set({ engine: 'youtube', codec: 'YouTube iframe' });
        this.yt.play(track, 0).then(() => this.set({ playing: true, error: null })).catch(() => this.next());
      } else {
        this.set({ error: e.message || `Playback error ${e.code || ''}`, playing: false });
        this.errorCount++;
        if (this.errorCount < 3) setTimeout(() => this.next(), 800);
      }
    }
  }

  private onEnded() {
    this.finishStats();
    if (this.state.sleepEndOfTrack) { this.pause(); this.set({ sleepEndOfTrack: false }); return; }
    if (this.state.repeat === 'one') { this.seek(0); this.resume(); return; }
    this.next(true);
  }

  async next(auto = false) {
    const { queue, index, shuffle, repeat } = this.state;
    if (!queue.length) return;
    if (!auto) this.markQuickSkip();
    let nextIndex = index + 1;
    if (shuffle) {
      if (!this.shuffleSeed.length || this.shuffleSeed.length !== queue.length) this.shuffleSeed = this.makeShuffleOrder(queue.length, index);
      const pos = this.shuffleSeed.indexOf(index);
      nextIndex = this.shuffleSeed[(pos + 1) % this.shuffleSeed.length];
    }
    if (nextIndex >= queue.length) {
      if (repeat === 'all') nextIndex = 0;
      else if (library.getSnapshot().settings.automix && this.state.current) {
        await this.extendAutomix();
        nextIndex = index + 1;
        if (nextIndex >= this.state.queue.length) { this.pause(); return; }
      } else { this.pause(); return; }
    }
    this.set({ index: nextIndex, current: this.state.queue[nextIndex] });
    this.saveQueue();
    const crossfade = auto ? library.getSnapshot().settings.crossfade : 0;
    await this.playCurrent(crossfade);
  }

  async prev() {
    if (this.state.time > 3) { this.seek(0); return; }
    const { queue, index } = this.state;
    if (!queue.length) return;
    const prevIndex = index <= 0 ? (library.getSnapshot().settings.gapless ? queue.length - 1 : 0) : index - 1;
    this.set({ index: prevIndex, current: queue[prevIndex] });
    this.saveQueue();
    await this.playCurrent(0);
  }

  private makeShuffleOrder(n: number, current: number): number[] {
    const arr = Array.from({ length: n }, (_, i) => i).filter((i) => i !== current);
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    return [current, ...arr];
  }

  private async extendAutomix() {
    const cur = this.state.current;
    if (!cur) return;
    try {
      const rel = await relatedTracks(cur.videoId || '', `${cur.artist} ${cur.title}`);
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
      }
    } catch { /* ignore */ }
  }

  private prefetchNext() {
    const s = library.getSnapshot().settings;
    if (!s.prefetch) return;
    const next = this.state.queue[this.state.index + 1];
    if (next && next.source === 'youtube') this.resolve(next).catch(() => {});
  }

  toggle() { if (this.state.playing) this.pause(); else this.resume(); }
  pause() {
    if (this.state.engine === 'audio') this.audio.pause();
    else if (this.state.engine === 'youtube') this.yt.pause();
    this.set({ playing: false });
    this.stopPolling();
    this.updateMediaSession();
  }
  resume() {
    if (!this.state.current) { if (this.state.queue.length) this.playCurrent(0); return; }
    if (this.state.engine === 'audio') this.audio.resume();
    else if (this.state.engine === 'youtube') this.yt.resume();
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

  addToQueue(tracks: Track[]) {
    library.addTracks(tracks);
    this.set({ queue: [...this.state.queue, ...tracks] });
    this.saveQueue();
    toast(`Added ${tracks.length} to queue`, 'success');
  }
  playNext(tracks: Track[]) {
    library.addTracks(tracks);
    const q = this.state.queue.slice();
    q.splice(this.state.index + 1, 0, ...tracks);
    this.set({ queue: q });
    this.saveQueue();
    toast(`Playing next: ${tracks[0]?.title || ''}`, 'success');
  }
  removeFromQueue(index: number) {
    const q = this.state.queue.slice();
    q.splice(index, 1);
    let idx = this.state.index;
    if (index < idx) idx--;
    if (index === idx) idx = Math.min(idx, q.length - 1);
    this.set({ queue: q, index: idx, current: q[idx] || null });
    this.saveQueue();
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
  clearQueue() { this.pause(); this.set({ queue: [], index: 0, current: null, time: 0, duration: 0 }); this.saveQueue(); }
  async jumpTo(index: number) {
    if (index < 0 || index >= this.state.queue.length) return;
    this.set({ index, current: this.state.queue[index] });
    this.saveQueue();
    await this.playCurrent(0);
  }

  private saveQueue() {
    saveJSON('queue', { ids: this.state.queue.map((t) => t.id), index: this.state.index });
  }

  private startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => this.poll(), 250);
  }
  private stopPolling() { clearInterval(this.pollTimer); this.pollTimer = null; }

  private poll() {
    if (!this.state.current) return;
    const reported = this.state.engine === 'audio' ? this.audio.getTime() : this.state.engine === 'youtube' ? this.yt.getTime() : 0;
    let time = reported;
    if (this.seekGuard) {
      // Hold the requested position until the engine catches up (or the guard
      // expires, so a failed seek can never freeze the clock).
      if (Math.abs(reported - this.seekGuard.target) <= 1.5 || Date.now() > this.seekGuard.until) this.seekGuard = null;
      else time = this.seekGuard.target;
    }
    const duration = (this.state.engine === 'audio' ? this.audio.getDuration() : this.state.engine === 'youtube' ? this.yt.getDuration() : 0) || this.state.current.duration || 0;
    if (this.state.playing) this.playedSeconds += 0.25;
    this.set({ time, duration });
    // SponsorBlock
    const s = library.getSnapshot().settings;
    if (s.sponsorblockEnabled && this.sbSegments.length && Date.now() - this.sbLastSkip > 1500) {
      const seg = segmentAt(this.sbSegments, time);
      if (seg) { this.sbLastSkip = Date.now(); this.seek(seg.end); toast(`Skipped ${seg.category.replace('_', ' ')}`, 'info'); }
    }
    // Crossfade trigger
    const cf = s.crossfade;
    if (cf > 0 && duration > cf + 2 && time >= duration - cf && !this.state.crossfading && this.state.repeat !== 'one') {
      const nextIndex = this.state.index + 1;
      if (nextIndex < this.state.queue.length || this.state.repeat === 'all') {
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
    if (Math.floor(time) % 5 === 0) this.updateMediaSession();
  }

  setSleepTimer(minutes: number, endOfTrack = false) {
    this.set({ sleepRemaining: minutes * 60, sleepEndOfTrack: endOfTrack });
    if (minutes > 0) toast(`Sleep timer: ${minutes} min`, 'success');
    else if (endOfTrack) toast('Will pause at end of track', 'success');
  }
  cancelSleepTimer() { this.set({ sleepRemaining: 0, sleepEndOfTrack: false }); }

  private finishStats(skipped = false) {
    const cur = this.state.current;
    if (!cur) return;
    const seconds = this.playedSeconds || (Date.now() - this.playStartedAt) / 1000;
    const duration = this.state.duration || cur.duration || 0;
    const s = library.getSnapshot().settings;
    const completed = duration > 0 ? clamp(seconds / duration, 0, 1) : (seconds >= s.scrobbleThreshold ? 1 : 0.5);
    if (skipped) {
      if (seconds >= 1) library.recordSkip(cur, seconds, duration);
    } else if (seconds >= Math.min(s.scrobbleThreshold, duration || s.scrobbleThreshold)) {
      library.recordPlay(cur, seconds, { duration, completed });
      this.scrobbleListen(cur, seconds);
    }
    this.playedSeconds = 0;
    this.playStartedAt = Date.now();
  }

  private markQuickSkip() {
    const cur = this.state.current;
    const dur = this.state.duration || cur?.duration || 0;
    if (!cur || dur <= 0) return;
    const listened = this.playedSeconds;
    if (listened > 0 && listened < Math.min(20, dur * 0.3) && this.state.time < dur * 0.6) this.finishStats(true);
  }

  private async scrobbleNowPlaying(track: Track) {
    const s = library.getSnapshot().settings;
    if (!s.listenbrainzEnabled || !s.listenbrainzToken || track.source === 'local') return;
    try {
      await fetch('https://api.listenbrainz.org/1/submit-listens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${s.listenbrainzToken}` },
        body: JSON.stringify({ listen_type: 'playing_now', payload: [{ track_metadata: { artist_name: track.artist, track_name: track.title, release_name: track.album } }] }),
      });
    } catch { /* ignore */ }
  }
  private async scrobbleListen(track: Track, seconds: number) {
    const s = library.getSnapshot().settings;
    if (!s.listenbrainzEnabled || !s.listenbrainzToken || track.source === 'local') return;
    try {
      await fetch('https://api.listenbrainz.org/1/submit-listens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${s.listenbrainzToken}` },
        body: JSON.stringify({ listen_type: 'single', payload: [{ listened_at: Math.floor(Date.now() / 1000), track_metadata: { artist_name: track.artist, track_name: track.title, release_name: track.album, additional_info: { duration_ms: Math.round(seconds * 1000) } } }] }),
      });
    } catch { /* ignore */ }
  }

  async downloadTrack(track: Track): Promise<boolean> {
    try {
      const r = await this.resolve(track);
      if (r.engine !== 'audio' || !r.url) { toast('Offline download needs a direct audio stream', 'error'); return false; }
      const res = await fetch(r.url);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      await putFile(`audio:${track.id}`, blob);
      library.updateTrack(track.id, { offline: true });
      toast(`Saved “${track.title}” offline`, 'success');
      return true;
    } catch (e: any) {
      toast(e?.message || 'Download failed', 'error');
      return false;
    }
  }

  private recover() {
    if (this.state.current && !this.state.playing && this.state.error) {
      this.resolvedCache.delete(this.state.current.id);
      this.playCurrent(0);
    }
  }

  getAnalyser(): AnalyserNode | null { return this.state.engine === 'audio' ? this.audio.analyser : null; }
}

export const player = new PlayerController();

export function usePlayer(): PlayerSnapshot {
  return useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
}
