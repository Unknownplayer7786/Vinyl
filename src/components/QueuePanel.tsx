import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Trash2, GripVertical, Users, ChevronUp, ChevronDown } from 'lucide-react';
import { usePlayer, player } from '../player/controller';
import { useUI } from '../state/ui';
import { formatTime } from '../lib/format';
import { useListenRoom } from '../lib/listenTogether';
import { staggerIn } from '../lib/motion';
import { Button } from './ui/button';
import Artwork from './Artwork';

export default function QueuePanel({ embedded }: { embedded?: boolean }) {
  const snap = usePlayer();
  const ui = useUI();
  const room = useListenRoom();
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // GSAP owns the sequenced entrance only (docs/motion-and-ui.md): rows
  // stagger once when the panel opens (or the player tab mounts). Adding
  // tracks while open does not re-animate — the dep list is just the open flag.
  useEffect(() => {
    if (embedded || ui.queueOpen) staggerIn(bodyRef.current, '.queue-item');
  }, [ui.queueOpen, embedded]);

  // Spotify's Queue view and Apple's Up Next both split the list into
  // Now playing / Next up; Vinyl keeps the played context above the current
  // track (rows stay jumpable/reorderable) under a quiet section label.
  const rows: ReactNode[] = [];
  snap.queue.forEach((t, i) => {
    if (i === 0 && snap.index > 0) rows.push(<div key="h-played" className="queue-section">Played</div>);
    if (i === snap.index) rows.push(<div key="h-now" className="queue-section">Now playing</div>);
    if (i === snap.index + 1) rows.push(<div key="h-next" className="queue-section">Next up</div>);
    rows.push(
      <div
        key={`${t.id}-${i}`}
        className={`queue-item ${i === snap.index ? 'playing' : ''} ${dragIdx === i ? 'dragging' : ''}`}
        draggable
        onDragStart={() => setDragIdx(i)}
        onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
        onDrop={() => { if (dragIdx != null && dragIdx !== i) player.reorderQueue(dragIdx, i); setDragIdx(null); setOverIdx(null); }}
        onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
        onClick={() => player.jumpTo(i)}
        style={overIdx === i && dragIdx !== i ? { boxShadow: 'inset 0 2px 0 var(--accent)' } : undefined}
      >
        <GripVertical size={15} style={{ color: 'var(--faint)' }} />
        <Artwork track={t} />
        <div style={{ minWidth: 0 }}>
          <div className="track-title">{t.title}</div>
          <div className="track-artist">{t.artist}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span className="track-dur">{t.duration ? formatTime(t.duration) : ''}</span>
          <button className="icon-btn" style={{ width: 32, height: 32 }} disabled={i === 0} onClick={(e) => { e.stopPropagation(); player.reorderQueue(i, i - 1); }} aria-label={`Move ${t.title} up`}><ChevronUp size={15} /></button>
          <button className="icon-btn" style={{ width: 32, height: 32 }} disabled={i === snap.queue.length - 1} onClick={(e) => { e.stopPropagation(); player.reorderQueue(i, i + 1); }} aria-label={`Move ${t.title} down`}><ChevronDown size={15} /></button>
          <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={(e) => { e.stopPropagation(); player.removeFromQueue(i); }} aria-label="Remove"><X size={14} /></button>
        </div>
      </div>,
    );
  });

  const list = (
    <>
      {!snap.queue.length && <div className="empty">Queue is empty. Play something!</div>}
      {rows}
    </>
  );

  if (embedded) return <div ref={bodyRef}>{list}</div>;

  return (
    <div className={`queue-panel ${ui.queueOpen ? 'open' : ''}`}>
      <div className="queue-head">
        <div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>Queue</div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            {snap.queue.length} tracks · {snap.shuffle ? 'shuffle on' : 'in order'}
            {room.active ? ` · Room ${room.code}` : ''}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <Button
            variant="ghost"
            size="sm"
            className={`icon-btn ${room.active ? 'active' : ''}`}
            onClick={() => ui.setListenRoomOpen(true)}
            aria-label="Listen Together"
            title={room.active ? `Listen Together (${room.code})` : 'Listen Together'}
          >
            <Users size={17} />
          </Button>
          <Button variant="ghost" size="sm" className="icon-btn" onClick={() => player.clearQueue()} aria-label="Clear queue"><Trash2 size={17} /></Button>
          <Button variant="ghost" size="sm" className="icon-btn" onClick={() => ui.setQueueOpen(false)} aria-label="Close"><X size={19} /></Button>
        </div>
      </div>
      <div className="queue-body" ref={bodyRef}>{list}</div>
    </div>
  );
}
