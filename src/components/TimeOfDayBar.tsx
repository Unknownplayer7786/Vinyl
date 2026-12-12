import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { trackGenres, useTaste } from '../lib/taste';
import {
  suggestGenres, chipQuery, applyReaction, type GenreChip, type GenreReactions,
} from '../lib/timebar';
import type { Track } from '../lib/types';

/* Glyphs instead of an icon-pack import: the bar is on the busiest page, and
   each lucide icon costs 5–13 DOM nodes of its own. */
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
const CloseIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const REACTIONS_KEY = 'vinyl:timebar-reactions';

/** Reactions live in their own tiny key: they must survive a settings reset but
 *  must never bloat the cloud-synced library document. */
function loadReactions(): GenreReactions {
  try {
    const raw = localStorage.getItem(REACTIONS_KEY);
    if (!raw) return { byGenreSlot: {} };
    const parsed = JSON.parse(raw) as GenreReactions;
    return parsed && parsed.byGenreSlot ? parsed : { byGenreSlot: {} };
  } catch { return { byGenreSlot: {} }; }
}

function saveReactions(r: GenreReactions) {
  try { localStorage.setItem(REACTIONS_KEY, JSON.stringify(r)); } catch { /* quota — reactions are optional */ }
}

/**
 * Time of day bar.
 *
 * One thin line under the hero: "Evening · unwind" plus a handful of genre
 * chips. It is a *bar*, not a section — no headings, no grid, no images.
 *
 * Interaction model (this is what makes it adapt):
 * - tap a chip → play that genre now
 * - the shuffle affordance → play it shuffled *and* record a positive reaction
 *   for (genre, day-part)
 * - the ✕ → hide this genre for now and record a negative reaction, so it sinks
 *   in future sessions at this time of day
 * - the tiny line under the chips says "still learning this time of day" until
 *   the hour has real evidence, instead of pretending to know
 *
 * Cost control: the taste profile is the one Home already builds, the chip list
 * is memoised on an hour/recency/profile/reaction key, and tracks for a chip are
 * resolved on click, never during render.
 */
export default function TimeOfDayBar() {
  const lib = useLibrary();
  const [hour, setHour] = useState(() => new Date().getHours());
  const [reactions, setReactions] = useState<GenreReactions>(loadReactions);
  const [hidden, setHidden] = useState<string[]>([]);
  const [bump, setBump] = useState(0); // forces a re-score after a reaction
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
        setHidden([]); // a new hour is a new recommendation
        schedule();
      }, Math.max(5000, next.getTime() - now.getTime()));
    };
    schedule();
    const onVisible = () => { if (document.visibilityState === 'visible') setHour(new Date().getHours()); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  const profile = useTaste();
  const pool = useMemo(() => Object.values(lib.tracks), [lib.tracks]);

  const suggestion = useMemo(
    () => suggestGenres({
      profile,
      pool,
      history: lib.history,
      reactions,
      now: new Date().setHours(hour),
      limit: 5,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, pool, lib.history, reactions, hour, bump],
  );

  const chips = suggestion.chips.filter((c) => !hidden.includes(c.id));

  /** Resolve a chip to playable tracks at click time (never during render). */
  const tracksFor = (id: string): Track[] => {
    const list = pool.filter((t) => !(lib.settings.hideExplicit && t.explicit));
    return list.filter((t) => trackGenres(t).some((g) => g.id === id));
  };

  const react = (id: string, delta: number) => {
    const next = applyReaction(reactions, id, suggestion.slot, delta);
    setReactions(next);
    saveReactions(next);
    setBump((n) => n + 1);
  };

  const playChip = (chip: GenreChip, shuffle = false) => {
    const tracks = tracksFor(chip.id);
    if (!tracks.length) {
      navigate(`/search?q=${encodeURIComponent(chipQuery(chip.id))}`);
      return;
    }
    // Taking a suggestion is the strongest positive signal the bar can get.
    react(chip.id, shuffle ? 0.8 : 0.35);
    const ordered = shuffle ? [...tracks].sort(() => Math.random() - 0.5) : tracks;
    player.playTracks(ordered);
  };

  const dismissChip = (chip: GenreChip) => {
    react(chip.id, -1);
    setHidden((h) => [...h, chip.id]);
  };

  const knowLabel = suggestion.exploring
    ? 'still learning this time of day'
    : suggestion.hourOffset !== 0
      ? 'from your routine around now'
      : 'from your listening at this hour';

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
              data-score={c.score.toFixed(2)}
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
            <button
              className="todbar-dismiss"
              onClick={() => dismissChip(c)}
              aria-label={`Hide ${c.label} suggestions for now`}
              title={`Not this one — hide ${c.label}`}
              tabIndex={-1}
            >
              <CloseIcon />
            </button>
          </div>
        ))}
      </div>
      <span className="todbar-know" title={`${Math.round(suggestion.confidence * 100)}% of a morning/evening's worth of evidence`}>
        {knowLabel}
      </span>
    </div>
  );
}
