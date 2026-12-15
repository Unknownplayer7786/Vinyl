import type { HistoryEntry, PlayStat, Track } from './types';
import { loadJSON, saveJSON } from './storage';

/**
 * Smart playlists — the Navidrome/Octave/Echofy research item: playlists that
 * re-evaluate rules over local listening data every time they are opened, so
 * they stay fresh without the user ever touching them.
 *
 * Semantics: AND across rules. Text fields use contains/notContains; numeric
 * fields use gte/lte. `lastPlayed` numbers are DAYS (recency), not epochs:
 * "played within 7 days" = gte 7 on a days-remaining scale → implemented as
 * `withinDays`.
 */
export type SmartField =
  | 'liked' | 'plays' | 'skips' | 'withinDays' | 'lastPlayed'
  | 'artist' | 'album' | 'title' | 'durationMin';

export type SmartOp = 'contains' | 'notContains' | 'gte' | 'lte';

export interface SmartRule {
  field: SmartField;
  op: SmartOp;
  value: string;
}

export interface SmartPlaylist {
  id: string;
  name: string;
  rules: SmartRule[];
  /** 0 = no cap. */
  limit: number;
  sort: 'plays' | 'recent' | 'title' | 'added';
  createdAt: number;
}

export const SMART_FIELD_LABEL: Record<SmartField, string> = {
  liked: 'Liked',
  plays: 'Play count',
  skips: 'Skip count',
  withinDays: 'Played within (days)',
  lastPlayed: 'Last played (days ago)',
  artist: 'Artist',
  album: 'Album',
  title: 'Title',
  durationMin: 'Duration (minutes)',
};

export const TEXT_FIELDS: SmartField[] = ['artist', 'album', 'title'];
export const TEXT_OPS: SmartOp[] = ['contains', 'notContains'];
export const NUM_OPS: SmartOp[] = ['gte', 'lte'];

const KEY = 'smartPlaylists';

export function loadSmartPlaylists(): SmartPlaylist[] {
  const list = loadJSON<SmartPlaylist[]>(KEY, []);
  return Array.isArray(list) ? list.filter((s) => s && typeof s.name === 'string' && Array.isArray(s.rules)) : [];
}

export function saveSmartPlaylists(list: SmartPlaylist[]): void {
  saveJSON(KEY, list);
}

export interface SmartContext {
  tracks: Record<string, Track>;
  stats: Record<string, PlayStat>;
  liked: string[];
  history: HistoryEntry[];
  now?: number;
}

function numericValue(rule: SmartRule, t: Track, ctx: SmartContext): number {
  const stat = ctx.stats[t.id];
  switch (rule.field) {
    case 'liked': return ctx.liked.includes(t.id) ? 1 : 0;
    case 'plays': return stat?.count || 0;
    case 'skips': return stat?.skips || 0;
    case 'durationMin': return (t.duration || 0) / 60;
    case 'lastPlayed': {
      if (!stat?.lastPlayed) return Number.MAX_SAFE_INTEGER; // never played = furthest ago
      return ((ctx.now ?? Date.now()) - stat.lastPlayed) / 86400000;
    }
    case 'withinDays': {
      if (!stat?.lastPlayed) return -1;
      return ((ctx.now ?? Date.now()) - stat.lastPlayed) / 86400000;
    }
    default: return 0;
  }
}

function ruleMatches(rule: SmartRule, t: Track, ctx: SmartContext): boolean {
  const raw = (rule.value || '').trim();
  if (!raw) return true; // an empty value is an unfinished rule — ignore it
  if (TEXT_FIELDS.includes(rule.field)) {
    const hay = rule.field === 'artist' ? t.artist : rule.field === 'album' ? t.album : t.title;
    const hit = (hay || '').toLowerCase().includes(raw.toLowerCase());
    return rule.op === 'notContains' ? !hit : hit;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) return false;
  const actual = numericValue(rule, t, ctx);
  if (rule.field === 'withinDays') return actual >= 0 && actual <= num; // played within N days
  return rule.op === 'gte' ? actual >= num : actual <= num;
}

/** Evaluate a smart playlist against the current library snapshot. */
export function evaluateSmart(sp: SmartPlaylist, ctx: SmartContext): Track[] {
  const out: Track[] = [];
  for (const t of Object.values(ctx.tracks)) {
    if (!t || !t.title) continue;
    if (sp.rules.every((r) => ruleMatches(r, t, ctx))) out.push(t);
  }
  const stat = (id: string) => ctx.stats[id];
  if (sp.sort === 'plays') out.sort((a, b) => (stat(b.id)?.count || 0) - (stat(a.id)?.count || 0));
  else if (sp.sort === 'recent') out.sort((a, b) => (stat(b.id)?.lastPlayed || 0) - (stat(a.id)?.lastPlayed || 0));
  else if (sp.sort === 'added') out.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  else out.sort((a, b) => a.title.localeCompare(b.title));
  return sp.limit > 0 ? out.slice(0, sp.limit) : out;
}

/** One-line summary shown on the card: "plays ≥ 5 · artist contains X". */
export function summarizeRule(r: SmartRule): string {
  const label = SMART_FIELD_LABEL[r.field];
  if (r.field === 'withinDays') return `${label} ${r.value}`;
  const op = r.op === 'gte' ? '≥' : r.op === 'lte' ? '≤' : r.op === 'contains' ? 'contains' : 'excludes';
  return `${label} ${op} ${r.value}`;
}

export function newSmartPlaylist(): SmartPlaylist {
  return {
    id: `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: 'New smart playlist',
    rules: [{ field: 'liked', op: 'gte', value: '1' }],
    limit: 50,
    sort: 'plays',
    createdAt: Date.now(),
  };
}
