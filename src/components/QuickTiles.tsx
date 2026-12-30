import { Play, Pause } from 'lucide-react';
import type { Track } from '../lib/types';
import { player, usePlayer } from '../player/controller';
import Artwork from './Artwork';

/**
 * Spotify-style greeting quick-pick tiles ("jump back in"): wide, short
 * rows with artwork at the left edge and a play button that fades in on
 * hover. Sits directly under the Home hero; the tile is one tap target,
 * the button mirrors TrackCard's toggle-current-track behaviour.
 */
export default function QuickTiles({ tracks, onPlay }: { tracks: Track[]; onPlay: (index: number) => void }) {
  const snap = usePlayer();
  if (!tracks.length) return null;

  return (
    <div className="quick-tiles" role="group" aria-label="Jump back in">
      {tracks.map((track, i) => {
        const isCurrent = snap.current?.id === track.id;
        const isPlaying = isCurrent && snap.playing;
        const activate = () => {
          if (isCurrent) { void player.toggle(); return; }
          onPlay(i);
        };
        return (
          <div
            key={track.id}
            className={`quick-tile${isPlaying ? ' playing' : ''}`}
            role="button"
            tabIndex={0}
            onClick={activate}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
            }}
            aria-label={`${isPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
          >
            <Artwork className="quick-thumb" track={track} />
            <span className="quick-tile-title">{track.title}</span>
            <button
              type="button"
              className="quick-play"
              onClick={(e) => { e.stopPropagation(); activate(); }}
              aria-label={`${isPlaying ? 'Pause' : 'Play'} ${track.title}`}
            >
              {isPlaying
                ? <Pause size={18} fill="currentColor" />
                : <Play size={18} fill="currentColor" />}
            </button>
          </div>
        );
      })}
    </div>
  );
}
