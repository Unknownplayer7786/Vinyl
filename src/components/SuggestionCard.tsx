import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, BookmarkPlus, ListMusic, MoreHorizontal, Shuffle, ListStart, ListPlus } from 'lucide-react';
import type { Suggestion } from '../lib/recommend';
import { library } from '../state/library';
import { player } from '../player/controller';
import { plural, shuffleArray } from '../lib/format';

export default function SuggestionCard({ s, onPlay, onSave, onOpen, busy, neutral }: { s: Suggestion; onPlay: () => void; onSave: () => void; onOpen: () => void; busy?: boolean; neutral?: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [collageBroken, setCollageBroken] = useState(false);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 12)),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const fn = (e: PointerEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); } };
    document.addEventListener('pointerdown', fn);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', fn); document.removeEventListener('keydown', key); };
  }, [menu]);

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    setPos({ left: Math.max(8, r.right - 190), top: r.bottom + 6 });
    setMenu({ x: r.right - 190, y: r.bottom + 6 });
  };

  const getTracks = () => library.getTracks(s.trackIds);
  const showCollage = !collageBroken && Array.isArray(s.collage) && s.collage.length === 4;
  const kindLabel =
    s.kind === 'daily' ? 'Daily Mix'
    : s.kind === 'slot' ? 'Daylist'
    : s.kind === 'discover' ? 'Discover'
    : s.kind === 'rediscover' ? 'On Repeat'
    : s.kind === 'genre' ? 'Genre Mix'
    : 'Made For You';
  const hueStyle = { ['--mix-hue' as any]: s.hue } as React.CSSProperties;

  return (
    <>
      <div
        className="suggestion-card"
        style={hueStyle}
        data-ctx-handled="true"
        onClick={onOpen}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ x: e.clientX, y: e.clientY }); }}
      >
        <div className="suggestion-art-wrap">
          {showCollage ? (
            <div className="suggestion-collage">
              {s.collage!.map((url, idx) => (
                <img
                  key={idx}
                  src={url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onError={() => setCollageBroken(true)}
                />
              ))}
            </div>
          ) : (
            <img className="suggestion-art" src={s.cover} alt="" loading="lazy" decoding="async" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} />
          )}
          <span className="mix-kind-pill">{kindLabel}</span>
          <span className="mix-accent-bar" aria-hidden="true" />
          <span className="match-badge" title={neutral ? 'Vinyl is still learning your taste — this mix is a starting point' : 'How closely this matches your taste'}>
            {neutral ? 'Fresh mix' : `${s.match}% match`}
          </span>
          <button
            type="button"
            className="card-more"
            onClick={openMenu}
            aria-label={`More options for ${s.title}`}
            title="More options"
          >
            <MoreHorizontal size={17} />
          </button>
          <button type="button" className="card-play" onClick={(e) => { e.stopPropagation(); onPlay(); }} aria-label="Play"><Play size={20} fill="currentColor" /></button>
        </div>
        <div className="suggestion-title">{s.title}</div>
        <div className="suggestion-desc">{s.description}</div>
        <div className="suggestion-foot">
          <span className="suggestion-count">
            <ListMusic size={13} /> {plural(s.trackIds.length, 'track')}
            {s.artistCount && s.artistCount >= 2 ? ` · ${s.artistCount} artists` : ''}
            {busy ? ' · updating…' : ''}
          </span>
          <div className="suggestion-actions" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="icon-btn" onClick={onPlay} aria-label="Play"><Play size={16} /></button>
            <button type="button" className="icon-btn" onClick={onSave} aria-label="Save to library"><BookmarkPlus size={16} /></button>
          </div>
        </div>
      </div>
      {menu && createPortal(
        <div className="ctx-menu" style={pos} ref={menuRef} role="menu" onClick={(e) => e.stopPropagation()}>
          <button className="ctx-item" onClick={() => { onPlay(); setMenu(null); }}><Play size={15} /> Play mix</button>
          <button className="ctx-item" onClick={() => { const t = getTracks(); if (t.length) player.playTracks(shuffleArray(t)); setMenu(null); }}><Shuffle size={15} /> Shuffle mix</button>
          <button className="ctx-item" onClick={() => { const t = getTracks(); if (t.length) player.playNext(t); setMenu(null); }}><ListStart size={15} /> Play next</button>
          <button className="ctx-item" onClick={() => { const t = getTracks(); if (t.length) player.addToQueue(t); setMenu(null); }}><ListPlus size={15} /> Add mix to queue</button>
          <div className="ctx-sep" />
          <button className="ctx-item" onClick={() => { onSave(); setMenu(null); }}><BookmarkPlus size={15} /> Save as playlist</button>
        </div>,
        document.body,
      )}
    </>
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
