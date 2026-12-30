import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useToasts, dismissToast } from '../state/toast';

export default function Toasts() {
  const toasts = useToasts();
  // Persistent live regions (better-accessibility): rendered (empty) before
  // their text updates, which is what makes repeated announcements reliable
  // across screen readers. Errors use the assertive region; the rest polite.
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  const announcedId = useRef<string | null>(null);
  useEffect(() => {
    const t = toasts[toasts.length - 1];
    if (!t || t.id === announcedId.current) return;
    announcedId.current = t.id;
    const set = t.kind === 'error' ? setAssertive : setPolite;
    set('');
    const id = setTimeout(() => set(t.message), 60);
    return () => clearTimeout(id);
  }, [toasts]);
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">{polite}</div>
      <div className="sr-only" role="alert">{assertive}</div>
      {toasts.length > 0 && (
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              <span>{t.message}</span>
              {t.action && <button className="btn small secondary" onClick={t.action.onClick}>{t.action.label}</button>}
              <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => dismissToast(t.id)} aria-label="Dismiss"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
