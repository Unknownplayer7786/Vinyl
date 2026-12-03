import { useSyncExternalStore } from 'react';

export interface Route { path: string; params: Record<string, string>; query: URLSearchParams; }

function parse(): Route {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = hash.split('?');
  const path = pathPart || '/';
  const params: Record<string, string> = {};
  const segs = path.split('/').filter(Boolean);
  if (segs[0] === 'playlist' && segs[1]) params.id = decodeURIComponent(segs[1]);
  if (segs[0] === 'album' && segs[1]) params.id = decodeURIComponent(segs[1]);
  if (segs[0] === 'artist' && segs[1]) params.id = decodeURIComponent(segs[1]);
  return { path, params, query: new URLSearchParams(queryPart || '') };
}

let route = parse();
const listeners = new Set<() => void>();
window.addEventListener('hashchange', () => { route = parse(); listeners.forEach((fn) => fn()); });

export function navigate(path: string) {
  if (!path.startsWith('/')) path = '/' + path;
  window.location.hash = path;
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => route,
    () => route,
  );
}
