import Section from './Section';
import { useMoodModel } from './MoodGrid';
import { navigate } from '../state/router';
import { barSlotOf, BAR_SLOT_LABEL } from '../lib/timebar';

/**
 * Home's mood section — the whole block that sits directly under the spinning
 * vinyl (replacing the one-line bar up top, per the home redesign):
 *
 *   1. the time-of-day chip bar as the section's context line;
 *   2. mood tiles (Workout, Focus, Unwind, Party, …) ordered for this hour and
 *      sharpened by what this listener actually plays — one tap plays a queue.
 *
 * Tiles-only by design: the old playlist/mix card row under the tiles made the
 * section read like two competing layers, so suggestions now live on For You
 * and Home keeps a single glanceable row. The tiles still adapt to time + taste
 * (the clock seeds them, listening sharpens them) — that behaviour is wanted,
 * only the extra layer went away.
 *
 * Everything comes from `useMoodModel`, the same engine For You uses, so Home
 * and For You can never disagree about what fits now.
 */
export default function MoodSuggestSection() {
  const { tiles, play, busy, hour } = useMoodModel();

  const slot = BAR_SLOT_LABEL[barSlotOf(hour)];
  const topTiles = tiles.slice(0, 6);
  const anyPersonal = tiles.some((t) => t.now);
  const learned = tiles.some((t) => t.source !== 'clock');
  const head = anyPersonal
    ? `Built from what you actually play around ${slot.toLowerCase()}`
    : learned
      ? 'Moods that fit this hour — they sharpen as you listen'
      : 'Picked from the clock — play a few tracks and these start following your day';

  return (
    <Section
      title={`Moods for your ${slot.toLowerCase()}`}
      action={<button className="section-link" onClick={() => navigate('/foryou')}>Taste & stats</button>}
    >
      <div className="row-sub">{head}</div>

      {/* ---- mood tiles: one tap, one queue ---- */}
      <div className="mood-row">
        {topTiles.map((t) => (
          <button
            key={t.key}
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
          </button>
        ))}
      </div>
    </Section>
  );
}
