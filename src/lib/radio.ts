/**
 * Live internet radio (inspired by Revera's Radio integration): the free
 * Radio Browser directory, HTTPS streams only (mixed-content-safe on the
 * static host), favourites kept on-device.
 */
import type { Track } from './types';
import { loadJSON, saveJSON } from './storage';

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  codec: string;
  bitrate: number;
  country: string;
  tags: string[];
  favicon: string;
}

const API_BASE = 'https://de1.api.radio-browser.info';

export const RADIO_TAGS = ['lofi', 'jazz', 'classical', 'rock', 'electronic', 'ambient', 'pop', 'metal', 'hip hop', 'chillout'] as const;

function mimeFor(codec: string): string {
  const c = (codec || '').toLowerCase();
  if (c === 'aac' || c === 'mp4') return 'audio/aac';
  if (c === 'ogg' || c === 'opus' || c === 'vorbis') return 'audio/ogg';
  if (c === 'flac') return 'audio/flac';
  return 'audio/mpeg';
}

/** Radio-browser search → HTTPS-only station list. Never throws — returns []. */
export async function fetchStations(
  opts: { tag?: string; search?: string; limit?: number } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<RadioStation[]> {
  const limit = Math.min(opts.limit || 40, 100);
  const params = new URLSearchParams({
    limit: String(limit),
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
  });
  if (opts.tag) params.set('tag', opts.tag);
  if (opts.search) params.set('name', opts.search);
  try {
    const res = await fetchImpl(`${API_BASE}/json/stations/search?${params.toString()}`, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows
      .map((r: any): RadioStation | null => {
        const url = String(r?.url_resolved || r?.url || '');
        // HTTPS only: an http:// station cannot play on the https site and
        // would be a mixed-content error, not a stream.
        if (!url.startsWith('https://')) return null;
        const name = String(r?.name || '').trim();
        if (!name) return null;
        return {
          id: String(r?.stationuuid || url),
          name,
          url,
          codec: String(r?.codec || '').trim(),
          bitrate: Number(r?.bitrate) || 0,
          country: String(r?.country || r?.countrycode || '').trim(),
          tags: String(r?.tags || '').split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 4),
          favicon: String(r?.favicon || '').startsWith('https://') ? String(r.favicon) : '',
        };
      })
      .filter((s: RadioStation | null): s is RadioStation => s !== null);
  } catch {
    return [];
  }
}

/** A station plays through the ordinary direct-audio deck. */
export function stationToTrack(s: RadioStation): Track {
  return {
    id: `radio:${s.id}`,
    title: s.name,
    artist: s.tags.slice(0, 2).join(' · ') || 'Live radio',
    duration: 0,
    thumbnail: s.favicon || '',
    source: 'radio',
    url: s.url,
    mime: mimeFor(s.codec),
    sourceLabel: `Live · ${s.codec || 'stream'}${s.bitrate ? ` ${s.bitrate}kbps` : ''}`,
    addedAt: Date.now(),
  };
}

export function radioFavs(): string[] {
  return loadJSON<string[]>('radioFavs', []);
}

/** Returns the updated favourites list after the toggle. */
export function toggleRadioFav(id: string): string[] {
  const cur = radioFavs();
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  saveJSON('radioFavs', next);
  return next;
}
