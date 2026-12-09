import type { Track } from './types';
import { playlistTracks, search } from './api';
import { uid } from './format';
import { mapLimit } from './syncUtils';

export interface ImportSeed {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  directUrl?: string;
}

export interface ParsedImport {
  format: 'youtube-url' | 'spotify-url' | 'm3u' | 'csv' | 'json' | 'text';
  suggestedName?: string;
  youtubeListId?: string;
  spotifyId?: { kind: 'playlist' | 'album'; id: string };
  seeds: ImportSeed[];
}

/**
 * RFC-4180 compliant CSV row splitter handling quoted commas and escaped quotes.
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function parseDurationAny(val: unknown): number {
  if (typeof val === 'number' && isFinite(val) && val > 0) {
    return val > 12000 ? Math.round(val / 1000) : Math.round(val);
  }
  if (typeof val !== 'string') return 0;
  const s = val.trim();
  const colon = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (colon) {
    if (colon[3] !== undefined) {
      return parseInt(colon[1], 10) * 3600 + parseInt(colon[2], 10) * 60 + parseInt(colon[3], 10);
    }
    return parseInt(colon[1], 10) * 60 + parseInt(colon[2], 10);
  }
  const num = Number(s);
  if (isFinite(num) && num > 0) return num > 12000 ? Math.round(num / 1000) : Math.round(num);
  return 0;
}

function splitArtistTitleLine(raw: string): ImportSeed | null {
  let duration = 0;
  let line = raw
    .replace(/^\s*(?:\d+[.)\s-]+|[-•*]\s+)/, '')
    .replace(/\s*[([](\d{1,2}:\d{2}(?::\d{2})?)[)\]]\s*$/, (_, d) => {
      duration = parseDurationAny(d);
      return '';
    })
    .trim();
  if (!line || line.startsWith('#') || /^https?:\/\//i.test(line)) return null;

  const sepMatch = /^(.+?)\s+(?:—|–|-|\|)\s+(.+)$/.exec(line);
  if (sepMatch) {
    return { artist: sepMatch[1].trim(), title: sepMatch[2].trim(), ...(duration ? { duration } : {}) };
  }
  const byMatch = /^["“]?(.+?)["”]?\s+by\s+(.+)$/i.exec(line);
  if (byMatch) {
    return { title: byMatch[1].trim(), artist: byMatch[2].trim(), ...(duration ? { duration } : {}) };
  }
  return { title: line, artist: '', ...(duration ? { duration } : {}) };
}

/**
 * Auto-detects YouTube/YT Music playlist URLs, Spotify playlist/album URLs,
 * M3U/M3U8, CSV (Exportify/Soundiiz/TuneMyMusic), JSON, or plain text tracklists.
 */
export function parsePlaylistInput(rawInput: string): ParsedImport {
  const input = (rawInput || '').trim();
  if (!input) return { format: 'text', seeds: [] };

  // 1. Single-line URL check
  if (!input.includes('\n')) {
    const ytMatch = /[?&]list=([A-Za-z0-9_-]{10,})/.exec(input) || /^(PL[A-Za-z0-9_-]{10,}|OLAK5uy_[A-Za-z0-9_-]+|RDCLAK5uy_[A-Za-z0-9_-]+)$/.exec(input);
    if (ytMatch) {
      return { format: 'youtube-url', youtubeListId: ytMatch[1], seeds: [] };
    }
    const spMatch = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album)\/([A-Za-z0-9]{15,})/i.exec(input)
      || /^spotify:(playlist|album):([A-Za-z0-9]{15,})$/i.exec(input);
    if (spMatch) {
      return {
        format: 'spotify-url',
        spotifyId: { kind: spMatch[1].toLowerCase() as 'playlist' | 'album', id: spMatch[2] },
        seeds: [],
      };
    }
  }

  // 2. JSON playlist / backup array
  if (input.startsWith('{') || input.startsWith('[')) {
    try {
      const parsed = JSON.parse(input);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.tracks)
          ? parsed.tracks
          : Array.isArray(parsed?.items)
            ? parsed.items
            : [];
      const suggestedName = typeof parsed?.name === 'string' ? parsed.name : typeof parsed?.title === 'string' ? parsed.title : undefined;
      const seeds: ImportSeed[] = [];
      for (const item of arr) {
        const t = item?.track || item;
        const title = String(t?.title || t?.name || t?.trackName || '').trim();
        const artistRaw = t?.artist || t?.artistName || (Array.isArray(t?.artists) ? t.artists.map((a: any) => a?.name || a).join(', ') : '');
        const artist = String(artistRaw || '').trim();
        const url = typeof t?.url === 'string' && /^https?:\/\//i.test(t.url) ? t.url : undefined;
        if (title) {
          seeds.push({
            title,
            artist,
            album: typeof t?.album === 'string' ? t.album : t?.album?.name,
            duration: parseDurationAny(t?.duration ?? t?.duration_ms ?? t?.length),
            directUrl: url,
          });
        }
      }
      return { format: 'json', suggestedName, seeds };
    } catch { /* fall through */ }
  }

  // 3. M3U / M3U8
  if (/^#EXTM3U/i.test(input) || /#EXTINF:/i.test(input)) {
    const lines = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const seeds: ImportSeed[] = [];
    let pendingMeta: { title: string; artist: string; duration: number } | null = null;
    let playlistTitle: string | undefined;

    for (const line of lines) {
      if (/^#PLAYLIST:/i.test(line)) {
        playlistTitle = line.slice(10).trim() || undefined;
        continue;
      }
      const inf = /^#EXTINF:\s*(-?\d+)[^,]*,\s*(.+)$/i.exec(line);
      if (inf) {
        const dur = Math.max(0, parseInt(inf[1], 10) || 0);
        const split = splitArtistTitleLine(inf[2]);
        pendingMeta = {
          title: split?.title || inf[2].trim(),
          artist: split?.artist || '',
          duration: dur,
        };
        continue;
      }
      if (line.startsWith('#')) continue;
      const isHttp = /^https?:\/\//i.test(line);
      if (pendingMeta) {
        seeds.push({
          ...pendingMeta,
          directUrl: isHttp ? line : undefined,
        });
        pendingMeta = null;
      } else if (isHttp) {
        const fileName = decodeURIComponent(line.split('/').pop()?.split('?')[0] || 'Stream');
        const clean = fileName.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_-]+/g, ' ').trim();
        seeds.push({ title: clean || 'Audio Stream', artist: 'Direct Stream', directUrl: line });
      }
    }
    if (pendingMeta) seeds.push(pendingMeta);
    return { format: 'm3u', suggestedName: playlistTitle, seeds };
  }

  // 4. CSV (Exportify / TuneMyMusic / Soundiiz)
  const firstLine = input.split(/\r?\n/)[0] || '';
  if (firstLine.includes(',') && /\b(track|title|song|name|artist)\b/i.test(firstLine)) {
    const rows = parseCsvRows(input);
    if (rows.length >= 2) {
      const header = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim());
      const findCol = (preds: RegExp[]) => header.findIndex((h) => preds.some((p) => p.test(h)));
      const titleIdx = findCol([/^track name$/, /^title$/, /^song$/, /^track$/, /track name/, /title/]);
      const artistIdx = findCol([/^artist names?$/, /^artist$/, /artist/]);
      const albumIdx = findCol([/^album name$/, /^album$/, /album/]);
      const durIdx = findCol([/^duration/, /^length/]);

      if (titleIdx >= 0) {
        const seeds: ImportSeed[] = [];
        for (let r = 1; r < rows.length; r++) {
          const cols = rows[r];
          const title = (cols[titleIdx] || '').trim();
          if (!title) continue;
          const artist = artistIdx >= 0 ? (cols[artistIdx] || '').replace(/;/g, ', ').trim() : '';
          const album = albumIdx >= 0 ? (cols[albumIdx] || '').trim() : undefined;
          const duration = durIdx >= 0 ? parseDurationAny(cols[durIdx]) : 0;
          seeds.push({ title, artist, album: album || undefined, duration });
        }
        return { format: 'csv', seeds };
      }
    }
  }

  // 4. CSV (Exportify / TuneMyMusic / Soundiiz / a pasted block) — runs before
  //    the plain-text branch so a header row is never read as "Artist - Song".
  //    Handles quotes, semicolons/tabs, CRLF+BOM, and blank rows.
  if (input.split(/\r?\n/).filter((l) => l.trim()).length >= 2) {
    const rows = parseCsvRows(input).filter((r) => r.some((c) => c.trim()));
    if (rows.length >= 2) {
      const header = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim());
      const findCol = (preds: RegExp[]) => header.findIndex((h) => preds.some((p) => p.test(h)));
      const titleIdx = findCol([/^track name$/, /^title$/, /^song$/, /^track$/, /track name/, /^name$/, /title/]);
      const artistIdx = findCol([/artist/]);
      const albumIdx = findCol([/album/]);
      const durIdx = findCol([/duration/, /length/]);
      if (titleIdx >= 0 && artistIdx >= 0 && titleIdx !== artistIdx) {
        const seeds: ImportSeed[] = [];
        for (let r = 1; r < rows.length; r++) {
          const cols = rows[r];
          const title = (cols[titleIdx] || '').trim();
          if (!title) continue;
          const artist = (cols[artistIdx] || '').replace(/;/g, ', ').trim();
          const album = albumIdx >= 0 ? (cols[albumIdx] || '').trim() : '';
          const duration = durIdx >= 0 ? parseDurationAny(cols[durIdx]) : 0;
          seeds.push({ title, artist, album: album || undefined, ...(duration ? { duration } : {}) });
        }
        if (seeds.length) return { format: 'csv', suggestedName: 'Imported CSV', seeds };
      }
    }
  }

  // 5. Plain text lines ("Artist - Song")
  const seeds = input
    .split(/\r?\n/)
    .map(splitArtistTitleLine)
    .filter((x): x is ImportSeed => Boolean(x && x.title));
  return { format: 'text', seeds };
}

/** Spotify's embed page carries the whole public track list in __NEXT_DATA__.
 *  Kept small and exported so the importer and the taste-sync path agree on it. */
export function parseSpotifyEmbedHtml(html: string): { name?: string; seeds: ImportSeed[] } | null {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  let json: any;
  try { json = JSON.parse(m[1]); } catch { return null; }
  const entity = json?.props?.pageProps?.state?.data?.entity;
  if (!entity) return null;
  const name = typeof entity.name === 'string' ? entity.name : typeof entity.title === 'string' ? entity.title : undefined;
  const list: any[] = Array.isArray(entity.trackList) ? entity.trackList : [];
  const seeds: ImportSeed[] = list
    .map((item: any) => ({
      title: String(item?.title || '').trim(),
      artist: String(item?.subtitle || '').replace(/\u00a0/g, ' ').trim(),
      duration: parseDurationAny(item?.duration),
    }))
    .filter((s: ImportSeed) => Boolean(s.title));
  return { name, seeds };
}

async function fetchSpotifyEmbedSeeds(kind: 'playlist' | 'album', id: string, customProxy = ''): Promise<{ name?: string; seeds: ImportSeed[] }> {
  const embedUrl = `https://open.spotify.com/embed/${kind}/${id}`;
  const urls = [
    customProxy
      ? (customProxy.includes('{url}') ? customProxy.replace('{url}', encodeURIComponent(embedUrl)) : customProxy + encodeURIComponent(embedUrl))
      : '',
    `https://api.allorigins.win/raw?url=${encodeURIComponent(embedUrl)}`,
    `https://corsproxy.io/?${encodeURIComponent(embedUrl)}`,
  ].filter(Boolean);

  // 1. The embed page through the browser's own cache (no proxy needed).
  try {
    await Promise.race([fetch(embedUrl, { mode: "no-cors", cache: "force-cache" }).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    for (const mode of ['cors', 'same-origin'] as RequestMode[]) {
      const res = await fetch(embedUrl, { mode, cache: 'force-cache' } as RequestInit);
      if (!res.ok) break;
      const html = await res.text();
      if (!html.includes('__NEXT_DATA__')) continue;
      const parsed = parseSpotifyEmbedHtml(html);
      if (parsed?.seeds.length) return parsed;
    }
  } catch { /* fall through to the mirrors */ }

  // 2. Public CORS mirrors, raced with a hard deadline.
  for (const u of urls) {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), 6500);
    try {
      const res = await fetch(u, { signal: c.signal });
      if (!res.ok) continue;
      const html = await res.text();
      const parsed = parseSpotifyEmbedHtml(html);
      if (parsed?.seeds.length) return parsed;
    } catch {
      /* try next mirror */
    } finally {
      clearTimeout(timer);
    }
  }
  // Name the playlist via oEmbed (CORS-open) so the message proves the link
  // was understood even when the track list is not readable.
  let title = '';
  try {
    const o = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(embedUrl.replace('/embed/', '/'))}`);
    if (o.ok) title = String((await o.json())?.title || '');
  } catch { /* optional */ }
  throw new Error(
    `${title ? `“${title}” — ` : ''}Spotify no longer exposes a playlist's track list to web apps (public CORS mirrors answer 403/429; song.link's public API is retired). `
    + 'Use Exportify → CSV (one click) and Import → CSV, or set your own proxy in Settings → Custom proxy, or paste “Artist - Song” lines.',
  );
}

export async function executePlaylistImport(
  rawInput: string,
  opts: {
    customProxy?: string;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, currentLabel: string) => void;
  } = {},
): Promise<{ name: string; tracks: Track[]; unmatched: number }> {
  const parsed = parsePlaylistInput(rawInput);

  if (parsed.format === 'youtube-url' && parsed.youtubeListId) {
    opts.onProgress?.(0, 1, 'Fetching YouTube playlist…');
    const remote = await playlistTracks(parsed.youtubeListId);
    opts.onProgress?.(remote.tracks.length, remote.tracks.length, remote.title || 'Done');
    return {
      name: remote.title || 'Imported Playlist',
      tracks: remote.tracks,
      unmatched: 0,
    };
  }

  let seeds = parsed.seeds;
  let suggestedName = parsed.suggestedName;

  if (parsed.format === 'spotify-url' && parsed.spotifyId) {
    opts.onProgress?.(0, 1, 'Reading Spotify playlist tracklist…');
    const sp = await fetchSpotifyEmbedSeeds(parsed.spotifyId.kind, parsed.spotifyId.id, opts.customProxy);
    seeds = sp.seeds;
    suggestedName = sp.name || suggestedName;
  }

  // Cap single import at 200 tracks to keep browser snappy and respectful of public APIs
  const capped = seeds.slice(0, 200);
  if (!capped.length) {
    throw new Error('No recognizable tracks found. Paste a YouTube/Spotify playlist URL, M3U8, CSV, or “Artist - Song” lines.');
  }

  let done = 0;
  let unmatched = 0;
  const resolved = await mapLimit(capped, 4, async (seed) => {
    if (opts.signal?.aborted) throw new Error('Import cancelled');
    if (seed.directUrl && /\.(mp3|flac|m4a|ogg|opus|wav)(\?|$)/i.test(seed.directUrl)) {
      done += 1;
      opts.onProgress?.(done, capped.length, `${seed.artist ? seed.artist + ' — ' : ''}${seed.title}`);
      const directTrack: Track = {
        id: uid('stream:'),
        title: seed.title,
        artist: seed.artist || 'Stream',
        album: seed.album,
        duration: seed.duration || 0,
        source: 'youtube',
        url: seed.directUrl,
      };
      return directTrack;
    }
    const q = `${seed.artist} ${seed.title}`.trim();
    try {
      const hits = await search(q, 'songs');
      const best = hits.find((h) => h.track)?.track || null;
      done += 1;
      opts.onProgress?.(done, capped.length, `${seed.artist ? seed.artist + ' — ' : ''}${seed.title}`);
      if (!best) unmatched += 1;
      return best;
    } catch {
      done += 1;
      unmatched += 1;
      opts.onProgress?.(done, capped.length, seed.title);
      return null;
    }
  });

  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const t of resolved) {
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    tracks.push(t);
  }

  if (!tracks.length) {
    throw new Error('Could not match any tracks from the pasted list.');
  }
  // A partial match must be visible: the caller shows "N of M matched", so a
  // playlist that only half-resolves no longer looks like a complete import.
  if (unmatched > 0) {
    opts.onProgress?.(capped.length, capped.length, `${tracks.length} of ${capped.length} matched · ${unmatched} not found`);
  }

  return {
    name: suggestedName || 'Imported Mix',
    tracks,
    unmatched,
  };
}
