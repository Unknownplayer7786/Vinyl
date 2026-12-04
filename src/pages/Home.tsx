import React, { useEffect, useMemo, useState } from 'react';
import { Play, Shuffle, Sparkles, TrendingUp, Clock } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { trending } from '../lib/api';
import type { SearchResult, Track } from '../lib/types';
import { DEMO_TRACKS } from '../lib/demo';
import { MOODS } from '../lib/defaults';
import Section from '../components/Section';
import TrackCard from '../components/TrackCard';
import TrackRow from '../components/TrackRow';
import { shuffleArray } from '../lib/format';
import { useSuggestions, saveSuggestion } from '../lib/recommend';
import SuggestionCard from '../components/SuggestionCard';

export default function Home() {
  const lib = useLibrary();
  const sug = useSuggestions();
  const [trend, setTrend] = useState<SearchResult[]>([]);
  const [loadingTrend, setLoadingTrend] = useState(true);

  useEffect(() => {
    let cancelled = false;
    trending().then((r) => { if (!cancelled) { setTrend(r.slice(0, 12)); setLoadingTrend(false); } }).catch(() => setLoadingTrend(false));
    return () => { cancelled = true; };
  }, [lib.settings.country]);

  const quickPicks = useMemo(() => {
    const ids: string[] = [];
    for (const h of lib.history) if (!ids.includes(h.trackId)) ids.push(h.trackId);
    for (const id of lib.liked) if (!ids.includes(id)) ids.push(id);
    let tracks = library.getTracks(ids).slice(0, 8);
    if (tracks.length < 4) tracks = [...tracks, ...DEMO_TRACKS.filter((t) => !tracks.some((x) => x.id === t.id))].slice(0, 8);
    return shuffleArray(tracks);
  }, [lib.history, lib.liked]);

  const recent = useMemo(() => {
    const seen = new Set<string>();
    return lib.history.filter((h) => { if (seen.has(h.trackId)) return false; seen.add(h.trackId); return true; }).slice(0, 6).map((h) => lib.tracks[h.trackId]).filter(Boolean) as Track[];
  }, [lib.history]);

  const demoTracks = library.getTracks(DEMO_TRACKS.map((t) => t.id));
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <div>
      <div className="hero">
        <img className="hero-art vinyl-spin" src="./vinyl.svg" alt="Vinyl" />
        <div>
          <h1>{greeting}</h1>
          <p>Your music, your library, your vibe. Search the YouTube catalog, play local files, and keep everything in sync — right in the browser.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => player.playTracks(demoTracks)}><Play size={17} fill="currentColor" /> Play demo library</button>
            <button className="btn secondary" onClick={() => player.playTracks(shuffleArray(demoTracks))}><Shuffle size={16} /> Shuffle</button>
            <button className="btn ghost" onClick={() => navigate('/search')}>Search music</button>
          </div>
        </div>
      </div>

      {sug.suggestions.length > 0 && (
        <Section title="Made for you" action={<button className="section-link" onClick={() => navigate('/foryou')}>See all</button>}>
          <div className="suggestion-grid">
            {sug.suggestions.slice(0, 4).map((s) => (
              <SuggestionCard key={s.id} s={s} onPlay={() => player.playTracks(library.getTracks(s.trackIds))} onSave={() => saveSuggestion(s)} onOpen={() => navigate('/foryou')} />
            ))}
          </div>
        </Section>
      )}

      <Section title="Quick picks" action={<span className="section-link"><Sparkles size={13} style={{ verticalAlign: -2 }} /> based on your listening</span>}>
        <div className="card-grid">
          {quickPicks.map((t) => <TrackCard key={t.id} track={t} onPlay={() => player.playTracks(quickPicks, quickPicks.indexOf(t))} />)}
        </div>
      </Section>

      <Section title={`Trending ${lib.settings.country ? `· ${lib.settings.country}` : ''}`} action={<button className="section-link" onClick={() => navigate('/search?type=songs')}>See all</button>}>
        {loadingTrend ? <div className="loading-wrap"><div className="spinner" /> Loading trending…</div> : trend.length ? (
          <div className="card-grid">
            {trend.map((r) => r.track && <TrackCard key={r.id} track={r.track} onPlay={() => player.playTracks(trend.map((x) => x.track!).filter(Boolean), trend.indexOf(r))} />)}
          </div>
        ) : (
          <div className="empty"><TrendingUp size={34} /><div>Trending is unavailable right now. Try the demo library or search.</div></div>
        )}
      </Section>

      {recent.length > 0 && (
        <Section title="Recently played" action={<button className="section-link" onClick={() => navigate('/history')}>History</button>}>
          <div className="track-list">
            {recent.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(recent, i)} />)}
          </div>
        </Section>
      )}

      <Section title="Moods & genres">
        <div className="mood-grid">
          {MOODS.map((m) => (
            <button key={m.id} className="mood-card" onClick={() => navigate(`/search?q=${encodeURIComponent(m.query)}`)}>
              <span style={{ fontSize: 22 }}>{m.emoji}</span> {m.label}
            </button>
          ))}
        </div>
      </Section>
    </div>
  );
}
