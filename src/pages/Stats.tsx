import { useMemo, useState } from 'react';
import { BarChart3, Clock, Music2, User } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { navigate } from '../state/router';
import { player } from '../player/controller';
import { formatDurationLong, plural } from '../lib/format';
import Section from '../components/Section';
import TrackRow from '../components/TrackRow';
import CategoriesByTime from '../components/CategoriesByTime';

type Period = 'week' | 'month' | 'year' | 'all';

export default function Stats() {
  const lib = useLibrary();
  const [period, setPeriod] = useState<Period>('all');
  const cutoff = useMemo(() => {
    const now = Date.now();
    if (period === 'week') return now - 7 * 864e5;
    if (period === 'month') return now - 30 * 864e5;
    if (period === 'year') return now - 365 * 864e5;
    return 0;
  }, [period]);

  const history = lib.history.filter((h) => h.at >= cutoff);
  const totalSeconds = history.reduce((s, h) => s + h.seconds, 0);
  const plays = history.length;
  const uniqueTracks = new Set(history.map((h) => h.trackId)).size;

  const topTracks = useMemo(() => {
    const map = new Map<string, { count: number; seconds: number }>();
    for (const h of history) {
      const cur = map.get(h.trackId) || { count: 0, seconds: 0 };
      cur.count++; cur.seconds += h.seconds; map.set(h.trackId, cur);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 10)
      .map(([id, s]) => ({ track: lib.tracks[id], ...s })).filter((x) => x.track);
  }, [history, lib.tracks]);

  const topArtists = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of history) { const t = lib.tracks[h.trackId]; if (t) map.set(t.artist, (map.get(t.artist) || 0) + 1); }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [history, lib.tracks]);

  const topAlbums = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of history) { const t = lib.tracks[h.trackId]; if (t?.album) map.set(t.album, (map.get(t.album) || 0) + 1); }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [history, lib.tracks]);

  const maxArtist = topArtists[0]?.[1] || 1;
  const maxAlbum = topAlbums[0]?.[1] || 1;
  const year = new Date().getFullYear();

  return (
    <div>
      <div className="page-header">
        <div><h1 className="page-title">Your stats</h1><div className="page-sub">Listening activity stored locally on this device.</div></div>
        <div className="chips">
          <button className="chip" onClick={() => navigate('/wrapped')} title="Your year in music">Year in review ↗</button>
          {(['week', 'month', 'year', 'all'] as Period[]).map((p) => <button key={p} className={`chip ${period === p ? 'active' : ''}`} onClick={() => setPeriod(p)}>{p === 'all' ? 'All time' : p === 'year' ? `Year ${year}` : `Last ${p}`}</button>)}
        </div>
      </div>
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-value">{formatDurationLong(totalSeconds)}</div><div className="stat-label"><Clock size={13} style={{ verticalAlign: -2 }} /> Listening time</div></div>
        <div className="stat-card"><div className="stat-value">{plays}</div><div className="stat-label"><Music2 size={13} style={{ verticalAlign: -2 }} /> Tracks played</div></div>
        <div className="stat-card"><div className="stat-value">{uniqueTracks}</div><div className="stat-label"><BarChart3 size={13} style={{ verticalAlign: -2 }} /> Unique tracks</div></div>
        <div className="stat-card"><div className="stat-value">{topArtists.length}</div><div className="stat-label"><User size={13} style={{ verticalAlign: -2 }} /> Artists</div></div>
      </div>

      <Section title="Categories by time of day">
        <div className="page-sub" style={{ marginBottom: 10 }}>
          Every category is tagged from your own tracks — this is which ones you actually play in each part of the day, and where each peaks.
        </div>
        <CategoriesByTime />
      </Section>

      <Section title="Top songs">
        {topTracks.length ? <div className="track-list">{topTracks.map((x, i) => <TrackRow key={x.track!.id} track={x.track!} index={i} onPlay={() => player.playTrack(x.track!)} />)}</div>
          : <div className="empty">Play some music to build your stats.</div>}
      </Section>

      <Section title="Top artists">
        {topArtists.length ? topArtists.map(([name, count], i) => (
          <div className="bar-row" key={name}>
            <span style={{ color: 'var(--faint)', fontSize: 13 }}>{i + 1}</span>
            <div><div style={{ fontWeight: 600, fontSize: 14, marginBottom: 5 }}>{name}</div><div className="bar-track"><div className="bar-fill" style={{ width: `${(count / maxArtist) * 100}%` }} /></div></div>
            <span style={{ color: 'var(--muted)', fontSize: 13 }}>{plural(count, 'play')}</span>
          </div>
        )) : <div className="empty">No artist data yet.</div>}
      </Section>

      <Section title="Top albums">
        {topAlbums.length ? topAlbums.map(([name, count], i) => (
          <div className="bar-row" key={name}>
            <span style={{ color: 'var(--faint)', fontSize: 13 }}>{i + 1}</span>
            <div><div style={{ fontWeight: 600, fontSize: 14, marginBottom: 5 }}>{name}</div><div className="bar-track"><div className="bar-fill" style={{ width: `${(count / maxAlbum) * 100}%` }} /></div></div>
            <span style={{ color: 'var(--muted)', fontSize: 13 }}>{plural(count, 'play')}</span>
          </div>
        )) : <div className="empty">No album data yet.</div>}
      </Section>

      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn secondary" onClick={() => library.clearStats()}>Reset stats</button>
        <button className="btn ghost" onClick={() => library.clearHistory()}>Clear history</button>
      </div>
    </div>
  );
}
