import React from 'react';
import { Play, BookmarkPlus, ListMusic, RefreshCw } from 'lucide-react';
import type { Suggestion } from '../lib/recommend';
import { plural } from '../lib/format';

export default function SuggestionCard({ s, onPlay, onSave, onOpen, busy, neutral }: { s: Suggestion; onPlay: () => void; onSave: () => void; onOpen: () => void; busy?: boolean; neutral?: boolean }) {
  return (
    <div className="suggestion-card" onClick={onOpen}>
      <div className="suggestion-art-wrap">
        <img className="suggestion-art" src={s.cover} alt="" />
        <span className="match-badge" title={neutral ? 'Vinyl is still learning your taste — this mix is a starting point' : 'How closely this matches your taste'}>
          {neutral ? 'Fresh mix' : `${s.match}% match`}
        </span>
        <button className="card-play" onClick={(e) => { e.stopPropagation(); onPlay(); }} aria-label="Play"><Play size={20} fill="currentColor" /></button>
      </div>
      <div className="suggestion-title">{s.title}</div>
      <div className="suggestion-desc">{s.description}</div>
      <div className="suggestion-foot">
        <span className="suggestion-count"><ListMusic size={13} /> {plural(s.trackIds.length, 'track')}{busy ? ' · updating…' : ''}</span>
        <div className="suggestion-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" onClick={onPlay} aria-label="Play"><Play size={16} /></button>
          <button className="icon-btn" onClick={onSave} aria-label="Save to library"><BookmarkPlus size={16} /></button>
        </div>
      </div>
    </div>
  );
}

export function SuggestionSkeleton() {
  return (
    <div className="suggestion-card skeleton-card">
      <div className="suggestion-art skeleton" />
      <div className="skeleton-line skeleton" style={{ width: '70%' }} />
      <div className="skeleton-line skeleton" style={{ width: '90%' }} />
      <div className="skeleton-line skeleton" style={{ width: '40%' }} />
    </div>
  );
}
