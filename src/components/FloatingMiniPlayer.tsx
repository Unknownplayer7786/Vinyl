import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipForward, Maximize2, X } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { useSettings } from '../state/library';
import { useUI } from '../state/ui';
import { useMiniPlayer, closeMiniPlayer } from '../lib/pip';
import { fetchLyrics, activeLineIndex } from '../lib/lyrics';
import Artwork from './Artwork';

/**
 * Draggable Floating Picture-in-Picture Mini-Player for mobile browsers,
 * iOS Safari, Android Chrome, and Firefox where OS documentPictureInPicture
 * is unavailable — ensuring Feature 12 works seamlessly on every device.
 */
export default function FloatingMiniPlayer() {
  const mini = useMiniPlayer();
  const snap = usePlayer();
  const settings = useSettings();
  const ui = useUI();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [lyricLine, setLyricLine] = useState<string>('');
  const [synced, setSynced] = useState<{ time: number; text: string }[]>([]);
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  const active = mini.open && mini.mode === 'floating';
  const t = snap.current;

  useEffect(() => {
    if (!active || !t || !settings.lyricsEnabled) {
      setSynced([]);
      setLyricLine('');
      return;
    }
    let cancelled = false;
    fetchLyrics(t, { lrclib: settings.lrclibEnabled })
      .then((l) => {
        if (!cancelled) setSynced(l?.synced || []);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [active, t?.id, settings.lyricsEnabled, settings.lrclibEnabled]);

  useEffect(() => {
    if (!synced.length) { setLyricLine(''); return; }
    const idx = activeLineIndex(synced as any, snap.time);
    setLyricLine(idx >= 0 ? synced[idx]?.text || '' : '');
  }, [synced, snap.time]);

  if (!active) return null;

  const dur = snap.duration || t?.duration || 0;
  const pct = dur > 0 ? Math.min(100, (snap.time / dur) * 100) : 0;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const curX = pos ? pos.x : rect.left;
    const curY = pos ? pos.y : rect.top;
    dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: curX, oy: curY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    const maxW = Math.max(12, window.innerWidth - 296);
    const maxH = Math.max(12, window.innerHeight - 110);
    setPos({
      x: Math.max(8, Math.min(maxW, d.ox + dx)),
      y: Math.max(8, Math.min(maxH, d.oy + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && e.pointerId === dragRef.current.id) {
      dragRef.current = null;
    }
  };

  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' }
    : {};

  return (
    <div
      className="floating-pip"
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="region"
      aria-label="Floating Mini-Player"
    >
      <div className="fpip-top">
        <div className={`fpip-disc ${snap.playing && !snap.loading ? 'spinning' : ''}`}>
          {t ? <Artwork className="fpip-art" track={t} /> : <img src="./vinyl.svg" alt="" className="fpip-art" />}
          <span className="fpip-spindle" />
        </div>
        <div className="fpip-meta">
          <div className="fpip-title">{t ? t.title : 'Nothing playing'}</div>
          <div className="fpip-sub">{lyricLine || (t ? t.artist : 'Pick a song to start')}</div>
        </div>
        <div className="fpip-btns">
          <button
            type="button"
            className="icon-btn"
            onClick={() => player.toggle()}
            aria-label={snap.playing ? 'Pause' : 'Play'}
          >
            {snap.playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <button type="button" className="icon-btn" onClick={() => player.next()} aria-label="Next">
            <SkipForward size={16} fill="currentColor" />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => { closeMiniPlayer(); ui.setFullPlayerOpen(true); }}
            aria-label="Expand player"
            title="Expand fullscreen"
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => closeMiniPlayer()}
            aria-label="Close mini-player"
          >
            <X size={15} />
          </button>
        </div>
      </div>
      <div className="fpip-bar">
        <div className="fpip-bar-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
