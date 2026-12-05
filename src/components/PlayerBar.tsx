import React from 'react';
import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Heart, ListMusic, Volume2, VolumeX, Mic2, Loader2 } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { useLibrary, library } from '../state/library';
import { useUI } from '../state/ui';
import { formatTime } from '../lib/format';

export default function PlayerBar() {
  const snap = usePlayer();
  const lib = useLibrary();
  const ui = useUI();
  const t = snap.current;
  const liked = t ? lib.liked.includes(t.id) : false;
  const RepeatIcon = snap.repeat === 'one' ? Repeat1 : Repeat;
  const dur = snap.duration || t?.duration || 0;
  const pct = dur > 0 ? Math.min(100, (snap.time / dur) * 100) : 0;
  return (
    <div className="player-bar glass">
      <div className="pb-mobile-progress" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
      <div className="pb-left" onClick={() => t && ui.setFullPlayerOpen(true)}>
        {t ? <img className="pb-art" src={t.thumbnail || './vinyl.svg'} alt="" /> : <div className="pb-art" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><img src="./vinyl.svg" width={30} alt="" /></div>}
        <div className="pb-meta">
          <div className="pb-title">{t ? t.title : 'Nothing playing'}</div>
          <div className="pb-artist">{t ? t.artist : 'Pick a song to start'}</div>
        </div>
        {t && <button className={`icon-btn ${liked ? 'liked' : ''} desktop-only`} onClick={(e) => { e.stopPropagation(); library.toggleLike(t.id); }} aria-label="Like"><Heart size={17} fill={liked ? 'currentColor' : 'none'} /></button>}
      </div>
      <div className="pb-center">
        <div className="pb-controls">
          <button className={`icon-btn ${snap.shuffle ? 'active' : ''}`} onClick={() => player.setShuffle(!snap.shuffle)} aria-label="Shuffle"><Shuffle size={17} /></button>
          <button className="icon-btn" onClick={() => player.prev()} aria-label="Previous"><SkipBack size={19} fill="currentColor" /></button>
          <button className="play-btn" onClick={() => player.toggle()} aria-label={snap.playing ? 'Pause' : 'Play'}>
            {snap.loading ? <Loader2 size={20} className="vinyl-spin" /> : snap.playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          <button className="icon-btn" onClick={() => player.next()} aria-label="Next"><SkipForward size={19} fill="currentColor" /></button>
          <button className={`icon-btn ${snap.repeat !== 'off' ? 'active' : ''}`} onClick={() => player.setRepeat(snap.repeat === 'off' ? 'all' : snap.repeat === 'all' ? 'one' : 'off')} aria-label="Repeat"><RepeatIcon size={17} /></button>
        </div>
        <div className="pb-progress">
          <span className="time">{formatTime(snap.time)}</span>
          <input className="progress-range" type="range" min={0} max={snap.duration || t?.duration || 0} step={0.1} value={snap.time} onChange={(e) => player.seek(Number(e.target.value))} disabled={!t} />
          <span className="time">{formatTime(snap.duration || t?.duration || 0)}</span>
        </div>
      </div>
      <div className="pb-right">
        {snap.codec && <span className="badge desktop-only" title="Source">{snap.codec}</span>}
        <button className="icon-btn desktop-only" onClick={() => { ui.setFullPlayerOpen(true); ui.setPlayerTab('lyrics'); }} aria-label="Lyrics"><Mic2 size={17} /></button>
        <button className={`icon-btn ${ui.queueOpen ? 'active' : ''}`} onClick={() => ui.setQueueOpen(!ui.queueOpen)} aria-label="Queue"><ListMusic size={18} /></button>
        <div className="volume-wrap desktop-only">
          <button className="icon-btn" onClick={() => player.toggleMute()} aria-label="Mute">{snap.muted || snap.volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          <input className="volume-range" type="range" min={0} max={1} step={0.01} value={snap.muted ? 0 : snap.volume} onChange={(e) => player.setVolume(Number(e.target.value))} />
        </div>
        <button className="icon-btn mobile-only" onClick={() => player.toggle()} aria-label={snap.playing ? 'Pause' : 'Play'}>{snap.playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</button>
        <button className="icon-btn mobile-only" onClick={() => player.next()} aria-label="Next"><SkipForward size={22} fill="currentColor" /></button>
      </div>
    </div>
  );
}
