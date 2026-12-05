/**
 * Listen accounting.
 *
 * "Seconds listened" must be measured against the wall clock, never against
 * how often a timer happened to fire. Browsers throttle timers hard in
 * background tabs (Chrome ~1/min, Edge efficiency mode even longer), so a
 * `seconds += 0.25` per poll silently under-counted listening by 4× or more.
 * That is why the taste profile appeared to stop learning after a song or two:
 * the plays never reached the scrobble threshold and were never recorded.
 *
 * Rules:
 *  · only running time counts (pauses are excluded);
 *  · a throttled tick still credits the full elapsed wall time;
 *  · a suspended machine does not credit hours of silence — a large gap is
 *    only credited if the media clock actually moved;
 *  · a seek re-bases the media clock so scrubbing never inflates listening.
 */

/** Longest gap credited without media-clock confirmation (background throttling). */
export const MAX_UNCONFIRMED_GAP = 2;
/** Absolute ceiling for a single tick, so a resumed laptop cannot add hours. */
export const MAX_TICK_GAP = 120;

export interface ListenState {
  /** Stable identity of this play session — the history entry key. */
  at: number;
  /** Total seconds of real listening in this session. */
  seconds: number;
}

export class ListenTracker {
  private at = 0;
  private seconds = 0;
  private lastTick = 0;
  private lastMedia: number | null = null;
  private running = false;

  /** Begin a new session. `now` is injected so the logic is unit-testable. */
  start(now: number, media = 0): void {
    this.at = now;
    this.seconds = 0;
    this.lastTick = now;
    this.lastMedia = media;
    this.running = true;
  }

  get active(): boolean { return this.at > 0; }

  /**
   * Advance the session. `media` is the engine's reported position, or null
   * when it is unavailable (a seek just happened, or the engine has no clock).
   */
  tick(now: number, playing: boolean, media: number | null): void {
    if (!this.at) return;
    const prevTick = this.lastTick;
    const prevMedia = this.lastMedia;
    this.lastTick = now;
    this.lastMedia = media;
    if (!this.running || !playing) return;

    const wall = (now - prevTick) / 1000;
    if (wall <= 0) return;
    let add = Math.min(wall, MAX_TICK_GAP);
    if (wall > MAX_UNCONFIRMED_GAP) {
      if (media != null && prevMedia != null) {
        // The media clock is the witness: no movement means no listening.
        add = Math.min(add, Math.max(0, media - prevMedia) + 0.5);
      } else {
        add = Math.min(add, MAX_UNCONFIRMED_GAP);
      }
    }
    if (add > 0) this.seconds += add;
  }

  pause(now: number, media: number | null): void {
    this.tick(now, true, media);
    this.running = false;
  }

  resume(now: number, media: number | null): void {
    this.lastTick = now;
    this.lastMedia = media;
    this.running = true;
  }

  /** A seek moves the media clock without listening; re-base the witness. */
  rebase(now: number, media: number | null): void {
    this.tick(now, true, null);
    this.lastTick = now;
    this.lastMedia = media;
  }

  snapshot(): ListenState { return { at: this.at, seconds: this.seconds }; }

  clear(): void {
    this.at = 0; this.seconds = 0; this.lastTick = 0; this.lastMedia = null; this.running = false;
  }
}
