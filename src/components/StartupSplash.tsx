import { useEffect, useState } from 'react';
import { calibrateStartupNetwork } from '../lib/api';

const SESSION_KEY = 'vinyl:boot-calibrated';

function shouldShowBootSplash(): boolean {
  if (typeof window === 'undefined') return false;
  const href = window.location.href || '';
  if (href.includes('splash=1')) return true;
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false;
  try {
    return sessionStorage.getItem(SESSION_KEY) !== '1';
  } catch {
    return false;
  }
}

/**
 * Pure-black (#000000) cold-boot calibration screen displaying ONLY the Vinyl
 * logo while testing mirror RTT, parking dead endpoints, and choosing optimal
 * stream format budgets so the very first track plays without lag.
 */
export default function StartupSplash() {
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>(() =>
    shouldShowBootSplash() ? 'visible' : 'done',
  );

  useEffect(() => {
    if (phase === 'done') {
      void calibrateStartupNetwork(900);
      return;
    }
    let cancelled = false;
    const minLogoTime = new Promise<void>((r) => setTimeout(r, 620));
    Promise.all([calibrateStartupNetwork(900), minLogoTime]).finally(() => {
      if (cancelled) return;
      try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* ignore */ }
      setPhase('fading');
      setTimeout(() => {
        if (!cancelled) setPhase('done');
      }, 220);
    });
    return () => { cancelled = true; };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      className={`startup-splash ${phase === 'fading' ? 'fading' : ''}`}
      aria-hidden="true"
    >
      <img src="./vinyl.svg" alt="" className="startup-splash-logo" decoding="sync" />
    </div>
  );
}
