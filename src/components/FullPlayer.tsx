import React, { useRef, useState } from 'react';
import { ChevronDown, Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Heart, MoreHorizontal, Loader2, ListMusic } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { useLibrary, library, useSettings } from '../state/library';
import { useUI } from '../state/ui';
import { formatTime } from '../lib/format';
import LyricsPanel from './LyricsPanel';
import QueuePanel from './QueuePanel';
import EqPanel from './EqPanel';
import Visualizer from './Visualizer';
import TrackMenu from './TrackMenu';

export default function FullPlayer() {
  const snap = usePlayer();
  const lib = useLibrary();
  const settings = useSettings();
  const ui = useUI();
  const t = snap.current;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const touchY = useRef<number | null>(null);
  const liked = t ? lib.liked.includes(t.id) : false;
  const RepeatIcon = snap.repeat === 'one' ? Repeat1 : Repeat;

  const onTouchStart = (e: React.TouchEvent) => { touchY.current = e.touches[0].clientY; };
  const onTouchMove = (e: React.TouchEvent) => {
    if (touchY.current == null) return;
    const dy = e.touches[0].clientY - touchY.current;
    if (dy > 90 && window.scrollY <= 0) { ui.setFullPlayerOpen(false); touchY.current = null; }
  };

  return (
    <div className={`full-player ${ui.fullPlayerOpen ? 'open' : ''}`} onTouchStart={onTouchStart} onTouchMove={onTouchMove}>
      <div className="fp-bg" />
      <div className="fp-header">
        <button className="icon-btn" onClick={() => ui.setFullPlayerOpen(false)} aria-label="Close"><ChevronDown size={24} /></button>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.5, color: 'var(--muted)', fontWeight: 700 }}>Now playing</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{t?.album || 'Vinyl'}</div>
        </div>
        <button className="icon-btn" onClick={(e) => t && setMenu({ x: e.clientX, y: e.clientY })} aria-label="More"><MoreHorizontal size={22} /></button>
      </div>
      <div className="fp-body">
        <div className="fp-left">
          <div className="fp-art-wrap">
            {settings.hidePlayerThumbnail ? (
              <div className={`fp-vinyl ${snap.playing ? 'vinyl-spin' : ''}`}><img src={t?.thumbnail || './vinyl.svg'} alt="" /></div>
            ) : (
              <img className="fp-art" src={t?.thumbnail || './vinyl.svg'} alt="" />
            )}
          </div>
          <div className="fp-info">
            <h2 className="fp-title">{t?.title || 'Nothing playing'}</h2>
            <div className="fp-artist">{t?.artist || '—'}</div>
          </div>
          <Visualizer playing={snap.playing} />
          <div className="fp-progress">
            <span className="time">{formatTime(snap.time)}</span>
            <input className="progress-range" type="range" min={0} max={snap.duration || t?.duration || 0} step={0.1} value={snap.time} onChange={(e) => player.seek(Number(e.target.value))} disabled={!t} />
            <span className="time">{formatTime(snap.duration || t?.duration || 0)}</span>
          </div>
          <div className="fp-controls">
            <button className={`icon-btn ${snap.shuffle ? 'active' : ''}`} onClick={() => player.setShuffle(!snap.shuffle)} aria-label="Shuffle"><Shuffle size={20} /></button>
            <button className="icon-btn" onClick={() => player.prev()} aria-label="Previous"><SkipBack size={26} fill="currentColor" /></button>
            <button className="fp-play" onClick={() => player.toggle()} aria-label={snap.playing ? 'Pause' : 'Play'}>
              {snap.loading ? <Loader2 size={26} className="vinyl-spin" /> : snap.playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />}
            </button>
            <button className="icon-btn" onClick={() => player.next()} aria-label="Next"><SkipForward size={26} fill="currentColor" /></button>
            <button className={`icon-btn ${snap.repeat !== 'off' ? 'active' : ''}`} onClick={() => player.setRepeat(snap.repeat === 'off' ? 'all' : snap.repeat === 'all' ? 'one' : 'off')} aria-label="Repeat"><RepeatIcon size={20} /></button>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button className={`icon-btn ${liked ? 'liked' : ''}`} onClick={() => t && library.toggleLike(t.id)} aria-label="Like"><Heart size={20} fill={liked ? 'currentColor' : 'none'} /></button>
            <button className="icon-btn" onClick={() => ui.setPlayerTab('lyrics')} aria-label="Lyrics"><ListMusic size={20} /></button>
            {snap.sleepRemaining > 0 && <span className="badge accent">Sleep {formatTime(snap.sleepRemaining)}</span>}
            {snap.crossfading && <span className="badge accent">Crossfade</span>}
          </div>
        </div>
        <div className="fp-right">
          <div className="fp-tabs">
            {(['lyrics', 'queue', 'eq'] as const).map((tab) => (
              <button key={tab} className={`fp-tab ${ui.playerTab === tab ? 'active' : ''}`} onClick={() => ui.setPlayerTab(tab)}>
                {tab === 'lyrics' ? 'Lyrics' : tab === 'queue' ? 'Queue' : 'Audio lab'}
              </button>
            ))}
          </div>
          <div className="fp-tab-body">
            {ui.playerTab === 'lyrics' && <LyricsPanel track={t} time={snap.time} />}
            {ui.playerTab === 'queue' && <QueuePanel embedded />}
            {ui.playerTab === 'eq' && <EqPanel />}
          </div>
        </div>
      </div>
      {menu && t && <TrackMenu track={t} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );
}
