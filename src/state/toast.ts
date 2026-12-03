import { useSyncExternalStore } from 'react';
import { uid } from '../lib/format';

export interface Toast { id: string; message: string; kind: 'info' | 'success' | 'error'; action?: { label: string; onClick: () => void }; }

type Listener = () => void;
let toasts: Toast[] = [];
const listeners = new Set<Listener>();

function emit() { listeners.forEach((fn) => fn()); }

export function toast(message: string, kind: Toast['kind'] = 'info', action?: Toast['action']) {
  const t: Toast = { id: uid(), message, kind, action };
  toasts = [...toasts, t].slice(-4);
  emit();
  setTimeout(() => dismissToast(t.id), 4500);
  return t.id;
}

export function dismissToast(id: string) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => toasts,
    () => toasts,
  );
}
