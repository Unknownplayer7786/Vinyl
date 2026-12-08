import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import apiRaw from '../src/lib/api.ts?raw';
import controllerRaw from '../src/player/controller.ts?raw';
import pipRaw from '../src/lib/pip.ts?raw';
import networkRaw from '../src/lib/network.ts?raw';
import splashRaw from '../src/components/StartupSplash.tsx?raw';
import trackRowRaw from '../src/components/TrackRow.tsx?raw';
import trackCardRaw from '../src/components/TrackCard.tsx?raw';
import settingsRaw from '../src/pages/Settings.tsx?raw';
import accountRaw from '../src/pages/Account.tsx?raw';
import tasteSyncRaw from '../src/lib/tasteSync.ts?raw';
import vinylTurntableRaw from '../src/components/VinylTurntable.tsx?raw';
import perfRaw from '../src/lib/perf.ts?raw';
import { buildTasteProfile } from '../src/lib/taste';
import { buildLocalSuggestions, diversifyMixTracks, canonicalArtist } from '../src/lib/recommend';
import { DEFAULT_SETTINGS } from '../src/lib/defaults';

const FILES: Record<string, string> = {
  'src/lib/api.ts': apiRaw,
  'src/player/controller.ts': controllerRaw,
  'src/lib/pip.ts': pipRaw,
  'src/lib/network.ts': networkRaw,
  'src/components/StartupSplash.tsx': splashRaw,
  'src/components/TrackRow.tsx': trackRowRaw,
  'src/components/TrackCard.tsx': trackCardRaw,
  'src/pages/Settings.tsx': settingsRaw,
  'src/pages/Account.tsx': accountRaw,
  'src/lib/tasteSync.ts': tasteSyncRaw,
  'src/components/VinylTurntable.tsx': vinylTurntableRaw,
  'src/lib/perf.ts': perfRaw,
};
const src = (p: string) => {
  const body = FILES[p];
  if (typeof body !== 'string') throw new Error(`missing raw source for ${p}`);
  return body;
};

/* ------------------------------------------------------------------ */
/* 1. Source fallback order: FLAC → JioSaavn → Piped/Invidious → YT     */
/* ------------------------------------------------------------------ */
describe('stream tier order', () => {
  const api = src('src/lib/api.ts');

  it('waits for the FLAC tier before the next one starts', () => {
    const body = api.slice(api.indexOf('async function resolveDirectAudioInternal('));
    const flacAt = body.indexOf('if (flac) return flac');
    const saavnAt = body.indexOf('if (saavn) {');
    const pipedAt = body.indexOf('tier: \'piped\'');
    expect(flacAt).toBeGreaterThan(-1);
    expect(saavnAt).toBeGreaterThan(flacAt);
    expect(pipedAt).toBeGreaterThan(saavnAt);
  });

  it('gives JioSaavn its own budget instead of racing the YouTube stream', () => {
    expect(api).toContain('withBudget(saavnP');
    expect(api).not.toMatch(/const ytStream = await ytStreamP;\s*if \(ytStream\)/);
  });

  it('strict (adaptive OFF) mode holds FLAC until the song is proven missing — inside one deadline', () => {
    expect(api).toContain("const strictLossless = losslessEnabled() && !ctx.adaptiveQuality");
    // One total deadline instead of short budget + an extra 4.2s wait.
    expect(api).toContain('const totalBudgetMs = strictLossless');
    expect(api).toContain('const remaining = Math.max(0, totalBudgetMs - (Date.now() - t0))');
  });

  it('never leaves an unhandled rejection when an earlier tier wins', () => {
    expect(api).toMatch(/losslessP\.catch\(\(\) => null\)/);
    expect(api).toMatch(/saavnP\.catch\(\(\) => null\)/);
    expect(api).toMatch(/ytStreamP\.catch\(\(\) => null\)/);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Silent source switches + PiP lifecycle                            */
/* ------------------------------------------------------------------ */
describe('silent recovery & mini-player lifecycle', () => {
  const controller = src('src/player/controller.ts');
  const pip = src('src/lib/pip.ts');

  it('source switches never raise a toast', () => {
    expect(controller).not.toContain('switched seamlessly to JioSaavn');
    expect(controller).not.toContain('Trying another upload of');
  });

  it('detects an OS-closed PiP window and clears the stale open flag', () => {
    expect(pip).toContain('function reconcileMiniState');
    expect(pip).toContain("pipWin.closed");
    expect(pip).toContain('vinyl:mini-player-closed');
    expect(pip).toContain('pipWatchTimer');
  });

  it('auto-open re-checks the real state instead of trusting a stale flag', () => {
    expect(pip).toMatch(/reconcileMiniState\('auto'\)/);
    expect(pip).toMatch(/reconcileMiniState\('toggle'\)/);
  });
});

/* ------------------------------------------------------------------ */
/* 3. Background health loop                                           */
/* ------------------------------------------------------------------ */
describe('continuous mirror health', () => {
  it('probes mirrors on a loop and on wake, not only at boot', () => {
    const network = src('src/lib/network.ts');
    expect(network).toContain('export function startHealthLoop');
    expect(network).toContain('visibilitychange');
    expect(src('src/components/StartupSplash.tsx')).toContain('startHealthLoop');
    expect(src('src/lib/api.ts')).toContain('export async function refreshMirrorHealth');
  });
});

/* ------------------------------------------------------------------ */
/* 4. First-play buffering                                             */
/* ------------------------------------------------------------------ */
describe('first-play latency', () => {
  it('warms the next queue entry and mirror sockets ahead of the tap', () => {
    expect(src('src/player/controller.ts')).toContain('prewarmQueueEntry');
    expect(src('src/lib/api.ts')).toContain('export function kickStreamResolution');
    expect(src('src/components/TrackRow.tsx')).toContain('kickStreamResolution');
    expect(src('src/components/TrackCard.tsx')).toContain('kickStreamResolution');
  });
});

/* ------------------------------------------------------------------ */
/* 5. Taste evolves, it never wipes itself                             */
/* ------------------------------------------------------------------ */
const artistNames = ['The Weeknd', 'Daft Punk', 'SZA', 'Frank Ocean', 'Disclosure', 'Justice', 'Tame Impala', 'Kavinsky'];

function buildLib(overrides: any = {}) {
  const tracks: any[] = [];
  for (let i = 0; i < 10; i++) {
    tracks.push({
      id: `yt:wknd-${i}`, title: `Weeknd Song ${i}`,
      artist: i % 2 === 0 ? 'The Weeknd' : 'The Weeknd - Topic',
      duration: 200, source: 'youtube', videoId: `wknd000000${i}`,
    });
  }
  artistNames.slice(1).forEach((artist, ai) => {
    for (let j = 0; j < 2; j++) {
      tracks.push({
        id: `yt:peer-${ai}-${j}`, title: `${artist} Cut ${j}`, artist,
        duration: 210, source: 'youtube', videoId: `peer000${ai}00${j}`,
      });
    }
  });
  const trackMap: Record<string, any> = {};
  for (const t of tracks) trackMap[t.id] = t;
  return {
    tracks: trackMap,
    playlists: [{ id: 'playlist:mono', name: 'Mono', trackIds: tracks.slice(0, 10).map((t) => t.id), createdAt: 1, updatedAt: 1 }],
    liked: ['yt:wknd-0', 'yt:peer-0-0', 'yt:peer-1-0'],
    likedAt: {},
    history: [
      { trackId: 'yt:wknd-0', at: Date.now() - 1000, seconds: 190, duration: 200, completed: 0.95 },
      { trackId: 'yt:peer-0-0', at: Date.now() - 2000, seconds: 200, duration: 210, completed: 0.95 },
    ],
    stats: {
      'yt:wknd-0': { trackId: 'yt:wknd-0', count: 5, seconds: 950, lastPlayed: Date.now() - 1000 },
      'yt:peer-0-0': { trackId: 'yt:peer-0-0', count: 3, seconds: 600, lastPlayed: Date.now() - 2000 },
    },
    searchHistory: [],
    settings: { ...DEFAULT_SETTINGS },
    following: [],
    drops: [],
    sync: { lastAt: 0, running: false, error: null, nextAt: 0, seen: {} },
    tombstones: {},
    settingsUpdatedAt: 1,
    tasteClearedAt: 0,
    ready: true,
    ...overrides,
  } as any;
}

describe('taste evolution', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
  });
  afterEach(() => vi.restoreAllMocks());

  it('exposes fading artists instead of deleting the profile', () => {
    const lib = buildLib();
    const profile = buildTasteProfile(lib);
    expect(Array.isArray(profile.fadedArtists)).toBe(true);
    // A real profile survives a 21-day half-life untouched
    expect(profile.artists.length).toBeGreaterThan(0);
  });

  it('drops muted artists from personal mixes but keeps them searchable', () => {
    const lib = buildLib();
    lib.settings.tasteMutes = ['daft punk'];
    const profile = buildTasteProfile(lib);
    expect(profile.artistIndex['daft punk']).toBeUndefined();
    const mixes = buildLocalSuggestions(profile, lib);
    const daily = mixes.filter((m) => m.kind === 'daily');
    expect(daily.length).toBeGreaterThan(0);
    for (const mix of daily) {
      const artists = mix.trackIds.map((id) => canonicalArtist(lib.tracks[id]));
      expect(artists).not.toContain('daft punk');
    }
    // library itself untouched
    expect(Object.values(lib.tracks).some((t: any) => canonicalArtist(t) === 'daft punk')).toBe(true);
  });

  it('personal mixes stay inside the listener rotation (+ kindred artists)', () => {
    const lib = buildLib();
    const profile = buildTasteProfile(lib);
    const mixes = buildLocalSuggestions(profile, lib);
    for (const mix of mixes.filter((m) => m.kind === 'daily' || m.kind === 'slot' || m.kind === 'rediscover')) {
      expect(mix.trackIds.length).toBeGreaterThanOrEqual(3);
      const artists = new Set(mix.trackIds.map((id) => canonicalArtist(lib.tracks[id])));
      expect(artists.size).toBeLessThanOrEqual(artistNames.length);
    }
  });

  it('shuffles within score bands so rebuilds are not identical', () => {
    const lib = buildLib();
    const profile = buildTasteProfile(lib);
    const pool = Object.values(lib.tracks) as any[];
    const orders = new Set<string>();
    for (let i = 0; i < 6; i++) {
      orders.add(diversifyMixTracks(pool, profile, lib, { limit: 12 }).map((t) => t.id).join(','));
    }
    // near-identical songs tie, so the banded shuffle produces more than one order
    expect(orders.size).toBeGreaterThan(1);
  });

  it('never drops personal mixes below the artist floor', () => {
    const lib = buildLib();
    const profile = buildTasteProfile(lib);
    const daily = buildLocalSuggestions(profile, lib).filter((s) => s.kind === 'daily');
    expect(daily[0].artistCount).toBeGreaterThanOrEqual(5);
  });
});

/* ------------------------------------------------------------------ */
/* 6. Settings copy stays terse                                        */
/* ------------------------------------------------------------------ */
describe('settings copy', () => {
  const settings = src('src/pages/Settings.tsx');

  it('keeps plain switches free of essays and uses info bubbles instead', () => {
    expect(settings).toContain('function InfoTip');
    expect(settings).toContain('info=');
    expect(settings).not.toContain('Harman-target acoustic compensation with automatic clipping-safe headroom');
  });

  it('explains the adaptive switch with the strict-FLAC rule', () => {
    expect(settings).toContain('never because of speed');
  });
});

/* ------------------------------------------------------------------ */
/* 7. Account hub guides + inline errors                               */
/* ------------------------------------------------------------------ */
describe('account hub', () => {
  const account = src('src/pages/Account.tsx');
  const tasteSync = src('src/lib/tasteSync.ts');

  it('ships retractable how-to guides for Last.fm / ListenBrainz', () => {
    expect(account).toContain('function Guide');
    expect(account).toContain('How to connect your');
    expect(account).toContain('Where do I find a share link?');
    expect(account).toContain('How to export your listening history');
    expect(account).toContain('aria-expanded={open}');
  });

  it('shows a failed connect next to the input, not at the bottom', () => {
    expect(account).toContain("ts.errorFor('live')");
    expect(account).toContain("ts.errorFor('link')");
    expect(account).toContain("ts.errorFor('file')");
    expect(tasteSync).toContain('errorFor(scope: string)');
    expect(tasteSync).toContain('private setError(');
  });
});

/* ------------------------------------------------------------------ */
/* 8. iOS / High-performance-mode rendering contracts                  */
/* ------------------------------------------------------------------ */
describe('iOS rendering path', () => {
  const perf = src('src/lib/perf.ts');
  const turntable = src('src/components/VinylTurntable.tsx');
  const account = src('src/pages/Account.tsx');
  const pip = src('src/lib/pip.ts');

  it('publishes a platform flag that CSS can target', () => {
    expect(perf).toContain('export function applyPlatformFlag');
    expect(perf).toContain("dataset.platform = ios ? 'ios'");
    expect(perf).toContain('export function isAppleWebKit');
  });

  // The visual rules themselves are asserted against computed styles in
  // tests/ios_safari_e2e.mjs (real browser); here we only guard the JS contract
  // so a CSS refactor can never silently drop the iOS switch.

  it('turntable only honours system reduce-motion on iOS and survives visibility changes', () => {
    expect(turntable).toContain('isIOSDevice()');
    expect(turntable).toContain("document.addEventListener('visibilitychange'");
    expect(turntable).toContain('if (!lastTs) { lastTs = ts;');
  });

  it('connect rings are bound to the exact provider and can never spin forever', () => {
    expect(account).toContain('function useStaleBusy');
    expect(account).toContain('const liveBusy = Boolean(ts.busy?.startsWith(\'live:\'))');
    expect(account).toContain("aria-busy={liveBusy}");
    expect(account).toMatch(/useStaleBusy\(liveBusy/);
  });

  it('mini-player rotation happens on the label only, in every surface', () => {
    expect(pip).toContain('.disc.spin img { animation: r 6.4s linear infinite; }');
    expect(pip).toContain('ctx.drawImage(art, -74, -74, 148, 148)');
  });
});
