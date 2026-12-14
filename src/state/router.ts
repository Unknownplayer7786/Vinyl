import { useSyncExternalStore } from 'react';

export interface Route { path: string; params: Record<string, string>; query: URLSearchParams; }

/**
 * decodeURIComponent throws on a malformed escape (`#/album/%E0%A4%A`). A hash
 * is attacker-ish input — it can arrive from a pasted link, a shared playlist or
 * a browser restoring a corrupted session — and an exception here runs during
 * render, so a bad URL took the whole app down. Fall back to the raw segment.
 */
function safeDecode(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function parse(): Route {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = hash.split('?');
  const path = pathPart || '/';
  const params: Record<string, string> = {};
  const segs = path.split('/').filter(Boolean);
  if ((segs[0] === 'playlist' || segs[0] === 'album' || segs[0] === 'artist') && segs[1]) {
    params.id = safeDecode(segs[1]);
  }
  let query: URLSearchParams;
  try {
    query = new URLSearchParams(queryPart || '');
  } catch {
    query = new URLSearchParams('');
  }
  return { path, params, query };
}

let route = parse();
const listeners = new Set<() => void>();
window.addEventListener('hashchange', () => { route = parse(); listeners.forEach((fn) => fn()); });

/**
 * The parsed route, for non-React callers and tests. Exported because a route
 * that cannot be decoded must be *inspectable*, not just non-crashing.
 */
export function currentRoute(): Route { return route; }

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
