import { useEffect, useState } from 'react';

/**
 * Reveals a loading affordance only after `value` has stayed true for
 * `delay` ms (task 35 — buttery skips).
 *
 * A skip chain flips `loading` true→false within a few hundred milliseconds;
 * without the delay every skip flashes Play → spinner → Pause on the transport
 * buttons, which reads as stutter. With it, rapid skips just change icon
 * once, and a genuinely slow load still shows the spinner on time.
 */
export function useDelayedFlag(value: boolean, delay = 300): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!value) {
      setShown(false);
      return;
    }
    const t = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(t);
  }, [value, delay]);
  return shown;
}
