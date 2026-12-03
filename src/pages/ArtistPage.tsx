import React, { useEffect, useState } from 'react';
import { Play, Shuffle, ListPlus, User, Search } from 'lucide-react';
import { channelTracks, search } from '../lib/api';
import { library } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import type { Track } from '../lib/types';
import TrackRow from '../components/TrackRow';
import { shuffleArray, plural } from '../lib/format';

export default function ArtistPage({ id }: { id: string }) {
  const [data, setData] = useState<{ name: string; avatar?: string; description?: string; tracks: Track[] } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    channelTracks(id).then((r) => { if (!cancelled) { setData(r); setLoading(false); library.addTracks(r.tracks); } })
      .catch(async () => {
        try {
          const res = await search(id, 'songs');
          const tracks = res.map((r) => r.track!).filter(Boolean);
          if (!cancelled) { setData({ name: id, tracks }); setLoading(false); }
        } catch { if (!cancelled) setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [id]);
  if (loading) return <div className="loading-wrap"><div className="spinner" /> Loading artist…</div>;
  if (!data) return <div className="empty"><User size={34} /><div>Artist not found.</div></div>;
  return (
    <div>
      <div className="detail-header">
        <img className="detail-art" src={data.avatar || './vinyl.svg'} alt="" style={{ borderRadius: '50%' }} />
        <div className="detail-info">
          <div className="badge accent">Artist</div>
          <h1>{data.name}</h1>
          <div className="meta">{plural(data.tracks.length, 'track')}{data.description ? ` · ${data.description.slice(0, 120)}` : ''}</div>
          <div className="detail-actions">
            <button className="btn" onClick={() => player.playTracks(data.tracks)} disabled={!data.tracks.length}><Play size={16} fill="currentColor" /> Play</button>
            <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(data.tracks))} disabled={!data.tracks.length}><Shuffle size={15} /> Shuffle</button>
            <button className="btn ghost" onClick={() => player.addToQueue(data.tracks)} disabled={!data.tracks.length}><ListPlus size={15} /> Queue</button>
            <button className="btn ghost" onClick={() => navigate(`/search?q=${encodeURIComponent(data.name)}`)}><Search size={15} /> Search artist</button>
          </div>
        </div>
      </div>
      {data.tracks.length ? <div className="track-list">{data.tracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(data.tracks, i)} />)}</div>
        : <div className="empty">No tracks found. Try searching the artist.</div>}
    </div>
  );
}
