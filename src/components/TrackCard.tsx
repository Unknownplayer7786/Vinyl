import React, { useState } from 'react';
import { Play, MoreHorizontal } from 'lucide-react';
import type { Track } from '../lib/types';
import { player } from '../player/controller';
import { formatTime } from '../lib/format';
import { kickStreamResolution } from '../lib/api';
import Artwork from './Artwork';
import TrackMenu from './TrackMenu';

const SOURCE_TAG: Partial<Record<Track['source'], string>> = {
  audius: 'Audius',
  jamendo: 'Jamendo',
  subsonic: 'Server',
  jellyfin: 'Jellyfin',
};

export default function TrackCard({ track, onPlay }: { track: Track; onPlay?: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const play = (e: React.MouseEvent) => { e.stopPropagation(); if (onPlay) onPlay(); else player.playTrack(track); };
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.right - 180, y: r.bottom + 6 });
  };
  const tag = SOURCE_TAG[track.source];

  return (
    <>
      <div
        className="card"
        data-ctx-handled="true"
        onClick={play}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }); }}
        onMouseEnter={() => kickStreamResolution(track)}
        onFocus={() => kickStreamResolution(track)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (onPlay) onPlay(); else player.playTrack(track); } }}
        aria-label={`Play ${track.title} by ${track.artist}`}
      >
        <div className="card-art-wrap">
          <Artwork className="card-art" track={track} />
          {tag && <span className="card-source-tag">{tag}</span>}
          <button
            type="button"
            className="card-more"
            onClick={openMenu}
            aria-label={`More options for ${track.title}`}
            title="More options"
          >
            <MoreHorizontal size={17} />
          </button>
          {!!track.duration && <span className="card-duration">{formatTime(track.duration)}</span>}
          <button type="button" className="card-play" onClick={play} aria-label={`Play ${track.title}`}><Play size={20} fill="currentColor" /></button>
        </div>
        <div className="card-title">{track.title}</div>
        <div className="card-sub">{track.artist}</div>
      </div>
      {menu && <TrackMenu track={track} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </>
  );
}
