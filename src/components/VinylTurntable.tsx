import React, { useEffect, useRef } from 'react';
import { Disc3, Image as ImageIcon } from 'lucide-react';
import { isIOSDevice } from '../lib/perf';
import type { Track } from '../lib/types';
import { library, useSettings } from '../state/library';
import { player } from '../player/controller';
import Artwork from './Artwork';
import { useDelayedFlag } from '../lib/useDelayedFlag';

interface Props {
  track: Track | null;
  playing: boolean;
  loading: boolean;
  pct: number;
  duration: number;
  time: number;
}

/**
 * Precision Vinyl Turntable Stage (100x100 normalized coordinate space):
 * - Platter & disc sit at left: 2%, top: 5%, width/height: 88% (center = 46, 49; radius R = 44).
 * - Enlarged album cover label is 64% of the disc (radius = 0.64 R = 28.16), showcasing artwork prominently.
 * - Outer black vinyl groove border spans 0.64 R .. 0.98 R.
 * - Tonearm gimbal pivot sits OUTSIDE the disc at (91, 16), and the stylus tip (88, 60 at 0°)
 *   starts at the inner edge of the black border (+17.5°, r = 0.69 R) at 0:00 and slowly,
 *   continuously progresses OUTWARD across the black border to the outer rim (+3.0°, r = 0.943 R)
 *   as the song advances to 100%, parking outside at -4.5° (r = 1.064 R) when no track is loaded.
 */
export default function VinylTurntable({ track, playing, loading, duration, time }: Props) {
  const showLoading = useDelayedFlag(!!loading, 300);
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

  const spinning = showVinyl && playing && !showLoading && Boolean(track);

  useEffect(() => {
    if (!showVinyl) return;
    const reduced =
      !settings.animations ||
      // iOS only follows the *system* Reduce Motion setting. Treating the
      // in-app "Animations" switch as a hard stop left the record frozen on
      // phones where the OS setting is on by default.
      (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && !isIOSDevice());
    if (reduced) {
      velRef.current = 0;
      if (discRef.current) discRef.current.style.transform = 'rotate(0deg)';
      return;
    }

    if (!settings.animations) {
      // Animations off (but not reduced motion): hold at the last angle instead
      // of spinning, yet keep the scrub gesture working.
      if (discRef.current) discRef.current.style.transform = `rotate(${angleRef.current.toFixed(2)}deg)`;
      return;
    }

    let raf = 0;
    let lastTs = 0;
    let stopped = false;

    // `data-perf=lite/balanced` devices only need ~30 updates per second for a
    // 45°/s platter; skipping every other frame removes half the work without
    // any visible difference.
    const lightDevice = typeof document !== 'undefined'
      && (document.documentElement.dataset.perf === 'lite' || document.documentElement.dataset.perf === 'balanced');
    let frameSkip = 0;
    const step = (ts: number) => {
      if (stopped) return;
      // Hidden tab: stop scheduling entirely. Re-arming rAF every frame while
      // hidden made the browser drop to its throttled 1 fps path with a pending
      // callback forever, and on a PC left in the background for a while that
      // showed up as a stuttering UI when the tab came back.
      if (document.visibilityState === 'hidden') { lastTs = 0; raf = 0; return; }
      if (lightDevice && (frameSkip = (frameSkip + 1) % 2) === 1) { raf = requestAnimationFrame(step); return; }
      // First frame after (re)start: no delta yet, and iOS pauses rAF while the
      // tab is hidden, so a stale timestamp would jump the platter forward.
      if (!lastTs) { lastTs = ts; raf = requestAnimationFrame(step); return; }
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

      // Keep ticking whenever the platter still has momentum, a scrub is live,
      // or the song should be spinning — otherwise park and let it idle.
      if (spinning || velRef.current > 0.08 || scrubRef.current) {
        raf = requestAnimationFrame(step);
      } else {
        lastTs = 0;
      }
    };

    raf = requestAnimationFrame(step);

    // WKWebView suspends rAF while the tab is hidden; resume cleanly instead of
    // resuming with a huge delta (that is what made the disc "jump").
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      lastTs = 0;
      if (!stopped) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(step);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisible);
    };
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

  // Continuous progress [0..1] drives smooth outward sweep across the black border:
  // 0% -> +17.50° (inner edge of black vinyl rim, r = 0.69 R, outside the 0.64 R cover)
  // 100% -> +3.00° (outer edge of black vinyl rim, r = 0.943 R)
  // No track -> -4.50° (parked on external rest clip at r = 1.064 R)
  const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
  // The arm follows the transport, exactly like a real turntable:
  //   playing  -> stylus on the record, sweeping outward with the progress
  //   paused   -> stylus lifted and swung back out to the rest clip
  //   no track -> parked outside the platter
  // Loading keeps it on the record (the needle stays down while buffering).
  const armParked = -4.5;
  const armOnRecord = 17.5 - progress * 14.5;
  const armDeg = !track ? armParked : playing || loading ? armOnRecord : armParked;
  const armState = !track ? 'parked' : playing || loading ? 'engaged' : 'paused';

  return (
    <div className={`fp-art-wrap ${showVinyl ? 'is-vinyl' : 'is-sleeve'}`}>
      {showVinyl ? (
        <div className="fp-turntable">
          <div className="fp-platter-ring" aria-hidden="true" />
          <div
            ref={discRef}
            className={`fp-vinyl fp-vinyl-disc${showLoading ? ' is-loading' : ''}`}
            onPointerDown={onDiscPointerDown}
            title={track ? 'Drag vinyl rim to scrub' : undefined}
          >
            <div className="fp-vinyl-sheen" aria-hidden="true" />
            <div className="fp-vinyl-grooves" aria-hidden="true" />
            {/* The disc itself carries the rotation on every platform, so the
                label is never spun separately (that is what looked "stuck"). */}
            <div className="fp-vinyl-label">
              <Artwork className="fp-art" track={track} large />
              <div className="fp-vinyl-spindle" aria-hidden="true" />
            </div>
          </div>

          {/* Stationary external tonearm mount & rest post (strictly outside the platter) */}
          <svg className="fp-tonearm-base" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="91" cy="16" r="7.4" fill="rgba(16,14,24,0.94)" stroke="rgba(255,255,255,0.18)" strokeWidth="0.7" />
            <circle cx="91" cy="16" r="4.8" fill="rgba(42,38,56,0.95)" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
            {/* External tonearm rest cradle */}
            <rect x="91.2" y="38" width="2.8" height="5.5" rx="1.2" fill="rgba(32,29,44,0.9)" stroke="rgba(255,255,255,0.16)" strokeWidth="0.45" />
          </svg>

          {/* Rotating S-tonearm riding strictly on the outer black vinyl border */}
          <svg
            className={`fp-tonearm ${armState}`}
            viewBox="0 0 100 100"
            aria-hidden="true"
            data-arm-deg={armDeg.toFixed(2)}
            data-arm-state={armState}
            style={{ transform: `rotate(${armDeg.toFixed(3)}deg)` }}
          >
            <defs>
              <linearGradient id="vinylArmMetal" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f5f3fb" />
                <stop offset="48%" stopColor="#a49db9" />
                <stop offset="100%" stopColor="#59536c" />
              </linearGradient>
            </defs>
            {/* Counterweight behind pivot */}
            <rect x="88.4" y="4.8" width="5.2" height="5.6" rx="1.4" fill="#322d42" stroke="rgba(255,255,255,0.24)" strokeWidth="0.55" />
            <line x1="91" y1="10.4" x2="91" y2="16" stroke="url(#vinylArmMetal)" strokeWidth="1.9" strokeLinecap="round" />
            {/* Precision gimbal bearing cap */}
            <circle cx="91" cy="16" r="3.4" fill="url(#vinylArmMetal)" />
            {/* Curved tonearm tube tracking along the outside black rim */}
            <path
              d="M 91 16 L 91.2 41 Q 91.2 50 88.6 56.5"
              fill="none"
              stroke="url(#vinylArmMetal)"
              strokeWidth="1.85"
              strokeLinecap="round"
            />
            {/* Angled headshell & glowing stylus tip at exact (88, 60) */}
            <g transform="translate(88.6 56.5) rotate(14)">
              <rect x="-2.1" y="-0.8" width="4.2" height="5.8" rx="1" fill="#211d2e" stroke="rgba(255,255,255,0.28)" strokeWidth="0.48" />
              <line x1="2.1" y1="1.2" x2="3.7" y2="0.5" stroke="#d8d4e6" strokeWidth="0.55" strokeLinecap="round" />
              <circle cx="0" cy="3.7" r="1.05" fill={playing ? 'var(--accent)' : '#b8b2cc'} />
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
