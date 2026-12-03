import React from 'react';
import { Play } from 'lucide-react';
import type { Track } from '../lib/types';
import { player } from '../player/controller';

export default function TrackCard({ track, onPlay }: { track: Track; onPlay?: () => void }) {
  const play = (e: React.MouseEvent) => { e.stopPropagation(); if (onPlay) onPlay(); else player.playTrack(track); };
  return (
    <div className="card" onClick={play}>
      <img className="card-art" src={track.thumbnail || './vinyl.svg'} alt="" loading="lazy" />
      <button className="card-play" onClick={play} aria-label="Play"><Play size={20} fill="currentColor" /></button>
      <div className="card-title">{track.title}</div>
      <div className="card-sub">{track.artist}</div>
    </div>
  );
}
