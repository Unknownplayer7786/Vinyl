import React, { useRef, useState } from 'react';
import { Upload, FileText, Loader2 } from 'lucide-react';
import { useUI } from '../state/ui';
import { library, useSettings } from '../state/library';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';
import { executePlaylistImport } from '../lib/importer';

export default function PlaylistImportModal() {
  const ui = useUI();
  const settings = useSettings();
  const [name, setName] = useState('');
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const close = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setProgress(null);
    setError(null);
    ui.setImportModalOpen(false);
  };

  useEscape(ui.importModalOpen, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, ui.importModalOpen);

  if (!ui.importModalOpen) return null;

  const onFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRaw(text);
      if (!name.trim()) {
        setName(file.name.replace(/\.(csv|m3u8?|json|txt)$/i, '').replace(/[_-]+/g, ' '));
      }
      setError(null);
    } catch {
      setError('Could not read file');
    }
  };

  const runImport = async () => {
    if (!raw.trim() || busy) return;
    setBusy(true);
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await executePlaylistImport(raw, {
        customProxy: settings.customProxy,
        signal: ac.signal,
        onProgress: (done, total, label) => setProgress({ done, total, label }),
      });
      library.addTracks(res.tracks);
      const finalName = name.trim() || res.name || 'Imported Playlist';
      const created = library.createPlaylist(
        finalName,
        `Imported ${res.tracks.length} tracks`,
        res.tracks.map((t) => t.id),
      );
      toast(
        `Imported “${finalName}” · ${res.tracks.length} tracks${res.unmatched ? ` (${res.unmatched} unmatched)` : ''}`,
        'success',
      );
      setRaw('');
      setName('');
      close();
      navigate(`/playlist/${encodeURIComponent(created.id)}`);
    } catch (err: any) {
      if (!ac.signal.aborted) {
        setError(err?.message || 'Import failed');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-scrim" onClick={close}>
      <div ref={trapRef} tabIndex={-1} className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Import playlist">
        <h3>Import playlist</h3>
        <div className="setting-desc" style={{ marginBottom: 14 }}>
          Paste a <b>YouTube / YT Music</b>, <b>Spotify</b> or <b>Apple Music</b> playlist/album URL, or drop an <b>.m3u8 / .csv / .json</b> export or plain <code>Artist - Song</code> lines.
        </div>

        <div className="form-field">
          <label>Playlist name (optional)</label>
          <input aria-label="Playlist name (optional)"
            className="input"
            placeholder="Auto-detected or custom title"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </div>

        <div className="form-field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label>URL, CSV, M3U8, or tracklist</label>
            <button
              type="button"
              className="chip"
              style={{ minHeight: 28, padding: '3px 10px', fontSize: 11.5 }}
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              <FileText size={12} style={{ verticalAlign: -2 }} /> Load .csv / .m3u8 / .txt
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.m3u,.m3u8,.json,.txt,text/*"
              style={{ display: 'none' }}
              onChange={onFilePick}
            />
          </div>
          <textarea
            className="textarea"
            rows={5}
            placeholder={'https://music.youtube.com/playlist?list=...\n— or —\nDaft Punk - Instant Crush\nThe Weeknd - Blinding Lights'}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            disabled={busy}
          />
        </div>

        {progress && busy && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--muted)', marginBottom: 5 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '75%' }}>{progress.label}</span>
              <span>{progress.done}/{progress.total}</span>
            </div>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 15}%` }} />
            </div>
          </div>
        )}

        {error && <div className="cloud-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={close}>Cancel</button>
          <button type="button" className="btn" onClick={runImport} disabled={!raw.trim() || busy}>
            {busy ? <><Loader2 size={15} className="spin" /> Importing…</> : <><Upload size={15} /> Import</>}
          </button>
        </div>
      </div>
    </div>
  );
}
