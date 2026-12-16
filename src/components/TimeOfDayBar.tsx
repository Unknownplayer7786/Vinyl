import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { toast } from '../state/toast';
import { useTaste } from '../lib/taste';
import {
  suggestGenres, chipQuery, applyReaction, nextLearned, categoriesOf, BAR_SLOT_LABEL,
  type BarSlot, type CategoryChip, type GenreReactions,
} from '../lib/timebar';
import { moodGroups } from '../lib/moodEngine';
import { playCategory } from '../lib/playCategory';
import { engagedTrackIds } from '../lib/ownership';

/* Glyphs instead of an icon-pack import: the bar is on the busiest page. */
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
const LEARNED_KEY = 'vinyl:timebar-learned';

function loadReactions(): GenreReactions {
  try {
    const raw = localStorage.getItem(REACTIONS_KEY);
    if (!raw) return { byGenreSlot: {} };
    const parsed = JSON.parse(raw) as GenreReactions;
    return parsed && parsed.byGenreSlot ? parsed : { byGenreSlot: {} };
  } catch { return { byGenreSlot: {} }; }
}

function saveReactions(r: GenreReactions) {
  try { localStorage.setItem(REACTIONS_KEY, JSON.stringify(r)); } catch { /* optional */ }
}

function loadLearned(): BarSlot[] {
  try {
    const raw = localStorage.getItem(LEARNED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') as BarSlot[] : [];
  } catch { return []; }
}

function saveLearned(list: BarSlot[]) {
  try { localStorage.setItem(LEARNED_KEY, JSON.stringify(list)); } catch { /* optional */ }
}

/**
 * Time of day bar.
 *
 * One thin line under the hero: the day-part plus a handful of category chips.
 * It is a *bar*, not a section — no headings, no grid, no images.
 *
 * A chip is a playlist, not a song. Tapping it builds a queue from the
 * listener's own tracks in that category (ranked by their taste) topped up from
 * chart searches seeded with their own tracks, so a category with two owned
 * songs still plays for twenty minutes and still sounds like them.
 *
 * Tapping is also the strongest signal the bar gets: the category is nudged up
 * for this day-part. Hiding is reversible (undo toast). Neither writes anything
 * to the cloud library.
 */
export default function TimeOfDayBar() {
  const lib = useLibrary();
  const [hour, setHour] = useState(() => new Date().getHours());
  const [reactions, setReactions] = useState<GenreReactions>(loadReactions);
  const [learned, setLearned] = useState<BarSlot[]>(loadLearned);
  const [hidden, setHidden] = useState<string[]>([]);
  const [bump, setBump] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // Re-evaluate on the hour, not every minute: chips only change by bucket.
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
  // Ownership = what the listener chose, not the feed's catalogue cache.
  const engaged = useMemo(
    () => engagedTrackIds({ liked: lib.liked, history: lib.history, playlists: lib.playlists, tracks: lib.tracks }),
    [lib.liked, lib.history, lib.playlists, lib.tracks],
  );

  const suggestion = useMemo(
    () => suggestGenres({
      profile,
      pool,
      engaged,
      history: lib.history,
      reactions,
      learned,
      now: new Date().setHours(hour),
      limit: 5,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, pool, engaged, lib.history, reactions, learned, hour, bump],
  );

  useEffect(() => {
    if (suggestion.exploring) return;
    const next = nextLearned(learned, suggestion);
    if (next.length !== learned.length) { setLearned(next); saveLearned(next); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion.slot, suggestion.exploring]);

  const chips = suggestion.chips.filter((c) => !hidden.includes(c.id));

  const react = (id: string, delta: number) => {
    const next = applyReaction(reactions, id, suggestion.slot, delta);
    setReactions(next);
    saveReactions(next);
    setBump((n) => n + 1);
    return next;
  };

  /** Play a whole queue for this category. */
  const playChip = async (chip: CategoryChip, shuffle = false) => {
    // Nothing owned and nothing to search from: this chip can only open a search.
    if (!chip.depth && !chip.seeds.length) {
      navigate(`/search?q=${encodeURIComponent(chipQuery(chip.id))}`);
      return;
    }
    setBusy(chip.id);
    try {
      await playCategory({
        chip,
        pool,
        profile,
        history: lib.history,
        hideExplicit: lib.settings.hideExplicit,
        engaged,
        shuffle,
        hour,
        onPlayed: (sh) => react(chip.id, sh ? 0.8 : 0.35),
      }, {
        playTracks: (t) => player.playTracks(t),
        addToQueue: (t) => player.addToQueue(t, 'append'),
        openSearch: (q) => navigate(`/search?q=${encodeURIComponent(q)}`),
        toast: (msg, kind, action) => toast(msg, kind, action),
      });
    } finally {
      setBusy(null);
    }
  };

  const dismissChip = (chip: CategoryChip) => {
    const before = reactions;
    react(chip.id, -1);
    setHidden((h) => [...h, chip.id]);
    toast(`Hid ${chip.label} for now`, 'info', {
      label: 'Undo',
      onClick: () => {
        setReactions(before);
        saveReactions(before);
        setHidden((h) => h.filter((id) => id !== chip.id));
        setBump((n) => n + 1);
      },
    });
  };

  /**
   * The bar's caption is now the *mood* sentence, computed by the same engine
   * the mood grid uses — so the two surfaces describe this hour identically
   * instead of the bar talking about categories and the grid about moods.
   */
  const barMood = useMemo(() => {
    const owned = new Map<string, typeof pool>();
    for (const t of pool) {
      if (!engaged.has(t.id)) continue;
      for (const id of categoriesOf(t)) {
        const list = owned.get(id);
        if (list) list.push(t); else owned.set(id, [t]);
      }
    }
    return moodGroups({ history: lib.history, tracks: lib.tracks, owned, hour }).tiles[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, engaged, lib.history, lib.tracks, hour]);

  /** The most-specific thing we can honestly say about the top pick. */
  const matchLabel = (() => {
    const top = chips[0];
    if (!top) return '';
    if (barMood && barMood.source === 'listening' && barMood.familiarity >= 0.5) {
      return `${barMood.moodWord} for your ${BAR_SLOT_LABEL[suggestion.slot].toLowerCase()}`;
    }
    if (suggestion.coldStart) return 'pick a category';
    if (suggestion.exploring) return 'still learning this time of day';
    if (suggestion.needsRefresher) return 'picking your routine back up';
    if (suggestion.hourOffset !== 0) return 'from your routine around now';
    if (top.depth >= 6) return `${top.depth} in your ${top.label}`;
    if (top.depth > 0) return `${top.depth} owned · topping up`;
    return 'from your listening at this hour';
  })();

  const knowTitle = suggestion.coldStart
    ? 'No listening yet — these are ordered by what suits this hour'
    : `${Math.round(suggestion.confidence * 100)}% of an hour's worth of evidence · ${
      chips.reduce((n, c) => n + c.depth, 0)} playable tracks in these categories`;

  return (
    <div className="todbar" ref={barRef} role="region" aria-label="Categories for this time of day">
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
              className={`todbar-chip ${busy === c.id ? 'busy' : ''}`}
              style={{ ['--chip-hue' as never]: c.hue }}
              onClick={() => playChip(c)}
              disabled={busy !== null}
              title={queueTitle(c.label, c.depth)}
              data-genre={c.id}
              data-personal={c.personal ? '1' : '0'}
              data-score={c.score.toFixed(2)}
              data-depth={c.depth}
            >
              <span className="todbar-dot" aria-hidden="true" />
              {c.label}
            </button>
            {/* Both actions are real buttons in the tab order: a control that can
                only be reached with a mouse is not a control for everyone. */}
            <button
              className="todbar-shuffle"
              onClick={() => playChip(c, true)}
              disabled={busy !== null}
              aria-label={`Shuffle ${c.label}`}
              title={`Shuffle ${c.label}`}
            >
              <ShuffleIcon />
            </button>
            <button
              className="todbar-dismiss"
              onClick={() => dismissChip(c)}
              disabled={busy !== null}
              aria-label={`Hide ${c.label} suggestions for now`}
              title={`Not this one — hide ${c.label}`}
            >
              <CloseIcon />
            </button>
          </div>
        ))}
      </div>
      <span className="todbar-know" title={knowTitle}>
        {matchLabel}
      </span>
    </div>
  );
}

/** "Play a Jazz queue" / "Play an Indie queue" — the article has to agree. */
function queueTitle(label: string, depth: number): string {
  if (!depth) return `Find ${label} music`;
  const article = /^[aeiou]/i.test(label) ? 'an' : 'a';
  return `Play ${article} ${label} queue — ${depth} of your tracks to start`;
}
