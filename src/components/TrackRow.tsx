import { memo, useRef, useState } from 'react';
import { Heart, MoreHorizontal, Play, Volume2 } from 'lucide-react';
import type { Track } from '../lib/types';
import { player, usePlayerSelector } from '../player/controller';
import { library, useLibrarySelector } from '../state/library';
import { formatTime } from '../lib/format';
import { kickStreamResolution } from '../lib/api';
import TrackMenu from './TrackMenu';
import Artwork from './Artwork';

/** Long-press delay: iOS's own text-selection gesture starts around 500ms, so
 *  opening a beat earlier wins the press instead of fighting the selection UI. */
const LATE_PRESS_MS = 450;

function TrackRow({ track, index, onPlay, onRemove, showAlbum }: { track: Track; index: number; onPlay?: () => void; onRemove?: () => void; showAlbum?: boolean }) {
  // Selector subscriptions: the 250ms player poll must not re-render every
  // row in a long playlist — only the row whose current/playing/liked flags
  // actually flip re-renders. (usePlayer()/useLibrary() here were the
  // "scrolling a playing playlist feels laggy" report.)
  const isCurrent = usePlayerSelector((s) => s.current?.id === track.id);
  const playingNow = usePlayerSelector((s) => s.current?.id === track.id && s.playing);
  const liked = useLibrarySelector((s) => s.liked.includes(track.id));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const play = () => { if (onPlay) onPlay(); else player.playTrack(track); };

  /**
   * iOS/Android open the sheet menu with a long press — there is no right click.
   * The press has to cancel if the finger moves (that is a scroll), and it must
   * swallow the click that follows so a long press never starts the track.
   */
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  // Time-bounded, not sticky: the flag only has to swallow the click that the
  // long press itself generates. A sticky flag ate the user's *next* tap.
  const suppressUntil = useRef(0);
  const cancelPress = () => {
    if (press.current) { clearTimeout(press.current.timer); press.current = null; }
  };
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    cancelPress();
    press.current = {
      x: t.clientX,
      y: t.clientY,
      timer: setTimeout(() => {
        press.current = null;
        suppressUntil.current = Date.now() + 700;
        try { navigator.vibrate?.(12); } catch { /* not supported */ }
        setMenu({ x: t.clientX, y: t.clientY });
      }, LATE_PRESS_MS),
    };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!press.current) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - press.current.x) > 12 || Math.abs(t.clientY - press.current.y) > 12) cancelPress();
  };
  const handlePlay = () => {
    // A press that opened the menu must not also play the song underneath it.
    if (Date.now() < suppressUntil.current) { suppressUntil.current = 0; return; }
    play();
  };
  return (
    <>
      <div
        className={`track-row ${isCurrent ? 'playing' : ''}`}
        data-ctx-handled="true"
        onClick={handlePlay}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={cancelPress}
        onTouchCancel={cancelPress}
        onMouseEnter={() => kickStreamResolution(track)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }); }}
      >
        <div className="num">{playingNow ? <Volume2 size={15} /> : index + 1}</div>
        <Artwork className="track-thumb" track={track} />
        <div className="track-meta">
          <div className="track-title">{track.title} {track.explicit && <span className="badge" style={{ marginLeft: 6 }}>E</span>}</div>
          <div className="track-artist">{track.artist}{showAlbum && track.album ? ` · ${track.album}` : ''}{track.offline ? ' · offline' : ''}</div>
        </div>
        <div className="track-dur">{track.duration ? formatTime(track.duration) : '—'}</div>
        <div className="track-actions" onClick={(e) => e.stopPropagation()}>
          <button className={`icon-btn ${liked ? 'liked' : ''}`} onClick={() => library.toggleLike(track.id, track)} aria-label="Like"><Heart size={16} fill={liked ? 'currentColor' : 'none'} /></button>
          <button className="icon-btn hide-mobile" onClick={() => player.playNext([track])} aria-label="Play next"><Play size={15} /></button>
          <button className="icon-btn" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY })} aria-label="More"><MoreHorizontal size={17} /></button>
        </div>
      </div>
      {menu && <TrackMenu track={track} x={menu.x} y={menu.y} onClose={() => setMenu(null)} onRemove={onRemove} />}
    </>
  );
}

export default memo(TrackRow);
