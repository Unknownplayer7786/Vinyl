import { useRef } from 'react';
import { Info, X } from 'lucide-react';
import { useUI } from '../state/ui';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';
import { usePlayer, player } from '../player/controller';

const TIER_LABEL: Record<string, string> = {
  lossless: 'Lossless FLAC',
  saavn: 'JioSaavn 320kbps',
  piped: 'Piped / Invidious',
  local: 'Local / direct file',
  youtube: 'YouTube IFrame',
};

/**
 * Stream info (inspired by Revera's "Stats for nerds"): every row is read
 * from the live playback session — tier, engine, origin, format — so the
 * honest-badge philosophy has a full inspector behind the badge tap.
 */
export default function StreamInfoSheet() {
  const ui = useUI();
  const snap = usePlayer();
  const close = () => ui.setStreamInfoOpen(false);
  useEscape(ui.streamInfoOpen, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, ui.streamInfoOpen);

  if (!ui.streamInfoOpen) return null;

  const info = player.getSourceInfo();
  const kbps = /(\d+)\s*kbps/i.exec(snap.codec || '')?.[1];
  const rows: Array<[string, string]> = [];
  if (info) {
    rows.push(['Source', TIER_LABEL[info.tier] || info.tier]);
    rows.push(['Playback', info.engine === 'youtube' ? 'YouTube IFrame (embedded)' : 'Direct audio deck']);
    if (info.host) rows.push(['Origin', info.host]);
    if (info.mime) rows.push(['Format', info.mime]);
    if (kbps) rows.push(['Bitrate', `${kbps} kbps`]);
    rows.push([
      'Connection',
      info.engine === 'youtube'
        ? 'Platform stream'
        : info.corsSafe
          ? 'CORS-verified direct'
          : 'Cross-origin direct (no-cors deck)',
    ]);
  }
  if (snap.codec) rows.push(['Badge', snap.codec]);
  rows.push([
    'Track',
    snap.current ? `${snap.current.title} — ${snap.current.artist}` : 'Nothing playing',
  ]);

  return (
    <div className="modal-scrim" onClick={close}>
      <div
        className="modal stream-info" ref={trapRef} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Stream info"
      >
        <h3>
          <Info size={19} style={{ verticalAlign: -3, marginRight: 8, color: 'var(--accent)' }} />
          Stream info
          <button className="icon-btn stream-info-close" onClick={close} aria-label="Close stream info" title="Close">
            <X size={17} />
          </button>
        </h3>
        <dl>
          {rows.map(([k, v]) => (
            <div className="si-row" key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="stream-info-note">
          Read live from the playback session — the same data the codec badge is built from.
        </p>
      </div>
    </div>
  );
}
