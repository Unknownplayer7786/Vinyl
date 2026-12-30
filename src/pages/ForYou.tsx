import { useEffect, useState } from 'react';
import { Sparkles, RefreshCw, Radio, X, Play, BookmarkPlus, Settings as SettingsIcon, BellRing } from 'lucide-react';
import { useLibrary, library } from '../state/library';
import { useTaste } from '../lib/taste';
import { useSuggestions, refreshSuggestions, saveSuggestion, type Suggestion } from '../lib/recommend';
import { syncNow } from '../lib/sync';
import { player } from '../player/controller';
import { navigate } from '../state/router';
import TasteProfileCard from '../components/TasteProfileCard';
import SuggestionCard, { SuggestionSkeleton } from '../components/SuggestionCard';
import DropsFeed from '../components/DropsFeed';
import TrackRow from '../components/TrackRow';
import Section from '../components/Section';
import MoodGrid from '../components/MoodGrid';
import CategoriesByTime from '../components/CategoriesByTime';
import { plural } from '../lib/format';

export default function ForYou() {
  const lib = useLibrary();
  const profile = useTaste();
  const sug = useSuggestions();
  const [preview, setPreview] = useState<Suggestion | null>(null);
  const unseen = lib.drops.filter((d) => !d.seen).length;

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPreview(null); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [preview]);

  const playSuggestion = (s: Suggestion) => {
    const tracks = library.getTracks(s.trackIds);
    if (tracks.length) player.playTracks(tracks);
  };

  if (sug.disabled) {
    return (
      <div>
        <div className="page-header"><div><h1 className="page-title">For You</h1><div className="page-sub">Personalized mixes and new drops, learned locally.</div></div></div>
        <div className="empty">
          <Sparkles size={38} />
          <div>Personalization is turned off.</div>
          <button className="btn" style={{ marginTop: 14 }} onClick={() => { library.updateSettings({ personalization: true }); refreshSuggestions(); }}>Enable taste mapping</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">For You</h1>
          <div className="page-sub">Taste mapping, personalized playlists and a release radar — all on this device, no account.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn secondary" onClick={() => refreshSuggestions()} disabled={sug.enriching}><RefreshCw size={15} className={sug.enriching ? 'vinyl-spin' : ''} /> Refresh mixes</button>
          <button className="btn ghost" onClick={() => syncNow()} disabled={lib.sync.running}><Radio size={15} className={lib.sync.running ? 'vinyl-spin' : ''} /> {lib.sync.running ? 'Syncing…' : 'Sync now'}</button>
          <button className="icon-btn" onClick={() => navigate('/settings')} aria-label="Settings"><SettingsIcon size={18} /></button>
        </div>
      </div>

      {profile.confidence < 0.15 && (
        <div className="warmup">
          <Sparkles size={18} />
          <div><b>Your taste profile is warming up.</b> Play, like and skip a few tracks — Vinyl learns artists, genres, energy, time-of-day and novelty, then builds mixes around you.</div>
        </div>
      )}

      <TasteProfileCard profile={profile} />

      {lib.drops.length > 0 && (
        <Section title={`New drops${unseen ? ` · ${unseen} new` : ''}`} action={<span className="section-link"><BellRing size={13} style={{ verticalAlign: -2 }} /> auto-synced</span>}>
          <DropsFeed drops={lib.drops} tracks={lib.tracks} onMarkSeen={() => library.markDropsSeen()} onClear={() => library.clearDrops()} />
        </Section>
      )}

      <Section title="Made for you" action={sug.enriching ? <span className="section-link"><RefreshCw size={13} className="vinyl-spin" style={{ verticalAlign: -2 }} /> finding fresh tracks…</span> : <span className="section-link">{plural(sug.suggestions.length, 'mix')}</span>}>
        {sug.loading && !sug.suggestions.length ? (
          <div className="suggestion-grid">{Array.from({ length: 4 }).map((_, i) => <SuggestionSkeleton key={i} />)}</div>
        ) : sug.suggestions.length ? (
          <div className="suggestion-grid">
            {sug.suggestions.map((s) => (
              <SuggestionCard key={s.id} s={s} busy={sug.enriching && !s.remote} neutral={profile.confidence < 0.15} onPlay={() => playSuggestion(s)} onSave={() => saveSuggestion(s)} onOpen={() => setPreview(s)} />
            ))}
          </div>
        ) : (
          <div className="empty"><Sparkles size={34} /><div>No mixes yet. Play some music and refresh.</div></div>
        )}
      </Section>

      {/* Moods & genres + when-you-listen stats moved here from Home so the
          home screen stays a recommendations-only surface. */}
      <Section title="Moods & genres" action={<button className="section-link" onClick={() => navigate('/stats')}>When you listen</button>}>
        <div className="row-sub">The same 16 categories the time-of-day bar offers, ordered for this time of day; a tile plays a queue.</div>
        <MoodGrid />
      </Section>

      <Section title="When you listen" action={<button className="section-link" onClick={() => navigate('/stats')}>Full stats</button>}>
        <div className="row-sub">Your categories by time of day — where your taste actually lands across the clock.</div>
        <CategoriesByTime />
      </Section>

      <div className="radio-hint">
        <Radio size={16} /> Tip: open any track's menu and choose <b>Start song radio</b> to build a taste-weighted queue from that song.
      </div>

      {preview && (
        <div className="modal-scrim" onClick={() => setPreview(null)}>
          <div className="modal" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <img src={preview.cover} alt="" style={{ width: 56, height: 56, borderRadius: 12 }} />
                <div><h3 style={{ margin: 0 }}>{preview.title}</h3><div className="track-artist">{preview.description}</div></div>
              </div>
              <button className="icon-btn" onClick={() => setPreview(null)} aria-label="Close preview"><X size={18} /></button>
            </div>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <button className="btn" onClick={() => playSuggestion(preview)}><Play size={15} fill="currentColor" /> Play</button>
              <button className="btn secondary" onClick={() => { saveSuggestion(preview); setPreview(null); }}><BookmarkPlus size={15} /> Save to library</button>
              <span className="badge accent" style={{ alignSelf: 'center' }}>{preview.match}% match</span>
            </div>
            <div className="track-list" style={{ maxHeight: '50vh', overflowY: 'auto' }}>
              {library.getTracks(preview.trackIds).map((t, i) => <TrackRow key={t.id} track={t} index={i} onPlay={() => player.playTracks(library.getTracks(preview.trackIds), i)} />)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
