import React from 'react';
import { Sparkles, Clock, Zap, Compass, CheckCircle2 } from 'lucide-react';
import type { TasteProfile } from '../lib/taste';
import { GENRE_BY_ID } from '../lib/taste';
import { suggestionConfidenceLabel } from '../lib/recommend';
import { formatDurationLong } from '../lib/format';

function Meter({ label, value, icon, hint }: { label: string; value: number; icon: React.ReactNode; hint: string }) {
  return (
    <div className="meter">
      <div className="meter-head">{icon}<span>{label}</span><b>{Math.round(value * 100)}%</b></div>
      <div className="meter-track"><div className="meter-fill" style={{ width: `${Math.round(value * 100)}%` }} /></div>
      <div className="meter-hint">{hint}</div>
    </div>
  );
}

export default function TasteProfileCard({ profile }: { profile: TasteProfile }) {
  const topGenres = profile.genres.slice(0, 5);
  const topArtists = profile.artists.slice(0, 5);
  const maxGenre = topGenres[0]?.score || 1;
  return (
    <div className="taste-card">
      <div className="taste-head">
        <div>
          <h3><Sparkles size={17} /> Your taste DNA</h3>
          <div className="taste-sub">{suggestionConfidenceLabel(profile)} · {profile.totalPlays} plays · {formatDurationLong(profile.totalSeconds)}</div>
        </div>
        <div className="taste-confidence" title="Profile confidence">
          <svg viewBox="0 0 36 36" className="ring">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--surface3)" strokeWidth="3" />
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--accent)" strokeWidth="3"
              strokeDasharray={`${Math.round(profile.confidence * 97.4)} 97.4`} strokeLinecap="round" transform="rotate(-90 18 18)" />
          </svg>
          <span>{Math.round(profile.confidence * 100)}%</span>
        </div>
      </div>

      <div className="dna-chips">
        {profile.tags.length ? profile.tags.map((t) => <span key={t} className="dna-chip">{t}</span>) : <span className="dna-chip">Play, like and skip to build your profile</span>}
      </div>

      <div className="taste-grid">
        <div className="taste-block">
          <div className="taste-block-title">Top genres</div>
          {topGenres.length ? topGenres.map((g) => {
            const hue = GENRE_BY_ID.get(g.key)?.hue ?? 265;
            return (
              <div key={g.key} className="genre-bar">
                <span className="genre-label">{g.label}</span>
                <div className="genre-track"><div className="genre-fill" style={{ width: `${Math.max(6, (g.score / maxGenre) * 100)}%`, background: `hsl(${hue},70%,55%)` }} /></div>
                <span className="genre-pct">{Math.round(g.score * 100)}</span>
              </div>
            );
          }) : <div className="taste-empty">No genre signals yet.</div>}
        </div>

        <div className="taste-block">
          <div className="taste-block-title">Top artists</div>
          {topArtists.length ? topArtists.map((a, i) => (
            <div key={a.key} className="artist-line">
              <span className="artist-rank">{i + 1}</span>
              <span className="artist-name">{a.label}</span>
              <span className="artist-meta">{a.plays} plays{a.likes ? ` · ${a.likes} ♥` : ''}</span>
            </div>
          )) : <div className="taste-empty">No artist signals yet.</div>}
        </div>

        <div className="taste-block">
          <div className="taste-block-title"><Clock size={13} /> Listening clock</div>
          <div className="clock">
            {profile.slotsNormalized.map((v, h) => (
              <div key={h} className={`clock-bar ${h === new Date().getHours() ? 'now' : ''}`} title={`${h}:00 · ${Math.round(profile.slots[h])}`} style={{ height: `${Math.max(6, v * 100)}%` }} />
            ))}
          </div>
          <div className="clock-labels"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div>
          <div className="taste-empty" style={{ marginTop: 6 }}>Peak hour: {profile.peakHour}:00 · {profile.currentSlot}</div>
        </div>

        <div className="taste-block meters">
          <Meter label="Energy" value={profile.energy} icon={<Zap size={13} />} hint={profile.energy > 0.66 ? 'Upbeat & intense' : profile.energy < 0.38 ? 'Calm & mellow' : 'Balanced'} />
          <Meter label="Discovery" value={profile.novelty} icon={<Compass size={13} />} hint={profile.novelty > 0.55 ? 'Loves new artists' : 'Sticks to favorites'} />
          <Meter label="Completion" value={profile.completion} icon={<CheckCircle2 size={13} />} hint={profile.completion > 0.8 ? 'Finishes tracks' : 'Skips often'} />
        </div>
      </div>
    </div>
  );
}
