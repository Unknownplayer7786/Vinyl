import React, { useEffect, useState } from 'react';
import { Play, Shuffle, ListPlus, User, Search, UserPlus, UserCheck } from 'lucide-react';
import { channelTracks, search } from '../lib/api';
import { library, useLibrary } from '../state/library';
import { toast } from '../state/toast';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import type { Track } from '../lib/types';
import TrackRow from '../components/TrackRow';
import { shuffleArray, plural } from '../lib/format';

export default function ArtistPage({ id }: { id: string }) {
  const lib = useLibrary();
  const [data, setData] = useState<{ name: string; avatar?: string; description?: string; tracks: Track[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [isChannel, setIsChannel] = useState(false);
  const following = lib.following.some((f) => f.id === id);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    channelTracks(id).then((r) => { if (!cancelled) { setData(r); setIsChannel(true); setLoading(false); library.addTracks(r.tracks); } })
      .catch(async () => {
        try {
          const res = await search(id, 'songs');
          const tracks = res.map((r) => r.track!).filter(Boolean);
          if (!cancelled) { setData({ name: tracks[0]?.artist || id, tracks }); setIsChannel(false); setLoading(false); }
        } catch { if (!cancelled) setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [id]);
  const toggleFollow = () => {
    if (!data) return;
    if (following) { library.unfollowArtist(id); toast(`Unfollowed ${data.name}`, 'info'); }
    else {
      library.followArtist({ id, name: data.name, thumbnail: data.avatar });
      library.rememberSeen(`artist:${id}`, data.tracks.map((t) => t.id));
      toast(`Following ${data.name} — new releases will land in For You`, 'success');
    }
  };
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
            {isChannel && (
              <button className={`btn ${following ? 'secondary' : 'ghost'}`} onClick={toggleFollow} title="Follow to get new releases in your release radar">
                {following ? <UserCheck size={15} /> : <UserPlus size={15} />} {following ? 'Following' : 'Follow'}
              </button>
            )}
            <button className="btn ghost" onClick={() => navigate(`/search?q=${encodeURIComponent(data.name)}`)}><Search size={15} /> Search artist</button>
          </div>
        </div>
      </div>
      {data.tracks.length ? <div className="track-list">{data.tracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(data.tracks, i)} />)}</div>
        : <div className="empty">No tracks found. Try searching the artist.</div>}
    </div>
  );
}
