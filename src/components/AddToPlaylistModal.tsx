import { useRef, useState } from 'react';
import { X, Plus, ListMusic } from 'lucide-react';
import { useUI } from '../state/ui';
import { useLibrary, library } from '../state/library';
import { toast } from '../state/toast';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';

export default function AddToPlaylistModal() {
  const ui = useUI();
  const lib = useLibrary();
  const [newName, setNewName] = useState('');
  const track = ui.addToPlaylistTrack;
  const close = () => ui.setAddToPlaylistTrack(null);
  useEscape(!!track, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, !!track);
  if (!track) return null;
  const add = (id: string) => {
    // The track may come straight from search results and not be in the
    // library yet — store it, otherwise the playlist keeps a dangling id.
    library.addTracks([track]);
    library.addToPlaylist(id, [track.id]);
    toast(`Added to playlist`, 'success');
    close();
  };
  const createAndAdd = () => {
    if (!newName.trim()) return;
    library.addTracks([track]);
    const p = library.createPlaylist(newName.trim(), '', [track.id]);
    toast(`Created “${p.name}”`, 'success');
    setNewName('');
    close();
  };
  return (
    <div className="modal-scrim" onClick={close}>
      <div ref={trapRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label="Add to playlist" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>Add to playlist</h3>
          <button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="track-artist" style={{ marginBottom: 16 }}>{track.title} · {track.artist}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
          {lib.playlists.map((p) => (
            <button key={p.id} className="ctx-item" onClick={() => add(p.id)}>
              <ListMusic size={16} /> {p.name} <span style={{ marginLeft: 'auto', color: 'var(--faint)', fontSize: 12 }}>{p.trackIds.length}</span>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <input className="input" placeholder="New playlist name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && createAndAdd()} />
          <button className="btn" onClick={createAndAdd}><Plus size={16} /> Create</button>
        </div>
      </div>
    </div>
  );
}
