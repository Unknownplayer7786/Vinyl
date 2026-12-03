import React, { useRef, useState } from 'react';
import { HardDrive, Upload, Play, Trash2, FolderOpen } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { player } from '../player/controller';
import { importLocalFiles } from '../lib/metadata';
import { deleteFile } from '../lib/storage';
import { toast } from '../state/toast';
import TrackRow from '../components/TrackRow';
import { plural } from '../lib/format';

export default function LocalFiles() {
  const lib = useLibrary();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const local = Object.values(lib.tracks).filter((t) => t.source === 'local');

  const handleFiles = async (files: FileList | File[]) => {
    setBusy(true);
    const tracks = await importLocalFiles(files);
    if (tracks.length) { library.addTracks(tracks); toast(`Imported ${plural(tracks.length, 'track')}`, 'success'); }
    else toast('No supported audio files found', 'error');
    setBusy(false);
  };

  const remove = async (id: string) => {
    await deleteFile(id);
    library.removeTrack(id);
    toast('Removed local file', 'info');
  };

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Local files</h1><div className="page-sub">Play MP3, FLAC, WAV, OGG, M4A and more from your device. Files stay on this device.</div></div>
        {local.length > 0 && <button className="btn" onClick={() => player.playTracks(local)}><Play size={16} fill="currentColor" /> Play all</button>}
      </div>
      <div className="file-drop" onClick={() => inputRef.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}>
        <Upload size={34} style={{ marginBottom: 10 }} />
        <div style={{ fontWeight: 700, fontSize: 16 }}>{busy ? 'Importing…' : 'Click or drop audio files here'}</div>
        <div style={{ fontSize: 13, marginTop: 6 }}>Tags and cover art are read when available.</div>
        <input ref={inputRef} type="file" accept="audio/*,.flac,.mp3,.m4a,.ogg,.wav,.opus,.aac" multiple hidden onChange={(e) => e.target.files && handleFiles(e.target.files)} />
      </div>
      {local.length > 0 && (
        <div style={{ marginTop: 26 }}>
          <div className="section-head"><h2 className="section-title">{plural(local.length, 'local track')}</h2></div>
          <div className="track-list">
            {local.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(local, i)} onRemove={() => remove(t.id)} />)}
          </div>
        </div>
      )}
    </div>
  );
}
