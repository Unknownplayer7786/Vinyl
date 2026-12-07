export function formatTime(sec: number): string {
  if (typeof sec !== 'number' || !isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatDurationLong(sec: number): string {
  if (typeof sec !== 'number' || !isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(sec)}s`;
}

export function formatDate(ts: number): string {
  if (typeof ts !== 'number' || !isFinite(ts) || ts <= 0) return '';
  try { return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); }
  catch { return ''; }
}

export function formatRelative(ts: number): string {
  if (typeof ts !== 'number' || !isFinite(ts) || ts <= 0) return '';
  const diff = Math.max(0, Date.now() - ts);
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return formatDate(ts);
}

export function plural(n: number, word: string): string {
  const safe = typeof n === 'number' && isFinite(n) ? n : 0;
  return `${safe} ${word}${safe === 1 ? '' : 's'}`;
}

export function clamp(v: number, min: number, max: number): number {
  if (typeof v !== 'number' || !isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function uid(prefix = ''): string {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function debounce<T extends (...args: any[]) => void>(fn: T, ms: number): T {
  let t: any;
  return ((...args: any[]) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }) as T;
}

export function throttle<T extends (...args: any[]) => void>(fn: T, ms: number): T {
  let last = 0;
  return ((...args: any[]) => { const now = Date.now(); if (now - last >= ms) { last = now; fn(...args); } }) as T;
}

export function shuffleArray<T>(arr: T[]): T[] {
  if (!Array.isArray(arr)) return [];
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cleanTitle(title: string): string {
  const safe = typeof title === 'string' ? title : '';
  return safe
    .replace(/\s*[\(\[](official\s*(music\s*)?video|official\s*audio|lyrics?|lyric\s*video|audio|hd|hq|4k|mv|m\/v|visualizer|explicit|clean|remaster(ed)?)[\)\]]/gi, '')
    .replace(/\s*-\s*(official\s*(music\s*)?video|official\s*audio|lyrics?|audio)\s*$/gi, '')
    .trim();
}

export function guessArtist(title: string, uploader: string): { title: string; artist: string } {
  const cleaned = cleanTitle(title);
  const dash = cleaned.split(/\s+-\s+/);
  if (dash.length >= 2 && dash[0].length < 60) {
    return { artist: dash[0].trim(), title: dash.slice(1).join(' - ').trim() };
  }
  return { artist: (typeof uploader === 'string' && uploader.trim()) || 'Unknown artist', title: cleaned };
}
