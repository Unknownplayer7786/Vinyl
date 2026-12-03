import React from 'react';
import { History as HistoryIcon, Trash2, Play } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { player } from '../player/controller';
import { formatRelative, formatTime, plural } from '../lib/format';
import TrackRow from '../components/TrackRow';

export default function History() {
  const lib = useLibrary();
  const entries = lib.history.map((h) => ({ ...h, track: lib.tracks[h.trackId] })).filter((x) => x.track);
  const unique = Array.from(new Map(entries.map((e) => [e.track!.id, e])).values());
  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">History</h1><div className="page-sub">{plural(entries.length, 'play')} recorded on this device.</div></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {unique.length > 0 && <button className="btn" onClick={() => player.playTracks(unique.map((e) => e.track!))}><Play size={16} fill="currentColor" /> Play recent</button>}
          <button className="btn secondary" onClick={() => library.clearHistory()}><Trash2 size={15} /> Clear</button>
        </div>
      </div>
      {entries.length ? (
        <div className="track-list">
          {entries.slice(0, 200).map((e, i) => (
            <div key={`${e.trackId}-${e.at}`} style={{ position: 'relative' }}>
              <TrackRow track={e.track!} index={i} onPlay={() => player.playTrack(e.track!)} />
              <div style={{ position: 'absolute', right: 12, top: -6, fontSize: 10.5, color: 'var(--faint)' }}>{formatRelative(e.at)} · {formatTime(e.seconds)}</div>
            </div>
          ))}
        </div>
      ) : <div className="empty"><HistoryIcon size={36} /><div>Nothing here yet. Start listening!</div></div>}
    </div>
  );
}
