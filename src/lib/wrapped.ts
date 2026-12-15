import type { HistoryEntry, Track } from './types';

/**
 * Year-in-review computed from local play history only — ported from
 * LastWave's WrappedRepository (the part of it that reads device rows;
 * LastWave's remote scrobble paging and network genre lookup are not needed
 * because Vinyl's history is already the single local source of truth).
 */

export interface WrappedRanked {
  key: string;
  label: string;
  sub?: string;
  count: number;
  seconds: number;
  trackId?: string;
}

export interface WrappedYear {
  year: number;
  /** Display label for the period: "2026" or "March 2026". */
  periodLabel: string;
  plays: number;
  totalSeconds: number;
  totalMinutes: number;
  equivalentDays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  activeDays: number;
  /** Longest run of consecutive active days inside the year. */
  streakDays: number;
  peakDay: { at: number; seconds: number } | null;
  /** Share of plays started between 00:00 and 05:59. */
  nightPct: number;
  /** Most common start hour (0–23), null when there is no data. */
  topHour: number | null;
  topTracks: WrappedRanked[];
  topArtists: WrappedRanked[];
  topAlbums: WrappedRanked[];
  isEmpty: boolean;
}

const rank = (entries: Map<string, { label: string; sub?: string; trackId?: string; count: number; seconds: number }>, limit: number): WrappedRanked[] =>
  [...entries.entries()]
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => b.seconds - a.seconds || b.count - a.count)
    .slice(0, limit);

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Year view, or a single month when `month` (0-11) is given — the monthly
 * Recap from the competitor research (Apple's monthly Replay), same engine.
 */
export function buildWrapped(history: HistoryEntry[], tracks: Record<string, Track>, year: number, month?: number): WrappedYear {
  const from = month == null ? new Date(year, 0, 1).getTime() : new Date(year, month, 1).getTime();
  const to = month == null ? new Date(year + 1, 0, 1).getTime() : new Date(year, month + 1, 1).getTime();
  const periodLabel = month == null ? String(year) : `${MONTHS_LONG[month]} ${year}`;
  const rows = history.filter((h) => h && h.at >= from && h.at < to && h.seconds > 0);

  const empty: WrappedYear = {
    year, periodLabel, plays: 0, totalSeconds: 0, totalMinutes: 0, equivalentDays: 0,
    uniqueTracks: 0, uniqueArtists: 0, activeDays: 0, streakDays: 0,
    peakDay: null, nightPct: 0, topHour: null,
    topTracks: [], topArtists: [], topAlbums: [], isEmpty: true,
  };
  if (!rows.length) return empty;

  let totalSeconds = 0;
  let nightPlays = 0;
  const hourCounts = new Array<number>(24).fill(0);
  const daySeconds = new Map<string, { at: number; seconds: number }>();
  const trackAgg = new Map<string, { count: number; seconds: number }>();
  const artistAgg = new Map<string, { label: string; count: number; seconds: number }>();
  const albumAgg = new Map<string, { label: string; sub?: string; count: number; seconds: number }>();
  const uniqueTracks = new Set<string>();
  const uniqueArtists = new Set<string>();

  for (const h of rows) {
    totalSeconds += h.seconds;
    const d = new Date(h.at);
    const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const day = daySeconds.get(dayKey) || { at: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), seconds: 0 };
    day.seconds += h.seconds;
    daySeconds.set(dayKey, day);

    const hour = d.getHours();
    hourCounts[hour] += 1;
    if (hour < 6) nightPlays += 1;

    uniqueTracks.add(h.trackId);
    const t = tracks[h.trackId];
    const tt = trackAgg.get(h.trackId) || { count: 0, seconds: 0 };
    tt.count += 1; tt.seconds += h.seconds;
    trackAgg.set(h.trackId, tt);

    if (t) {
      if (t.artist) {
        uniqueArtists.add(t.artist);
        const a = artistAgg.get(t.artist) || { label: t.artist, count: 0, seconds: 0 };
        a.count += 1; a.seconds += h.seconds;
        artistAgg.set(t.artist, a);
      }
      if (t.album) {
        const key = `${t.artist} — ${t.album}`;
        const al = albumAgg.get(key) || { label: t.album, sub: t.artist, count: 0, seconds: 0 };
        al.count += 1; al.seconds += h.seconds;
        albumAgg.set(key, al);
      }
    }
  }

  // Longest consecutive-day streak over the active day set.
  const dayKeys = [...daySeconds.keys()].sort((a, b) => (daySeconds.get(a)!.at) - (daySeconds.get(b)!.at));
  let streakDays = 0;
  let run = 0;
  let prev: number | null = null;
  const DAY = 86_400_000;
  for (const k of dayKeys) {
    const at = daySeconds.get(k)!.at;
    run = prev !== null && at - prev <= DAY + 3_600_000 ? run + 1 : 1; // DST-tolerant
    streakDays = Math.max(streakDays, run);
    prev = at;
  }

  let peak: { at: number; seconds: number } | null = null;
  for (const d of daySeconds.values()) if (!peak || d.seconds > peak.seconds) peak = d;

  let topHour: number | null = null;
  for (let h = 0; h < 24; h++) if (topHour === null || hourCounts[h] > hourCounts[topHour]) topHour = hourCounts[h] > 0 ? h : topHour;

  const topTracks: WrappedRanked[] = [...trackAgg.entries()]
    .map(([trackId, v]) => ({
      trackId,
      key: trackId,
      label: tracks[trackId]?.title || trackId,
      sub: tracks[trackId]?.artist,
      count: v.count,
      seconds: v.seconds,
    }))
    .sort((a, b) => b.seconds - a.seconds || b.count - a.count)
    .slice(0, 10);

  return {
    year, periodLabel,
    plays: rows.length,
    totalSeconds,
    totalMinutes: Math.max(1, Math.round(totalSeconds / 60)),
    equivalentDays: Math.round((totalSeconds / 86_400) * 10) / 10,
    uniqueTracks: uniqueTracks.size,
    uniqueArtists: uniqueArtists.size,
    activeDays: daySeconds.size,
    streakDays,
    peakDay: peak,
    nightPct: Math.round((nightPlays / rows.length) * 100),
    topHour,
    topTracks,
    topArtists: rank(artistAgg, 10),
    topAlbums: rank(albumAgg, 10),
    isEmpty: false,
  };
}
