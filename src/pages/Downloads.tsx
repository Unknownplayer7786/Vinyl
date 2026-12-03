import React from 'react';
import { Download, Play, Trash2 } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { player } from '../player/controller';
import { deleteFile, storageEstimate } from '../lib/storage';
import { toast } from '../state/toast';
import TrackRow from '../components/TrackRow';
import { plural } from '../lib/format';

export default function Downloads() {
  const lib = useLibrary();
  const offline = Object.values(lib.tracks).filter((t) => t.offline && t.source !== 'local');
  const [usage, setUsage] = React.useState(0);
  React.useEffect(() => { storageEstimate().then((e) => setUsage(e.usage)); }, [lib.tracks]);
  const remove = async (id: string) => {
    await deleteFile(`audio:${id}`);
    library.updateTrack(id, { offline: false });
    toast('Removed offline copy', 'info');
  };
  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Downloads</h1><div className="page-sub">Offline copies cached in this browser · {(usage / 1048576).toFixed(1)} MB used</div></div>
        {offline.length > 0 && <button className="btn" onClick={() => player.playTracks(offline)}><Play size={16} fill="currentColor" /> Play all</button>}
      </div>
      {offline.length ? (
        <div className="track-list">{offline.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(offline, i)} onRemove={() => remove(t.id)} />)}</div>
      ) : (
        <div className="empty"><Download size={36} /><div>No offline tracks yet. Use “Save offline” in a track's menu.<br />Offline download works when a direct audio stream is available.</div></div>
      )}
    </div>
  );
}
