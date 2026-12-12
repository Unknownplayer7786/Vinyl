import { useMemo, useState } from 'react';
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

interface MoodTile extends MoodTileSuggestion {
  /** Seed searches for the queue top-up, built from the listener's own tracks. */
  seeds: string[];
  /** True for the handful the listener actually reaches for at this time. */
  now: boolean;
}

/**
 * Moods & genres — the same 16 categories as the time-of-day bar, ordered for
 * *this* time of day.
 *
 * Two rules, both learned the hard way:
 *   1. a tile is a queue, not a search box — tapping it plays the listener's
 *      own tracks in that category, led by the ones they actually play around
 *      now, topped up from searches seeded with those same tracks;
 *   2. a category the listener owns nothing in never pretends to be personal —
 *      it sorts after the owned ones and says "New to you".
 *
 * The order comes from the same cached hour shape the bar reads, so the bar
 * and the grid can never disagree about what belongs to this time.
 */
export default function MoodGrid() {
  const lib = useLibrary();
  const profile = useTaste();
  const [busy, setBusy] = useState<string | null>(null);

  const pool = useMemo(() => Object.values(lib.tracks), [lib.tracks]);
  // Ownership = what the listener chose, not the feed's catalogue cache.
  const engaged = useMemo(
    () => engagedTrackIds({ liked: lib.liked, history: lib.history, playlists: lib.playlists, tracks: lib.tracks }),
    [lib.liked, lib.history, lib.playlists, lib.tracks],
  );
  const hour = new Date().getHours();

  const shape: HourShape | null = useMemo(
    () => (lib.history.length ? hourShapeCached(lib.history, lib.tracks, Date.now()) : null),
    [lib.history, lib.tracks],
  );

  // Per-category owned tracks: used for depth, for the top-up seeds, and to
  // build a mood queue out of several categories at once.
  const ownedTracks = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const t of pool) {
      if (!t || t.id.startsWith('idb:')) continue;
      if (!engaged.has(t.id)) continue;    // catalogue cache is not ownership
      for (const id of categoriesOf(t)) {
        const list = map.get(id);
        if (list) list.push(t); else map.set(id, [t]);
      }
    }
    return map;
  }, [pool, engaged]);

  /**
   * The tiles are MOODS, not genres: each one is a named feeling plus the
   * categories that create it, fitted to the hour and to what this listener
   * actually plays then. That is why the first tile can honestly read
   * "Workout · EDM mix — your usual around now" at 7pm and "Focus · at night"
   * at 11pm from the same library. Pure + unit-tested in tests/mood_engine.test.ts.
   */
  const tiles = useMemo<MoodTile[]>(() => {
    const { tiles: groups } = moodGroups({ history: lib.history, tracks: lib.tracks, owned: ownedTracks, hour });
    let badges = 0;
    return groups.map((g) => ({
      ...g,
      now: g.source === 'listening' && badges < 3 && g.familiarity >= 0.15 && ++badges > 0,
      seeds: moodSeeds(g, ownedTracks),
    }));
  }, [ownedTracks, lib.history, lib.tracks, hour]);

  const subFor = (t: MoodTile): string => (t.depth
    ? `${t.why} · ${t.depth} tracks`
    : t.why);

  const playTile = async (t: MoodTile) => {
    if (busy) return;
    setBusy(t.key);
    try {
      await playCategory({
        // A mood is several categories: the queue is built from the first one
        // that has music, and the rest are offered as the top-up seeds.
        chip: { id: t.parts[0], label: t.label, seeds: t.seeds, depth: t.depth },
        extraCategories: t.parts.slice(1),
        pool,
        profile,
        history: lib.history,
        hideExplicit: lib.settings.hideExplicit,
        engaged,
        hour,
        shape: shape ?? undefined,
      }, {
        playTracks: (tracks) => player.playTracks(tracks),
        addToQueue: (tracks) => player.addToQueue(tracks),
        openSearch: (q) => navigate(`/search?q=${encodeURIComponent(q)}`),
        toast: (msg, kind, action) => toast(msg, kind, action),
      });
    } finally {
      setBusy(null);
    }
  };

  const anyPersonal = tiles.some((t) => t.now);

  return (
    <div className="mood-grid-wrap">
      <div className="row-sub">
        {anyPersonal
          ? `Mixes for your ${BAR_SLOT_LABEL[barSlotOf(hour)].toLowerCase()} — picked from what you actually play at this hour`
          : 'Mixes for this hour — play a few tracks and they start following your own day'}
      </div>
      <div className="mood-grid" role="list">
        {tiles.map((t) => (
          <button
            key={t.key}
            role="listitem"
            className={`mood-card ${t.now ? 'mood-now' : ''} ${busy === t.key ? 'busy' : ''}`}
            style={{ ['--chip-hue' as never]: t.hue }}
            onClick={() => playTile(t)}
            disabled={busy !== null}
            data-mood={t.key}
            data-parts={t.parts.join(',')}
            data-fit={t.fit.toFixed(2)}
            data-familiar={t.familiarity.toFixed(2)}
            data-source={t.source}
            data-depth={t.depth}
            data-now={t.now ? '1' : '0'}
            title={t.depth
              ? `Play ${t.label} — ${t.depth} of your tracks (${t.parts.join(' + ')}), then similar`
              : `Find ${t.label} music`}
          >
            <span className="mood-emoji" aria-hidden="true">{t.emoji}</span>
            <span className="mood-text">
              <span className="mood-label">
                {t.label}
                {t.now && <span className="mood-now-badge">now</span>}
              </span>
              <span className="mood-sub">{subFor(t)}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Seed searches for a mood tile: the listener's own tracks across the mood's
 *  categories first (so the queue sounds like them), then the mood's own mix
 *  query ("workout edm mix"), never a bare genre name. */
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
