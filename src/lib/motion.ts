import gsap from 'gsap';

/**
 * GSAP owns sequenced group entrances — the one thing CSS transitions and
 * keyframes cannot orchestrate (staggered tiles, one-shot reveals).
 * Everything ambient stays in CSS: hover/press transitions, the turntable
 * and hero spins, page fades, sheet-ups. See docs/motion-and-ui.md.
 *
 * Guards mirror the stylesheet's own contracts:
 *   · the app's Animations setting (`data-animations="false"` on <html>,
 *     the same flag the CSS uses to kill every animation), and
 *   · the OS `prefers-reduced-motion` media query.
 * When either says no, nothing is animated and no inline styles are left
 * behind (animations also clear their inline props on completion).
 */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.animations === 'false') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Standard transition length, read from the --dur design token so JS and
 *  CSS can never drift apart. Clamped to the token family's sane range. */
export function motionDuration(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--dur').trim();
  const value = raw.endsWith('ms') ? parseFloat(raw) / 1000 : parseFloat(raw);
  if (!Number.isFinite(value) || value <= 0) return 0.28;
  return Math.min(0.4, Math.max(0.12, value));
}

/** ease power3.out ≈ the single --ease-out curve cubic-bezier(0.22,1,0.36,1). */
const EASE = 'power3.out';

/** Staggered fade-rise for a group of children (tiles, cards) on mount. */
export function staggerIn(container: HTMLElement | null, selector: string): void {
  if (!container || !motionAllowed()) return;
  const items = container.querySelectorAll<HTMLElement>(selector);
  if (!items.length) return;
  gsap.fromTo(
    items,
    { opacity: 0, y: 10 },
    {
      opacity: 1,
      y: 0,
      duration: motionDuration(),
      ease: EASE,
      stagger: 0.045,
      overwrite: 'auto',
      clearProps: 'transform,opacity',
    },
  );
}

/** One-shot reveal for a single hero object (scale + fade + rise). */
export function revealIn(el: HTMLElement | null): void {
  if (!el || !motionAllowed()) return;
  gsap.fromTo(
    el,
    { opacity: 0, scale: 0.96, y: 8 },
    {
      opacity: 1,
      scale: 1,
      y: 0,
      duration: motionDuration() * 1.4,
      ease: EASE,
      overwrite: 'auto',
      clearProps: 'transform,opacity',
    },
  );
}
