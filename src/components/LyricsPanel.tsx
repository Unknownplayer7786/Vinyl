import React, { useEffect, useRef, useState } from 'react';
import { Mic2, Share2, Languages } from 'lucide-react';
import type { Track, Lyrics, LyricLine } from '../lib/types';
import { fetchLyrics, activeLineIndex, translateText, toRomaji } from '../lib/lyrics';
import { useSettings, library } from '../state/library';
import { player } from '../player/controller';
import { toast } from '../state/toast';

function renderKaraokeLine(line: LyricLine, time: number, isActive: boolean) {
  if (!line.text) return '♪';
  if (!isActive || !line.words || line.words.length === 0) return line.text;
  return line.words.map((w, idx) => {
    const span = Math.max(0.05, w.end - w.start);
    const pct = time >= w.end ? 100 : time <= w.start ? 0 : Math.round(((time - w.start) / span) * 100);
    const cls = pct >= 100 ? 'lyric-word sung' : pct > 0 ? 'lyric-word singing' : 'lyric-word';
    return (
      <React.Fragment key={idx}>
        {idx > 0 ? ' ' : ''}
        <span className={cls} style={pct > 0 && pct < 100 ? ({ ['--w-pct' as any]: `${pct}%` }) : undefined}>
          {w.text}
        </span>
      </React.Fragment>
    );
  });
}

export default function LyricsPanel({ track, time, active: visible = true }: { track: Track | null; time: number; active?: boolean }) {
  const settings = useSettings();
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [trans, setTrans] = useState<Record<number, string>>({});
  const [romaji, setRomaji] = useState<Record<number, string>>({});
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!track || !settings.lyricsEnabled) { setLyrics(null); return; }
    let cancelled = false;
    setLoading(true); setTrans({}); setRomaji({});
    fetchLyrics(track, { lrclib: settings.lrclibEnabled }).then((l) => { if (!cancelled) { setLyrics(l); setLoading(false); } }).catch(() => setLoading(false));
    return () => { cancelled = true; };
  }, [track?.id, settings.lyricsEnabled, settings.lrclibEnabled]);

  const active = lyrics ? activeLineIndex(lyrics.synced, time) : -1;

  useEffect(() => {
    // scrollIntoView walks every ancestor, so a hidden player sheet would
    // scroll the page behind it as the song advances. Scroll only the panel's
    // own scroll container, and only while the panel is visible.
    if (!visible) return;
    const el = activeRef.current;
    if (!el) return;
    const box = el.closest('.fp-tab-body') as HTMLElement | null;
    if (!box) return;
    const target = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, target), behavior: settings.animations ? 'smooth' : 'auto' });
  }, [active, visible, settings.animations]);

  useEffect(() => {
    if (!lyrics || active < 0) return;
    const line = lyrics.synced[active];
    if (!line) return;
    if (settings.translationEnabled && !trans[active]) {
      translateText(line.text, settings.translationLang).then((t) => setTrans((m) => ({ ...m, [active]: t })));
    }
    if (settings.romajiEnabled && !romaji[active]) {
      toRomaji(line.text).then((r) => { if (r) setRomaji((m) => ({ ...m, [active]: r })); });
    }
  }, [active, lyrics, settings.translationEnabled, settings.romajiEnabled]);

  const shareCard = () => {
    if (!lyrics || !track) return;
    const line = lyrics.synced[active]?.text || lyrics.plain.split('\n')[0] || track.title;
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, '#1a1723'); grad.addColorStop(1, '#0b0a0f');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 1080, 1080);
    const accentColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a59';
    ctx.fillStyle = accentColor;
    ctx.fillRect(80, 80, 6, 920);
    ctx.fillStyle = '#f5f2fb'; ctx.font = 'bold 52px sans-serif';
    const words = line.split(' '); let y = 420; let cur = '';
    for (const w of words) {
      if ((cur + w).length > 32) { ctx.fillText(cur, 130, y); y += 70; cur = ''; }
      cur += w + ' ';
    }
    ctx.fillText(cur, 130, y);
    ctx.fillStyle = '#a89fbd'; ctx.font = '32px sans-serif';
    ctx.fillText(`${track.title} — ${track.artist}`, 130, 900);
    ctx.font = 'bold 28px sans-serif'; ctx.fillStyle = accentColor; ctx.fillText('Vinyl', 130, 960);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `vinyl-lyrics-${track.title}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Lyrics card saved', 'success');
    });
  };

  if (!track) return <div className="lyrics-empty">Play a track to see lyrics.</div>;
  if (!settings.lyricsEnabled) return <div className="lyrics-empty">Lyrics are disabled in settings.</div>;
  if (loading) return <div className="loading-wrap"><div className="spinner" /> Loading lyrics…</div>;
  if (!lyrics || (!lyrics.synced.length && !lyrics.plain)) return <div className="lyrics-empty"><Mic2 size={36} /><div>No lyrics found for this track.</div></div>;
  if (lyrics.instrumental) return <div className="lyrics-empty">Instrumental track.</div>;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span className="badge">{lyrics.source}{lyrics.synced.length ? ' · synced' : ' · plain'}</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="icon-btn" onClick={() => library.updateSettings({ translationEnabled: !settings.translationEnabled })} aria-label="Toggle translation"><Languages size={16} /></button>
          <button className="icon-btn" onClick={shareCard} aria-label="Share lyrics card"><Share2 size={16} /></button>
        </div>
      </div>
      {lyrics.synced.length ? (
        <div className="lyrics">
          {lyrics.synced.map((l, i) => (
            <div
              key={i}
              ref={i === active ? activeRef : undefined}
              className={`lyric-line ${i === active ? 'active' : i < active ? 'past' : ''}`}
              onClick={() => player.seek(l.time)}
            >
              {renderKaraokeLine(l, time, i === active)}
              {trans[i] && <div className="lyric-trans">{trans[i]}</div>}
              {romaji[i] && <div className="lyric-romaji">{romaji[i]}</div>}
            </div>
          ))}
        </div>
      ) : (
        <div className="lyrics-plain">{lyrics.plain}</div>
      )}
    </div>
  );
}
