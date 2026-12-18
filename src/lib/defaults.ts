import type { Settings } from './types';

/** First-boot chart region (audit V-27): use the browser's locale region so
 * trending/creator charts start in the user's own country instead of a hardcoded
 * one. Existing users keep whatever region they already saved — this only fills
 * settings that do not exist yet. Unresolvable locale falls back to 'US'. */
function detectCountry(): string {
  try {
    const lang = typeof navigator !== 'undefined' ? navigator.language : '';
    if (lang) {
      const region = new Intl.Locale(lang).region;
      if (region && /^[A-Z]{2}$/.test(region)) return region;
    }
  } catch {
    /* unsupported locale tag — fall through */
  }
  return 'US';
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#1ed760',
  accentPresets: [],
  dynamicTheme: true,
  pureBlack: false,
  animations: true,
  blur: true,
  compact: false,
  defaultTab: 'home',
  volume: 0.85,
  crossfade: 6,
  gapless: true,
  automix: true,
  normalize: true,
  loudnessMode: 'track',
  eq: { enabled: false, bands: [0, 0, 0, 0, 0], preamp: 0 },
  tempo: 1,
  pitch: 1,
  preservesPitch: true,
  sleepTimerMinutes: 0,
  sleepEndOfTrack: false,
  sponsorblockEnabled: true,
  sponsorblockCategories: ['music_offtopic', 'sponsor', 'intro', 'outro', 'selfpromo', 'interaction'],
  sponsorblockApiUrl: 'https://sponsor.ajay.app',
  country: detectCountry(),
  language: 'en',
  hideExplicit: false,
  safeSearch: false,
  preferLossless: true,
  tasteMutes: [],
  adaptiveQuality: true,
  losslessQuality: 'lossless',
  lowDataMode: false,
  audiusEnabled: true,
  jamendoEnabled: true,
  jamendoClientId: '',
  mediaServer: {
    enabled: false,
    type: 'subsonic',
    url: '',
    username: '',
    password: '',
    apiKey: '',
  },
  losslessInstances: ['https://bitchord-lossless-extension.vercel.app', 'https://bitchord-lossless-extension.vercel.app/c'],
  saavnInstances: ['https://saavn.vercel.app', 'https://saavn.sumit.co'],
  pipedInstances: ['https://api.piped.private.coffee', 'https://pipedapi.ducks.party'],
  invidiousInstances: ['https://inv.nadeko.net', 'https://yewtu.be', 'https://invidious.nerdvpn.de', 'https://invidious.darkness.services'],
  customProxy: '',
  lyricsEnabled: true,
  lrclibEnabled: true,
  translationEnabled: false,
  translationLang: 'en',
  romajiEnabled: true,
  listenbrainzEnabled: false,
  listenbrainzToken: '',
  listenbrainzUsername: '',
  lastfmEnabled: false,
  lastfmApiKey: '',
  lastfmApiSecret: '',
  lastfmSessionKey: '',
  lastfmUsername: '',
  tasteAutoSyncExternal: true,
  scrobbleThreshold: 30,
  prefetch: true,
  showCodecInfo: true,
  swipeToSong: true,
  vinylMode: true,
  autoMiniPlayer: true,
  perfMode: 'auto',
  autoEqProfile: 'none',
  // autoEqCustom is optional — absent until the user downloads from the catalog
  hidePlayerThumbnail: false,
  marquee: true,
  personalization: true,
  sessionPrivate: false,
  tasteHalfLifeDays: 21,
  discoveryIntensity: 0.5,
  mixRefreshMinutes: 1,
  autoSync: true,
  syncIntervalMinutes: 5,
  syncOnStart: true,
  syncArtists: true,
  syncPlaylists: true,
  syncNotifications: false,
};

export const EQ_FREQS = [60, 230, 910, 3600, 14000];
export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0],
  'Bass Boost': [6, 4, 1, 0, 0],
  'Treble Boost': [0, 0, 1, 4, 6],
  Vocal: [-2, 0, 3, 4, 2],
  'Electronic': [5, 2, 0, 3, 5],
  Rock: [4, 2, -1, 3, 5],
  Jazz: [3, 1, 0, 2, 3],
  Classical: [2, 1, 0, 2, 3],
  'Late Night': [-2, -1, 0, 1, 2],
  // LastWave's Studio Master Clarity output presets, mapped onto the 5-band
  // graph (their72 Hz / 3.4 kHz / 10.5 kHz stages land on60 / 3600 / 14000).
  'Speaker (Clarity)': [-1.5, 0, 0, 0, -0.5],
  'Headphone (Clarity)': [-0.5, 0, 0, -1, 0],
  'DAC (Clarity)': [0, 0, 0, 0, -1.5],
};

export const SB_CATEGORIES = [
  { id: 'music_offtopic', label: 'Music: non-music section' },
  { id: 'sponsor', label: 'Sponsor' },
  { id: 'intro', label: 'Intro' },
  { id: 'outro', label: 'Outro' },
  { id: 'selfpromo', label: 'Self promotion' },
  { id: 'preview', label: 'Preview / recap' },
  { id: 'filler', label: 'Filler' },
  { id: 'interaction', label: 'Interaction reminder' },
  { id: 'hook', label: 'Hook / greeting' },
];

export const COUNTRIES = ['US', 'GB', 'IN', 'DE', 'FR', 'JP', 'KR', 'BR', 'CA', 'AU', 'MX', 'ES', 'IT', 'NL', 'SE', 'PL', 'TR', 'ID', 'PH', 'NG', 'ZA', 'AR', 'CO', 'CL', 'PE', 'EG', 'SA', 'AE', 'SG', 'MY', 'TH', 'VN', 'PK', 'BD', 'LK', 'NP'];
