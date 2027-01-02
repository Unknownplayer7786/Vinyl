import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Heart, MoreHorizontal, Loader2, ListMusic, Users } from 'lucide-react';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { usePlayer, player } from '../player/controller';
import { useLibrary, library, useSettings } from '../state/library';
import { useUI } from '../state/ui';
import { formatTime } from '../lib/format';
import { extractPalette, type AlbumPalette } from '../lib/color';
import { useListenRoom } from '../lib/listenTogether';
import LyricsPanel from './LyricsPanel';
import QueuePanel from './QueuePanel';
import EqPanel from './EqPanel';
import Visualizer from './Visualizer';
import TrackMenu from './TrackMenu';
import VinylTurntable from './VinylTurntable';
import WaveformBar from './WaveformBar';

export default function FullPlayer() {
  const snap = usePlayer();
  const showSpin = useDelayedFlag(!!snap.loading, 300);
  const lib = useLibrary();
  const settings = useSettings();
  const ui = useUI();
  const room = useListenRoom();
  const t = snap.current;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [palette, setPalette] = useState<AlbumPalette | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const swipeX = useRef<number | null>(null);
  const drag = useRef<{ startX: number; startY: number; lastY: number; lastT: number; v: number; p: number; pointerId: number; active: boolean; fromBody: boolean } | null>(null);
  // Keep the body mounted through the close transition, then unmount it: a
  // closed sheet must not run lyrics timers, a long queue or a canvas loop.
  const [renderBody, setRenderBody] = useState(ui.fullPlayerOpen);
  useEffect(() => {
    if (ui.fullPlayerOpen) { setRenderBody(true); return; }
    const id = setTimeout(() => setRenderBody(false), 540);
    return () => clearTimeout(id);
  }, [ui.fullPlayerOpen]);

  useEffect(() => {
    if (!t?.thumbnail || !settings.dynamicTheme) { setPalette(null); return; }
    let cancelled = false;
    // Palette extraction loads and decodes the cover image and reads it through
    // a canvas — hundreds of milliseconds on a cold image. Doing that in the
    // same commit as the sheet mounting made the first open of the player feel
    // stuck; running it when the browser is idle lets the sheet animate in
    // immediately and the colours arrive a beat later.
    const run = () => {
      extractPalette(t.thumbnail as string)
        .then((p) => { if (!cancelled) setPalette(p); })
        .catch(() => {});
    };
    const idle = typeof requestIdleCallback === 'function'
      ? requestIdleCallback(run, { timeout: 400 })
      : setTimeout(run, 60);
    return () => {
      cancelled = true;
      if (typeof cancelIdleCallback === 'function' && typeof idle === 'number') cancelIdleCallback(idle);
      else clearTimeout(idle as ReturnType<typeof setTimeout>);
    };
  }, [t?.id, t?.thumbnail, settings.dynamicTheme]);

  const liked = t ? lib.liked.includes(t.id) : false;
  const RepeatIcon = snap.repeat === 'one' ? Repeat1 : Repeat;
  const dur = snap.duration || t?.duration || 0;
  const pct = dur > 0 ? Math.min(100, (snap.time / dur) * 100) : 0;
  const bufferedPct = dur > 0 ? Math.min(100, ((snap.time + (snap.bufferedAhead || 0)) / dur) * 100) : pct;

  const DRAG_SLOP = 6;
  const setSheetP = (p: number) => {
    document.documentElement.style.setProperty('--sheet-p', String(p));
    if (drag.current) drag.current.p = p;
  };
  const endDrag = useCallback((commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (!d.active) return;
    delete document.documentElement.dataset.sheetDragging;
    if (!commit) { setSheetP(1); return; }
    if (d.p < 0.78 || d.v > 0.42) ui.setFullPlayerOpen(false);
    else setSheetP(1);
  }, [ui]);

  /**
   * Top-edge & header drag-to-minimize:
   * Allows pulling smoothly downward from ANYWHERE along the entire top edge,
   * pill tab, or header region (while preserving crisp button clicks on the
   * ChevronDown arrow and More menu).
   */
  const onTopZonePointerDown = (e: React.PointerEvent) => {
    if (!ui.fullPlayerOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [role="button"], [role="slider"]')) return;
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastT: performance.now(),
      v: 0,
      p: 1,
      pointerId: e.pointerId,
      active: false,
      fromBody: false,
    };
  };

  /**
   * Secondary overscroll pull-down from upper sheet body when scrollTop === 0
   * (excluding turntable disc scrub, sliders, lyrics scroll, and buttons).
   */
  const onUpperBodyPointerDown = (e: React.PointerEvent) => {
    if (!ui.fullPlayerOpen) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, a, input, select, textarea, .fp-vinyl-disc, .fp-right, [role="button"], [role="slider"]')) return;
    const bodyScroll = bodyRef.current?.scrollTop || 0;
    const leftScroll = leftRef.current?.scrollTop || 0;
    if (bodyScroll > 2 || leftScroll > 2) return;
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      lastT: performance.now(),
      v: 0,
      p: 1,
      pointerId: e.pointerId,
      active: false,
      fromBody: true,
    };
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = Math.abs(e.clientX - d.startX);
      const dyRaw = e.clientY - d.startY;
      if (!d.active) {
        // Abort if user is swiping horizontally or scrolling upward inside body
        if (d.fromBody && (dyRaw < -6 || dx > Math.max(12, dyRaw * 1.1))) {
          drag.current = null;
          return;
        }
        if (dyRaw < DRAG_SLOP) return;
        d.active = true;
        document.documentElement.dataset.sheetDragging = 'true';
      }
      const dy = Math.max(0, dyRaw);
      const now = performance.now();
      const dt = Math.max(1, now - d.lastT);
      d.v = (e.clientY - d.lastY) / dt;
      d.lastY = e.clientY;
      d.lastT = now;
      const p = Math.max(0, Math.min(1, 1 - dy / (window.innerHeight * 0.82)));
      setSheetP(p);
    };
    const up = (e: PointerEvent) => {
      if (drag.current && e.pointerId === drag.current.pointerId) endDrag(true);
    };
    const cancel = () => endDrag(false);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
    };
  }, [endDrag]);

  useEffect(() => {
    if (!ui.fullPlayerOpen) { drag.current = null; delete document.documentElement.dataset.sheetDragging; }
  }, [ui.fullPlayerOpen]);

  const closedProps = ui.fullPlayerOpen ? {} : ({ inert: '' } as any);
  const bgStyle = palette
    ? ({
        ['--fp-c1' as any]: palette.accent,
        ['--fp-c2' as any]: palette.secondary,
        ['--fp-c3' as any]: palette.tertiary,
      } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={`full-player ${ui.fullPlayerOpen ? 'open' : ''}`}
      aria-hidden={!ui.fullPlayerOpen}
      data-ctx-track-id={t?.id || ''}
      style={bgStyle}
      {...closedProps}
    >
      <div className="fp-bg">
        {t?.thumbnail && (
          <img
            key={t.id}
            className="fp-glow-art"
            src={t.thumbnail}
            alt=""
            aria-hidden="true"
            draggable={false}
            onError={(e) => { e.currentTarget.remove(); }}
          />
        )}
      </div>
      <div className="fp-top-drag-zone" onPointerDown={onTopZonePointerDown}>
        <div className="fp-grabber" aria-hidden="true" />
        <div className="fp-header">
          <button className="icon-btn" onClick={() => ui.setFullPlayerOpen(false)} aria-label="Close"><ChevronDown size={24} /></button>
          <div style={{ textAlign: 'center', pointerEvents: 'none' }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.5, color: 'var(--muted)', fontWeight: 700 }}>Now playing</div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{t?.album || 'Vinyl'}</div>
          </div>
          <button className="icon-btn" onClick={(e) => t && setMenu({ x: e.clientX, y: e.clientY })} aria-label="More"><MoreHorizontal size={22} /></button>
        </div>
      </div>
      {renderBody && <div className="fp-body" ref={bodyRef} onPointerDown={onUpperBodyPointerDown}>
        <div
          className="fp-left"
          ref={leftRef}
          style={{ touchAction: 'pan-y' }}
          onPointerDown={(e) => { swipeX.current = e.clientX; }}
          onPointerUp={(e) => {
            const start = swipeX.current; swipeX.current = null;
            if (start == null) return;
            const dx = e.clientX - start;
            if (Math.abs(dx) < 60) return;          // a tap, not a swipe
            if (dx < 0) player.next(); else player.prev();  // swipe ↙ next, swipe → back
          }}
          onPointerCancel={() => { swipeX.current = null; }}
        >
          <VinylTurntable
            track={t}
            playing={snap.playing}
            loading={snap.loading}
            pct={pct}
            duration={dur}
            time={snap.time}
          />
          <div className="fp-info">
            <h2 className="fp-title">{t?.title || 'Nothing playing'}</h2>
            <div className="fp-artist">{t?.artist || '—'}</div>
          </div>
          <Visualizer playing={snap.playing} trackId={t?.id} colorHint={palette?.accent} />
          <div className="fp-progress">
            <span className="time">{formatTime(snap.time)}</span>
            <WaveformBar
              track={t}
              pct={pct}
              bufferedPct={bufferedPct}
              duration={dur}
              sbSegments={snap.sbSegments}
            >
              <input
                className="progress-range"
                style={{ ['--pct' as any]: pct }}
                type="range"
                min={0}
                max={dur}
                step={0.1}
                value={snap.time}
                onChange={(e) => player.seek(Number(e.target.value))}
                disabled={!t}
                aria-label="Seek"
              />
            </WaveformBar>
            <span className="time">{formatTime(dur)}</span>
          </div>
          <div className="fp-controls">
            <button className={`icon-btn ${snap.shuffle ? 'active' : ''}`} onClick={() => player.setShuffle(!snap.shuffle)} aria-label="Shuffle"><Shuffle size={20} /></button>
            <button className="icon-btn" onClick={() => player.prev()} aria-label="Previous"><SkipBack size={26} fill="currentColor" /></button>
            <button
              className={`fp-play${showSpin ? ' is-loading' : ''}`}
              onClick={() => player.toggle()}
              aria-label={snap.playing ? 'Pause' : 'Play'}
              aria-busy={snap.loading}
            >
              {showSpin ? <Loader2 size={26} className="vinyl-spin" /> : snap.playing ? <Pause size={28} fill="currentColor" /> : <Play size={28} fill="currentColor" style={{ marginLeft: 3 }} />}
            </button>
            <button className="icon-btn" onClick={() => player.next()} aria-label="Next"><SkipForward size={26} fill="currentColor" /></button>
            <button className={`icon-btn ${snap.repeat !== 'off' ? 'active' : ''}`} onClick={() => player.setRepeat(snap.repeat === 'off' ? 'all' : snap.repeat === 'all' ? 'one' : 'off')} aria-label="Repeat"><RepeatIcon size={20} /></button>
          </div>
          <div className="fp-utility-row">
            <button className={`icon-btn ${liked ? 'liked' : ''}`} onClick={() => t && library.toggleLike(t.id, t)} aria-label="Like"><Heart size={20} fill={liked ? 'currentColor' : 'none'} /></button>
            <button className="icon-btn" onClick={() => ui.setPlayerTab('lyrics')} aria-label="Lyrics"><ListMusic size={20} /></button>
            <button
              type="button"
              className={`chip fp-pill ${room.active ? 'active' : ''}`}
              onClick={() => ui.setListenRoomOpen(true)}
              aria-label="Listen Together"
            >
              <Users size={14} />
              <span>{room.active ? `Room ${room.code}` : 'Listen Together'}</span>
            </button>
            {settings.showCodecInfo && snap.codec && (
              <button
                type="button"
                className={`badge ${/flac|lossless/i.test(snap.codec) ? 'lossless' : ''}`}
                title="Audio source — tap for stream info"
                aria-label={`Stream info: ${snap.codec}`}
                onClick={() => ui.setStreamInfoOpen(true)}
              >{snap.codec}</button>
            )}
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
