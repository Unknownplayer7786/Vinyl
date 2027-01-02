import { useEffect, useMemo, useState } from 'react';
import type { Track } from '../lib/types';
import { getTrackWaveform, syntheticWaveform } from '../lib/waveform';

interface Props {
  track: Track | null;
  pct: number;
  bufferedPct: number;
  duration: number;
  sbSegments?: { start: number; end: number; category: string }[];
  children: React.ReactNode;
}

export default function WaveformBar({ track, pct, bufferedPct, duration, sbSegments, children }: Props) {
  const [peaks, setPeaks] = useState<number[]>(() =>
    track ? syntheticWaveform(`${track.id}:${track.title}:${track.duration}`) : new Array(56).fill(0.22),
  );

  useEffect(() => {
    let cancelled = false;
    if (!track) {
      setPeaks(new Array(56).fill(0.22));
      return;
    }
    setPeaks(syntheticWaveform(`${track.id}:${track.title}:${track.duration}`));
    getTrackWaveform(track, 56).then((p) => {
      if (!cancelled) setPeaks(p);
    });
    return () => { cancelled = true; };
  }, [track?.id, track?.offline]);

  const n = peaks.length;

  // The player poll tick (~4×/s) must not repaint all 56 bars each time.
  // Bars flip played/buffered only at bucket boundaries, so memoise the bar
  // elements on the *counts* of played/buffered bars — a 200s track crosses
  // one boundary every ~3.6s instead of re-rendering the whole SVG per tick.
  const playedBars = useMemo(
    () => peaks.reduce((acc, _amp, i) => acc + (((i + 0.5) / n) * 100 <= pct ? 1 : 0), 0),
    [peaks, pct],
  );
  const bufferedBars = useMemo(
    () => peaks.reduce((acc, _amp, i) => acc + (((i + 0.5) / n) * 100 <= bufferedPct ? 1 : 0), 0),
    [peaks, bufferedPct],
  );
  const bars = useMemo(() => peaks.map((amp, i) => {
    const h = Math.max(3.5, amp * 24);
    const y = (28 - h) / 2;
    const played = i < playedBars;
    const buffered = !played && i < bufferedBars;
    return (
      <rect
        key={i}
        x={i * 4 + 0.8}
        y={y}
        width={2.4}
        height={h}
        rx={1.2}
        className={played ? 'wf-bar played' : buffered ? 'wf-bar buffered' : 'wf-bar'}
      />
    );
  }), [peaks, playedBars, bufferedBars]);

  return (
    <div className="wf-scrub-wrap">
      <svg className="wf-bars" viewBox={`0 0 ${n * 4} 28`} preserveAspectRatio="none" aria-hidden="true">
        {bars}
        {duration > 0 && sbSegments && sbSegments.map((seg, idx) => {
          const x = Math.max(0, Math.min(1, seg.start / duration)) * (n * 4);
          const w = Math.max(2, Math.min(1, (seg.end - seg.start) / duration) * (n * 4));
          return <rect key={`sb-${idx}`} x={x} y={25} width={w} height={3} rx={1.5} className="wf-sb-seg" />;
        })}
      </svg>
      {children}
    </div>
  );
}
