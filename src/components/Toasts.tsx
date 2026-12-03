import React from 'react';
import { X } from 'lucide-react';
import { useToasts, dismissToast } from '../state/toast';

export default function Toasts() {
  const toasts = useToasts();
  if (!toasts.length) return null;
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.message}</span>
          {t.action && <button className="btn small secondary" onClick={t.action.onClick}>{t.action.label}</button>}
          <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => dismissToast(t.id)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}
