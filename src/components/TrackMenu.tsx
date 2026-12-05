import React, { useEffect, useRef } from 'react';
import { Play, ListPlus, ListStart, Heart, FolderPlus, Download, User, Disc3, Link2, Trash2, Radio, UserPlus, UserCheck } from 'lucide-react';
import { startSongRadio } from '../lib/recommend';
import type { Track } from '../lib/types';
import { player } from '../player/controller';
import { library } from '../state/library';
import { useUI } from '../state/ui';
import { navigate } from '../state/router';
import { toast } from '../state/toast';

export default function TrackMenu({ track, x, y, onClose, onRemove }: { track: Track; x: number; y: number; onClose: () => void; onRemove?: () => void }) {
  const ui = useUI();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fn = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', fn);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', fn); document.removeEventListener('keydown', key); };
  }, [onClose]);

  const liked = library.isLiked(track.id);
  const style: React.CSSProperties = { left: Math.min(x, window.innerWidth - 230), top: Math.min(y, window.innerHeight - 320) };
  const item = (label: string, icon: React.ReactNode, fn: () => void, danger = false) => (
    <button className={`ctx-item ${danger ? 'danger' : ''}`} onClick={() => { fn(); onClose(); }}>{icon} {label}</button>
  );

  return (
    <div className="ctx-menu" style={style} ref={ref}>
      {item('Play', <Play size={15} />, () => player.playTrack(track))}
      {item('Play next', <ListStart size={15} />, () => player.playNext([track]))}
      {item('Add to queue', <ListPlus size={15} />, () => player.addToQueue([track]))}
      {item('Start song radio', <Radio size={15} />, () => startSongRadio(track))}
      <div className="ctx-sep" />
      {item(liked ? 'Unlike' : 'Like', <Heart size={15} />, () => library.toggleLike(track.id))}
      {item('Add to playlist', <FolderPlus size={15} />, () => ui.setAddToPlaylistTrack(track))}
      {track.source !== 'local' && item('Save offline', <Download size={15} />, () => player.downloadTrack(track))}
      <div className="ctx-sep" />
      {track.channelId && item('Go to artist', <User size={15} />, () => navigate(`/artist/${track.channelId}?name=${encodeURIComponent(track.artist)}`))}
      {track.channelId && item(library.isFollowing(track.channelId) ? 'Unfollow artist' : 'Follow artist', library.isFollowing(track.channelId) ? <UserCheck size={15} /> : <UserPlus size={15} />, () => {
        if (library.isFollowing(track.channelId!)) { library.unfollowArtist(track.channelId!); toast(`Unfollowed ${track.artist}`, 'info'); }
        else { library.followArtist({ id: track.channelId!, name: track.artist, thumbnail: track.thumbnail }); toast(`Following ${track.artist} — new releases will appear in For You`, 'success'); }
      })}
      {track.playlistId && item('Go to album', <Disc3 size={15} />, () => navigate(`/album/${track.playlistId}`))}
      {track.videoId && item('Copy YouTube link', <Link2 size={15} />, () => { navigator.clipboard?.writeText(`https://youtu.be/${track.videoId}`); toast('Link copied', 'success'); })}
      {onRemove && <><div className="ctx-sep" />{item('Remove', <Trash2 size={15} />, onRemove, true)}</>}
    </div>
  );
}
