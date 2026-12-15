import { useMemo, useState } from 'react';
import { Clock, Flame, Moon, Music2, Sparkles, Trophy, User } from 'lucide-react';
import { useLibrary } from '../state/library';
import { player } from '../player/controller';
import { buildWrapped, type WrappedRanked } from '../lib/wrapped';
import Section from '../components/Section';

const nf = new Intl.NumberFormat();

/** LastWave's immersion caption, ported: "1,234 MINUTES IMMERSED IN SOUND." */
function immersionLine(minutes: number): string {
  if (minutes <= 0) return 'YOUR YEAR IN SOUND STARTS HERE.';
  return `${nf.format(minutes)} MINUTE${minutes === 1 ? '' : 'S'} IMMERSED IN SOUND.`;
}

function RankedCard({ title, rows, onPlay }: { title: string; rows: WrappedRanked[]; onPlay?: (r: WrappedRanked) => void }) {
  if (!rows.length) return null;
  return (
    <Section title={title}>
      <div className="track-list">
        {rows.slice(0, 5).map((r, i) => (
          <div key={r.key} className="track-row" style={{ cursor: onPlay ? 'pointer' : 'default' }} onClick={() => onPlay?.(r)}>
            <div className="track-index" style={{ fontWeight: 800 }}>{i + 1}</div>
            <div className="track-art" style={{ display: 'grid', placeItems: 'center', background: 'var(--surface-2, rgba(128,128,128,.14))', borderRadius: 8 }}>
              {i === 0 ? <Trophy size={15} /> : <Music2 size={15} />}
            </div>
            <div className="track-meta">
              <div className="track-title">{r.label}</div>
              {r.sub ? <div className="track-artist">{r.sub}</div> : null}
            </div>
            <div className="track-duration" style={{ fontSize: 12 }}>
              {r.count} play{r.count === 1 ? '' : 's'} · {Math.round(r.seconds / 60)}m
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

export default function Wrapped() {
  const lib = useLibrary();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);

  const [month, setMonth] = useState<number | null>(null);
  const wrapped = useMemo(() => buildWrapped(lib.history, lib.tracks, year, month ?? undefined), [lib.history, lib.tracks, year, month]);
  const years = useMemo(() => {
    const seen = new Set<number>();
    for (const h of lib.history) seen.add(new Date(h.at).getFullYear());
    return [thisYear, ...[...seen].filter((y) => y !== thisYear).sort((a, b) => b - a)].slice(0, 4);
  }, [lib.history, thisYear]);

  const playRanked = (r: WrappedRanked) => {
    const t = r.trackId ? lib.tracks[r.trackId] : undefined;
    if (t) void player.playTrack(t);
  };

  const peak = wrapped.peakDay
    ? new Date(wrapped.peakDay.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
    : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{wrapped.periodLabel} in sound</h1>
          <div className="page-sub">Computed from plays stored on this device — a full year, or any single month.</div>
        </div>
        <div className="chips">
          {years.map((y) => (
            <button key={y} className={`chip ${year === y ? 'active' : ''}`} onClick={() => { setYear(y); setMonth(null); }}>{y}</button>
          ))}
        </div>
      </div>

      {/* Monthly Recap: same engine, narrowed to one month. */}
      <div className="chips" style={{ marginBottom: 14, overflowX: 'auto', flexWrap: 'nowrap', paddingBottom: 4 }}>
        <button className={`chip ${month === null ? 'active' : ''}`} onClick={() => setMonth(null)}>Full year</button>
        {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m, i) => (
          <button key={m} className={`chip ${month === i ? 'active' : ''}`} onClick={() => setMonth(i)}>{m}</button>
        ))}
      </div>

      {wrapped.isEmpty ? (
        <div className="empty">
          <Sparkles size={26} style={{ opacity: 0.6 }} />
          <div>No plays recorded in {wrapped.periodLabel} yet — it starts with the next song.</div>
        </div>
      ) : (
        <>
          <div className="stat-card" style={{ textAlign: 'center', padding: '26px 18px', marginBottom: 14 }}>
            <div style={{ fontSize: 26, fontWeight: 900, letterSpacing: 0.4, lineHeight: 1.25 }}>
              {immersionLine(wrapped.totalMinutes)}
            </div>
            <div className="page-sub" style={{ marginTop: 6 }}>
              That's {wrapped.equivalentDays} day{wrapped.equivalentDays === 1 ? '' : 's'} of sound across {wrapped.activeDays} active day{wrapped.activeDays === 1 ? '' : 's'}.
            </div>
          </div>

          <div className="stat-grid">
            <div className="stat-card"><div className="stat-value">{nf.format(wrapped.plays)}</div><div className="stat-label"><Music2 size={13} style={{ verticalAlign: -2 }} /> Plays</div></div>
            <div className="stat-card"><div className="stat-value">{nf.format(wrapped.uniqueTracks)}</div><div className="stat-label"><Trophy size={13} style={{ verticalAlign: -2 }} /> Unique tracks</div></div>
            <div className="stat-card"><div className="stat-value">{nf.format(wrapped.uniqueArtists)}</div><div className="stat-label"><User size={13} style={{ verticalAlign: -2 }} /> Artists</div></div>
            <div className="stat-card"><div className="stat-value">{wrapped.streakDays}</div><div className="stat-label"><Flame size={13} style={{ verticalAlign: -2 }} /> Day streak</div></div>
            <div className="stat-card"><div className="stat-value">{wrapped.nightPct}%</div><div className="stat-label"><Moon size={13} style={{ verticalAlign: -2 }} /> Plays after midnight</div></div>
            <div className="stat-card">
              <div className="stat-value">{peak ? '★' : '—'}</div>
              <div className="stat-label"><Clock size={13} style={{ verticalAlign: -2 }} /> {peak ? `Peak day: ${peak}` : 'No peak day'}</div>
            </div>
          </div>

          <RankedCard title="Top tracks" rows={wrapped.topTracks} onPlay={playRanked} />
          <RankedCard title="Top artists" rows={wrapped.topArtists} />
          <RankedCard title="Top albums" rows={wrapped.topAlbums} />

          <Section title="Your listening shape">
            <div className="page-sub">
              {wrapped.topHour !== null
                ? `You start most songs around ${String(wrapped.topHour).padStart(2, '0')}:00, and ${wrapped.nightPct}% of your plays begin after midnight.`
                : `Every play this year happened on ${wrapped.activeDays} different day${wrapped.activeDays === 1 ? '' : 's'}.`}
              {peak ? ` Your biggest day was ${peak} with ${Math.round((wrapped.peakDay?.seconds || 0) / 60)} minutes.` : ''}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
