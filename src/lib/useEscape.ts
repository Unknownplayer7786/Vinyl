import { useEffect } from 'react';

/**
 * Dismiss the topmost layer on Escape.
 *
 * The listener sits on `document` and stops propagation, so the global
 * shortcut handler on `window` never sees the key: pressing Escape to close a
 * dialog must not also close the player sheet behind it.
 */
export function useEscape(active: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!active) return;
    const fn = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', fn);
    return () => document.removeEventListener('keydown', fn);
  }, [active, onClose]);
}
