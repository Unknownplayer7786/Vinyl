/**
 * Ownership rules for the global media shortcuts.
 *
 * The window-level key handler binds ArrowUp/Down to volume and ArrowLeft/Right
 * to seek with preventDefault. That is right when focus is on the page — but it
 * used to fire no matter where focus was, which broke two real platforms:
 *
 *  - TV browsers and Steam Deck's desktop mode move focus spatially with the
 *    D-pad, which arrives as arrow keys. Swallowing them made the UI
 *    un-navigable with a controller.
 *  - Keyboard users on desktop could not scroll the page with arrows once the
 *    handler existed, because preventDefault ran even with a button focused.
 *
 * Rule: the media shortcuts own the arrows only when focus is on the page
 * background. Anything focusable — button, link, field, menu item, tab — keeps
 * the platform's arrow behaviour. Every shortcut still has a non-arrow route
 * (seek bar and volume slider are focusable and handle arrows natively).
 */

const FOCUSABLE =
  'button, a, input, select, textarea, summary, [tabindex], [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="tab"], [role="switch"], [role="slider"], [role="option"]';

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export function isArrowKey(key: string): boolean {
  return ARROWS.has(key);
}

/**
 * True when `target` is (inside) a focusable UI element — i.e. the platform,
 * not the player, should interpret an arrow key press.
 */
export function uiOwnsArrowKey(target: unknown): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return (target as Element).closest(FOCUSABLE) !== null;
}
