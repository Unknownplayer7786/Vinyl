import { useMemo } from 'react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import { categoryWhen, chipQuery, barSlotOf, BAR_SLOT_LABEL, type BarSlot } from '../lib/timebar';
import { engagedTrackIds } from '../lib/ownership';
import { buildCategoryQueue } from '../lib/categoryQueue';
import { useTaste } from '../lib/taste';
import { toast } from '../state/toast';

/** Day-part order, left to right, as the day actually runs. */
const ORDER: BarSlot[] = ['early', 'morning', 'afternoon', 'evening', 'night'];

const SLOT_HOURS: Record<BarSlot, string> = {
  early: '4–9am',
  morning: '9am–12pm',
  afternoon: '12–5pm',
  evening: '5–10pm',
  night: '10pm–4am',
};

function fmtHour(h: number): string {
  if (h < 0) return '—';
  const suffix = h < 12 ? 'am' : 'pm';
  const base = h % 12 === 0 ? 12 : h % 12;
  return `${base}${suffix}`;
}

/**
 * "Which of my categories fall into which time of day."
 *
 * Every category the listener owns music in, with the day-parts it actually
 * shows up in and the hour it peaks at — the same shape the bar reads, so what
 * this table says and what the bar offers can never disagree.
 *
 * Rows are clickable: a row plays that category's queue, exactly like the bar.
 */
export default function CategoriesByTime() {
  const lib = useLibrary();
  const profile = useTaste();
  const pool = useMemo(() => Object.values(lib.tracks), [lib.tracks]);
  const engaged = useMemo(
    () => engagedTrackIds({ liked: lib.liked, history: lib.history, playlists: lib.playlists, tracks: lib.tracks }),
    [lib.liked, lib.history, lib.playlists, lib.tracks],
  );

  const rows = useMemo(
    () => categoryWhen({ pool, history: lib.history, engaged }),
    [pool, engaged, lib.history],
  );

  if (!rows.length) {
    return <div className="empty">Play or add some music and your categories will sort themselves by time of day.</div>;
  }

  const maxHourWeight = Math.max(0.0001, ...rows.flatMap((r) => r.byHour));
  const hasShape = rows.some((r) => r.peakHour >= 0);

  const play = async (id: string, label: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    const chip = {
      id,
      label,
      seeds: [chipQuery(id)],
    };
    const built = await buildCategoryQueue({
      chip, pool, profile,
      hideExplicit: lib.settings.hideExplicit,
      recentIds: new Set(lib.history.slice(0, 40).map((h) => h.trackId)),
    });
    if (built.tracks.length) player.playTracks(built.tracks);
    else navigate(`/search?q=${encodeURIComponent(chipQuery(id))}`);
  };

  return (
    <div className="catwhen">
      <div className="catwhen-head">
        <span>Category</span>
        <span className="catwhen-parts">
          {ORDER.map((s) => (
            <span key={s} title={SLOT_HOURS[s]}>{BAR_SLOT_LABEL[s].replace('Late night', 'Night')}</span>
          ))}
        </span>
        <span className="catwhen-peak">Peaks</span>
      </div>
      {rows.slice(0, 12).map((r) => {
        const total = r.byHour.reduce((a, b) => a + b, 0);
        return (
          <button className="catwhen-row" key={r.id} onClick={() => play(r.id, r.label)} title={`Play ${/^[aeiou]/i.test(r.label) ? 'an' : 'a'} ${r.label} queue`}>
            <span className="catwhen-name">
              <span className="catwhen-dot" style={{ background: `hsl(${r.hue} 70% 60%)` }} />
              {r.label}
              <span className="catwhen-depth">{r.depth}</span>
            </span>
            <span className="catwhen-parts">
              {ORDER.map((s) => {
                const slice = r.byHour.filter((_, h) => barSlotOf(h) === s).reduce((a, b) => a + b, 0);
                const share = total > 0 ? slice / total : 0;
                const on = share > 0.02;
                return (
                  <span
                    key={s}
                    className={`catwhen-cell ${on ? 'on' : ''}`}
                    style={on ? { ['--cell' as never]: `${Math.round(18 + share * 82)}%`, ['--cell-hue' as never]: r.hue } : undefined}
                    title={`${Math.round(share * 100)}% of your ${r.label} plays are ${BAR_SLOT_LABEL[s].toLowerCase()} (${SLOT_HOURS[s]})`}
                  >
                    {on ? `${Math.round(share * 100)}%` : ''}
                  </span>
                );
              })}
            </span>
            <span className="catwhen-peak">
              {r.peakHour >= 0 ? (
                <span className="catwhen-spark" title={`Peak hour: ${fmtHour(r.peakHour)}`}>
                  {r.byHour.map((v, h) => (
                    <i
                      key={h}
                      className={h === r.peakHour ? 'peak' : ''}
                      style={{ height: `${Math.max(2, Math.round((v / maxHourWeight) * 14))}px` }}
                    />
                  ))}
                </span>
              ) : '—'}
              <b>{hasShape && r.peakHour >= 0 ? fmtHour(r.peakHour) : ''}</b>
            </span>
          </button>
        );
      })}
      <div className="catwhen-foot">
        {hasShape
          ? 'Percentages are of your own plays in each category. Tap a row to play that category now.'
          : 'Categories are tagged from your tracks. Play some music and each one will pick up a time of day.'}
        {pool.length > 0 && (
          <button className="btn ghost catwhen-all" onClick={() => { toast('Playing your biggest category', 'info'); void play(rows[0].id, rows[0].label); }}>
            Play my top category
          </button>
        )}
      </div>
    </div>
  );
}


