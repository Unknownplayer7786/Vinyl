import React from 'react';
import { Download, Play, XCircle } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { player } from '../player/controller';
import { deleteFile, storageEstimate } from '../lib/storage';
import { useOfflineVault, cancelOfflineVault } from '../lib/offlineVault';
import { toast } from '../state/toast';
import TrackRow from '../components/TrackRow';

export default function Downloads() {
  const lib = useLibrary();
  const vault = useOfflineVault();
  const offline = Object.values(lib.tracks).filter((t) => t.offline && t.source !== 'local');
  const [est, setEst] = React.useState<{ usage: number; quota: number }>({ usage: 0, quota: 0 });
  React.useEffect(() => { storageEstimate().then(setEst); }, [lib.tracks, vault.done]);

  const remove = async (id: string) => {
    await deleteFile(`audio:${id}`);
    library.updateTrack(id, { offline: false });
    toast('Removed offline copy', 'info');
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Downloads</h1>
          <div className="page-sub">
            Offline copies cached in this browser · {(est.usage / 1048576).toFixed(1)} MB used
            {est.quota > 0 ? ` of ${(est.quota / 1073741824).toFixed(1)} GB` : ''}
          </div>
        </div>
        {offline.length > 0 && <button className="btn" onClick={() => player.playTracks(offline)}><Play size={16} fill="currentColor" /> Play all</button>}
      </div>

      {vault.busy && (
        <div className="hint-card" style={{ alignItems: 'center', marginBottom: 20 }}>
          <Download size={18} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>Saving “{vault.label}” offline ({vault.done}/{vault.total})</strong>
            <div className="bar-track" style={{ marginTop: 6 }}>
              <div className="bar-fill" style={{ width: `${vault.total ? Math.round((vault.done / vault.total) * 100) : 10}%` }} />
            </div>
          </div>
          <button type="button" className="btn ghost small" onClick={cancelOfflineVault}>
            <XCircle size={14} /> Cancel
          </button>
        </div>
      )}

      {offline.length ? (
        <div className="track-list">{offline.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(offline, i)} onRemove={() => remove(t.id)} />)}</div>
      ) : (
        <div className="empty"><Download size={36} /><div>No offline tracks yet. Use “Save offline” on any track, playlist, or album.<br />Pinned music plays straight from IndexedDB with zero network needed.</div></div>
      )}
    </div>
  );
}
