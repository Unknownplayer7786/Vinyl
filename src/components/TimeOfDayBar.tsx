import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { trackGenres, useTaste } from '../lib/taste';
import { suggestGenres, chipQuery, type GenreChip } from '../lib/timebar';
import type { Track } from '../lib/types';

/* Two single-path glyphs instead of an icon-pack import: the bar is on the
   busiest page, and each lucide icon costs 5–13 DOM nodes of its own. */
const ClockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" />
  </svg>
);
const SparkIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z" />
  </svg>
);
const ShuffleIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 17h3l9-10h4M3 7h3l9 10h4M17 4l3 3-3 3M17 14l3 3-3 3" />
  </svg>
);

/**
 * Time of day bar.
 *
 * One thin line under the hero: "Evening · unwind" plus a handful of genre
 * chips. It is a *bar*, not a section — no headings, no grid, no images.
 *
 * Cost control (this renders on the busiest page in the app):
 * - the taste profile is memoised on the same signature Home already uses, so
 *   opening Home does not build a second profile;
 * - the chip list is memoised on an hour bucket + profile shape;
 * - tracks for a chip are resolved on click, never during render;
 * - the whole thing is a single flex row, so it adds no layout work of note.
 */
export default function TimeOfDayBar() {
  const lib = useLibrary();
  const [hour, setHour] = useState(() => new Date().getHours());
  const barRef = useRef<HTMLDivElement>(null);

  // Re-evaluate on the hour, not every minute: the chips only change by bucket.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const now = new Date();
      const next = new Date(now);
      next.setHours(now.getHours() + 1, 0, 2, 0);
      timer = setTimeout(() => {
        setHour(new Date().getHours());
        schedule();
      }, Math.max(5000, next.getTime() - now.getTime()));
    };
    schedule();
    // Coming back to the tab after hours must not show a stale salutation.
    const onVisible = () => { if (document.visibilityState === 'visible') setHour(new Date().getHours()); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  // The same memoised profile Home/For You already build — the bar never
  // derives a second one.
  const profile = useTaste();

  const suggestion = useMemo(
    () => suggestGenres({ profile, pool: Object.values(lib.tracks), now: new Date().setHours(hour), limit: 5 }),
    [profile, hour, lib.tracks],
  );

  const chips = suggestion.chips;

  /** Resolve a chip to playable tracks at click time (never during render). */
  const tracksFor = (id: string): Track[] => {
    const pool = Object.values(lib.tracks).filter((t) => !(lib.settings.hideExplicit && t.explicit));
    const inGenre = pool.filter((t) => trackGenres(t).some((g) => g.id === id));
    if (inGenre.length) return inGenre;
    // Nothing local for this genre: hand the listener a search instead of a
    // dead button — discovery sources fill it in a moment later.
    return [];
  };

  const playChip = (chip: GenreChip, shuffle = false) => {
    const tracks = tracksFor(chip.id);
    if (!tracks.length) {
      navigate(`/search?q=${encodeURIComponent(chipQuery(chip.id))}`);
      return;
    }
    const ordered = shuffle ? [...tracks].sort(() => Math.random() - 0.5) : tracks;
    player.playTracks(ordered);
  };

  return (
    <div className="todbar" ref={barRef} role="region" aria-label="Suggested for this time of day">
      <span className="todbar-when">
        {suggestion.personal ? <SparkIcon /> : <ClockIcon />}
        <span className="todbar-when-text">
          <b>{suggestion.label}</b>
          <span className="todbar-hint"> · {suggestion.hint}</span>
        </span>
      </span>
      <div className="todbar-chips" role="list">
        {chips.map((c) => (
          <div className="todbar-chip-wrap" role="listitem" key={c.id}>
            <button
              className="todbar-chip"
              style={{ ['--chip-hue' as never]: c.hue }}
              onClick={() => playChip(c)}
              title={c.depth ? `Play ${c.label} (${c.depth} in your library)` : `Find ${c.label}`}
              data-genre={c.id}
              data-personal={c.personal ? '1' : '0'}
            >
              <span className="todbar-dot" aria-hidden="true" />
              {c.label}
            </button>
            <button
              className="todbar-shuffle"
              onClick={() => playChip(c, true)}
              aria-label={`Shuffle ${c.label}`}
              title={`Shuffle ${c.label}`}
              tabIndex={-1}
            >
              <ShuffleIcon />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
