/**
 * Browser tab / desktop-PWA window title.
 *
 * A music player whose window still says the app name while a song plays is a
 * desktop-platform miss: the taskbar, the tab strip and the alt-tab switcher
 * are where a Windows/Linux/macOS user sees what is playing without focusing
 * the window. MediaSession covers the OS media surfaces; this covers the
 * browser's own chrome.
 *
 * Kept as a pure function over `document.title` so it is unit-testable without
 * a DOM: the controller just tells it what is current.
 */

export const APP_TITLE = 'Vinyl — Open Music Player';

export interface TitleTrack {
  title: string;
  artist?: string;
}

/**
 * Set the document title to the current track, or back to the app title when
 * nothing is playing. Idempotent — writes only on change so a 4 Hz position
 * tick cannot thrash the title (every write is observable to the OS).
 */
export function syncDocumentTitle(track: TitleTrack | null | undefined): void {
  if (typeof document === 'undefined') return;
  const next = track?.title
    ? `${track.title}${track.artist ? ` — ${track.artist}` : ''} | Vinyl`
    : APP_TITLE;
  if (document.title !== next) document.title = next;
}
