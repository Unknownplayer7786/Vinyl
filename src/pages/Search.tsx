import React, { useEffect, useState } from 'react';
import { Search as SearchIcon, Music2, Disc3, User, ListMusic, Video, Clock, X } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { useLibrary, library } from '../state/library';
import { search } from '../lib/api';
import type { SearchFilter, SearchResult } from '../lib/types';
import { player } from '../player/controller';
import TrackRow from '../components/TrackRow';
import TrackCard from '../components/TrackCard';
import Section from '../components/Section';
import { MOODS } from '../lib/defaults';
import { formatTime } from '../lib/format';
import Artwork from '../components/Artwork';

const FILTERS: { id: SearchFilter; label: string; icon: any }[] = [
  { id: 'songs', label: 'Songs', icon: Music2 },
  { id: 'albums', label: 'Albums', icon: Disc3 },
  { id: 'artists', label: 'Artists', icon: User },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
  { id: 'videos', label: 'Videos', icon: Video },
];

export default function Search() {
  const route = useRoute();
  const lib = useLibrary();
  const q = route.query.get('q') || '';
  const [filter, setFilter] = useState<SearchFilter>((route.query.get('type') as SearchFilter) || 'songs');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = route.query.get('type') as SearchFilter;
    if (t && FILTERS.some((f) => f.id === t)) setFilter(t);
  }, [route.query]);

  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    let cancelled = false;
    setLoading(true); setError(null);
    library.addSearchHistory(q);
    search(q, filter).then((r) => { if (!cancelled) { setResults(r); setLoading(false); } })
      .catch((e) => { if (!cancelled) { setError('Search is unavailable. Check your network or try another instance in Settings → Network.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [q, filter]);

  const songs = results.filter((r) => r.track);
  const playAll = () => player.playTracks(songs.map((r) => r.track!));

  if (!q.trim()) {
    return (
      <div>
        <div className="page-header"><div><h1 className="page-title">Search</h1><div className="page-sub">Find songs, albums, artists and playlists from the YouTube catalog.</div></div></div>
        {lib.searchHistory.length > 0 && (
          <Section title="Recent searches" action={<button className="section-link" onClick={() => library.clearSearchHistory()}>Clear</button>}>
            <div className="chips">
              {lib.searchHistory.slice(0, 12).map((h) => <button key={h} className="chip" onClick={() => navigate(`/search?q=${encodeURIComponent(h)}`)}><Clock size={13} /> {h}</button>)}
            </div>
          </Section>
        )}
        <Section title="Browse moods & genres">
          <div className="mood-grid">
            {MOODS.map((m) => <button key={m.id} className="mood-card" onClick={() => navigate(`/search?q=${encodeURIComponent(m.query)}`)}><span style={{ fontSize: 22 }}>{m.emoji}</span> {m.label}</button>)}
          </div>
        </Section>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Results for “{q}”</h1><div className="page-sub">{results.length} results · {filter}</div></div>
        {songs.length > 0 && <button className="btn" onClick={playAll}>Play all</button>}
      </div>
      <div className="tabs">
        {FILTERS.map((f) => <button key={f.id} className={`tab ${filter === f.id ? 'active' : ''}`} onClick={() => { setFilter(f.id); navigate(`/search?q=${encodeURIComponent(q)}&type=${f.id}`); }}><f.icon size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{f.label}</button>)}
      </div>
      {loading && <div className="loading-wrap"><div className="spinner" /> Searching…</div>}
      {error && <div className="empty"><SearchIcon size={34} /><div>{error}</div></div>}
      {!loading && !error && !results.length && <div className="empty"><SearchIcon size={34} /><div>No results found.</div></div>}
      {!loading && !error && results.length > 0 && (
        filter === 'songs' || filter === 'videos' ? (
          <div className="track-list">
            {songs.map((r, i) => r.track && <TrackRow key={r.id} track={r.track} index={i} onPlay={() => player.playTracks(songs.map((x) => x.track!), i)} />)}
          </div>
        ) : (
          <div className="card-grid">
            {results.map((r) => (
              <div key={r.id} className="card" role="button" tabIndex={0}
                onClick={() => navigate(`/${r.kind}/${encodeURIComponent(r.id)}${r.kind === 'artist' ? `?name=${encodeURIComponent(r.title)}` : ''}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/${r.kind}/${encodeURIComponent(r.id)}${r.kind === 'artist' ? `?name=${encodeURIComponent(r.title)}` : ''}`); }}>
                <div className="card-art-wrap" style={r.kind === 'artist' ? { borderRadius: '50%' } : undefined}>
                  {r.track ? <Artwork className="card-art" track={r.track} />
                    : <img className="card-art" src={r.thumbnail || './vinyl.svg'} alt="" loading="lazy"
                        onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} />}
                </div>
                <div className="card-title">{r.title}</div>
                <div className="card-sub">{r.subtitle}</div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
