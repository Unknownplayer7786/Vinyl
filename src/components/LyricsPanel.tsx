import React, { useEffect, useRef, useState } from 'react';
import { Mic2, Share2, Languages } from 'lucide-react';
import type { Track, Lyrics, LyricLine } from '../lib/types';
import { fetchLyrics, activeLineIndex, translateText, toRomaji, synthesizeWords } from '../lib/lyrics';
import { useSettings, library } from '../state/library';
import { player } from '../player/controller';
import { toast } from '../state/toast';

function renderKaraokeLine(line: LyricLine, time: number, isActive: boolean) {
  if (!line.text) return '♪';
  if (!isActive || !line.words || line.words.length === 0) return line.text;
  return line.words.map((w, idx) => {
    const span = Math.max(0.05, w.end - w.start);
    const pct = time >= w.end ? 100 : time <= w.start ? 0 : Math.round(((time - w.start) / span) * 100);
    const cls = pct >= 100 ? 'lyric-word sung' : pct > 0 ? 'lyric-word singing' : 'lyric-word upcoming';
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const userScrollUntilRef = useRef<number>(0);
  // Bumped when a transient miss (rate-limited / offline) should be retried.
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    if (!track || !settings.lyricsEnabled) { setLyrics(null); return; }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    userScrollUntilRef.current = 0;
    setLoading(true); setTrans({}); setRomaji({});
    fetchLyrics(track, { lrclib: settings.lrclibEnabled, force: retryToken > 0 })
      .then((l) => {
        if (cancelled) return;
        setLyrics(l);
        setLoading(false);
        // A busy database is a "wait a moment", not a verdict: try again quietly
        // while this track is still on screen instead of making the user reload.
        if (l?.miss === 'rate-limited' || l?.miss === 'offline') {
          retryTimer = setTimeout(() => { if (!cancelled) setRetryToken((n) => n + 1); }, l.miss === 'rate-limited' ? 2600 : 6000);
        }
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; if (retryTimer) clearTimeout(retryTimer); };
  }, [track?.id, settings.lyricsEnabled, settings.lrclibEnabled, retryToken]);

  // Auto-sync: when a track has only plain lines, spread them across the track's
  // real duration so they still highlight and scroll in time — that is what
  // "synced" looks like to a user. LRCLIB timings always win when present.
  const timedLines: LyricLine[] = React.useMemo(() => {
    if (!lyrics) return [];
    if (lyrics.synced.length) return lyrics.synced;
    const raw = lyrics.plain.split(/\r?\n/).map((l) => l.trim());
    if (!raw.length) return [];
    const dur = track?.duration || 0;
    // Instrumental intros/outros: start a little after the intro, end a little
    // before the tail. Fall back to a natural reading pace when duration is 0.
    const start = dur > 45 ? Math.min(dur * 0.08, 12) : 0.6;
    const end = dur > 45 ? Math.max(start + 8, dur - Math.min(dur * 0.06, 8)) : 0;
    const sung = raw.filter((l) => l && !/^\[.*\]$/.test(l));
    if (!sung.length) return [];
    const span = end > start ? end - start : sung.length * 3.2;
    // Weight by line length so short interjections get less time than long lines.
    const weights = sung.map((l) => Math.max(3, l.replace(/[^\p{L}\p{N}]/gu, '').length));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let t = start;
    return sung.map((text, i) => {
      const d = (weights[i] / total) * span;
      const line = { time: Number(t.toFixed(2)), text, words: synthesizeWords(text, t, t + d) };
      t += d;
      return line;
    });
  }, [lyrics, track?.id, track?.duration]);

  // Pause auto-scroll briefly when the user manually drags/wheels the lyrics container
  useEffect(() => {
    const box = wrapRef.current?.closest('.fp-tab-body') as HTMLElement | null;
    if (!box) return;
    const markManual = () => { userScrollUntilRef.current = Date.now() + 3200; };
    box.addEventListener('touchmove', markManual, { passive: true });
    box.addEventListener('wheel', markManual, { passive: true });
    return () => {
      box.removeEventListener('touchmove', markManual);
      box.removeEventListener('wheel', markManual);
    };
  }, [lyrics]);

  const active = timedLines.length ? activeLineIndex(timedLines, time) : -1;

  useEffect(() => {
    // Scroll ONLY the panel's own .fp-tab-body container using exact bounding-rect
    // deltas so stacked mobile layouts (where .fp-right sits below .fp-left inside
    // .fp-body) never add .fp-left's height into the scroll offset.
    if (!visible || active < 0) return;
    if (Date.now() < userScrollUntilRef.current) return;
    const el = activeRef.current;
    if (!el) return;
    const box = el.closest('.fp-tab-body') as HTMLElement | null;
    if (!box || box.clientHeight <= 0) return;

    const boxRect = box.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    if (boxRect.height <= 0) return;
    const scaleY = boxRect.height / box.clientHeight || 1;
    const relTop = (elRect.top - boxRect.top) / scaleY;
    const elHeight = elRect.height / scaleY;
    const target = box.scrollTop + relTop - box.clientHeight * 0.38 + elHeight * 0.5;
    const clampedTarget = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, target));

    if (Math.abs(clampedTarget - box.scrollTop) <= 2) return;
    if (!settings.animations) {
      box.scrollTop = clampedTarget;
      return;
    }

    // Critically-damped rAF glide (~180ms) avoids mobile WebKit/Blink native
    // smooth-scroll cancellation lag when lines advance rapidly.
    let raf = 0;
    let lastTs = performance.now();
    const glide = (ts: number) => {
      if (Date.now() < userScrollUntilRef.current) return;
      const dt = Math.min(0.06, Math.max(0.004, (ts - lastTs) / 1000));
      lastTs = ts;
      const diff = clampedTarget - box.scrollTop;
      if (Math.abs(diff) <= 1.2) {
        box.scrollTop = clampedTarget;
        return;
      }
      box.scrollTop += diff * Math.min(1, dt * 16);
      raf = requestAnimationFrame(glide);
    };
    raf = requestAnimationFrame(glide);
    return () => cancelAnimationFrame(raf);
  }, [active, visible, settings.animations]);

  useEffect(() => {
    if (!lyrics || active < 0) return;
    const line = timedLines[active];
    if (!line) return;
    if (settings.translationEnabled && !trans[active]) {
      translateText(line.text, settings.translationLang).then((t) => setTrans((m) => ({ ...m, [active]: t })));
    }
    if (settings.romajiEnabled && !romaji[active]) {
      toRomaji(line.text).then((r) => { if (r) setRomaji((m) => ({ ...m, [active]: r })); });
    }
  }, [active, timedLines, settings.translationEnabled, settings.romajiEnabled]);

  const shareCard = () => {
    if (!lyrics || !track) return;
    const line = timedLines[active]?.text || lyrics.plain.split('\n')[0] || track.title;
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
  if (!lyrics || (!lyrics.synced.length && !lyrics.plain)) {
    if (lyrics?.instrumental) return <div className="lyrics-empty">Instrumental track.</div>;
    if (lyrics?.miss === 'rate-limited') {
      return (
        <div className="lyrics-empty">
          <Mic2 size={36} />
          <div>Lyrics are loading a little slowly — the lyrics database is rate-limiting us.</div>
          <button className="btn ghost" style={{ marginTop: 10, minHeight: 32 }} onClick={() => setRetryToken((n) => n + 1)}>
            Try again now
          </button>
        </div>
      );
    }
    if (lyrics?.miss === 'offline') {
      return (
        <div className="lyrics-empty">
          <Mic2 size={36} />
          <div>Couldn’t reach the lyrics database. Check your connection.</div>
          <button className="btn ghost" style={{ marginTop: 10, minHeight: 32 }} onClick={() => setRetryToken((n) => n + 1)}>
            Retry
          </button>
        </div>
      );
    }
    return <div className="lyrics-empty"><Mic2 size={36} /><div>No lyrics found for this track.</div></div>;
  }

  return (
    <div ref={wrapRef}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <span className="badge">
          {lyrics.source}
          {lyrics.synced.length ? ' · synced' : timedLines.length ? ' · auto-synced' : ' · plain'}
        </span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="icon-btn" onClick={() => library.updateSettings({ translationEnabled: !settings.translationEnabled })} aria-label="Toggle translation"><Languages size={16} /></button>
          <button className="icon-btn" onClick={shareCard} aria-label="Share lyrics card"><Share2 size={16} /></button>
        </div>
      </div>
      {timedLines.length ? (
        <div className="lyrics">
          {timedLines.map((l, i) => (
            <div
              key={i}
              ref={i === active ? activeRef : undefined}
              className={`lyric-line ${i === active ? 'active' : i < active ? 'past' : ''}`}
              onClick={() => {
                userScrollUntilRef.current = 0;
                player.seek(l.time);
              }}
            >
              {renderKaraokeLine(l, time, i === active)}
              {settings.romajiEnabled && romaji[i] && <div className="lyric-romaji">{romaji[i]}</div>}
              {settings.translationEnabled && trans[i] && <div className="lyric-trans">{trans[i]}</div>}
            </div>
          ))}
        </div>
      ) : (
        <div className="lyrics-plain">{lyrics.plain}</div>
      )}
    </div>
  );
}
