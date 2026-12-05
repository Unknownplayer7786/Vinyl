import React, { useEffect, useState } from 'react';
import { Play, Shuffle, Pencil, ListPlus, Clock, Radio, RefreshCw } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useUI } from '../state/ui';
import { player } from '../player/controller';
import { playlistTracks } from '../lib/api';
import { syncNow } from '../lib/sync';
import { toast } from '../state/toast';
import { formatRelative } from '../lib/format';
import type { Track } from '../lib/types';
import TrackRow from '../components/TrackRow';
import { shuffleArray, plural, formatDurationLong } from '../lib/format';

export default function PlaylistPage({ id }: { id: string }) {
  const lib = useLibrary();
  const ui = useUI();
  const local = lib.playlists.find((p) => p.id === id);
  const [remote, setRemote] = useState<{ title: string; author: string; thumbnail?: string; tracks: Track[] } | null>(null);
  const [loading, setLoading] = useState(!local);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (local) return;
    let cancelled = false;
    setLoading(true);
    playlistTracks(id).then((r) => { if (!cancelled) { setRemote(r); setLoading(false); library.addTracks(r.tracks); } })
      .catch(() => { if (!cancelled) { setError('Could not load this playlist.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [id, local]);

  const tracks = local ? library.getTracks(local.trackIds) : remote?.tracks || [];
  const title = local?.name || remote?.title || 'Playlist';
  const cover = local?.cover || local?.trackIds[0] ? (local?.cover || lib.tracks[local!.trackIds[0]]?.thumbnail) : remote?.thumbnail;
  const totalSec = tracks.reduce((s, t) => s + (t.duration || 0), 0);

  if (loading) return <div className="loading-wrap"><div className="spinner" /> Loading playlist…</div>;
  if (error) return <div className="empty">{error}</div>;

  return (
    <div>
      <div className="detail-header">
        <img className="detail-art" src={cover || './vinyl.svg'} alt="" />
        <div className="detail-info">
          <div className="badge accent">Playlist</div>
          <h1>{title}</h1>
          <div className="meta">{local?.description || remote?.author || ''} · {plural(tracks.length, 'track')}{totalSec ? ` · ${formatDurationLong(totalSec)}` : ''}</div>
          <div className="detail-actions">
            <button className="btn" onClick={() => player.playTracks(tracks)} disabled={!tracks.length}><Play size={16} fill="currentColor" /> Play</button>
            <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(tracks))} disabled={!tracks.length}><Shuffle size={15} /> Shuffle</button>
            <button className="btn ghost" onClick={() => player.addToQueue(tracks)} disabled={!tracks.length}><ListPlus size={15} /> Queue</button>
            {local && <button className="btn ghost" onClick={() => ui.setPlaylistEditorId(local.id)}><Pencil size={15} /> Edit</button>}
            {!local && remote && <button className="btn ghost" onClick={() => { library.addTracks(remote.tracks); const p = library.createPlaylist(remote.title, remote.author, remote.tracks.map((t) => t.id), { remoteId: id, remoteKind: 'playlist', autoSync: true }); library.rememberSeen(`playlist:${id}`, remote.tracks.map((t) => t.id)); toast('Saved with auto-sync on — new tracks will appear in For You', 'success'); ui.setPlaylistEditorId(p.id); }}>Save to library</button>}
            {local?.remoteId && (
              <>
                <button className={`btn ${local.autoSync ? 'secondary' : 'ghost'}`} onClick={() => { library.updatePlaylist(local.id, { autoSync: !local.autoSync }); toast(local.autoSync ? 'Auto-sync off' : 'Auto-sync on — new tracks will be pulled automatically', 'info'); }} title="Automatically pull new tracks added to the remote playlist">
                  <Radio size={15} /> Auto-sync {local.autoSync ? 'on' : 'off'}
                </button>
                <button className="btn ghost" onClick={() => syncNow()} disabled={lib.sync.running}><RefreshCw size={15} className={lib.sync.running ? 'vinyl-spin' : ''} /> Sync now</button>
              </>
            )}
          </div>
          {local?.remoteId && (
            <div className="meta" style={{ marginTop: 8 }}>
              <Radio size={12} style={{ verticalAlign: -2 }} /> Mirrored from remote · {local.lastSyncAt ? `last synced ${formatRelative(local.lastSyncAt)}` : 'not synced yet'}
            </div>
          )}
        </div>
      </div>
      {tracks.length ? (
        <div className="track-list">
          {tracks.map((t, i) => <TrackRow key={`${t.id}-${i}`} track={t} index={i} onPlay={() => player.playTracks(tracks, i)} onRemove={local ? () => library.removeFromPlaylist(local.id, t.id) : undefined} />)}
        </div>
      ) : <div className="empty"><Clock size={34} /><div>This playlist is empty. Add tracks from search or the track menu.</div></div>}
    </div>
  );
}
