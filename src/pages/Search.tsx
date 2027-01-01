import { useEffect, useState } from 'react';
import { Search as SearchIcon, Music2, Disc3, User, ListMusic, Video, Clock, Radio, Server, Globe } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { useLibrary, library } from '../state/library';
import { search, prewarmSearchTracks, fetchYoutubeMeta, fetchOembedTitle, ytThumb } from '../lib/api';
import { parseMusicLink } from '../lib/linkParse';
import { parseSearchOperators, hasOperators, matchesOperators, operatorChips } from '../lib/searchOperators';
import { audiusSearch, audiusTrending, jamendoSearch, jamendoTrending } from '../lib/openmusic';
import { isMediaServerConfigured, searchMediaServer } from '../lib/mediaserver';
import type { SearchFilter, SearchResult, Track } from '../lib/types';
import { player } from '../player/controller';
import TrackRow from '../components/TrackRow';
import Section from '../components/Section';
import { CATEGORIES } from '../lib/categories';
import Artwork from '../components/Artwork';
import ArtImg from '../components/ArtImg';

type SearchSource = 'catalog' | 'audius' | 'jamendo' | 'server';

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
  const rawSource = route.query.get('source') || 'catalog';
  const source: SearchSource = (['catalog', 'audius', 'jamendo', 'server'].includes(rawSource) ? rawSource : 'catalog') as SearchSource;
  const rawFilter = route.query.get('type') || 'songs';
  const filter: SearchFilter = (FILTERS.some((f) => f.id === rawFilter) ? rawFilter : 'songs') as SearchFilter;
  const [results, setResults] = useState<SearchResult[]>([]);
  const [directState, setDirectState] = useState<{ key: string; tracks: Track[] }>({ key: '', tracks: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serverReady = isMediaServerConfigured(lib.settings.mediaServer);
  const activeKey = `${source}:${q.trim()}`;
  const directTracks = directState.key === activeKey ? directState.tracks : [];

  const switchSource = (next: SearchSource) => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q);
    if (next !== 'catalog') params.set('source', next);
    else if (filter !== 'songs') params.set('type', filter);
    navigate(`/search${params.toString() ? `?${params.toString()}` : ''}`);
  };

  useEffect(() => {
    let cancelled = false;
    if (source === 'catalog') {
      if (!q.trim()) { setResults([]); setLoading(false); return; }
      setLoading(true); setError(null);
      library.addSearchHistory(q);

      const runCatalog = (effectiveQuery: string) => {
        const ops = parseSearchOperators(effectiveQuery);
        search(ops.providerQuery, filter)
          .then((r) => {
            if (cancelled) return;
            setResults(hasOperators(ops) ? r.filter((x) => !x.track || matchesOperators(x.track, ops)) : r);
            setLoading(false);
            if (filter === 'songs' || filter === 'videos') {
              const topTracks = r.map((x) => x.track).filter((t): t is Track => Boolean(t));
              if (topTracks.length) prewarmSearchTracks(topTracks, 3);
            }
          })
          .catch(() => { if (!cancelled) { setError('Search is unavailable. Check your network or try another instance in Settings → Network.'); setLoading(false); } });
      };

      // Paste-a-link ingestion: a pasted streaming link resolves directly
      // (YouTube → play, Spotify → oEmbed title → search, JioSaavn/Apple →
      // slug → search) instead of being searched as a literal URL.
      const link = parseMusicLink(q);
      if (link?.type === 'youtube') {
        fetchYoutubeMeta(link.id)
          .then((meta) => {
            if (cancelled) return;
            const track: Track = meta || {
              id: `yt:${link.id}`, title: 'YouTube link', artist: link.id,
              duration: 0, thumbnail: ytThumb(link.id), source: 'youtube', videoId: link.id,
            };
            setResults([{ kind: 'song', id: track.id, title: track.title, subtitle: track.artist, thumbnail: track.thumbnail || '', duration: track.duration, track }]);
            setLoading(false);
            player.playTracks([track]);
          })
          .catch(() => { if (!cancelled) { setError('Could not read that link — try pasting it again, or search by name.'); setLoading(false); } });
        return () => { cancelled = true; };
      }
      if (link?.type === 'oembed') {
        fetchOembedTitle(link.original)
          .then((title) => {
            if (cancelled) return;
            if (!title) { setError('Could not read that link — search by song name instead.'); setLoading(false); return; }
            void runCatalog(title);
          })
          .catch(() => { if (!cancelled) { setError('Could not read that link — search by song name instead.'); setLoading(false); } });
        return () => { cancelled = true; };
      }

      runCatalog(link?.type === 'search' ? link.q : q);
      return () => { cancelled = true; };
    }

    // Open Music (Audius / Jamendo) or Self-Hosted Media Server
    if (source === 'server' && !serverReady) {
      setDirectState({ key: activeKey, tracks: [] });
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    if (q.trim()) library.addSearchHistory(q);
    const task = source === 'audius'
      ? (q.trim() ? audiusSearch(q, 28) : audiusTrending(24))
      : source === 'jamendo'
        ? (q.trim() ? jamendoSearch(q, 28, lib.settings.jamendoClientId, lib.settings.lowDataMode) : jamendoTrending(24, lib.settings.jamendoClientId, lib.settings.lowDataMode))
        : searchMediaServer(lib.settings.mediaServer, q, 40, lib.settings.lowDataMode);

    task
      .then((tracks) => {
        if (cancelled) return;
        library.addTracks(tracks);
        setDirectState({ key: activeKey, tracks });
        setLoading(false);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setError(e?.message || 'Source is currently unavailable.');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [q, filter, source, activeKey, serverReady, lib.settings.jamendoClientId, lib.settings.lowDataMode]);

  const sourceBar = (
    <div className="chips" style={{ marginBottom: 18 }}>
      <button className={`chip ${source === 'catalog' ? 'active' : ''}`} onClick={() => switchSource('catalog')}>
        <Globe size={13} style={{ verticalAlign: -2 }} /> Global Catalog
      </button>
      <button className={`chip ${source === 'audius' ? 'active' : ''}`} onClick={() => switchSource('audius')}>
        <Radio size={13} style={{ verticalAlign: -2 }} /> Audius · Electronic & Creator
      </button>
      <button className={`chip ${source === 'jamendo' ? 'active' : ''}`} onClick={() => switchSource('jamendo')}>
        <Music2 size={13} style={{ verticalAlign: -2 }} /> Jamendo · Indie & CC
      </button>
      <button className={`chip ${source === 'server' ? 'active' : ''}`} onClick={() => switchSource('server')}>
        <Server size={13} style={{ verticalAlign: -2 }} /> My Server {serverReady ? '' : '(Setup)'}
      </button>
    </div>
  );

  if (source === 'catalog' && !q.trim()) {
    return (
      <div>
        <div className="page-header"><div><h1 className="page-title">Search</h1><div className="page-sub">Search global music, open creator catalogs (Audius & Jamendo), or your own NAS / PC media server.</div></div></div>
        {sourceBar}
        {lib.searchHistory.length > 0 && (
          <Section title="Recent searches" action={<button className="section-link" onClick={() => library.clearSearchHistory()}>Clear</button>}>
            <div className="chips">
              {lib.searchHistory.slice(0, 12).map((h) => <button key={h} className="chip" onClick={() => navigate(`/search?q=${encodeURIComponent(h)}`)}><Clock size={13} /> {h}</button>)}
            </div>
          </Section>
        )}
        <Section title="Browse moods & genres">
          <div className="mood-grid">
            {CATEGORIES.map((m) => <button key={m.id} className="mood-card" onClick={() => navigate(`/search?q=${encodeURIComponent(m.query)}`)}><span className="tile-dot" aria-hidden="true" style={{ background: `hsl(${m.hue} 65% 55%)` }} /> {m.label}</button>)}
          </div>
        </Section>
      </div>
    );
  }

  if (source !== 'catalog') {
    const label = source === 'audius' ? 'Audius' : source === 'jamendo' ? 'Jamendo' : (lib.settings.mediaServer.type === 'jellyfin' ? 'Jellyfin' : 'Navidrome / Subsonic');
    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">{q.trim() ? `${label} · “${q}”` : `Trending on ${label}`}</h1>
            <div className="page-sub">
              {source === 'server'
                ? 'Streamed directly from your self-hosted media server'
                : `Ad-free, CORS-open direct audio from ${label} (${directTracks.length} tracks)`}
            </div>
          </div>
          {directTracks.length > 0 && <button className="btn" onClick={() => player.playTracks(directTracks)}>Play all</button>}
        </div>
        {sourceBar}
        {source === 'server' && !serverReady ? (
          <div className="empty">
            <Server size={34} />
            <div>Connect your Navidrome, Subsonic, or Jellyfin server in Settings to search and stream your personal music folder.</div>
            <button className="btn" style={{ marginTop: 10 }} onClick={() => navigate('/settings')}>Configure Media Server</button>
          </div>
        ) : loading ? (
          <div className="loading-wrap"><div className="spinner" /> Loading {label}…</div>
        ) : error ? (
          <div className="empty"><SearchIcon size={34} /><div>{error}</div></div>
        ) : !directTracks.length ? (
          <div className="empty"><SearchIcon size={34} /><div>No tracks found on {label}.</div></div>
        ) : (
          <div className="track-list">
            {directTracks.map((t, i) => <TrackRow key={t.id} track={t} index={i} showAlbum onPlay={() => player.playTracks(directTracks, i)} />)}
          </div>
        )}
      </div>
    );
  }

  const songs = results.filter((r) => r.track);
  const ops = parseSearchOperators(q);
  const playAll = () => player.playTracks(songs.map((r) => r.track!));

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Results for “{q}”</h1><div className="page-sub">{results.length} results · {filter}{hasOperators(ops) ? ` · ${operatorChips(ops).join(' · ')}` : ''}</div></div>
        {songs.length > 0 && <button className="btn" onClick={playAll}>Play all</button>}
      </div>
      {sourceBar}
      <div className="tabs">
        {FILTERS.map((f) => <button key={f.id} className={`tab ${filter === f.id ? 'active' : ''}`} onClick={() => navigate(`/search?q=${encodeURIComponent(q)}&type=${f.id}`)}><f.icon size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{f.label}</button>)}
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
                data-ctx-entity-kind={r.kind}
                data-ctx-entity-id={r.id}
                data-ctx-entity-title={r.title}
                data-ctx-entity-sub={r.subtitle}
                data-ctx-entity-thumb={r.thumbnail || ''}
                onClick={() => navigate(`/${r.kind}/${encodeURIComponent(r.id)}${r.kind === 'artist' ? `?name=${encodeURIComponent(r.title)}` : ''}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/${r.kind}/${encodeURIComponent(r.id)}${r.kind === 'artist' ? `?name=${encodeURIComponent(r.title)}` : ''}`); }}>
                <div className="card-art-wrap" style={r.kind === 'artist' ? { borderRadius: '50%' } : undefined}>
                  {r.track ? <Artwork className="card-art" track={r.track} />
                    : <ArtImg className="card-art" src={r.thumbnail} loading="lazy"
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
