import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Shuffle, ListStart, ListPlus, Pencil, Radio, RefreshCw, Trash2, Download, CheckCircle2 } from 'lucide-react';
import type { Playlist, Track } from '../lib/types';
import { player } from '../player/controller';
import { library } from '../state/library';
import { useUI } from '../state/ui';
import { toast } from '../state/toast';
import { shuffleArray } from '../lib/format';
import { syncNow } from '../lib/sync';
import { pinTracksOffline, removeTracksOffline } from '../lib/offlineVault';

export default function PlaylistMenu({
  playlist,
  tracks,
  x,
  y,
  onClose,
  onDeleted,
}: {
  playlist: Playlist;
  tracks: Track[];
  x: number;
  y: number;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const ui = useUI();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: Math.max(8, Math.min(x, window.innerWidth - 236)),
    top: Math.max(8, Math.min(y, window.innerHeight - 300)),
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 12)),
    });
  }, [x, y]);

  useEffect(() => {
    const fn = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', fn);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', fn); document.removeEventListener('keydown', key); };
  }, [onClose]);

  const item = (label: string, icon: React.ReactNode, fn: () => void, danger = false, disabled = false) => (
    <button
      className={`ctx-item ${danger ? 'danger' : ''}`}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); fn(); onClose(); }}
    >
      {icon} {label}
    </button>
  );

  return createPortal(
    <div className="ctx-menu" style={pos} ref={ref} role="menu" onClick={(e) => e.stopPropagation()}>
      {item('Play', <Play size={15} />, () => player.playTracks(tracks), false, !tracks.length)}
      {item('Shuffle', <Shuffle size={15} />, () => player.playTracks(shuffleArray(tracks)), false, !tracks.length)}
      {item('Play next', <ListStart size={15} />, () => player.playNext(tracks), false, !tracks.length)}
      {item('Add to queue', <ListPlus size={15} />, () => player.addToQueue(tracks), false, !tracks.length)}
      <div className="ctx-sep" />
      {item('Edit details', <Pencil size={15} />, () => ui.setPlaylistEditorId(playlist.id))}
      {tracks.some((t) => t.source !== 'local') && item(
        tracks.filter((t) => t.source !== 'local').every((t) => t.offline) ? 'Remove offline copies' : 'Save playlist offline',
        tracks.filter((t) => t.source !== 'local').every((t) => t.offline) ? <CheckCircle2 size={15} /> : <Download size={15} />,
        () => {
          const allPinned = tracks.filter((t) => t.source !== 'local').every((t) => t.offline);
          if (allPinned) void removeTracksOffline(tracks, playlist.name);
          else void pinTracksOffline(tracks, playlist.name);
        },
      )}
      {playlist.remoteId && item(
        playlist.autoSync ? 'Turn auto-sync off' : 'Turn auto-sync on',
        <Radio size={15} />,
        () => {
          library.updatePlaylist(playlist.id, { autoSync: !playlist.autoSync });
          toast(playlist.autoSync ? 'Auto-sync off' : 'Auto-sync on — new tracks will be pulled automatically', 'info');
        },
      )}
      {playlist.remoteId && item('Sync now', <RefreshCw size={15} />, () => { void syncNow(); })}
      <div className="ctx-sep" />
      {item('Delete playlist', <Trash2 size={15} />, () => {
        const name = playlist.name;
        library.deletePlaylist(playlist.id);
        toast(`Deleted “${name}”`, 'info');
        onDeleted?.();
      }, true)}
    </div>,
    document.body,
  );
}
