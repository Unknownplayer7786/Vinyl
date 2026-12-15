import { useEffect, useState } from 'react';
import { Play, Shuffle, ListPlus, Disc3, Download } from 'lucide-react';
import { playlistTracks } from '../lib/api';
import { library } from '../state/library';
import { player } from '../player/controller';
import type { Track } from '../lib/types';
import TrackRow from '../components/TrackRow';
import { shuffleArray, plural, formatDurationLong } from '../lib/format';
import { pinTracksOffline } from '../lib/offlineVault';
import { toast } from '../state/toast';
import ArtImg from '../components/ArtImg';

export default function AlbumPage({ id }: { id: string }) {
  const [data, setData] = useState<{ title: string; author: string; thumbnail?: string; tracks: Track[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    playlistTracks(id).then((r) => { if (!cancelled) { setData(r); setLoading(false); library.addTracks(r.tracks); } })
      .catch(() => { if (!cancelled) { setError('Could not load this album.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [id]);
  if (loading) return <div className="loading-wrap"><div className="spinner" /> Loading album…</div>;
  if (error || !data) return <div className="empty"><Disc3 size={34} /><div>{error || 'Album not found.'}</div></div>;
  const total = data.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  return (
    <div>
      <div className="detail-header">
        <ArtImg className="detail-art" src={data.thumbnail} alt="" />
        <div className="detail-info">
          <div className="badge accent">Album</div>
          <h1>{data.title}</h1>
          <div className="meta">{data.author} · {plural(data.tracks.length, 'track')}{total ? ` · ${formatDurationLong(total)}` : ''}</div>
          <div className="detail-actions">
            <button className="btn" onClick={() => player.playTracks(data.tracks)}><Play size={16} fill="currentColor" /> Play</button>
            <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(data.tracks))}><Shuffle size={15} /> Shuffle</button>
            <button className="btn ghost" onClick={() => player.addToQueue(data.tracks)}><ListPlus size={15} /> Queue</button>
            <button className="btn ghost" onClick={() => { library.addTracks(data.tracks); const p = library.createPlaylist(data.title, data.author, data.tracks.map((t) => t.id)); toast(`Saved “${p.name}” to your library`, 'success'); }}>Save to library</button>
            <button className="btn ghost" onClick={() => { library.addTracks(data.tracks); void pinTracksOffline(data.tracks, data.title); }}><Download size={15} /> Save offline</button>
          </div>
        </div>
      </div>
      <div className="track-list">{data.tracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(data.tracks, i)} />)}</div>
    </div>
  );
}
