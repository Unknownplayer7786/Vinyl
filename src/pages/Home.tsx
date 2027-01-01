import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Shuffle, Sparkles, TrendingUp, Clock, RefreshCw, Cloud, CloudOff, Search as SearchIcon, ChevronLeft, ChevronRight, Radio, Disc3, UserPlus, UserCheck } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useAccount } from '../state/account';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import type { Track } from '../lib/types';
import Section from '../components/Section';
import TrackCard from '../components/TrackCard';
import TrackRow from '../components/TrackRow';
import { shuffleArray } from '../lib/format';
import { useSuggestions, saveSuggestion } from '../lib/recommend';
import SuggestionCard, { SuggestionSkeleton } from '../components/SuggestionCard';
import { useHomeFeed, refreshHomeFeed, type ArtistSpotlight } from '../lib/feed';
import { hasTasteSignal, buildTasteProfile, frequentArtists } from '../lib/taste';
import { toast } from '../state/toast';
import { revealIn } from '../lib/motion';
import MoodSuggestSection from '../components/MoodSuggestSection';
import QuickTiles from '../components/QuickTiles';
import BuzzRail from '../components/BuzzRail';
import ArtImg from '../components/ArtImg';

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

/**
 * Lightweight fallback for a frequented artist whose catalog could not be
 * fetched (offline / all catalog mirrors down). No radio button, because there
 * is genuinely nothing to stream — the chip just takes you to the artist.
 */
function SpotlightChips({ artists, onOpen }: { artists: { key: string; name: string; avatar?: string; hue: number }[]; onOpen: (name: string) => void }) {
  if (!artists.length) return null;
  return (
    <Section title="Your artists" action={<button className="section-link" onClick={() => navigate('/library?tab=artists')}>Library</button>}>
      <div className="row-sub">Artists your listening keeps coming back to</div>
      <div className="spot-chips">
        {artists.map((a) => (
          <button
            key={a.key}
            type="button"
            className="spotlight-chip"
            style={{ ['--spot-hue' as any]: a.hue } as React.CSSProperties}
            onClick={() => onOpen(a.name)}
          >
            <span className="spotlight-chip-avatar">
              {a.avatar ? <img src={a.avatar} alt="" loading="lazy" decoding="async" /> : <Disc3 size={16} />}
            </span>
            <span className="spotlight-chip-name">{a.name}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

/**
 * Spotify-style "more like <artist>" section: circular avatar heading, an
 * artist radio play button, follow toggle, and rails of songs/albums.
 */
function ArtistSpotlightSection({ spot, onOpen }: { spot: ArtistSpotlight; onOpen: (name: string) => void }) {
  const lib = useLibrary();
  const followed = lib.following.some((f) => f.name.toLowerCase() === spot.name.toLowerCase());
  const ringStyle = { ['--spot-hue' as any]: spot.hue } as React.CSSProperties;
  return (
    <Section
      title=""
      action={
        <div className="spot-head" style={ringStyle}>
          <button
            type="button"
            className="spot-avatar"
            onClick={() => onOpen(spot.name)}
            aria-label={`Open ${spot.name}`}
            title={spot.name}
          >
            {spot.avatar ? <img src={spot.avatar} alt="" loading="lazy" decoding="async" /> : <Disc3 size={22} />}
          </button>
          <div className="spot-meta">
            <button className="spot-name" onClick={() => onOpen(spot.name)}>{spot.name}</button>
            <span className="spot-sub">
              {spot.plays > 0 ? `${spot.plays} play${spot.plays === 1 ? '' : 's'} · ` : ''}More like {spot.name}
            </span>
          </div>
          <div className="spot-actions">
            <button className="btn small" onClick={() => { player.setShuffle(false); player.playTracks(spot.radio.length ? spot.radio : spot.songs); }}>
              <Radio size={15} /> Artist radio
            </button>
            <button
              className={`btn ghost small ${followed ? 'is-following' : ''}`}
              onClick={() => {
                const f = lib.following.find((x) => x.name.toLowerCase() === spot.name.toLowerCase());
                if (f) { library.unfollowArtist(f.id); toast(`Unfollowed ${spot.name}`, 'info'); }
                else {
                  library.followArtist({ id: spot.channelId || `artist:${spot.key}`, name: spot.name, thumbnail: spot.avatar }, false);
                  toast(`Following ${spot.name}`, 'success');
                }
              }}
            >
              {followed ? <UserCheck size={15} /> : <UserPlus size={15} />} {followed ? 'Following' : 'Follow'}
            </button>
          </div>
        </div>
      }
    >
      <Rail tracks={spot.songs} onPlay={(i) => player.playTracks(spot.songs, i)} />
      {spot.albums.length > 0 && (
        <div className="spot-albums">
          {spot.albums.slice(0, 6).map((a) => (
            <button key={a.id} className="spot-album" onClick={() => navigate(`/album/${encodeURIComponent(a.id)}`)}>
              {a.thumbnail ? <ArtImg src={a.thumbnail} loading="lazy" /> : <Disc3 size={18} />}
              <span className="spot-album-title">{a.title}</span>
            </button>
          ))}
        </div>
      )}
    </Section>
  );
}

export default function Home() {
  const lib = useLibrary();
  const acc = useAccount();
  const sug = useSuggestions();
  const feed = useHomeFeed();
  const heroRef = useRef<HTMLDivElement>(null);
  const heroWrapRef = useRef<HTMLDivElement>(null);
  // One-shot GSAP entrance for the sleeve when the opt-in hero is shown;
  // the platter's own spin stays pure CSS underneath.
  useEffect(() => { revealIn(heroWrapRef.current); }, []);

  // Cold-start gate (items #6 & #8): nothing personalized can render until the
  // app has sensed genuine taste — trending charts, moods and search stay live.
  const tasteReady = useMemo(
    () => hasTasteSignal(lib),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lib.history.length, lib.liked.length, lib.following.length, lib.playlists.length, lib.searchHistory.length, lib.stats],
  );

  const showVinylHero = lib.settings.showHomeVinyl === true;

  // Off-screen hero platter pause: a rect check tied to the real scroller keeps
  // the disc off the compositor's active list the moment it leaves the viewport
  // (IntersectionObserver alone reports a false hit when the page cannot scroll).
  useEffect(() => {
    const el = heroRef.current;
    if (!el) return;
    const scroller = el.closest('.content') as HTMLElement | null;
    let raf = 0;
    const evaluate = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const visible = r.bottom > -80 && r.top < window.innerHeight + 80 && r.width > 0;
      el.classList.toggle('hero-paused', !visible);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(evaluate); };
    evaluate();
    window.addEventListener('scroll', queue, { passive: true, capture: true });
    scroller?.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', queue, true);
      scroller?.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  }, [showVinylHero]);

  // Frequented artists straight from the local taste profile — used when a
  // spotlight row could not be enriched from the catalog.
  const frequentList = useMemo(() => {
    if (!tasteReady) return [] as { key: string; name: string; avatar?: string; hue: number }[];
    const profile = buildTasteProfile(lib);
    return frequentArtists(lib, profile, 6).map((a) => ({
      key: a.key, name: a.name, avatar: a.thumbnail, hue: Math.abs(a.key.length * 47) % 360,
    }));
  }, [tasteReady, lib]);

  const quickPicks = useMemo(() => {
    if (!tasteReady) return [];
    const ids: string[] = [];
    for (const h of lib.history) if (!ids.includes(h.trackId)) ids.push(h.trackId);
    for (const id of lib.liked) if (!ids.includes(id)) ids.push(id);
    const tracks = library.getTracks(ids).slice(0, 12);
    return shuffleArray(tracks).slice(0, 8);
  }, [tasteReady, lib.history, lib.liked]);

  const recent = useMemo(() => {
    const seen = new Set<string>();
    return lib.history
      .filter((h) => { if (seen.has(h.trackId)) return false; seen.add(h.trackId); return true; })
      .slice(0, 6)
      .map((h) => lib.tracks[h.trackId])
      .filter(Boolean) as Track[];
  }, [lib.history, lib.tracks]);

  const hour = new Date().getHours();
  const slotLabel = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 22 ? 'evening' : 'night';
  const weekday = new Date().toLocaleDateString([], { weekday: 'long' });
  const dayTitle = `${weekday} ${slotLabel}`;
  const dailyMix = feed.rows.find((r) => r.id === 'daily') || feed.rows[0];
  // With taste but no catalog-built mix yet, the hero plays the user's own picks
  // instead of falling back to charts (which would read as "trending" again).
  const heroTracks = tasteReady
    ? (dailyMix?.tracks?.length ? dailyMix.tracks : quickPicks.length ? quickPicks : feed.trending)
    : feed.trending;
  const signedIn = !!acc.token;
  const showMixes = tasteReady && (sug.suggestions.length > 0 || sug.loading);
  // Taste copy must not depend on a row build succeeding — the profile is local.
  const leadArtist = feed.topArtist || frequentList[0]?.name || '';
  const tasteLine = tasteReady
    ? `Tuned to your taste${leadArtist ? ` · ${leadArtist}` : ''}${feed.topGenre ? ` · ${feed.topGenre}` : ''}`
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
  const openArtist = (name: string) => navigate(`/search?q=${encodeURIComponent(name)}&type=artists`);

  const heroActions = (
    <>
      <button className="btn" onClick={playHero} disabled={!heroTracks.length}>
        <Play size={17} fill="currentColor" /> {tasteReady ? (dailyMix ? 'Play your mix' : 'Play your picks') : 'Play trending'}
      </button>
      <button className="btn secondary" onClick={shuffleHero} disabled={!heroTracks.length}><Shuffle size={16} /> Shuffle</button>
      <button className="btn ghost" onClick={() => navigate('/search')}><SearchIcon size={16} /> Search music</button>
    </>
  );
  const heroMeta = (
    <div className="hero-meta">
      {signedIn ? (
        <span className="taste-pill synced"><Cloud size={13} /> {feed.personalized ? `Personalized from ${acc.login}’s cloud library` : `Synced as ${acc.login}`}</span>
      ) : (
        <button className="taste-pill" onClick={() => navigate('/account')}><CloudOff size={13} /> Connect cloud to carry your taste across devices</button>
      )}
      {tasteReady && feed.confidence > 0 && <span className="taste-pill quiet">{Math.round(feed.confidence * 100)}% taste confidence</span>}
    </div>
  );

  return (
    <div className="home">
      {showVinylHero ? (
      <div className="hero">
        {/* Square sleeve (the look the vinyl had before) with the record itself
            spinning inside it: the platter is a circle with no shadow of its
            own, so rotation stays a pure compositor transform at 60 fps. */}
        {/* The whole square sleeve turns, exactly like the first design: the
            sleeve, the grooves, the label and the sheen all live INSIDE one
            rotating node so nothing can de-sync, and the node carries no
            shadow/blur/filter of its own (that is what used to make it lag). */}
        <div className="hero-art-wrap" ref={heroWrapRef}>
          <div className="hero-spinner" ref={heroRef} role="img" aria-label="Spinning vinyl sleeve">
            <div className="hero-platter">
              <span className="hero-grooves" aria-hidden="true" />
              <span className="hero-label" />
              <span className="hero-spindle" />
            </div>
            <span className="hero-sheen" aria-hidden="true" />
          </div>
        </div>
        <div className="hero-body">
          <h1>{dayTitle}</h1>
          <p className="hero-p">{tasteLine}</p>
          <div className="hero-actions">{heroActions}</div>
          {heroMeta}
        </div>
      </div>
      ) : (
      <div className="home-top">
        <div className="home-top-main">
          <h1>{dayTitle}</h1>
          <p className="home-top-sub">{tasteLine}</p>
          {heroMeta}
        </div>
        <div className="home-top-actions">{heroActions}</div>
      </div>
      )}

      {recent.length > 0 && (
        <QuickTiles tracks={recent} onPlay={(i) => player.playTracks(recent, i)} />
      )}

      {/* The mood block under the vinyl: time-aware tiles + playlist picks
          (replaces the lone time-of-day bar that used to sit up top). */}
      <MoodSuggestSection />

      {/* Made for you — only once real taste exists (item #8). */}
      {showMixes && sug.suggestions.length > 0 && (
        <Section title="Made for you" action={<button className="section-link" onClick={() => navigate('/foryou')}>Show all</button>}>
          <div className="suggestion-grid">
            {sug.suggestions.slice(0, 4).map((s) => (
              <SuggestionCard key={s.id} s={s} busy={sug.enriching && !s.remote} neutral={feed.confidence < 0.15}
                onPlay={() => player.playTracks(library.getTracks(s.trackIds))}
                onSave={() => saveSuggestion(s)} onOpen={() => navigate('/foryou')} />
            ))}
          </div>
        </Section>
      )}
      {showMixes && sug.loading && sug.suggestions.length === 0 && (
        <Section title="Made for you"><div className="suggestion-grid">{[0, 1, 2, 3].map((i) => <SuggestionSkeleton key={i} />)}</div></Section>
      )}

      {tasteReady && feed.spotlights.map((spot) => (
        <ArtistSpotlightSection key={spot.key} spot={spot} onOpen={openArtist} />
      ))}
      {tasteReady && !feed.spotlightsLoading && feed.spotlights.length === 0 && frequentList.length > 0 && (
        <SpotlightChips artists={frequentList} onOpen={openArtist} />
      )}

      {tasteReady && feed.rows.map((row) => (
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
            <button className="section-link" onClick={() => navigate('/search?type=songs')}>Show all</button>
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

      <BuzzRail />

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

      <Section
        title="Live radio"
        action={<button className="section-link" onClick={() => navigate('/radio')}>All stations</button>}
      >
        <div className="row-sub">Internet radio from the free Radio Browser directory — HTTPS stations only, played on the direct audio deck</div>
        <div className="chips">
          {['lofi', 'jazz', 'classical', 'electronic'].map((t) => (
            <button key={t} className="chip" onClick={() => navigate(`/radio?tag=${encodeURIComponent(t)}`)}>{t}</button>
          ))}
        </div>
      </Section>

      {recent.length > 0 && (
        <Section title="Recently played" action={<button className="section-link" onClick={() => navigate('/history')}>History</button>}>
          <div className="track-list">
            {recent.map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(recent, i)} />)}
          </div>
        </Section>
      )}

      {!tasteReady && !feed.rowsLoading && (
        <div className="hint-card">
          <Clock size={18} />
          <div>
            <strong>Your home screen learns as you listen.</strong>
            <span>Play, like or skip a few tracks and this page rebuilds itself around your taste{signedIn ? ' — on every device you sync.' : '.'}</span>
          </div>
        </div>
      )}

    </div>
  );
}
