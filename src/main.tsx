import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/global.css';
import { UIProvider } from './state/ui';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UIProvider>
      <App />
    </UIProvider>
  </React.StrictMode>,
);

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
