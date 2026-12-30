import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal focus management (better-accessibility): on open, remember the
 * previously focused element and move focus inside the dialog; Tab cycles
 * within it; on close, focus returns to the trigger. Escape handling stays
 * with the existing useEscape hook in each dialog. The container needs
 * tabIndex={-1} as the fallback focus target when it has no controls.
 *
 * The "previous" element is tracked via focusin while the dialog is closed:
 * capturing document.activeElement in the open effect is too late when the
 * dialog contains autoFocus input — React applies autoFocus during commit,
 * before passive effects run, so the inside element would be captured and
 * the restore-on-close would (correctly) refuse to target it.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean): void {
  const lastOutside = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (active) return;
    lastOutside.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const track = () => {
      const a = document.activeElement;
      const el = ref.current;
      if (a instanceof HTMLElement && !a.closest('[role="dialog"]') && !(el && el.contains(a))) lastOutside.current = a;
    };
    document.addEventListener('focusin', track);
    return () => document.removeEventListener('focusin', track);
  }, [active, ref]);

  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const prev = lastOutside.current;
    const focusables = () =>
      [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (n) => n.offsetParent !== null || n === document.activeElement,
      );
    const current = document.activeElement;
    if (!(current instanceof HTMLElement && el.contains(current))) {
      const first = focusables()[0];
      (first ?? el).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) { e.preventDefault(); return; }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    };
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      const target = prev && prev.isConnected ? prev : lastOutside.current;
      if (target && target.isConnected) target.focus();
    };
  }, [active, ref]);
}
