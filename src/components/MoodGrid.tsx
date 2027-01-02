import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { useTaste } from '../lib/taste';
import { barSlotOf, BAR_SLOT_LABEL, categoriesOf, hourShapeCached } from '../lib/timebar';
import { moodGroups, tracksForMood, type MoodTileSuggestion } from '../lib/moodEngine';
import { CATEGORY_BY_ID, isChartish } from '../lib/categories';
import { playCategory } from '../lib/playCategory';
import { engagedTrackIds } from '../lib/ownership';
import type { HourShape } from '../lib/timebar';
import type { Track } from '../lib/types';
import { staggerIn } from '../lib/motion';

interface MoodTile extends MoodTileSuggestion {
  seeds: string[];
  now: boolean;
}

/** Icon-ish glyphs, inline: the grid is on the busiest page and an icon pack
 *  costs more nodes than it is worth here. */
const PlayGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
);
const ShuffleGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 17h3l9-10h4M3 7h3l9 10h4M17 4l3 3-3 3M17 14l3 3-3 3" />
  </svg>
);
const SearchGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" /><path d="M16.5 16.5 21 21" />
  </svg>
);
const ClockGlyph = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" />
  </svg>
);

function fmtHour(h: number): string {
  if (h < 0) return '';
  const suffix = h < 12 ? 'am' : 'pm';
  const base = h % 12 === 0 ? 12 : h % 12;
  return `${base}${suffix}`;
}
function fmtMinutes(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} hr${h === 1 ? '' : 's'}`;
}

/**
 * Mood mixes — a redesigned grid.
 *
 * Design decisions, in order of how much they matter:
 *   1. ONE hero. The mood this listener wants *now* is a wide card that names
 *      the mood, says why, shows real minutes and opens with a real track they
 *      own. Everything else is secondary and compact — a grid of eight equal
 *      tiles made every suggestion look equally important, which is the visual
 *      version of "generic".
 *   2. Colour means the mood. Each mood owns a two-stop gradient (hot for
 *      Workout/Party, cool for Focus/Sleep) instead of a per-genre hue.
 *   3. Fit is shown, not hidden. A hairline meter shows how well the mood suits
 *      this hour, so "why is this here" never needs a hover.
 *   4. Honest numbers only: minutes are real plays from the last 30 days, the
 *      hour is where the mood actually peaks, and "New to you" appears only
 *      when it is true.
 */
export function useMoodModel() {
  const lib = useLibrary();
  const profile = useTaste();
  const [busy, setBusy] = useState<string | null>(null);

  const pool = useMemo(() => Object.values(lib.tracks), [lib.tracks]);
  const engaged = useMemo(
    () => engagedTrackIds({ liked: lib.liked, history: lib.history, playlists: lib.playlists, tracks: lib.tracks }),
    [lib.liked, lib.history, lib.playlists, lib.tracks],
  );
  const hour = new Date().getHours();

  const shape: HourShape | null = useMemo(
    () => (lib.history.length ? hourShapeCached(lib.history, lib.tracks, Date.now()) : null),
    [lib.history, lib.tracks],
  );

  const ownedTracks = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const t of pool) {
      if (!t || t.id.startsWith('idb:')) continue;
      if (!engaged.has(t.id)) continue;    // the catalogue cache is not ownership
      for (const id of categoriesOf(t)) {
        const list = map.get(id);
        if (list) list.push(t); else map.set(id, [t]);
      }
    }
    return map;
  }, [pool, engaged]);

  const tiles = useMemo<MoodTile[]>(() => {
    const { tiles: groups } = moodGroups({ history: lib.history, tracks: lib.tracks, owned: ownedTracks, hour });
    let badges = 0;
    return groups.map((g) => ({
      ...g,
      now: g.source === 'listening' && badges < 3 && g.familiarity >= 0.15 && ++badges > 0,
      seeds: moodSeeds(g, ownedTracks),
    }));
  }, [ownedTracks, lib.history, lib.tracks, hour]);

  const play = async (t: MoodTile, shuffle = false) => {
    if (busy) return;
    setBusy(t.key);
    try {
      await playCategory({
        chip: { id: t.parts[0], label: t.label, seeds: t.seeds, depth: t.depth },
        extraCategories: t.parts.slice(1),
        pool, profile, history: lib.history,
        hideExplicit: lib.settings.hideExplicit,
        engaged, hour, shuffle,
        shape: shape ?? undefined,
      }, {
        playTracks: (tracks) => player.playTracks(tracks),
        addToQueue: (tracks) => player.addToQueue(tracks, 'append'),
        openSearch: (q) => navigate(`/search?q=${encodeURIComponent(q)}`),
        toast: (msg, kind, action) => toast(msg, kind, action),
      });
    } finally {
      setBusy(null);
    }
  };

  return { lib, profile, busy, pool, engaged, hour, shape, ownedTracks, tiles, play };
}

/** Mood mixes — a redesigned grid (For You). */
export default function MoodGrid() {
  const { busy, tiles, play, hour } = useMoodModel();
  const [hero, ...rest] = tiles;
  const anyPersonal = tiles.some((t) => t.now);
  const learned = tiles.some((t) => t.source !== 'clock');
  // GSAP stagger-in the moment tiles first populate (once per mount;
  // reduced-motion / animations-off are handled inside staggerIn).
  const moodsRef = useRef<HTMLDivElement>(null);
  const staggerPlayedRef = useRef(false);
  useEffect(() => {
    if (!staggerPlayedRef.current && tiles.length > 0) {
      staggerPlayedRef.current = true;
      staggerIn(moodsRef.current, '.mood-tile, .mood-hero');
    }
  }, [tiles.length]);

  if (!hero) {
    // Nothing owned yet (a brand-new library). Do not vanish — show what the
    // moods *are* and let one tap start the learning loop.
    return (
      <div className="moods" ref={moodsRef}>
        <div className="moods-head">
          <span className="moods-head-text">
            Nothing here yet — pick a mood and Vinyl starts learning your day from it
          </span>
        </div>
        <div className="mood-row">
          {CLOCK_PICKS.map((p) => (
            <button
              key={p.part}
              className="mood-tile is-empty"
              style={{ ['--m1' as never]: p.hue, ['--m2' as never]: p.hue2 }}
              onClick={() => { void navigate(`/search?q=${encodeURIComponent(p.query)}`); }}
              data-mood={p.part}
            >
                <span className="mood-tile-bar" aria-hidden="true" />
                <span className="mood-tile-head">
                <span className="mood-tile-name">{p.label}</span>
                <span className="mood-tile-emoji" aria-hidden="true">{p.emoji}</span>
              </span>
              <span className="mood-tile-why">{p.why}</span>
              <span className="mood-tile-foot">
                <span className="mood-tile-tracks">Search {p.label.toLowerCase()}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="moods" ref={moodsRef}>
      <div className="moods-head">
        <span className="moods-head-text">
          {anyPersonal
            ? <>Mixes for the <b>{BAR_SLOT_LABEL[barSlotOf(hour)].toLowerCase()}</b> — built from what you actually play now</>
            : learned
              ? 'Mixes that fit this hour — they sharpen as you listen'
              : 'Mixes for this hour — play a few tracks and these start following your own day'}
        </span>
      </div>

      {/* ---------------------------------- hero --------------------------------- */}
      <button
        className={`mood-hero ${busy === hero.key ? 'busy' : ''}`}
        style={{ ['--m1' as never]: hero.hue, ['--m2' as never]: hero.hue2 }}
        onClick={() => play(hero)}
        disabled={busy !== null}
        data-mood={hero.key}
        data-parts={hero.parts.join(',')}
        data-fit={hero.fit.toFixed(2)}
        data-familiar={hero.familiarity.toFixed(2)}
        data-source={hero.source}
        data-depth={hero.depth}
        data-now={hero.now ? '1' : '0'}
        aria-label={`Play ${hero.label} — ${hero.why}`}
      >
        <span className="mood-hero-top">
          <span className="mood-pill">
            <span className="mood-emoji-lg" aria-hidden="true">{hero.emoji ?? '✨'}</span>
            {hero.now ? 'Your usual around now' : hero.source === 'session' ? 'Follows what you’re playing' : 'Fits this hour'}
          </span>
          <span className="mood-hero-dot" aria-hidden="true" />
        </span>
        <span className="mood-hero-name">{hero.label}</span>
        <span className="mood-hero-why">{heroSub(hero)}</span>

        <span className="mood-meta">
          <span className="mood-meter" title={`${Math.round(hero.fit * 100)}% mood fit for this hour`}>
            <i style={{ width: `${Math.max(6, Math.round(hero.fit * 100))}%` }} />
          </span>
          <span className="mood-meta-text">
            <span className="mood-stat">
              <b>{Math.round(hero.fit * 100)}%</b>
              <span>mood fit</span>
            </span>
            <span className="mood-stat">
              <b>{hero.depth || '—'}</b>
              <span>tracks</span>
            </span>
            {hero.minutes > 0 && (
              <span className="mood-stat">
                <b>{fmtMinutes(hero.minutes)}</b>
                <span>this month</span>
              </span>
            )}
            {hero.peakHour >= 0 && (
              <span className="mood-stat">
                <b>{fmtHour(hero.peakHour)}</b>
                <span>usually</span>
              </span>
            )}
          </span>
        </span>

        <span className="mood-hero-foot">
          {hero.opener && (
            <span className="mood-opener">
              <span className="mood-opener-label">Starts with</span>
              <span className="mood-opener-track">{hero.opener.title}</span>
              <span className="mood-opener-artist">{hero.opener.artist}</span>
            </span>
          )}

          <span className="mood-hero-actions">
            <span className="mood-cta">
              {hero.depth ? <><PlayGlyph /> Play</> : <><SearchGlyph /> Find music</>}
            </span>
            <span
              className="mood-cta ghost"
            role="button"
            tabIndex={0}
              aria-label={`Shuffle ${hero.label}`}
              onClick={(e) => { e.stopPropagation(); void play(hero, true); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); void play(hero, true); } }}
            >
              <ShuffleGlyph /> Shuffle
            </span>
          </span>
        </span>
      </button>

      {/* --------------------------------- the rest ------------------------------ */}
      <div className="mood-row">
        {rest.map((t) => (
          <button
            key={t.key}
            className={`mood-tile ${t.now ? 'is-now' : ''} ${busy === t.key ? 'busy' : ''}`}
            style={{ ['--m1' as never]: t.hue, ['--m2' as never]: t.hue2 }}
            onClick={() => play(t)}
            disabled={busy !== null}
            data-mood={t.key}
            data-parts={t.parts.join(',')}
            data-fit={t.fit.toFixed(2)}
            data-familiar={t.familiarity.toFixed(2)}
            data-source={t.source}
            data-depth={t.depth}
            data-now={t.now ? '1' : '0'}
            title={t.depth ? `Play ${t.label} — ${t.depth} of your tracks` : `Find ${t.label} music`}
          >
            <span className="mood-tile-bar" aria-hidden="true" />
            <span className="mood-tile-head">
              <span className="mood-tile-name">{t.label}</span>
              <span className="mood-tile-emoji" aria-hidden="true">{t.emoji}</span>
            </span>
            <span className="mood-tile-why">{t.why}</span>
            <span className="mood-tile-foot">
              <span className="mood-tile-mini" aria-hidden="true">
                <i style={{ width: `${Math.max(8, Math.round(t.fit * 100))}%` }} />
              </span>
              <span className="mood-tile-tracks">
                {t.depth ? `${t.depth}` : '—'}
                {t.peakHour >= 0 && <span className="mood-tile-hour"><ClockGlyph />{fmtHour(t.peakHour)}</span>}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What to offer when there is no history to learn from: four starting points
 *  chosen by the hour, each quoting the same mood vocabulary the tiles use, so
 *  the vocabulary is consistent on day one and after a thousand plays. */
const CLOCK_PICKS = [
  { part: 'focus', label: 'Focus', emoji: '🎧', hue: 200, hue2: 172, query: 'lo-fi focus beats', why: 'low-key, no vocals to follow' },
  { part: 'pump', label: 'Workout', emoji: '💪', hue: 18, hue2: 350, query: 'workout edm mix', why: 'high energy, hard drop' },
  { part: 'unwind', label: 'Wind down', emoji: '🌙', hue: 172, hue2: 205, query: 'chill unwind songs', why: 'warm, slow, easy' },
  { part: 'peak', label: 'Party', emoji: '🎉', hue: 318, hue2: 268, query: 'party anthems', why: 'peak-time, loud' },
];

/** The line under the hero title: what the mix actually is, in words that do
 *  not repeat the status pill above it. */
function heroSub(t: MoodTile): string {
  const parts = t.parts
    .map((p) => CATEGORY_BY_ID.get(p)?.label)
    .filter(Boolean) as string[];
  const list = parts.length > 2 ? `${parts.slice(0, 2).join(' + ')} + more` : parts.join(' + ');
  if (t.source === 'clock') return `${list} · picked from the clock, not your history yet`;
  if (t.source === 'session') return `${list} · follows the energy you're at right now`;
  return `${list} · from your own plays at this hour`;
}

/** Seed searches for a mood: the listener's own tracks first (so the queue
 *  sounds like them), then the mood's own mix query — never a bare genre name. */
function moodSeeds(t: MoodTileSuggestion, owned: Map<string, Track[]>): string[] {
  const out: string[] = [];
  const add = (q: string) => {
    const k = q.toLowerCase().trim();
    if (q && !out.some((x) => x.toLowerCase().trim() === k)) out.push(q);
  };
  const mine = tracksForMood(t, owned);
  for (const track of mine.filter(isChartish).slice(0, 1)) add(`${track.title} ${track.artist}`);
  for (const track of mine.filter((x) => !isChartish(x)).slice(0, 2)) add(`${track.title} ${track.artist}`);
  const lead = CATEGORY_BY_ID.get(t.parts[0]);
  const second = t.parts[1] ? CATEGORY_BY_ID.get(t.parts[1]) : undefined;
  if (lead && second) {
    add(`${lead.label} ${second.label} mix`);
    add(`${lead.label.toLowerCase()} ${second.label.toLowerCase()} mix`);
  } else if (lead) add(lead.query);
  return out.slice(0, 4);
}
