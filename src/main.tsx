import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/global.css';
import { UIProvider } from './state/ui';
import { onSaveError, getSaveError } from './lib/storage';
import { toast } from './state/toast';
import { navigate } from './state/router';
import { migrateInlineArtwork, adaptInlineArtLimit } from './lib/artwork';
import { library } from './state/library';

/**
 * Storage that refuses a write must say so.
 *
 * localStorage can reject every write (quota exhausted, Safari private mode, a
 * locked-down profile). The app used to keep going and lose the library on the
 * next reload without a word. One banner, with the action that actually helps —
 * export a backup before it is gone.
 */
onSaveError((e) => {
  if (!e) return;
  toast(
    `Your library could not be saved — ${e.reason}. Export a backup now so you don't lose it.`,
    'error',
    { label: 'Backup', onClick: () => { navigate('/settings'); } },
  );
});
/**
 * A blob that only fits in memory is gone when the tab closes. Say it the
 * first time it happens — the track list must never look "saved offline" when
 * nothing was written to disk (audit V-05).
 */
window.addEventListener('vinyl:storage-degraded', () => {
  toast(
    'Durable storage is unavailable — imported audio lives in memory only and will be lost when this tab closes.',
    'error',
    { label: 'Storage', onClick: () => navigate('/settings') },
  );
});

if (getSaveError()) {
  // A failure that happened before this listener existed still deserves a note.
  const e = getSaveError()!;
  setTimeout(() => toast(`Saving is failing — ${e.reason}. Export a backup.`, 'error', {
    label: 'Backup', onClick: () => { navigate('/settings'); },
  }), 1500);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <App />
    </UIProvider>
  </React.StrictMode>,
);

// Oversized Base64 artwork already in the library moves into IndexedDB on the
// first healthy boot (audit V-06). Delayed so the startup paint wins, and
// idempotent: after one successful pass there is nothing left to move. A
// browser with broken IndexedDB keeps its inline art — never memory-only.
setTimeout(() => {
  void adaptInlineArtLimit()
    .then(() => migrateInlineArtwork(
    () => Object.values(library.getSnapshot().tracks),
    (id, thumbnail) => library.updateTrack(id, { thumbnail }),
  )
    )
    .then((n) => { if (n > 0) console.info(`[vinyl] moved ${n} artwork blob(s) into IndexedDB`); })
    .catch(() => { /* migration must never break boot */ });
}, 8000);

// Safari (and any browser with service workers switched off) exposes
// `navigator.serviceWorker` as undefined even though the property exists, so
// trusting `'serviceWorker' in navigator` threw on the very first line of every
// page load — the whole app died before React painted. Read it defensively.
const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
if (sw && import.meta.env.PROD) {
  const hadController = Boolean(sw.controller);
  let reloaded = false;
  sw.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) {
      reloaded = true;
      window.location.reload();
    }
  });
  window.addEventListener('load', () => {
    sw.register('./sw.js?v=14', { updateViaCache: 'none' })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch(() => {});
  });
}
