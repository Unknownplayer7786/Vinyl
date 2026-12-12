import { useMemo, useState } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { useTaste } from '../lib/taste';
import { CATEGORIES } from '../lib/categories';
import {
  barSlotOf, BAR_SLOT_LABEL, categoriesOf, chipSeeds, fmtHour, hourShapeCached, moodOrder,
} from '../lib/timebar';
import { playCategory } from '../lib/playCategory';
import { engagedTrackIds } from '../lib/ownership';
import type { CategoryDef } from '../lib/categories';
import type { HourShape } from '../lib/timebar';
import type { Track } from '../lib/types';

interface MoodTile {
  cat: CategoryDef;
  /** Tracks in the library that can play for it straight away. */
  depth: number;
  /** 0..1 — how close this hour is to the category's personal peak. */
  nowFit: number;
  /** Its personal peak hour, -1 when never played. */
  peakHour: number;
  /** True for the handful the listener actually reaches for at this time. */
  now: boolean;
  /** Seed searches for the queue top-up, built from the listener's own tracks. */
  seeds: string[];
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

  const tiles = useMemo<MoodTile[]>(() => {
    // Per-category owned tracks, for the top-up seeds.
    const ownedTracks = new Map<string, Track[]>();
    for (const t of pool) {
      if (!t || t.id.startsWith('idb:')) continue;
      if (!engaged.has(t.id)) continue;    // catalogue cache is not ownership
      for (const id of categoriesOf(t)) {
        const list = ownedTracks.get(id);
        if (list) list.push(t); else ownedTracks.set(id, [t]);
      }
    }
    const byId = new Map(CATEGORIES.map((c) => [c.id, c]));
    // The order is a pure function of (library, history, hour) — unit-tested in
    // tests/categories_queue.test.ts, so the grid and the bar can never drift.
    const rows = moodOrder({ pool, history: lib.history, hour, engaged });
    let badges = 0;
    return rows.map((r) => {
      const cat = byId.get(r.id)!;
      const now = r.owned && badges < 3 && r.nowFit >= 0.3 && ++badges > 0;
      return {
        cat,
        depth: r.depth,
        nowFit: r.nowFit,
        peakHour: r.peakHour,
        now,
        seeds: chipSeeds(cat, ownedTracks.get(r.id) || []),
      };
    });
  }, [pool, engaged, lib.history, hour]);

  const subFor = (t: MoodTile): string => {
    if (!t.depth) return 'New to you';
    if (t.peakHour >= 0) return `${t.depth} of yours · peaks ${fmtHour(t.peakHour)}`;
    return `${t.depth} of yours`;
  };

  const playTile = async (t: MoodTile) => {
    if (busy) return;
    setBusy(t.cat.id);
    try {
      await playCategory({
        chip: { id: t.cat.id, label: t.cat.label, seeds: t.seeds, depth: t.depth },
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

  const slot = barSlotOf(hour);
  const anyPersonal = tiles.some((t) => t.now);

  return (
    <div className="mood-grid-wrap">
      <div className="row-sub">
        {anyPersonal
          ? `Ordered for your ${BAR_SLOT_LABEL[slot].toLowerCase()} — the ones you actually play now come first`
          : 'Play a few tracks and this grid reorders itself around your day'}
      </div>
      <div className="mood-grid" role="list">
        {tiles.map((t) => (
          <button
            key={t.cat.id}
            role="listitem"
            className={`mood-card ${t.now ? 'mood-now' : ''} ${busy === t.cat.id ? 'busy' : ''}`}
            style={{ ['--chip-hue' as never]: t.cat.hue }}
            onClick={() => playTile(t)}
            disabled={busy !== null}
            data-genre={t.cat.id}
            data-depth={t.depth}
            data-now={t.now ? '1' : '0'}
            title={t.depth
              ? `Play ${/^[aeiou]/i.test(t.cat.label) ? 'an' : 'a'} ${t.cat.label} queue — your ${t.depth} first, then similar`
              : `Find ${t.cat.label} music`}
          >
            <span className="mood-emoji" aria-hidden="true">{t.cat.emoji}</span>
            <span className="mood-text">
              <span className="mood-label">
                {t.cat.label}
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
