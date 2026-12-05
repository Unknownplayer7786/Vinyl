import React, { useEffect, useRef, useState } from 'react';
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
import Artwork from './Artwork';

export default function FullPlayer() {
  const snap = usePlayer();
  const lib = useLibrary();
  const settings = useSettings();
  const ui = useUI();
  const t = snap.current;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ startY: number; lastY: number; lastT: number; v: number; p: number } | null>(null);
  // Keep the body mounted through the close transition, then unmount it: a
  // closed sheet must not run lyrics timers, a long queue or a canvas loop.
  const [renderBody, setRenderBody] = useState(ui.fullPlayerOpen);
  useEffect(() => {
    if (ui.fullPlayerOpen) { setRenderBody(true); return; }
    const id = setTimeout(() => setRenderBody(false), 540);
    return () => clearTimeout(id);
  }, [ui.fullPlayerOpen]);
  const liked = t ? lib.liked.includes(t.id) : false;
  const RepeatIcon = snap.repeat === 'one' ? Repeat1 : Repeat;
  const dur = snap.duration || t?.duration || 0;
  const pct = dur > 0 ? Math.min(100, (snap.time / dur) * 100) : 0;

  /* Drag the header down to dismiss. The gesture drives the same
     --sheet-p value the open/close transition uses, so the sheet, the
     scrim and the recessed app behind it all move together in real time. */
  const setSheetP = (p: number) => {
    document.documentElement.style.setProperty('--sheet-p', String(p));
    if (drag.current) drag.current.p = p;
  };
  const onDragStart = (e: React.PointerEvent) => {
    if (!ui.fullPlayerOpen || e.button !== 0) return;
    drag.current = { startY: e.clientY, lastY: e.clientY, lastT: performance.now(), v: 0, p: 1 };
    document.documentElement.dataset.sheetDragging = 'true';
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onDragMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.v = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY; d.lastT = now;
    const dy = Math.max(0, e.clientY - d.startY);
    setSheetP(Math.max(0, Math.min(1, 1 - dy / (window.innerHeight * 0.55))));
  };
  const onDragEnd = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    delete document.documentElement.dataset.sheetDragging;
    if (d.p < 0.72 || d.v > 0.5) ui.setFullPlayerOpen(false);
    else document.documentElement.style.setProperty('--sheet-p', '1');
  };
  const dragProps = { onPointerDown: onDragStart, onPointerMove: onDragMove, onPointerUp: onDragEnd, onPointerCancel: onDragEnd };

  return (
    <div className={`full-player ${ui.fullPlayerOpen ? 'open' : ''}`} aria-hidden={!ui.fullPlayerOpen}>
      <div className="fp-bg" />
      <div className="fp-grabber" {...dragProps} aria-hidden="true" />
      <div className="fp-header" {...dragProps}>
        <button className="icon-btn" onClick={() => ui.setFullPlayerOpen(false)} aria-label="Close"><ChevronDown size={24} /></button>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.5, color: 'var(--muted)', fontWeight: 700 }}>Now playing</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{t?.album || 'Vinyl'}</div>
        </div>
        <button className="icon-btn" onClick={(e) => t && setMenu({ x: e.clientX, y: e.clientY })} aria-label="More"><MoreHorizontal size={22} /></button>
      </div>
      {renderBody && <div className="fp-body">
        <div className="fp-left">
          <div className="fp-art-wrap">
            {settings.hidePlayerThumbnail ? (
              <div className={`fp-vinyl ${snap.playing ? 'vinyl-spin' : ''}`}><Artwork track={t} large /></div>
            ) : (
              <Artwork className="fp-art" track={t} large />
            )}
          </div>
          <div className="fp-info">
            <h2 className="fp-title">{t?.title || 'Nothing playing'}</h2>
            <div className="fp-artist">{t?.artist || '—'}</div>
          </div>
          <Visualizer playing={snap.playing} />
          <div className="fp-progress">
            <span className="time">{formatTime(snap.time)}</span>
            <input className="progress-range" style={{ ['--pct' as any]: pct }} type="range" min={0} max={dur} step={0.1} value={snap.time} onChange={(e) => player.seek(Number(e.target.value))} disabled={!t} aria-label="Seek" />
            <span className="time">{formatTime(dur)}</span>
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
            {ui.playerTab === 'lyrics' && <LyricsPanel track={t} time={snap.time} active={ui.fullPlayerOpen} />}
            {ui.playerTab === 'queue' && <QueuePanel embedded />}
            {ui.playerTab === 'eq' && <EqPanel />}
          </div>
        </div>
      </div>}
      {menu && t && <TrackMenu track={t} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );
}
