import React from 'react';
import { Play, BellRing, CheckCheck, Trash2, Radio } from 'lucide-react';
import type { Drop, Track } from '../lib/types';
import { player } from '../player/controller';
import { formatRelative, plural } from '../lib/format';
import Artwork from './Artwork';

export default function DropsFeed({ drops, tracks, onMarkSeen, onClear }: { drops: Drop[]; tracks: Record<string, Track>; onMarkSeen: () => void; onClear: () => void }) {
  const items = drops.map((d) => ({ d, t: tracks[d.trackId] })).filter((x) => x.t).slice(0, 40);
  const playable = items.map((x) => x.t!);
  return (
    <div className="drops-feed">
      <div className="drops-head">
        <div className="drops-title"><BellRing size={16} /> New drops <span className="badge accent">{plural(items.length, 'track')}</span></div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn small" onClick={() => player.playTracks(playable)} disabled={!playable.length}><Play size={14} fill="currentColor" /> Play all</button>
          <button className="icon-btn" onClick={onMarkSeen} aria-label="Mark all read"><CheckCheck size={17} /></button>
          <button className="icon-btn" onClick={onClear} aria-label="Clear drops"><Trash2 size={17} /></button>
        </div>
      </div>
      {items.length ? items.map(({ d, t }) => (
        <div key={d.id} className={`drop-row ${d.seen ? '' : 'unseen'}`} onClick={() => player.playTrack(t!)}>
          <Artwork track={t} />
          <div className="drop-meta">
            <div className="drop-track">{t!.title}</div>
            <div className="drop-sub">{t!.artist} · <Radio size={11} style={{ verticalAlign: -1 }} /> {d.sourceName} · {formatRelative(d.at)}</div>
          </div>
          {!d.seen && <span className="dot" />}
          <button className="icon-btn" onClick={(e) => { e.stopPropagation(); player.playTrack(t!); }} aria-label="Play"><Play size={16} /></button>
        </div>
      )) : <div className="taste-empty">No new drops yet. Follow artists or save a playlist with auto-sync to start the radar.</div>}
    </div>
  );
}
