import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, ListPlus, ListStart, Heart, FolderPlus, Download, User, Disc3, Link2, Trash2, Radio, UserPlus, UserCheck } from 'lucide-react';
import { startSongRadio } from '../lib/recommend';
import type { Track } from '../lib/types';
import { player } from '../player/controller';
import { library } from '../state/library';
import { useUI } from '../state/ui';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { copyTextWithToast } from '../lib/clipboard';

export default function TrackMenu({ track, x, y, onClose, onRemove }: { track: Track; x: number; y: number; onClose: () => void; onRemove?: () => void }) {
  const ui = useUI();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: Math.max(8, Math.min(x, window.innerWidth - 236)),
    top: Math.max(8, Math.min(y, window.innerHeight - 340)),
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const clamp = () => {
      // offsetWidth/Height are layout sizes — getBoundingClientRect() lies
      // here because .ctx-menu opens with a scale (pop-in) animation, and a
      // scaled rect under-measures the menu (the original off-screen bug:
      // clamped at ~197px during the animation, real width 210px).
      const w = el.offsetWidth || 210;
      const h = el.offsetHeight || 340;
      const left = Math.max(8, Math.min(x, window.innerWidth - w - 8));
      const top = Math.max(8, Math.min(y, window.innerHeight - h - 12));
      setPos((p) => (p.left === left && p.top === top ? p : { left, top }));
    };
    clamp();
    // Re-clamp when the web font swaps in (text reflows wider) and once the
    // pop-in animation settles, in case either changes after the first pass.
    const ro = new ResizeObserver(clamp);
    ro.observe(el);
    document.fonts?.ready.then(clamp).catch(() => {});
    const settle = window.setTimeout(clamp, 300);
    return () => { ro.disconnect(); window.clearTimeout(settle); };
  }, [x, y]);

  useEffect(() => {
    const fn = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', fn);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', fn); document.removeEventListener('keydown', key); };
  }, [onClose]);

  const liked = library.isLiked(track.id);
  const item = (label: string, icon: React.ReactNode, fn: () => void, danger = false) => (
    <button className={`ctx-item ${danger ? 'danger' : ''}`} onClick={(e) => { e.stopPropagation(); fn(); onClose(); }}>{icon} {label}</button>
  );

  const shareUrl = track.videoId
    ? `https://youtu.be/${track.videoId}`
    : track.source === 'jamendo' && track.serverId
      ? `https://www.jamendo.com/track/${track.serverId}`
      : track.url && /^https?:\/\//i.test(track.url)
        ? track.url
        : '';

  return createPortal(
    <div className="ctx-menu" style={pos} ref={ref} role="menu" onClick={(e) => e.stopPropagation()}>
      {item('Play', <Play size={15} />, () => player.playTrack(track))}
      {item('Play next', <ListStart size={15} />, () => player.playNext([track]))}
      {item('Add to queue', <ListPlus size={15} />, () => player.addToQueue([track]))}
      {item('Start song radio', <Radio size={15} />, () => startSongRadio(track))}
      <div className="ctx-sep" />
      {item(liked ? 'Unlike' : 'Like', <Heart size={15} />, () => library.toggleLike(track.id, track))}
      {item('Add to playlist', <FolderPlus size={15} />, () => ui.setAddToPlaylistTrack(track))}
      {track.source !== 'local' && item('Save offline', <Download size={15} />, () => player.downloadTrack(track))}
      {(track.channelId || track.playlistId || shareUrl) && <div className="ctx-sep" />}
      {track.channelId && item('Go to artist', <User size={15} />, () => navigate(`/artist/${track.channelId}?name=${encodeURIComponent(track.artist)}`))}
      {track.channelId && item(library.isFollowing(track.channelId) ? 'Unfollow artist' : 'Follow artist', library.isFollowing(track.channelId) ? <UserCheck size={15} /> : <UserPlus size={15} />, () => {
        if (library.isFollowing(track.channelId!)) { library.unfollowArtist(track.channelId!); toast(`Unfollowed ${track.artist}`, 'info'); }
        else { library.followArtist({ id: track.channelId!, name: track.artist, thumbnail: track.thumbnail }); toast(`Following ${track.artist} — new releases will appear in For You`, 'success'); }
      })}
      {track.playlistId && item('Go to album', <Disc3 size={15} />, () => navigate(`/album/${track.playlistId}`))}
      {shareUrl && item('Copy link', <Link2 size={15} />, () => { void copyTextWithToast(shareUrl); })}
      {onRemove && <><div className="ctx-sep" />{item('Remove', <Trash2 size={15} />, onRemove, true)}</>}
    </div>,
    document.body,
  );
}
