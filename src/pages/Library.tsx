import React, { useEffect, useMemo, useState } from 'react';
import { Heart, ListMusic, Disc3, User, HardDrive, Download, Plus, Play, Shuffle } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useRoute, navigate } from '../state/router';
import { useUI } from '../state/ui';
import { player } from '../player/controller';
import TrackRow from '../components/TrackRow';
import Section from '../components/Section';
import { shuffleArray, plural } from '../lib/format';

export default function LibraryPage() {
  const lib = useLibrary();
  const route = useRoute();
  const ui = useUI();
  const [tab, setTab] = useState(route.query.get('tab') || 'playlists');
  // The page stays mounted across /library?tab=… navigations, so the tab has
  // to follow the URL rather than only seeding state on first mount.
  const urlTab = route.query.get('tab');
  useEffect(() => { if (urlTab && urlTab !== tab) setTab(urlTab); }, [urlTab]);
  const likedTracks = library.getTracks(lib.liked);
  const localTracks = Object.values(lib.tracks).filter((t) => t.source === 'local');
  const offlineTracks = Object.values(lib.tracks).filter((t) => t.offline && t.source !== 'local');

  const albums = useMemo(() => {
    const map = new Map<string, { title: string; artist: string; thumbnail?: string; ids: string[] }>();
    for (const t of Object.values(lib.tracks)) {
      if (!t.album) continue;
      const key = `${t.album}::${t.artist}`;
      if (!map.has(key)) map.set(key, { title: t.album, artist: t.artist, thumbnail: t.thumbnail, ids: [] });
      map.get(key)!.ids.push(t.id);
    }
    return Array.from(map.values());
  }, [lib.tracks]);

  const artists = useMemo(() => {
    const map = new Map<string, { name: string; thumbnail?: string; ids: string[] }>();
    for (const t of Object.values(lib.tracks)) {
      if (!map.has(t.artist)) map.set(t.artist, { name: t.artist, thumbnail: t.thumbnail, ids: [] });
      map.get(t.artist)!.ids.push(t.id);
    }
    return Array.from(map.values()).sort((a, b) => b.ids.length - a.ids.length);
  }, [lib.tracks]);

  const tabs = [
    { id: 'playlists', label: 'Playlists', icon: ListMusic },
    { id: 'liked', label: 'Liked', icon: Heart },
    { id: 'albums', label: 'Albums', icon: Disc3 },
    { id: 'artists', label: 'Artists', icon: User },
    { id: 'local', label: 'Local', icon: HardDrive },
    { id: 'downloads', label: 'Downloads', icon: Download },
  ];

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Library</h1><div className="page-sub">{plural(Object.keys(lib.tracks).length, 'track')} · {plural(lib.playlists.length, 'playlist')}</div></div>
        <button className="btn" onClick={() => ui.setPlaylistEditorId('new')}><Plus size={16} /> New playlist</button>
      </div>
      <div className="tabs">
        {tabs.map((t) => <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}><t.icon size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{t.label}</button>)}
      </div>

      {tab === 'playlists' && (
        <div className="card-grid">
          <div className="card" onClick={() => setTab('liked')}>
            <div className="card-art-wrap" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, var(--accent), #ffb86b)', color: '#14101a' }}><Heart size={48} fill="currentColor" /></div>
            <div className="card-title">Liked songs</div><div className="card-sub">{plural(likedTracks.length, 'track')}</div>
          </div>
          {lib.playlists.map((p) => {
            const cover = p.cover || lib.tracks[p.trackIds[0]]?.thumbnail;
            return (
              <div key={p.id} className="card" onClick={() => navigate(`/playlist/${encodeURIComponent(p.id)}`)}>
                <div className="card-art-wrap"><img className="card-art" src={cover || './vinyl.svg'} alt="" loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} /></div>
                <div className="card-title">{p.name}</div><div className="card-sub">{plural(p.trackIds.length, 'track')}</div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'liked' && (
        likedTracks.length ? (
          <>
            <div className="detail-actions" style={{ marginBottom: 18 }}>
              <button className="btn" onClick={() => player.playTracks(likedTracks)}><Play size={16} fill="currentColor" /> Play</button>
              <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(likedTracks))}><Shuffle size={15} /> Shuffle</button>
            </div>
            <div className="track-list">{likedTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(likedTracks, i)} onRemove={() => library.toggleLike(t.id)} />)}</div>
          </>
        ) : <div className="empty"><Heart size={36} /><div>No liked songs yet. Tap the heart on any track.</div></div>
      )}

      {tab === 'albums' && (
        albums.length ? <div className="card-grid">{albums.map((a) => (
          <div key={a.title + a.artist} className="card" onClick={() => player.playTracks(library.getTracks(a.ids))}>
            <div className="card-art-wrap"><img className="card-art" src={a.thumbnail || './vinyl.svg'} alt="" loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} /></div><div className="card-title">{a.title}</div><div className="card-sub">{a.artist}</div>
          </div>
        ))}</div> : <div className="empty"><Disc3 size={36} /><div>Albums appear here as you save tracks with album metadata.</div></div>
      )}

      {tab === 'artists' && (
        artists.length ? <div className="card-grid">{artists.map((a) => (
          <div key={a.name} className="card" onClick={() => player.playTracks(library.getTracks(a.ids))}>
            <div className="card-art-wrap" style={{ borderRadius: '50%' }}><img className="card-art" src={a.thumbnail || './vinyl.svg'} alt="" loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} /></div><div className="card-title">{a.name}</div><div className="card-sub">{plural(a.ids.length, 'track')}</div>
          </div>
        ))}</div> : <div className="empty"><User size={36} /><div>No artists yet.</div></div>
      )}

      {tab === 'local' && (
        localTracks.length ? <div className="track-list">{localTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(localTracks, i)} onRemove={() => library.removeTrack(t.id)} />)}</div>
          : <div className="empty"><HardDrive size={36} /><div>Import local files from the <a onClick={() => navigate('/local')} style={{ cursor: 'pointer' }}>Local files</a> page or drag & drop anywhere.</div></div>
      )}

      {tab === 'downloads' && (
        offlineTracks.length ? <div className="track-list">{offlineTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(offlineTracks, i)} />)}</div>
          : <div className="empty"><Download size={36} /><div>Save tracks offline from the track menu.</div></div>
      )}
    </div>
  );
}
