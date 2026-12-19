/**
 * Equal-power (sin/cos) gain curve for fades.
 *
 * Web Audio's built-in `linearRampToValueAtTime` dips −3 dB at the midpoint
 * for uncorrelated music (both tracks at 0.5 amplitude → combined power
 * 0.5). The DJ-standard equal-power envelope keeps total power — and
 * perceived loudness — flat through the transition: the fading-in track
 * follows sin(t·π/2), the fading-out track cos(t·π/2), so
 * sin² + cos² = 1 at every sample.
 *
 * Leaf module (no imports) so unit tests and the audio engine share the
 * exact same math without dragging browser APIs into the test runner.
 *
 * @param up     true = fade-in (0 → 1), false = fade-out (1 → 0)
 * @param points number of curve samples scheduled via setValueCurveAtTime
 * @param scale  fade-out only: start from the current gain (default 1)
 */
export function equalPowerCurve(up: boolean, points = 24, scale = 1): Float32Array {
  const out = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const t = points > 1 ? i / (points - 1) : 1;
    out[i] = scale * (up ? Math.sin(t * Math.PI * 0.5) : Math.cos(t * Math.PI * 0.5));
  }
  return out;
}
