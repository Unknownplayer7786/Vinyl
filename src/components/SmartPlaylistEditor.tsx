import { useMemo, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  type SmartPlaylist, type SmartRule, type SmartField, type SmartOp,
  SMART_FIELD_LABEL, TEXT_FIELDS, TEXT_OPS, NUM_OPS,
} from '../lib/smart';
import { evaluateSmart } from '../lib/smart';
import { useLibrary } from '../state/library';
import { useFocusTrap } from '../lib/useFocusTrap';

const FIELDS = Object.keys(SMART_FIELD_LABEL) as SmartField[];

interface Props {
  initial: SmartPlaylist;
  onSave: (sp: SmartPlaylist) => void;
  onCancel: () => void;
  onDelete?: (sp: SmartPlaylist) => void;
}

/**
 * Modal editor for smart playlists: name, sort, cap and a rule stack with a
 * live match count so the user sees what the playlist will contain as they
 * type (Octave/Echofy-style rule building, kept deliberately compact).
 */
export default function SmartPlaylistEditor({ initial, onSave, onCancel, onDelete }: Props) {
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, true); // only mounted while editing (Library)
  const lib = useLibrary();
  const [sp, setSp] = useState<SmartPlaylist>(initial);

  const matches = useMemo(
    () => evaluateSmart(sp, { tracks: lib.tracks, stats: lib.stats, liked: lib.liked, history: lib.history }),
    [sp, lib.tracks, lib.stats, lib.liked, lib.history],
  );

  const patch = (p: Partial<SmartPlaylist>) => setSp((s) => ({ ...s, ...p }));
  const patchRule = (i: number, p: Partial<SmartRule>) =>
    setSp((s) => ({ ...s, rules: s.rules.map((r, j) => (j === i ? { ...r, ...p } : r)) }));

  const isText = (f: SmartField) => TEXT_FIELDS.includes(f);

  return (
    <div className="modal-scrim" onClick={onCancel}>
      <div ref={trapRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label="Edit smart playlist" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Smart playlist</h3>
          <button className="icon-btn" onClick={onCancel} aria-label="Close"><X size={18} /></button>
        </div>

        <label className="form-field">
          <span className="form-label">Name</span>
          <input className="input" value={sp.name} maxLength={60} autoFocus
            onChange={(e) => patch({ name: e.target.value })} />
        </label>

        <div className="form-fields" style={{ display: 'flex', gap: 10 }}>
          <label className="form-field" style={{ flex: 1 }}>
            <span className="form-label">Sort by</span>
            <select className="select" value={sp.sort} onChange={(e) => patch({ sort: e.target.value as SmartPlaylist['sort'] })}>
              <option value="plays">Most played</option>
              <option value="recent">Recently played</option>
              <option value="added">Recently added</option>
              <option value="title">Title A–Z</option>
            </select>
          </label>
          <label className="form-field" style={{ flex: 1 }}>
            <span className="form-label">Max tracks (0 = all)</span>
            <input className="input" type="number" min={0} max={999} value={sp.limit}
              onChange={(e) => patch({ limit: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>

        <div className="form-label" style={{ marginTop: 12 }}>Rules <span style={{ opacity: .6 }}>(all must match)</span></div>
        {sp.rules.map((r, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
            {i > 0 && <span style={{ fontSize: 11, opacity: .55, minWidth: 26 }}>AND</span>}
            <select className="select" style={{ flex: 1.2 }} value={r.field}
              onChange={(e) => {
                const f = e.target.value as SmartField;
                patchRule(i, { field: f, op: TEXT_FIELDS.includes(f) ? 'contains' : 'gte' });
              }}>
              {FIELDS.map((f) => <option key={f} value={f}>{SMART_FIELD_LABEL[f]}</option>)}
            </select>
            <select className="select" style={{ flex: 1 }} value={r.op} disabled={r.field === 'withinDays'}
              onChange={(e) => patchRule(i, { op: e.target.value as SmartOp })}>
              {(isText(r.field) ? TEXT_OPS : NUM_OPS).map((o) => (
                <option key={o} value={o}>{o === 'gte' ? '≥' : o === 'lte' ? '≤' : o === 'contains' ? 'contains' : 'excludes'}</option>
              ))}
            </select>
            <input className="input" style={{ flex: 1.2 }} value={r.value} placeholder={isText(r.field) ? 'text' : 'number'}
              onChange={(e) => patchRule(i, { value: e.target.value })} />
            <button className="icon-btn" aria-label="Remove rule"
              onClick={() => patch({ rules: sp.rules.filter((_, j) => j !== i) })}>
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <button className="btn secondary" style={{ marginBottom: 12 }}
          onClick={() => patch({ rules: [...sp.rules, { field: 'artist', op: 'contains', value: '' }] })}>
          <Plus size={15} /> Add rule
        </button>

        <div className="page-sub" style={{ marginBottom: 12 }}>
          {matches.length} track{matches.length === 1 ? '' : 's'} match right now
          {matches.length > 0 && <> — e.g. {matches.slice(0, 3).map((t) => t.title).join(', ')}</>}
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {onDelete && (
            <button className="btn secondary" style={{ marginRight: 'auto', color: 'var(--danger, #e5484d)' }}
              onClick={() => onDelete(sp)}>Delete</button>
          )}
          <button className="btn secondary" onClick={onCancel}>Cancel</button>
          <button className="btn" onClick={() => onSave(sp)} disabled={!sp.name.trim() || !sp.rules.length}>Save</button>
        </div>
      </div>
    </div>
  );
}
