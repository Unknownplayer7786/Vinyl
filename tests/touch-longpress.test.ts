import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Regression for two iOS-only failures found by probing the iPhone profiles:
 *
 * 1. A track row could only be opened with a right-click. iOS has no right
 *    click, so the row's sheet menu (Play next, Add to queue, Like, Add to
 *    playlist, Copy link, Remove…) was unreachable on a phone unless you hit the
 *    small per-row More button. iOS opens these menus with a long press.
 *
 * 2. The first attempt used a sticky boolean to swallow the click that a long
 *    press generates. That flag also ate the *next* real tap, so after opening
 *    the menu once, tapping a song did nothing. The suppression has to expire.
 *
 * This mirrors the component's own timer/suppression logic so the contract is
 * pinned: long press opens, movement cancels, no accidental playback, and a
 * following tap still plays.
 */

const PRESS_MS = 450;

function makeRow() {
  let menu: { x: number; y: number } | null = null;
  let played = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let suppressUntil = 0;
  let origin = { x: 0, y: 0 };

  const cancel = () => {
    if (timer) { clearTimeout(timer); timer = null; }
  };

  return {
    get menu() { return menu; },
    get played() { return played; },
    touchStart(x: number, y: number, touchCount = 1) {
      if (touchCount !== 1) return;
      cancel();
      origin = { x, y };
      timer = setTimeout(() => {
        timer = null;
        suppressUntil = Date.now() + 700;
        menu = { x, y };
      }, PRESS_MS);
    },
    touchMove(x: number, y: number) {
      if (!timer) return;
      if (Math.abs(x - origin.x) > 12 || Math.abs(y - origin.y) > 12) cancel();
    },
    touchEnd() { cancel(); },
    click() {
      if (Date.now() < suppressUntil) { suppressUntil = 0; return; }
      played += 1;
    },
  };
}

describe('track row long press (iOS menu)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('opens the row menu after holding past the threshold', () => {
    const row = makeRow();
    row.touchStart(100, 100);
    vi.advanceTimersByTime(PRESS_MS - 50);
    expect(row.menu).toBeNull();
    vi.advanceTimersByTime(60);
    expect(row.menu).toEqual({ x: 100, y: 100 });
  });

  it('cancels when the finger moves — that gesture is a scroll', () => {
    const row = makeRow();
    row.touchStart(100, 100);
    row.touchMove(100, 160);
    vi.advanceTimersByTime(PRESS_MS + 100);
    expect(row.menu).toBeNull();
  });

  it('cancels on a quick tap and that tap still plays', () => {
    const row = makeRow();
    row.touchStart(100, 100);
    vi.advanceTimersByTime(100);
    row.touchEnd();
    row.click();
    expect(row.menu).toBeNull();
    expect(row.played).toBe(1);
  });

  it('a long press does not start playback under the menu', () => {
    const row = makeRow();
    row.touchStart(100, 100);
    vi.advanceTimersByTime(PRESS_MS + 10);
    row.touchEnd();
    row.click(); // the click the browser fires after touchend
    expect(row.menu).not.toBeNull();
    expect(row.played).toBe(0);
  });

  it('the next tap after a long press still plays (suppression expires)', () => {
    const row = makeRow();
    row.touchStart(100, 100);
    vi.advanceTimersByTime(PRESS_MS + 10);
    row.touchEnd();
    row.click();
    expect(row.played).toBe(0);
    // A moment later the user taps a song: it must play.
    vi.advanceTimersByTime(1500);
    row.click();
    expect(row.played).toBe(1);
  });

  it('ignores multi-touch so a pinch never opens a menu', () => {
    const row = makeRow();
    row.touchStart(100, 100, 2);
    vi.advanceTimersByTime(PRESS_MS + 100);
    expect(row.menu).toBeNull();
  });
});
