import React from 'react';
import { Play } from 'lucide-react';
import type { Track } from '../lib/types';
import { player } from '../player/controller';
import { formatTime } from '../lib/format';
import Artwork from './Artwork';

export default function TrackCard({ track, onPlay }: { track: Track; onPlay?: () => void }) {
  const play = (e: React.MouseEvent) => { e.stopPropagation(); if (onPlay) onPlay(); else player.playTrack(track); };
  return (
    <div className="card" onClick={play} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (onPlay) onPlay(); else player.playTrack(track); } }}
      aria-label={`Play ${track.title} by ${track.artist}`}>
      <div className="card-art-wrap">
        <Artwork className="card-art" track={track} />
        {!!track.duration && <span className="card-duration">{formatTime(track.duration)}</span>}
        <button className="card-play" onClick={play} aria-label={`Play ${track.title}`}><Play size={20} fill="currentColor" /></button>
      </div>
      <div className="card-title">{track.title}</div>
      <div className="card-sub">{track.artist}</div>
    </div>
  );
}
