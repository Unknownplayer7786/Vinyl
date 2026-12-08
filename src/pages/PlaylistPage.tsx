import React, { useEffect, useState } from 'react';
import { Play, Clock, Radio, MoreHorizontal, Shuffle, ListStart, ListPlus, BookmarkPlus, Download } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useLibrary, library } from '../state/library';
import { navigate } from '../state/router';
import { player } from '../player/controller';
import { playlistTracks } from '../lib/api';
import { toast } from '../state/toast';
import { formatRelative, shuffleArray, plural, formatDurationLong } from '../lib/format';
import { pinTracksOffline } from '../lib/offlineVault';
import type { Track } from '../lib/types';
import TrackRow from '../components/TrackRow';
import PlaylistMenu from '../components/PlaylistMenu';

export default function PlaylistPage({ id }: { id: string }) {
  const lib = useLibrary();
  const local = lib.playlists.find((p) => p.id === id);
  const [remote, setRemote] = useState<{ title: string; author: string; thumbnail?: string; tracks: Track[] } | null>(null);
  const [loading, setLoading] = useState(!local);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (local) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    playlistTracks(id)
      .then((r) => { if (!cancelled) { setRemote(r); setLoading(false); library.addTracks(r.tracks); } })
      .catch(() => { if (!cancelled) { setError('Could not load this playlist.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [id, local]);

  const tracks = local ? library.getTracks(local.trackIds) : remote?.tracks || [];
  // Warm the first few streams as soon as a playlist renders so the first tap
  // starts instantly instead of buffering.
  const warmKey = tracks.slice(0, 3).map((t) => t.id).join(',');
  useEffect(() => {
    if (!warmKey) return;
    const timer = setTimeout(() => { player.prewarmQueueEntry(tracks[0]?.id); }, 350);
    return () => clearTimeout(timer);
  }, [warmKey]);
  const title = local?.name || remote?.title || 'Playlist';
  const cover = local?.cover || (local?.trackIds[0] ? lib.tracks[local.trackIds[0]]?.thumbnail : remote?.thumbnail);
  const totalSec = tracks.reduce((s, t) => s + (t.duration || 0), 0);

  if (loading) return <div className="loading-wrap"><div className="spinner" /> Loading playlist…</div>;
  if (error && !local) return <div className="empty">{error}</div>;

  const openMore = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 6 });
  };

  return (
    <div>
      <div className="detail-header">
        <img
          className="detail-art"
          src={cover || './vinyl.svg'}
          alt=""
          onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }}
        />
        <div className="detail-info">
          <div className="badge accent">Playlist</div>
          <h1>{title}</h1>
          <div className="meta">
            {(local?.description || remote?.author) ? `${local?.description || remote?.author} · ` : ''}
            {plural(tracks.length, 'track')}{totalSec ? ` · ${formatDurationLong(totalSec)}` : ''}
          </div>
          <div className="detail-actions">
            <button className="btn" onClick={() => player.playTracks(tracks)} disabled={!tracks.length}>
              <Play size={16} fill="currentColor" /> Play
            </button>
            {!local && remote && (
              <button
                className="btn secondary"
                onClick={() => {
                  library.addTracks(remote.tracks);
                  library.createPlaylist(remote.title, remote.author, remote.tracks.map((t) => t.id), { remoteId: id, remoteKind: 'playlist', autoSync: true });
                  library.rememberSeen(`playlist:${id}`, remote.tracks.map((t) => t.id));
                  toast('Saved with auto-sync on — new tracks will appear in For You', 'success');
                }}
              >
                <BookmarkPlus size={15} /> Save to library
              </button>
            )}
            <button className="btn secondary" onClick={openMore} aria-label="More options">
              <MoreHorizontal size={17} /> More
            </button>
          </div>
          {local?.remoteId && (
            <div className="meta" style={{ marginTop: 8 }}>
              <Radio size={12} style={{ verticalAlign: -2 }} /> Mirrored from remote · Auto-sync {local.autoSync ? 'on' : 'off'} · {local.lastSyncAt ? `last synced ${formatRelative(local.lastSyncAt)}` : 'not synced yet'}
            </div>
          )}
        </div>
      </div>

      {menu && local && (
        <PlaylistMenu
          playlist={local}
          tracks={tracks}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onDeleted={() => navigate('/library?tab=playlists')}
        />
      )}

      {menu && !local && createPortal(
        <div
          className="ctx-menu"
          style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 220)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 220)) }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button className="ctx-item" disabled={!tracks.length} onClick={() => { player.playTracks(shuffleArray(tracks)); setMenu(null); }}><Shuffle size={15} /> Shuffle</button>
          <button className="ctx-item" disabled={!tracks.length} onClick={() => { player.playNext(tracks); setMenu(null); }}><ListStart size={15} /> Play next</button>
          <button className="ctx-item" disabled={!tracks.length} onClick={() => { player.addToQueue(tracks); setMenu(null); }}><ListPlus size={15} /> Add to queue</button>
          <button className="ctx-item" disabled={!tracks.length} onClick={() => { void pinTracksOffline(tracks, title); setMenu(null); }}><Download size={15} /> Save playlist offline</button>
        </div>,
        document.body,
      )}

      {tracks.length ? (
        <div className="track-list">
          {tracks.map((t, i) => (
            <TrackRow
              key={`${t.id}-${i}`}
              track={t}
              index={i}
              onPlay={() => player.playTracks(tracks, i)}
              onRemove={local ? () => library.removeFromPlaylist(local.id, t.id) : undefined}
            />
          ))}
        </div>
      ) : (
        <div className="empty"><Clock size={34} /><div>This playlist is empty. Add tracks from search or the track menu.</div></div>
      )}
    </div>
  );
}
