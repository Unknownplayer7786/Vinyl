import type { Track } from './types';
import { cleanTitle } from './format';

/* ------------------------------------------------------------------ */
/* Chart helpers                                                       */
/*                                                                     */
/* Piped's /trending returns general YouTube videos (vlogs, news),      */
/* which is useless for a music player. YouTube Music's `music_songs`   */
/* search *is* a live popularity chart, so the trending feed is built   */
/* from region-aware chart queries and merged.                          */
/* ------------------------------------------------------------------ */
export const CHART_QUERIES: Record<string, string[]> = {
  IN: ['trending songs india', 'top bollywood songs', 'punjabi hits new'],
  PK: ['trending songs pakistan', 'coke studio pakistan', 'punjabi hits new'],
  BD: ['trending bangla songs', 'bangla new songs', 'top bollywood songs'],
  LK: ['trending sinhala songs', 'tamil hits new', 'top bollywood songs'],
  NP: ['trending nepali songs', 'nepali new songs', 'top bollywood songs'],
  US: ['top hits usa', 'trending songs', 'hip hop hits new'],
  GB: ['uk top 40 songs', 'trending songs uk', 'indie hits new'],
  CA: ['canadian top hits', 'trending songs', 'pop hits new'],
  AU: ['australia top hits', 'trending songs', 'pop hits new'],
  DE: ['top hits deutschland', 'deutsche charts songs', 'trending songs'],
  FR: ['top hits france', 'chansons françaises nouveautés', 'trending songs'],
  ES: ['top hits españa', 'música nueva latina', 'trending songs'],
  MX: ['top hits méxico', 'música mexicana nueva', 'regional mexicano hits'],
  BR: ['top hits brasil', 'músicas novas brasileiras', 'funk brasileiro hits'],
  JP: ['j-pop hits new', '日本の人気曲', 'anime songs hits'],
  KR: ['k-pop hits new', 'korean charts songs', 'kpop comeback'],
  ID: ['lagu indonesia hits', 'lagu viral terbaru', 'trending songs'],
  PH: ['opm hits new', 'philippines top songs', 'trending songs'],
  NG: ['afrobeats hits new', 'nigeria top songs', 'amapiano hits'],
  ZA: ['amapiano hits new', 'south africa top songs', 'afrobeats hits'],
  AE: ['arabic hits new', 'khaleeji songs', 'top bollywood songs'],
  SA: ['arabic hits new', 'khaleeji songs', 'trending songs'],
  EG: ['arabic hits new', 'mahraganat songs', 'trending songs'],
  TR: ['türkçe hit şarkılar', 'turkish pop new', 'trending songs'],
  NL: ['top hits nederland', 'trending songs', 'dance hits new'],
  SE: ['swedish hits new', 'trending songs', 'pop hits new'],
  PL: ['polskie hity nowe', 'trending songs', 'pop hits new'],
  IT: ['canzoni italiane nuove', 'top hits italia', 'trending songs'],
  AR: ['top hits argentina', 'trap argentino nuevo', 'música nueva latina'],
  CO: ['top hits colombia', 'reggaeton nuevo', 'música nueva latina'],
  CL: ['top hits chile', 'reggaeton nuevo', 'música nueva latina'],
  PE: ['top hits perú', 'música nueva latina', 'reggaeton nuevo'],
  SG: ['mandopop hits new', 'trending songs', 'pop hits new'],
  MY: ['lagu malaysia hits', 'trending songs', 'mandopop hits new'],
  TH: ['เพลงฮิตใหม่', 'thai pop hits', 'trending songs'],
  VN: ['nhạc việt hits mới', 'v-pop hits new', 'trending songs'],
};

export const GENERIC_CHARTS = ['top hits', 'trending songs', 'new music this week'];
export const NOT_A_SONG = /\b(reaction|reacts|review|tutorial|lesson|how to play|explained|interview|podcast|vlog|news|trailer|full movie|full episode|gameplay|walkthrough|karaoke|backing track|teaser|behind the scenes|making of|audition|speech|sermon|bhajan loop|1 hour|10 hours|extended version|shorts|live stream|livestream|live now|jukebox|non-stop|nonstop|compilation|continuous mix|ringtone|whatsapp status|status video|dialogue|movie scene|movie clip|serial|episode|headlines|prank|challenge|funny moments|comedy|asmr|study music|workout mix)\b/i;

export const NOT_AN_ARTIST = /\b(news|podcast|serial|shorts|clips|movies)\b/i;

export function isChartSong(t: Track): boolean {
  if (!t.videoId) return false;
  if (t.duration > 0 && (t.duration < 55 || t.duration > 720)) return false;
  if (NOT_A_SONG.test(t.title)) return false;
  if (NOT_AN_ARTIST.test(t.artist || '')) return false;
  return true;
}

/** Catalog songs (JioSaavn) carry no videoId — they stream from the catalog
 * CDN instead — so the chart gate for that tier is a *known* song-like
 * duration plus the same title/artist junk filters. Saavn rows always carry
 * durations; a 0-duration row is a metadata stub, not a chart entry. */
export function isCatalogSong(t: Track): boolean {
  if (!t.title) return false;
  if (!(t.duration >= 45 && t.duration <= 900)) return false;
  if (NOT_A_SONG.test(t.title)) return false;
  if (NOT_AN_ARTIST.test(t.artist || '')) return false;
  return true;
}

/**
 * Identity of a *song* rather than of an upload: the same track posted by a
 * label, a topic channel and a lyrics channel should occupy one chart slot.
 */
export function songKey(t: Track): string {
  const title = cleanTitle(t.title)
    .toLowerCase()
    .replace(/[\(\[](official|audio|video|lyrics?|music|hd|hq|4k|visualizer|explicit|clean|remaster(ed)?)[^\)\]]*[\)\]]/g, '')
    .replace(/\b(official\s+(audio|video|music\s+video|lyric\s+video)|lyric\s+video)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 32);
  const artist = t.artist.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18);
  return `${title}|${artist}`;
}

/** Round-robin merge so no single query dominates the chart. */
export function interleaveTracks(lists: Track[][]): Track[] {
  const out: Track[] = [];
  const seenId = new Set<string>();
  const seenSong = new Set<string>();
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      const t = list[i];
      if (!t || seenId.has(t.id)) continue;
      const key = songKey(t);
      if (seenSong.has(key)) continue;
      seenId.add(t.id); seenSong.add(key);
      out.push(t);
    }
  }
  return out;
}

/** Region-aware chart queries, falling back to a global set. */
export function chartQueriesFor(country: string): string[] {
  return CHART_QUERIES[(country || 'IN').toUpperCase()] || GENERIC_CHARTS;
}
