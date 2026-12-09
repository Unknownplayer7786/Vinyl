import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipForward, Maximize2, X, ChevronUp } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { useSettings } from '../state/library';
import { useUI } from '../state/ui';
import { useMiniPlayer, closeMiniPlayer } from '../lib/pip';
import { fetchLyrics, activeLineIndex } from '../lib/lyrics';
import Artwork from './Artwork';

/**
 * Dynamic-Island Camera-Notch Capsule & Draggable Floating Mini-Player
 * for iOS Safari, Android Chrome, Firefox, and minimized tabs.
 * Docks cleanly at the top camera notch on mobile (with animated live audio
 * equalizer bars) and can be dragged anywhere inside the viewport.
 */
export default function FloatingMiniPlayer() {
  const mini = useMiniPlayer();
  const snap = usePlayer();
  const settings = useSettings();
  const ui = useUI();
  const rootRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [lyricLine, setLyricLine] = useState<string>('');
  const [synced, setSynced] = useState<{ time: number; text: string }[]>([]);
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  const active = mini.open && mini.mode === 'floating';
  // The island docks as a small capsule (like the iOS Dynamic Island / the
  // Android live-media chip). Tapping it opens the widget; the chevron folds it
  // back to the capsule. It never opens by itself — that is what used to cover
  // the player bar the moment a song started.
  const isIsland = Boolean(mini.notchStyle);
  // Opened by the user (the bar button or a tap on the island) => the widget is
  // shown straight away. Opened by the auto-mini logic while the tab is hidden =>
  // it docks as a capsule first, so a returning user is not greeted by a panel
  // sitting on top of the player bar.
  // Docked it stays a capsule — that is the Dynamic-Island behaviour the user
  // asked for ("show it in my Dynamic Island"). A *manual* open (the bar button
  // or the icon) still shows the full widget straight away; the automatic
  // island that appears when a track starts stays collapsed and expands on tap.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!active) { setExpanded(true); return; }
    // A manual open shows the widget immediately; the auto-open that happens
    // while the tab is hidden docks as a capsule (the "opened" event arrives
    // right after the state flips, so this is resolved on the event).
  }, [active]);
  useEffect(() => {
    if (!active) return;
    // Esc closes the mini-player, but ONLY when it is the topmost surface: the
    // sheet, a context menu or a modal owns Escape while it is open. (Swallowing
    // Escape in the capture phase here used to break closing the full player.)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.full-player.open, .ctx-menu, .modal, .sheet, .palette, .command-palette')) return;
      closeGuardRef.current = Date.now();
      closeMiniPlayer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  useEffect(() => {
    const onOpened = (e: Event) => {
      // detail.auto  = raised by playback (stay a capsule, like the OS island)
      // detail.auto === false = the user pressed the mini-player button
      const auto = Boolean((e as CustomEvent).detail?.auto);
      setExpanded(!auto);
    };
    window.addEventListener('vinyl:mini-player-opened', onOpened);
    return () => window.removeEventListener('vinyl:mini-player-opened', onOpened);
  }, []);
  const docked = isIsland && !pos;
  const closeGuardRef = useRef(0);
  const collapseOrClose = () => {
    if (docked && expanded) { setExpanded(false); return; }
    // Closing is final. The same tap bubbles to the container, whose
    // "tap to expand" handler used to re-open the widget instantly — that is
    // the bug where the mini-player refused to close.
    closeGuardRef.current = Date.now();
    closeMiniPlayer();
  };
  const recentlyClosed = () => Date.now() - closeGuardRef.current < 600;

  /** After the tab comes back (or the phone rotates) the pill re-reads its own
   *  geometry instead of trusting a rect measured while the page was hidden. */
  useEffect(() => {
    if (!active) return;
    const reinit = () => {
      const el = rootRef.current;
      if (!el) return;
      setPos((prev) => {
        if (!prev) return prev;
        const w = el.offsetWidth || 296;
        const h = el.offsetHeight || 64;
        const nx = Math.max(8, Math.min(Math.max(8, window.innerWidth - w - 8), prev.x));
        const ny = Math.max(8, Math.min(Math.max(8, window.innerHeight - h - 8), prev.y));
        return nx === prev.x && ny === prev.y ? prev : { x: nx, y: ny };
      });
    };
    window.addEventListener('vinyl:mini-player-reinit', reinit);
    window.addEventListener('orientationchange', reinit);
    return () => {
      window.removeEventListener('vinyl:mini-player-reinit', reinit);
      window.removeEventListener('orientationchange', reinit);
    };
  }, [active]);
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

  // Keep custom dragged coordinates safely inside viewport across window resizes & rotations
  useEffect(() => {
    if (!active || !pos) return;
    const clampToViewport = () => {
      setPos((prev) => {
        if (!prev) return null;
        const w = rootRef.current?.offsetWidth || 296;
        const h = rootRef.current?.offsetHeight || 64;
        const maxX = Math.max(8, window.innerWidth - w - 8);
        const maxY = Math.max(8, window.innerHeight - h - 8);
        const nx = Math.max(8, Math.min(maxX, prev.x));
        const ny = Math.max(8, Math.min(maxY, prev.y));
        return nx === prev.x && ny === prev.y ? prev : { x: nx, y: ny };
      });
    };
    window.addEventListener('resize', clampToViewport);
    window.addEventListener('orientationchange', clampToViewport);
    return () => {
      window.removeEventListener('resize', clampToViewport);
      window.removeEventListener('orientationchange', clampToViewport);
    };
  }, [active, pos]);

  if (!active) return null;

  const rawDur = snap.duration || t?.duration || 0;
  const dur = isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
  const pct = dur > 0 ? Math.min(100, Math.max(0, (snap.time / dur) * 100)) : 0;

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
    const w = rootRef.current?.offsetWidth || 296;
    const h = rootRef.current?.offsetHeight || 64;
    const maxW = Math.max(8, window.innerWidth - w - 8);
    const maxH = Math.max(8, window.innerHeight - h - 8);
    setPos({
      x: Math.max(8, Math.min(maxW, d.ox + dx)),
      y: Math.max(8, Math.min(maxH, d.oy + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d && e.pointerId === d.id) {
      dragRef.current = null;
      // A tap (no drag) on the docked capsule opens the widget.
      if (!d.moved && docked && !expanded && !recentlyClosed()) setExpanded(true);
    }
  };

  const style: React.CSSProperties = pos
    ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto', transform: 'none' }
    : {};

  return (
    <div
      ref={rootRef}
      className={`floating-pip ${docked ? 'notch-island' : ''} ${docked && expanded ? 'is-expanded' : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="region"
      aria-label="Floating Mini-Player"
      data-expanded={docked ? String(expanded) : undefined}
      onClick={() => { if (docked && !expanded && !recentlyClosed()) setExpanded(true); }}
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
        <span className="fpip-capsule-title">{t ? t.title : 'Vinyl'}</span>
        <span className="fpip-live-dot" aria-hidden="true" />
        {/* The capsule is the Dynamic-Island form, so it needs its own dismiss:
            tapping the body expands, the small × closes. */}
        <button
          type="button"
          className="fpip-capsule-x"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); closeGuardRef.current = Date.now(); closeMiniPlayer(); }}
          aria-label="Close mini-player"
          title="Close mini-player"
        >
          <X size={12} />
        </button>
        <div className={`fpip-wave ${snap.playing && !snap.loading ? 'live' : ''}`} aria-hidden="true">
          <span /><span /><span /><span />
        </div>
        <div className="fpip-btns">
          <button
            type="button"
            className="icon-btn"
            onClick={() => player.toggle()}
            aria-label={snap.playing ? 'Pause' : 'Play'}
          >
            {snap.playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
          <button type="button" className="icon-btn" onClick={() => player.next()} aria-label="Next">
            <SkipForward size={15} fill="currentColor" />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => { closeMiniPlayer(); ui.setFullPlayerOpen(true); }}
            aria-label="Expand player"
            title="Expand fullscreen"
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={(e) => { e.stopPropagation(); collapseOrClose(); }}
            aria-label={docked && expanded ? 'Collapse mini-player' : 'Close mini-player'}
            title={docked && expanded ? 'Fold back to the island' : 'Close mini-player'}
          >
            {docked && expanded ? <ChevronUp size={14} /> : <X size={14} />}
          </button>
        </div>
      </div>
      <div className="fpip-bar">
        <div className="fpip-bar-fill" style={{ width: `${pct.toFixed(1)}%` }} />
      </div>
    </div>
  );
}
