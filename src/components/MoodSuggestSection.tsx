import { useMemo } from 'react';
import { Play } from 'lucide-react';
import Section from './Section';
import TimeOfDayBar from './TimeOfDayBar';
import { useMoodModel } from './MoodGrid';
import ArtImg from './ArtImg';
import { useLibrary, library } from '../state/library';
import { navigate } from '../state/router';
import { player } from '../player/controller';
import { toast } from '../state/toast';
import { barSlotOf, BAR_SLOT_LABEL, categoriesOf } from '../lib/timebar';
import { moodMixes, type MixSuggestion } from '../lib/moodEngine';
import { playCategory } from '../lib/playCategory';
import { CATEGORY_BY_ID } from '../lib/categories';
import type { Playlist } from '../lib/types';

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

/**
 * Home's mood section — the whole block that sits directly under the spinning
 * vinyl (replacing the one-line bar up top, per the home redesign):
 *
 *   1. the time-of-day chip bar as the section's context line;
 *   2. mood tiles (Workout, Focus, Unwind, Party, …) ordered for this hour and
 *      sharpened by what this listener actually plays — one tap plays a queue;
 *   3. playlist suggestions: the listener's own playlists that fit the current
 *      mood first, then generated mood mixes ("Workout · EDM mix") to fill the
 *      row — every card plays, nothing is a dead end.
 *
 * All of it comes from `useMoodModel` / `moodMixes`, the same engines For You
 * uses, so Home and For You can never disagree about what fits now.
 */
export default function MoodSuggestSection() {
  const lib = useLibrary();
  const { tiles, play, busy, pool, engaged, profile, shape, hour, ownedTracks } = useMoodModel();

  const slot = BAR_SLOT_LABEL[barSlotOf(hour)];
  const topTiles = tiles.slice(0, 6);
  const anyPersonal = tiles.some((t) => t.now);
  const learned = tiles.some((t) => t.source !== 'clock');
  const head = anyPersonal
    ? `Built from what you actually play around ${slot.toLowerCase()}`
    : learned
      ? 'Moods that fit this hour — they sharpen as you listen'
      : 'Picked from the clock — play a few tracks and these start following your day';

  const { mixes } = useMemo(
    () => moodMixes({ history: lib.history, tracks: lib.tracks, owned: ownedTracks, hour, limit: 8 }),
    [lib.history, lib.tracks, ownedTracks, hour],
  );

  // The listener's own playlists that fit the mood right now lead the row;
  // generated mixes fill the rest so the row is never empty.
  const leadParts = useMemo(() => new Set(mixes.slice(0, 3).flatMap((m) => m.parts)), [mixes]);
  const playlistPicks = useMemo(() => {
    const scored: { pl: Playlist; hits: number }[] = [];
    for (const pl of lib.playlists) {
      if (!pl.trackIds?.length) continue;
      let hits = 0;
      for (const id of pl.trackIds.slice(0, 300)) {
        const t = lib.tracks[id];
        if (!t) continue;
        for (const c of categoriesOf(t)) if (leadParts.has(c)) { hits++; break; }
      }
      if (hits > 0) scored.push({ pl, hits });
    }
    return scored.sort((a, b) => b.hits - a.hits).slice(0, 2);
  }, [lib.playlists, lib.tracks, leadParts]);

  const playMix = (mix: MixSuggestion) => {
    void playCategory(
      {
        chip: { id: mix.id, label: mix.label, seeds: [], depth: (ownedTracks.get(mix.id) || []).length },
        extraCategories: mix.parts.slice(1),
        pool, profile, history: lib.history, hideExplicit: lib.settings.hideExplicit,
        engaged, hour, shuffle: false, shape: shape ?? undefined,
      },
      {
        playTracks: (tracks) => player.playTracks(tracks),
        addToQueue: (tracks) => player.addToQueue(tracks, 'append'),
        openSearch: (q) => navigate(`/search?q=${encodeURIComponent(q)}`),
        toast: (msg, kind, action) => toast(msg, kind, action),
      },
    );
  };

  const mixCards = mixes.slice(0, 4);

  return (
    <Section
      title={`Moods for your ${slot.toLowerCase()}`}
      action={<button className="section-link" onClick={() => navigate('/foryou')}>Taste & stats</button>}
    >
      {lib.settings.timeOfDayBar !== false && lib.settings.personalization !== false && <TimeOfDayBar />}
      <div className="row-sub">{head}</div>

      {/* ---- mood tiles: one tap, one queue ---- */}
      <div className="mood-row" role="list">
        {topTiles.map((t) => (
          <button
            key={t.key}
            role="listitem"
            className={`mood-tile ${t.now ? 'is-now' : ''} ${busy === t.key ? 'busy' : ''}`}
            style={{ ['--m1' as never]: t.hue, ['--m2' as never]: t.hue2 }}
            onClick={() => void play(t)}
            disabled={busy !== null}
            data-mood={t.key}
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

      {/* ---- playlist suggestions: theirs first, then mood mixes ---- */}
      <div className="suggestion-grid" style={{ marginTop: 14 }}>
        {playlistPicks.map(({ pl, hits }) => {
          const cover = pl.cover || lib.tracks[pl.trackIds[0]]?.thumbnail;
          const tracks = () => player.playTracks(library.getTracks(pl.trackIds));
          return (
            <div
              key={pl.id}
              className="card"
              role="button"
              tabIndex={0}
              onClick={tracks}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tracks(); } }}
            >
              <div className="card-art-wrap">
                {cover
                  ? <ArtImg className="card-art" src={cover} loading="lazy" onError={(e) => { const el = e.currentTarget; if (!el.dataset.fb) { el.dataset.fb = '1'; el.src = './vinyl.svg'; } }} />
                  : <div className="card-art" style={{ display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg, var(--accent), #ffb86b)', backgroundColor: '#ff9d5c', color: '#14101a', fontSize: 30 }}>♥</div>}
                <button
                  type="button"
                  className="card-play"
                  aria-label={`Play ${pl.name}`}
                  onClick={(e) => { e.stopPropagation(); tracks(); }}
                ><Play size={20} fill="currentColor" /></button>
              </div>
              <div className="card-title">{pl.name}</div>
              <div className="card-sub">your playlist · {hits} fit this mood</div>
            </div>
          );
        })}

        {mixCards.map((m) => {
          const cat = CATEGORY_BY_ID.get(m.id);
          const hue = cat?.hue ?? 210;
          const emoji = cat?.emoji ?? '♪';
          const run = () => playMix(m);
          return (
            <div
              key={m.id}
              className="card"
              role="button"
              tabIndex={0}
              onClick={run}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run(); } }}
            >
              <div className="card-art-wrap">
                <div
                  className="card-art"
                  style={{
                    display: 'grid', placeItems: 'center',
                    // Light enough that the dark glyph clears WCAG contrast on
                    // every hue (deep blues were the worst case at ~2.3:1).
                    background: `linear-gradient(135deg, hsl(${hue} 72% 66%), hsl(${(hue + 42) % 360} 68% 52%))`,
                    // Solid fallback colour: the a11y contrast check reads
                    // backgroundColor (gradients are transparent to it), and
                    // dark glyph text must never be judged against the card.
                    backgroundColor: `hsl(${hue} 70% 62%)`,
                    color: '#14101a', fontSize: 34,
                  }}
                  aria-hidden="true"
                >{emoji}</div>
                <button
                  type="button"
                  className="card-play"
                  aria-label={`Play ${m.mixLabel}`}
                  onClick={(e) => { e.stopPropagation(); run(); }}
                ><Play size={20} fill="currentColor" /></button>
              </div>
              <div className="card-title">{m.mixLabel}</div>
              <div className="card-sub">{m.why}</div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
