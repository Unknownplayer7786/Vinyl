import { useCallback, useEffect, useState } from 'react';
import { Radio as RadioIcon, Search as SearchIcon, Star, Play, Wifi } from 'lucide-react';
import { useRoute, navigate } from '../state/router';
import { player } from '../player/controller';
import { fetchStations, stationToTrack, radioFavs, toggleRadioFav, RADIO_TAGS, type RadioStation } from '../lib/radio';
import Section from '../components/Section';

/**
 * Live radio (Revera-inspired): Radio Browser directory, HTTPS streams only.
 * A station is just a direct-audio track — the same deck, codec badge and
 * Stream info sheet as everything else.
 */
export default function Radio() {
  const route = useRoute();
  const tag = route.query.get('tag') || '';
  const [query, setQuery] = useState('');
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [favs, setFavs] = useState<string[]>(() => radioFavs());
  const [loading, setLoading] = useState(true);
  const [touched, setTouched] = useState(false);

  const load = useCallback(async (activeTag: string, search: string) => {
    setLoading(true);
    const list = await fetchStations({ tag: activeTag || undefined, search: search.trim() || undefined });
    setStations(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchStations({ tag: tag || undefined }).then((list) => {
      if (cancelled) return;
      setStations(list);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [tag]);

  const searchNow = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    void load(tag, query);
  };

  const play = (s: RadioStation) => player.playTracks([stationToTrack(s)]);
  const favStations = stations.filter((s) => favs.includes(s.id));
  const rest = stations.filter((s) => !favs.includes(s.id));

  const card = (s: RadioStation) => (
    <div
      key={s.id}
      className="card"
      role="button"
      tabIndex={0}
      onClick={() => play(s)}
      onKeyDown={(e) => { if (e.key === 'Enter') play(s); }}
      title={`Play ${s.name}`}
    >
      <div className="card-art-wrap" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{
          width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'linear-gradient(135deg, color-mix(in srgb, var(--accent) 26%, transparent), color-mix(in srgb, var(--accent) 6%, transparent))',
          borderRadius: 'inherit',
        }}>
          <RadioIcon size={34} aria-hidden="true" />
        </div>
      </div>
      <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={favs.includes(s.id) ? `Remove ${s.name} from favourites` : `Add ${s.name} to favourites`}
          aria-pressed={favs.includes(s.id)}
          style={{ marginLeft: 'auto', flexShrink: 0 }}
          onClick={(e) => { e.stopPropagation(); setFavs(toggleRadioFav(s.id)); }}
        >
          <Star size={15} fill={favs.includes(s.id) ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="card-sub">
        {[s.country, s.codec ? `${s.codec}` : '', s.bitrate ? `${s.bitrate}kbps` : ''].filter(Boolean).join(' · ') || 'Live'}
        {s.tags.length ? ` · ${s.tags.slice(0, 2).join(', ')}` : ''}
      </div>
    </div>
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title"><RadioIcon size={22} style={{ verticalAlign: -4, marginRight: 8, color: 'var(--accent)' }} />Live radio</h1>
          <div className="page-sub">
            Internet radio from the free Radio Browser directory · HTTPS streams only · plays through the direct audio deck
          </div>
        </div>
      </div>

      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={`chip ${tag === '' ? 'active' : ''}`} onClick={() => navigate('/radio')}>All</button>
        {RADIO_TAGS.map((t) => (
          <button key={t} className={`chip ${tag === t ? 'active' : ''}`} onClick={() => navigate(`/radio?tag=${encodeURIComponent(t)}`)}>{t}</button>
        ))}
      </div>

      <form className="chips" style={{ marginBottom: 18, gap: 8 }} onSubmit={searchNow} role="search">
        <input
          className="input"
          style={{ flex: 1, minWidth: 200 }}
          placeholder="Search stations by name…"
          aria-label="Search radio stations"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn secondary" type="submit" disabled={loading && touched}>
          <SearchIcon size={14} /> Search
        </button>
      </form>

      {loading && <div className="loading-wrap"><div className="spinner" /> Loading stations…</div>}
      {!loading && stations.length === 0 && (
        <div className="empty">
          <Wifi size={34} />
          <div>No HTTPS stations found{tag ? ` for “${tag}”` : ''}. Try another tag or search term.</div>
        </div>
      )}
      {!loading && stations.length > 0 && (
        <>
          {favStations.length > 0 && (
            <Section title="Favourites">
              <div className="card-grid">{favStations.map(card)}</div>
            </Section>
          )}
          <Section title={tag ? `Stations · ${tag}` : 'Top stations'}>
            <div className="card-grid">{rest.map(card)}</div>
          </Section>
        </>
      )}
      {!loading && stations.length > 0 && (
        <div className="row-sub" style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Play size={12} /> Tap a station to play it on the direct deck — codec badge and Stream info work like any other source.
        </div>
      )}
    </div>
  );
}
