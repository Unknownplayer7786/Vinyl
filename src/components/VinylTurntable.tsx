import React, { useEffect, useRef } from 'react';
import { Disc3, Image as ImageIcon } from 'lucide-react';
import type { Track } from '../lib/types';
import { library, useSettings } from '../state/library';
import { player } from '../player/controller';
import Artwork from './Artwork';

interface Props {
  track: Track | null;
  playing: boolean;
  loading: boolean;
  pct: number;
  duration: number;
  time: number;
}

export default function VinylTurntable({ track, playing, loading, pct, duration, time }: Props) {
  const settings = useSettings();
  const showVinyl = settings.vinylMode || settings.hidePlayerThumbnail;
  const discRef = useRef<HTMLDivElement>(null);
  const angleRef = useRef(0);
  const velRef = useRef(0);
  const timeRef = useRef({ time, duration });
  timeRef.current = { time, duration };

  const scrubRef = useRef<{
    pointerId: number;
    lastAngle: number;
    moved: boolean;
    virtualTime: number;
  } | null>(null);

  const spinning = showVinyl && playing && !loading && Boolean(track);

  useEffect(() => {
    if (!showVinyl) return;
    const reduced =
      !settings.animations ||
      (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    if (reduced) {
      velRef.current = 0;
      if (discRef.current) discRef.current.style.transform = 'rotate(0deg)';
      return;
    }

    let raf = 0;
    let lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(0.45, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      if (!scrubRef.current?.moved) {
        const targetVel = spinning ? 45 : 0; // smooth 45 deg/sec audiophile platter rotation
        velRef.current += (targetVel - velRef.current) * Math.min(1, dt * 4.2);
        if (Math.abs(velRef.current) < 0.08 && targetVel === 0) {
          velRef.current = 0;
        } else {
          angleRef.current = (angleRef.current + velRef.current * dt) % 360;
          if (discRef.current) {
            discRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`;
          }
        }
      }

      if (spinning || velRef.current > 0.08 || scrubRef.current) {
        raf = requestAnimationFrame(step);
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [showVinyl, spinning, settings.animations]);

  const angleFromPointer = (clientX: number, clientY: number): number => {
    const el = discRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI;
  };

  const onDiscPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!track || !duration || duration <= 0) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const a = angleFromPointer(e.clientX, e.clientY);
    scrubRef.current = {
      pointerId: e.pointerId,
      lastAngle: a,
      moved: false,
      virtualTime: timeRef.current.time,
    };
  };

  useEffect(() => {
    if (!showVinyl) return;
    const onMove = (e: PointerEvent) => {
      const s = scrubRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      const a = angleFromPointer(e.clientX, e.clientY);
      let delta = a - s.lastAngle;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      if (!s.moved && Math.abs(delta) < 3.5) return;
      s.moved = true;
      s.lastAngle = a;
      angleRef.current = (angleRef.current + delta + 360) % 360;
      if (discRef.current) {
        discRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`;
      }
      const dur = timeRef.current.duration;
      if (dur > 0) {
        // 1 full 360° revolution scrubs 20 seconds of audio
        s.virtualTime = Math.max(0, Math.min(dur, s.virtualTime + (delta / 360) * 20));
        player.seek(s.virtualTime);
      }
    };
    const onEnd = (e: PointerEvent) => {
      if (scrubRef.current && e.pointerId === scrubRef.current.pointerId) {
        scrubRef.current = null;
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  }, [showVinyl]);

  // Tonearm angle: parked at 2deg when paused/idle; drops onto outer groove (17deg) and sweeps inward to 32deg as song advances
  const armDeg = track && playing ? 17 + Math.min(1, Math.max(0, pct / 100)) * 15 : 2;

  return (
    <div className={`fp-art-wrap ${showVinyl ? 'is-vinyl' : 'is-sleeve'}`}>
      {showVinyl ? (
        <div className="fp-turntable">
          <div className="fp-platter-ring" aria-hidden="true" />
          <div
            ref={discRef}
            className="fp-vinyl fp-vinyl-disc"
            onPointerDown={onDiscPointerDown}
            title={track ? 'Drag platter to scrub' : undefined}
          >
            <div className="fp-vinyl-sheen" aria-hidden="true" />
            <div className="fp-vinyl-grooves" aria-hidden="true" />
            <div className="fp-vinyl-label">
              <Artwork className="fp-art" track={track} large />
              <div className="fp-vinyl-spindle" aria-hidden="true" />
            </div>
          </div>
          <svg
            className={`fp-tonearm ${track && playing ? 'engaged' : 'parked'}`}
            viewBox="0 0 120 220"
            aria-hidden="true"
            style={{ transform: `rotate(${armDeg.toFixed(2)}deg)` }}
          >
            <defs>
              <linearGradient id="vinylArmMetal" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f3f1f9" />
                <stop offset="48%" stopColor="#9d96b2" />
                <stop offset="100%" stopColor="#58526a" />
              </linearGradient>
            </defs>
            {/* Gimbal base & counterweight */}
            <circle cx="88" cy="30" r="20" fill="rgba(18,16,26,0.9)" stroke="rgba(255,255,255,0.18)" strokeWidth="1.5" />
            <circle cx="88" cy="30" r="11" fill="url(#vinylArmMetal)" />
            <rect x="81" y="6" width="14" height="11" rx="3" fill="#3b364a" stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
            {/* S-shaped precision tonearm tube */}
            <path
              d="M 88 30 L 86 108 Q 85 144 64 174 L 54 190"
              fill="none"
              stroke="url(#vinylArmMetal)"
              strokeWidth="4.6"
              strokeLinecap="round"
            />
            {/* Headshell & glowing stylus */}
            <g transform="translate(54 190) rotate(32)">
              <rect x="-6" y="-3" width="13" height="20" rx="3" fill="#231f30" stroke="rgba(255,255,255,0.26)" strokeWidth="1.2" />
              <circle cx="0" cy="15" r="2.6" fill="var(--accent)" />
            </g>
          </svg>
        </div>
      ) : (
        <Artwork className="fp-art" track={track} large />
      )}
      {!settings.hidePlayerThumbnail && (
        <button
          type="button"
          className="fp-mode-btn"
          onClick={(e) => {
            e.stopPropagation();
            library.updateSettings({ vinylMode: !settings.vinylMode });
          }}
          aria-label={showVinyl ? 'Show album sleeve' : 'Show vinyl player'}
          title={showVinyl ? 'Switch to album sleeve' : 'Switch to vinyl player'}
        >
          {showVinyl ? <ImageIcon size={14} /> : <Disc3 size={14} />}
          <span>{showVinyl ? 'Sleeve' : 'Vinyl'}</span>
        </button>
      )}
    </div>
  );
}
