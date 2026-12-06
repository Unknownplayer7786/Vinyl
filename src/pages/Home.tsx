import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Shuffle, Sparkles, TrendingUp, Clock, RefreshCw, Cloud, CloudOff, Search as SearchIcon, ChevronLeft, ChevronRight, Radio } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useAccount } from '../state/account';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import type { Track } from '../lib/types';
import { MOODS } from '../lib/defaults';
import Section from '../components/Section';
import TrackCard from '../components/TrackCard';
import TrackRow from '../components/TrackRow';
import { shuffleArray } from '../lib/format';
import { useSuggestions, saveSuggestion } from '../lib/recommend';
import SuggestionCard, { SuggestionSkeleton } from '../components/SuggestionCard';
import { useHomeFeed, refreshHomeFeed } from '../lib/feed';
import { toast } from '../state/toast';

function CardSkeletons({ n = 6 }: { n?: number }) {
  return (
    <div className="card-grid">
      {Array.from({ length: n }).map((_, i) => (
        <div className="card skeleton-card" key={i}>
          <div className="card-art skeleton" />
          <div className="skeleton-line skeleton" style={{ width: '78%' }} />
          <div className="skeleton-line skeleton" style={{ width: '52%' }} />
        </div>
      ))}
    </div>
  );
}

function Rail({ tracks, onPlay }: { tracks: Track[]; onPlay: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setCanLeft(el.scrollLeft > 8);
      setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', update); ro?.disconnect(); };
  }, [tracks.length]);

  const scrollByDir = (dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, Math.round(el.clientWidth * 0.72)), behavior: 'smooth' });
  };

  return (
    <div className="rail-wrap">
      {canLeft && (
        <button type="button" className="rail-arrow left" onClick={() => scrollByDir(-1)} aria-label="Scroll left">
          <ChevronLeft size={18} />
        </button>
      )}
      <div className="rail" ref={ref}>
        {tracks.map((t, i) => (
          <div className="rail-item" key={t.id} style={{ ['--i' as any]: Math.min(i, 11) }}>
            <TrackCard track={t} onPlay={() => onPlay(i)} />
          </div>
        ))}
      </div>
      {canRight && (
        <button type="button" className="rail-arrow right" onClick={() => scrollByDir(1)} aria-label="Scroll right">
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}

export default function Home() {
  const lib = useLibrary();
  const acc = useAccount();
  const sug = useSuggestions();
  const feed = useHomeFeed();

  const quickPicks = useMemo(() => {
    const ids: string[] = [];
    for (const h of lib.history) if (!ids.includes(h.trackId)) ids.push(h.trackId);
    for (const id of lib.liked) if (!ids.includes(id)) ids.push(id);
    const tracks = library.getTracks(ids).slice(0, 12);
    return shuffleArray(tracks).slice(0, 8);
  }, [lib.history, lib.liked]);

  const recent = useMemo(() => {
    const seen = new Set<string>();
    return lib.history
      .filter((h) => { if (seen.has(h.trackId)) return false; seen.add(h.trackId); return true; })
      .slice(0, 6)
      .map((h) => lib.tracks[h.trackId])
      .filter(Boolean) as Track[];
  }, [lib.history, lib.tracks]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const dailyMix = feed.rows.find((r) => r.id === 'daily') || feed.rows[0];
  const heroTracks = dailyMix?.tracks?.length ? dailyMix.tracks : feed.trending;
  const signedIn = !!acc.token;
  const tasteLine = feed.personalized
    ? `Tuned to your taste${feed.topArtist ? ` · ${feed.topArtist}` : ''}${feed.topGenre ? ` · ${feed.topGenre}` : ''}`
    : 'Live charts, real artwork, and a player that learns what you love.';

  const playHero = () => {
    if (!heroTracks.length) { toast('Charts are still loading — try again in a moment', 'info'); return; }
    player.playTracks(heroTracks);
  };
  const shuffleHero = () => {
    if (!heroTracks.length) { toast('Charts are still loading — try again in a moment', 'info'); return; }
    player.setShuffle(true);
    player.playTracks(shuffleArray(heroTracks));
  };

  return (
    <div className="home">
      <div className="hero">
        <img className="hero-art vinyl-spin" src="./vinyl.svg" alt="Vinyl" />
        <div className="hero-body">
          <h1>{greeting}</h1>
          <p>{tasteLine}</p>
          <div className="hero-actions">
            <button className="btn" onClick={playHero} disabled={!heroTracks.length}>
              <Play size={17} fill="currentColor" /> {dailyMix ? 'Play your mix' : 'Play trending'}
            </button>
            <button className="btn secondary" onClick={shuffleHero} disabled={!heroTracks.length}><Shuffle size={16} /> Shuffle</button>
            <button className="btn ghost" onClick={() => navigate('/search')}><SearchIcon size={16} /> Search music</button>
          </div>
          <div className="hero-meta">
            {signedIn ? (
              <span className="taste-pill synced"><Cloud size={13} /> {feed.personalized ? `Personalized from ${acc.login}’s cloud library` : `Synced as ${acc.login}`}</span>
            ) : (
              <button className="taste-pill" onClick={() => navigate('/account')}><CloudOff size={13} /> Connect cloud to carry your taste across devices</button>
            )}
            {feed.confidence > 0 && <span className="taste-pill quiet">{Math.round(feed.confidence * 100)}% taste confidence</span>}
          </div>
        </div>
      </div>

      {sug.suggestions.length > 0 && (
        <Section title="Made for you" action={<button className="section-link" onClick={() => navigate('/foryou')}>See all</button>}>
          <div className="suggestion-grid">
            {sug.suggestions.slice(0, 4).map((s) => (
              <SuggestionCard key={s.id} s={s} busy={sug.enriching && !s.remote} neutral={feed.confidence < 0.15}
                onPlay={() => player.playTracks(library.getTracks(s.trackIds))}
                onSave={() => saveSuggestion(s)} onOpen={() => navigate('/foryou')} />
            ))}
          </div>
        </Section>
      )}
      {sug.loading && sug.suggestions.length === 0 && (
        <Section title="Made for you"><div className="suggestion-grid">{[0, 1, 2, 3].map((i) => <SuggestionSkeleton key={i} />)}</div></Section>
      )}

      {feed.rows.map((row) => (
        <Section key={row.id} title={row.title} action={<span className="section-link"><Sparkles size={13} style={{ verticalAlign: -2 }} /> {row.tracks.length} tracks</span>}>
          <div className="row-sub">{row.subtitle}</div>
          <Rail tracks={row.tracks} onPlay={(i) => player.playTracks(row.tracks, i)} />
        </Section>
      ))}

      <Section
        title={`Trending now${lib.settings.country ? ` · ${lib.settings.country}` : ''}`}
        action={
          <div className="section-actions">
            <button className="icon-btn" onClick={() => { refreshHomeFeed(true); toast('Refreshing charts and your mixes', 'info'); }} aria-label="Refresh charts" title="Refresh charts">
              <RefreshCw size={16} className={feed.trendingLoading ? 'spin' : ''} />
            </button>
            <button className="section-link" onClick={() => navigate('/search?type=songs')}>See all</button>
          </div>
        }
      >
        {feed.trendingLoading && !feed.trending.length ? <CardSkeletons n={8} /> : feed.trending.length ? (
          <div className="card-grid">
            {feed.trending.slice(0, 12).map((t, i) => (
              <TrackCard key={t.id} track={t} onPlay={() => player.playTracks(feed.trending, i)} />
            ))}
          </div>
        ) : (
          <div className="empty">
            <TrendingUp size={34} />
            <div>{feed.trendingError || 'Charts are unavailable right now.'}</div>
            <button className="btn secondary small" onClick={() => refreshHomeFeed(true)}><RefreshCw size={15} /> Try again</button>
          </div>
        )}
      </Section>

      {quickPicks.length > 0 && (
        <Section title="Quick picks" action={<span className="section-link"><Sparkles size={13} style={{ verticalAlign: -2 }} /> from your listening</span>}>
          <Rail tracks={quickPicks} onPlay={(i) => player.playTracks(quickPicks, i)} />
        </Section>
      )}

      {feed.creatorRadar.length > 0 && (
        <Section
          title="Indie & Creator Radar"
          action={<button className="section-link" onClick={() => navigate('/search?source=audius')}><Radio size={13} style={{ verticalAlign: -2 }} /> Explore Audius & Jamendo</button>}
        >
          <div className="row-sub">Ad-free electronic, indie, and creator releases streamed directly via Audius & Jamendo</div>
          <Rail tracks={feed.creatorRadar} onPlay={(i) => player.playTracks(feed.creatorRadar, i)} />
        </Section>
      )}

      {recent.length > 0 && (
        <Section title="Recently played" action={<button className="section-link" onClick={() => navigate('/history')}>History</button>}>
          <div className="track-list">
            {recent.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(recent, i)} />)}
          </div>
        </Section>
      )}

      {!quickPicks.length && !recent.length && !feed.rowsLoading && (
        <div className="hint-card">
          <Clock size={18} />
          <div>
            <strong>Your home screen learns as you listen.</strong>
            <span>Play, like or skip a few tracks and this page rebuilds itself around your taste{signedIn ? ' — on every device you sync.' : '.'}</span>
          </div>
        </div>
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
