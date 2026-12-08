import { useState } from 'react';
import { Heart, MoreHorizontal, Play, Volume2 } from 'lucide-react';
import type { Track } from '../lib/types';
import { player, usePlayer } from '../player/controller';
import { library, useLibrary } from '../state/library';
import { formatTime } from '../lib/format';
import { kickStreamResolution } from '../lib/api';
import TrackMenu from './TrackMenu';
import Artwork from './Artwork';

export default function TrackRow({ track, index, onPlay, onRemove, showAlbum }: { track: Track; index: number; onPlay?: () => void; onRemove?: () => void; showAlbum?: boolean }) {
  const snap = usePlayer();
  const lib = useLibrary();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const isCurrent = snap.current?.id === track.id;
  const liked = lib.liked.includes(track.id);
  const play = () => { if (onPlay) onPlay(); else player.playTrack(track); };
  return (
    <>
      <div
        className={`track-row ${isCurrent ? 'playing' : ''}`}
        data-ctx-handled="true"
        onClick={play}
        onMouseEnter={() => kickStreamResolution(track)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }); }}
      >
        <div className="num">{isCurrent && snap.playing ? <Volume2 size={15} /> : index + 1}</div>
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
