import { useEffect, useSyncExternalStore } from 'react';
import type { Track } from './types';
import { library, type LibraryState } from '../state/library';
import { player } from '../player/controller';
import { toast } from '../state/toast';
import { search, trending, relatedTracks, musicCharts } from './api';
import { loadJSON, saveJSON } from './storage';
import { uid, clamp } from './format';
import {
  buildTasteProfile, rankTracks, tasteMatch, trackGenres, GENRE_BY_ID, SLOT_LABEL,
  type TasteProfile, type ScoreOpts, type DaySlot,
} from './taste';
import { mapLimit } from './syncUtils';

export type SuggestionKind = 'daily' | 'genre' | 'discover' | 'slot' | 'rediscover' | 'starter' | 'fresh';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  title: string;
  description: string;
  trackIds: string[];
  match: number;
  hue: number;
  cover: string;
  createdAt: number;
  remote: boolean;
  seedArtist?: string;
  seedGenre?: string;
  seedSlot?: DaySlot;
}

export interface SuggestionState {
  suggestions: Suggestion[];
  loading: boolean;
  enriching: boolean;
  generatedAt: number;
  disabled: boolean;
}

let state: SuggestionState = { suggestions: [], loading: false, enriching: false, generatedAt: 0, disabled: false };
const listeners = new Set<() => void>();
let ensuring: Promise<void> | null = null;

function set(patch: Partial<SuggestionState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}
export function subscribeSuggestions(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }
export function getSuggestionState(): SuggestionState { return state; }

export function coverFor(hue: number, label: string): string {
  const initials = label.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${hue},72%,52%)"/><stop offset="100%" stop-color="hsl(${(hue + 55) % 360},70%,30%)"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="140" r="86" fill="rgba(0,0,0,.32)"/><circle cx="150" cy="140" r="62" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="2"/><circle cx="150" cy="140" r="40" fill="none" stroke="rgba(255,255,255,.18)" stroke-width="2"/><circle cx="150" cy="140" r="14" fill="rgba(255,255,255,.85)"/><text x="150" y="268" font-family="sans-serif" font-size="34" font-weight="700" fill="rgba(255,255,255,.92)" text-anchor="middle">${initials}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function hueForTracks(tracks: Track[], fallback = 265): number {
  for (const t of tracks) {
    const g = trackGenres(t)[0];
    if (g) return GENRE_BY_ID.get(g.id)?.hue ?? fallback;
  }
  return fallback;
}

function scoreOpts(lib: LibraryState, extra: Partial<ScoreOpts> = {}): ScoreOpts {
  return {
    recentIds: new Set(lib.history.slice(0, 60).map((h) => h.trackId)),
    discovery: lib.settings.discoveryIntensity,
    hideExplicit: lib.settings.hideExplicit,
    knownArtists: new Set(Object.values(lib.tracks).map((t) => t.artist.toLowerCase())),
    ...extra,
  };
}

function makeSuggestion(id: string, kind: SuggestionKind, title: string, description: string, tracks: Track[], profile: TasteProfile, lib: LibraryState, hue?: number, seeds: Partial<Suggestion> = {}): Suggestion | null {
  const clean = tracks.filter((t) => !(lib.settings.hideExplicit && t.explicit));
  if (clean.length < 3) return null;
  const ranked = rankTracks(clean, profile, scoreOpts(lib)).slice(0, 24);
  const h = hue ?? hueForTracks(ranked);
  return {
    id, kind, title, description,
    trackIds: ranked.map((t) => t.id),
    match: tasteMatch(ranked, profile),
    hue: h, cover: coverFor(h, title),
    createdAt: Date.now(), remote: false,
    ...seeds,
  };
}

const SLOT_ENERGY: Record<DaySlot, number> = { morning: 0.55, afternoon: 0.65, evening: 0.45, night: 0.25 };
const SLOT_QUERY: Record<DaySlot, string> = {
  morning: 'morning acoustic chill music',
  afternoon: 'afternoon upbeat music',
  evening: 'evening wind down music',
  night: 'late night ambient chill music',
};

export function buildLocalSuggestions(profile: TasteProfile, lib: LibraryState): Suggestion[] {
  const out: Suggestion[] = [];
  const pool = Object.values(lib.tracks).filter((t) => !(lib.settings.hideExplicit && t.explicit));
  const recent = new Set(lib.history.slice(0, 60).map((h) => h.trackId));

  // Time-of-day mix
  const slot = profile.currentSlot;
  const target = SLOT_ENERGY[slot];
  const slotGenres = profile.genres
    .map((g) => ({ g, def: GENRE_BY_ID.get(g.key) }))
    .filter((x) => x.def && Math.abs(x.def.energy - target) < 0.4)
    .slice(0, 2)
    .map((x) => x.g.key);
  const slotTracks = pool.filter((t) => trackGenres(t).some((g) => slotGenres.includes(g.id)));
  const slotMix = makeSuggestion(`slot:${slot}`, 'slot',
    `${SLOT_LABEL[slot]} ${target > 0.6 ? 'energy' : 'wind-down'}`,
    `Matched to your ${SLOT_LABEL[slot].toLowerCase()} listening and preferred energy.`,
    slotTracks.length >= 4 ? slotTracks : pool, profile, lib, undefined, { seedSlot: slot });
  if (slotMix) out.push(slotMix);

  // Daily mixes per top artist
  for (const a of profile.artists.slice(0, 3)) {
    const byArtist = pool.filter((t) => t.artist.toLowerCase() === a.key);
    const s = makeSuggestion(`daily:${a.key}`, 'daily', `${a.label} · Daily Mix`,
      `Your ${a.label} rotation, blended with nearby sounds.`,
      byArtist, profile, lib, undefined, { seedArtist: a.label });
    if (s) out.push(s);
  }

  // Genre currents
  for (const g of profile.genres.slice(0, 2)) {
    const def = GENRE_BY_ID.get(g.key);
    const genreTracks = pool.filter((t) => trackGenres(t).some((x) => x.id === g.key));
    const s = makeSuggestion(`genre:${g.key}`, 'genre', `${g.label} currents`,
      `A flowing mix of ${g.label.toLowerCase()} picked for your taste.`,
      genreTracks, profile, lib, def?.hue, { seedGenre: g.key });
    if (s) out.push(s);
  }

  // Back in rotation (favorites not heard recently)
  const favIds = Array.from(new Set([...lib.liked, ...profile.tracks.map((t) => t.key)]));
  const favs = favIds.map((id) => lib.tracks[id]).filter((t): t is Track => !!t && !recent.has(t.id));
  const redis = makeSuggestion('rediscover', 'rediscover', 'Back in rotation',
    'Favorites you haven’t heard in a while — resurfaced for you.',
    favs as Track[], profile, lib, 300);
  if (redis) out.push(redis);

  // Discover placeholder (remote enrichment fills it with new artists)
  const discover = makeSuggestion('discover', 'discover', 'Discover Weekly',
    'New artists and deep cuts aligned with your taste DNA.',
    pool.slice(0, 12), profile, lib, 190);
  if (discover) out.push(discover);

  // Warm-up / fresh picks when there is little history
  if (profile.confidence < 0.25 || out.length < 3) {
    const starter = makeSuggestion('starter', 'starter', 'Starter groove',
      'A gentle intro while Vinyl learns your taste. Play, like and skip to teach it.',
      pool, profile, lib, 25);
    if (starter) out.push(starter);
    const fresh = makeSuggestion('fresh', 'fresh', 'Fresh finds',
      'Trending and new releases to explore.',
      pool.slice(0, 12), profile, lib, 140);
    if (fresh) out.push(fresh);
  }

  // Guarantee at least three cards
  while (out.length < 3) {
    const s = makeSuggestion(`starter:${out.length}`, 'starter', `Mix ${out.length + 1}`,
      'A starting point — your taste profile will sharpen as you listen.',
      pool, profile, lib, 200 + out.length * 40);
    if (!s) break;
    out.push(s);
  }
  return out.slice(0, 8);
}

async function candidatesFor(s: Suggestion, profile: TasteProfile, _lib: LibraryState): Promise<Track[]> {
  const queries: string[] = [];
  const topArtist = profile.artists[0]?.label;
  const topGenre = profile.genres[0] ? GENRE_BY_ID.get(profile.genres[0].key)?.query : undefined;
  switch (s.kind) {
    case 'daily': if (s.seedArtist) queries.push(`${s.seedArtist} mix`, `${s.seedArtist} greatest hits`); break;
    case 'genre': if (s.seedGenre) queries.push(GENRE_BY_ID.get(s.seedGenre)?.query || s.seedGenre); break;
    case 'slot': queries.push(SLOT_QUERY[s.seedSlot || profile.currentSlot]); break;
    case 'rediscover': if (topArtist) queries.push(`${topArtist} deep cuts`); break;
    case 'discover': if (topArtist) queries.push(`${topArtist} similar artists`); if (topGenre) queries.push(`${topGenre} new music`); break;
    case 'fresh': queries.push(topGenre || 'new music this week'); break;
    case 'starter': queries.push(topGenre || 'chill music'); break;
  }
  const results = await Promise.allSettled([
    ...queries.slice(0, 2).map((q) => search(q, 'songs')),
    ...(s.kind === 'fresh' || s.kind === 'starter' ? [trending()] : []),
  ]);
  const tracks: Track[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) if (item.track) tracks.push(item.track);
  }
  return tracks;
}

async function enrichRemote(suggestions: Suggestion[], profile: TasteProfile, lib: LibraryState) {
  set({ enriching: true });
  await mapLimit(suggestions, 2, async (s) => {
    try {
      const remote = await candidatesFor(s, profile, lib);
      if (!remote.length) return;
      const existing = library.getTracks(s.trackIds);
      const merged = [...existing, ...remote];
      const dedupe = Array.from(new Map(merged.map((t) => [t.id, t])).values());
      const noveltyBias = s.kind === 'discover' || s.kind === 'fresh' ? 1.7 : 1;
      const ranked = rankTracks(dedupe, profile, scoreOpts(library.getSnapshot(), { noveltyBias })).slice(0, 24);
      if (ranked.length < 3) return;
      library.addTracks(ranked);
      const updated: Suggestion = {
        ...s, trackIds: ranked.map((t) => t.id), remote: true,
        match: tasteMatch(ranked, profile),
      };
      set({ suggestions: state.suggestions.map((x) => x.id === s.id ? updated : x) });
    } catch { /* keep local */ }
  });
  set({ enriching: false });
  persistSuggestions();
}

function persistSuggestions() {
  saveJSON('suggestions', { date: new Date().toDateString(), generatedAt: state.generatedAt, items: state.suggestions });
}

export async function ensureSuggestions(force = false): Promise<void> {
  if (ensuring) return ensuring;
  const lib = library.getSnapshot();
  if (!lib.settings.personalization) {
    set({ disabled: true, suggestions: [], loading: false, enriching: false });
    return;
  }
  set({ disabled: false });
  const today = new Date().toDateString();
  const cached = loadJSON<{ date: string; generatedAt: number; items: Suggestion[] }>('suggestions', { date: '', generatedAt: 0, items: [] });
  if (!force && cached.date === today && cached.items?.length) {
    const items = cached.items
      .map((s) => ({ ...s, trackIds: s.trackIds.filter((id) => lib.tracks[id]) }))
      .filter((s) => s.trackIds.length >= 3);
    if (items.length) {
      set({ suggestions: items, generatedAt: cached.generatedAt || Date.now(), loading: false });
      return;
    }
  }

  ensuring = (async () => {
    set({ loading: true });
    // Cold start: a brand-new library has too few tracks to build mixes from.
    // Seed the pool with real regional charts (never sample audio) so For You
    // has something meaningful on the very first visit.
    if (Object.keys(library.getSnapshot().tracks).length < 10) {
      try {
        const charts = await musicCharts(library.getSnapshot().settings.country);
        if (charts.length) library.addTracks(charts);
      } catch { /* offline: fall through to whatever is local */ }
    }
    const profile = buildTasteProfile(library.getSnapshot());
    const local = buildLocalSuggestions(profile, library.getSnapshot());
    set({ suggestions: local, generatedAt: Date.now(), loading: false });
    persistSuggestions();
    await enrichRemote(local, profile, library.getSnapshot());
  })();
  try { await ensuring; } finally { ensuring = null; }
}

export function refreshSuggestions() { return ensureSuggestions(true); }

export function useSuggestions(): SuggestionState {
  const s = useSyncExternalStore(subscribeSuggestions, getSuggestionState, getSuggestionState);
  useEffect(() => { ensureSuggestions(); }, []);
  return s;
}

export function saveSuggestion(s: Suggestion) {
  const tracks = library.getTracks(s.trackIds);
  const p = library.createPlaylist(s.title, s.description, tracks.map((t) => t.id));
  library.updatePlaylist(p.id, { cover: tracks[0]?.thumbnail || s.cover, tags: ['vinyl-suggestion', s.kind] });
  toast(`Saved “${s.title}” to your library`, 'success');
  return p;
}

export async function startSongRadio(track: Track) {
  const lib = library.getSnapshot();
  const profile = buildTasteProfile(lib);
  toast(`Building song radio · ${track.title}`, 'info');
  let candidates: Track[] = [];
  try {
    const [rel, artist] = await Promise.allSettled([
      relatedTracks(track.videoId || '', `${track.artist} ${track.title}`),
      search(track.artist, 'songs'),
    ]);
    if (rel.status === 'fulfilled') candidates.push(...rel.value);
    if (artist.status === 'fulfilled') candidates.push(...artist.value.map((r) => r.track!).filter(Boolean));
  } catch { /* ignore */ }
  if (candidates.length < 4) {
    const gs = new Set(trackGenres(track).map((g) => g.id));
    candidates.push(...Object.values(lib.tracks).filter((t) => t.id !== track.id && (t.artist === track.artist || trackGenres(t).some((g) => gs.has(g.id)))));
  }
  const dedupe = Array.from(new Map(candidates.map((t) => [t.id, t])).values()).filter((t) => t.id !== track.id);
  const ranked = rankTracks(dedupe, profile, scoreOpts(lib, { noveltyBias: 1.2 })).slice(0, 24);
  const queue = [track, ...ranked];
  library.addTracks(queue);
  await player.playTracks(queue);
  toast(`Song radio · ${queue.length} tracks`, 'success');
}

export function suggestionConfidenceLabel(profile: TasteProfile): string {
  if (profile.confidence < 0.15) return 'Warming up — play a few tracks to personalize';
  if (profile.confidence < 0.5) return 'Learning your taste';
  if (profile.confidence < 0.85) return 'Taste profile is solid';
  return 'Taste profile is dialed in';
}

export function clampMatch(n: number): number { return clamp(n, 0, 100); }
export function newSuggestionId(): string { return uid('sug:'); }
