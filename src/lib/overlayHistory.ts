/**
 * Android back-gesture / browser Back integration for overlays.
 *
 * On Android (Chrome, Samsung Internet, Firefox) and in installed PWAs the
 * system Back gesture maps to history.back(). The app never pushed a history
 * entry for its overlays, so Back while the queue, full player, command
 * palette or import modal was open navigated away from the route underneath —
 * or left the PWA entirely — instead of closing what the user could see.
 *
 * The contract:
 *  - first overlay opens  -> push one entry (same URL, so the router never sees
 *    a hash change),
 *  - Back / popstate      -> close every overlay, stay on the route,
 *  - overlay closed in UI -> pop our own entry with history.back() so Back
 *    still means "close overlay" on the NEXT press rather than skipping a
 *    route,
 *  - no overlay open      -> we never touch history; Back navigates normally.
 *
 * Stacked overlays close together on one Back press rather than one layer per
 * press: the app's own Escape key already closes them as a group, and a
 * half-closed stack is how users end up pressing Back three times to leave.
 */

export interface OverlayHistoryLike {
  pushState(data: unknown, unused: string, url?: string): void;
  back(): void;
}

export interface OverlayHistory {
  /** Call whenever the set of open overlays may have changed. */
  onOverlayChange(open: boolean): void;
  dispose(): void;
}

export function createOverlayHistory(
  hist: OverlayHistoryLike,
  closeAll: () => void,
  subscribePopstate: (fn: () => void) => () => void,
): OverlayHistory {
  let pushed = false;
  const unsubscribe = subscribePopstate(() => {
    if (pushed) {
      pushed = false;
      closeAll();
    }
  });
  return {
    onOverlayChange(open: boolean) {
      if (open && !pushed) {
        pushed = true;
        try {
          hist.pushState({ vinylOverlay: 1 }, '');
        } catch {
          pushed = false; // history disabled (sandboxed iframe) — degrade to today's behaviour
        }
      } else if (!open && pushed) {
        pushed = false;
        try {
          hist.back();
        } catch {
          /* no-op */
        }
      }
    },
    dispose: unsubscribe,
  };
}
