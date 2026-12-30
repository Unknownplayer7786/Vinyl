import { useEffect, useRef, useState } from 'react';
import { X, Trash2 } from 'lucide-react';
import { useUI } from '../state/ui';
import { useLibrary, library } from '../state/library';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';

export default function PlaylistEditor() {
  const ui = useUI();
  const lib = useLibrary();
  const id = ui.playlistEditorId;
  const existing = id && id !== 'new' ? lib.playlists.find((p) => p.id === id) : null;
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  useEffect(() => {
    if (existing) { setName(existing.name); setDesc(existing.description || ''); }
    else { setName(''); setDesc(''); }
  }, [id]);
  const close = () => ui.setPlaylistEditorId(null);
  useEscape(!!id, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, !!id);
  if (!id) return null;
  const save = () => {
    if (!name.trim()) return;
    if (existing) {
      library.updatePlaylist(existing.id, { name: name.trim(), description: desc.trim() });
      toast('Playlist updated', 'success');
    } else {
      const p = library.createPlaylist(name.trim(), desc.trim());
      toast('Playlist created', 'success');
      navigate(`/playlist/${encodeURIComponent(p.id)}`);
    }
    close();
  };
  const del = () => {
    if (existing) { library.deletePlaylist(existing.id); toast('Playlist deleted', 'info'); navigate('/library'); }
    close();
  };
  return (
    <div className="modal-scrim" onClick={close}>
      <div ref={trapRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label="Playlist details" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <h3 style={{ margin: 0 }}>{existing ? 'Edit playlist' : 'New playlist'}</h3>
          <button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="form-field"><label>Name</label><input aria-label="Name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <div className="form-field"><label>Description</label><textarea aria-label="Description" className="textarea" value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
        <div className="modal-actions">
          {existing && <button className="btn danger" onClick={del}><Trash2 size={15} /> Delete</button>}
          <button className="btn secondary" onClick={close}>Cancel</button>
          <button className="btn" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
