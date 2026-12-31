export type SourceKind = 'youtube' | 'saavn' | 'local' | 'audius' | 'jamendo' | 'subsonic' | 'jellyfin' | 'radio';
export type MediaServerKind = 'subsonic' | 'jellyfin';
export type EngineKind = 'audio' | 'youtube' | 'none';
export type RepeatMode = 'off' | 'all' | 'one';
export type ThemeMode = 'dark' | 'light' | 'system';
export type PerfMode = 'auto' | 'high' | 'balanced' | 'lite';

export interface MediaServerConfig {
  enabled: boolean;
  type: MediaServerKind;
  url: string;
  username: string;
  password: string;
  apiKey: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number; // seconds, 0 if unknown
  thumbnail?: string;
  source: SourceKind;
  videoId?: string;
  serverId?: string; // Audius / Jamendo / Subsonic / Jellyfin native item ID
  url?: string; // direct audio URL or idb:<id>
  mime?: string;
  explicit?: boolean;
  addedAt?: number;
  /**
   * Last metadata edit (retitle, re-tag, artwork change). Consulted by the sync
   * merge so the newest edit wins instead of the oldest insertion — two devices
   * that added the same song years apart can disagree about its metadata.
   */
  updatedAt?: number;
  channelId?: string;
  playlistId?: string;
  offline?: boolean;
  /** Display label for the codec badge (e.g. Live · AAC 128kbps) — radio uses it because its "mime" is not a story worth telling. */
  sourceLabel?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  cover?: string;
  tags?: string[];
  // Remote mirroring / auto-sync
  remoteId?: string;
  remoteKind?: 'playlist' | 'album';
  autoSync?: boolean;
  lastSyncAt?: number;
}

export interface FollowedArtist {
  id: string; // channel id
  name: string;
  thumbnail?: string;
  addedAt: number;
  auto?: boolean; // auto-followed from taste profile
  lastSyncAt?: number;
}

export interface Drop {
  id: string;
  trackId: string;
  sourceKind: 'artist' | 'playlist' | 'album';
  sourceId: string;
  sourceName: string;
  at: number;
  seen: boolean;
}

export interface SyncState {
  lastAt: number;
  running: boolean;
  error: string | null;
  nextAt: number;
  seen: Record<string, string[]>; // sourceKey -> known track ids
}

export interface AlbumRef { id: string; title: string; artist: string; thumbnail?: string; year?: string; trackIds: string[]; }
export interface ArtistRef { id: string; name: string; thumbnail?: string; trackIds: string[]; }

export type SearchFilter = 'songs' | 'videos' | 'albums' | 'artists' | 'playlists';
export interface SearchResult {
  kind: 'song' | 'video' | 'album' | 'artist' | 'playlist';
  id: string;
  title: string;
  subtitle: string;
  thumbnail?: string;
  duration?: number;
  track?: Track;
}

export interface LyricWord { start: number; end: number; text: string; }
export interface LyricLine { time: number; text: string; words?: LyricWord[]; translation?: string; romaji?: string; }
export interface Lyrics {
  synced: LyricLine[];
  plain: string;
  source: string;
  instrumental?: boolean;
  /**
   * Why a track has no lyrics. Present only on a "no result" answer, so the
   * panel can say the truth ("the lyrics database is rate-limiting us, retrying
   * shortly") instead of the misleading "No lyrics found for this track."
   * `rate-limited` and `offline` are transient; `not-found` is not.
   */
  miss?: 'not-found' | 'rate-limited' | 'offline';
}

export interface HistoryEntry {
  trackId: string;
  at: number;
  seconds: number;
  duration?: number;
  completed?: number; // 0..1 fraction of the track actually listened
  skipped?: boolean; // manual early skip = negative taste signal
}
export interface PlayStat { trackId: string; count: number; seconds: number; lastPlayed: number; skips?: number; }

export interface EqSettings { enabled: boolean; bands: number[]; preamp: number; }
export interface Settings {
  theme: ThemeMode;
  accent: string;
  /** User-saved accent presets (name + hex), ported from LastWave's accent studio. */
  accentPresets: { name: string; hex: string }[];
  dynamicTheme: boolean;
  pureBlack: boolean;
  animations: boolean;
  blur: boolean;
  compact: boolean;
  defaultTab: string;
  volume: number;
  crossfade: number; // seconds
  gapless: boolean;
  automix: boolean;
  normalize: boolean;
  /** Loudness normalization flavour (LastWave parity): 'track' re-measures every
   *  song, 'album' keeps the gain through consecutive tracks of one album. */
  loudnessMode: 'track' | 'album';
  eq: EqSettings;
  tempo: number;
  pitch: number;
  preservesPitch: boolean;
  sleepTimerMinutes: number;
  sleepEndOfTrack: boolean;
  sponsorblockEnabled: boolean;
  sponsorblockCategories: string[];
  sponsorblockApiUrl: string;
  country: string;
  /** True once the user picked a region themselves in Settings. Region
   * migrations (e.g. the old 'US' auto-default → 'IN') must never override a
   * deliberate choice. Absent on settings written before this existed. */
  countryExplicit?: boolean;
  /** Home "Buzzing now" rail (viral posts via Agent Reach). Off by default:
   * it spends the user's Agent Reach balance per refresh (cached 1h). */
  buzzEnabled: boolean;
  /** Home spinning-vinyl hero block. Off by default: Home opens with a
   * compact Spotify-style greeting header; turning this on restores the
   * rotating sleeve block above the rails. */
  showHomeVinyl: boolean;
  /** User's own Agent Reach API key for the buzz rail. Stored only in this
   * browser's settings (like instance URLs) and sent only to agent-reach.ai. */
  agentReachKey: string;
  language: string;
  hideExplicit: boolean;
  safeSearch: boolean;
  preferLossless: boolean;
  /** Faded-out artists: kept out of personalised mixes but still searchable.
   *  The taste profile never resets itself — low-interest artists are quietly
   *  discarded here instead (and can be restored any time). */
  tasteMutes: string[];
  adaptiveQuality: boolean;
  losslessQuality: 'lossless' | 'hires';
  lowDataMode: boolean;
  audiusEnabled: boolean;
  jamendoEnabled: boolean;
  jamendoClientId: string;
  mediaServer: MediaServerConfig;
  losslessInstances: string[];
  saavnInstances: string[];
  pipedInstances: string[];
  invidiousInstances: string[];
  customProxy: string;
  lyricsEnabled: boolean;
  lrclibEnabled: boolean;
  translationEnabled: boolean;
  translationLang: string;
  romajiEnabled: boolean;
  listenbrainzEnabled: boolean;
  listenbrainzToken: string;
  listenbrainzUsername: string;
  lastfmEnabled: boolean;
  lastfmApiKey: string;
  lastfmApiSecret: string;
  lastfmSessionKey: string;
  lastfmUsername: string;
  tasteAutoSyncExternal: boolean;
  scrobbleThreshold: number;
  prefetch: boolean;
  showCodecInfo: boolean;
  swipeToSong: boolean;
  vinylMode: boolean;
  autoMiniPlayer: boolean;
  perfMode: PerfMode;
  autoEqProfile: string;
  /** Downloaded AutoEQ catalog profile (5-band), used when autoEqProfile==='custom'. */
  autoEqCustom?: { name: string; bands: number[]; at: number };
  hidePlayerThumbnail: boolean;
  marquee: boolean;
  // Taste mapping / personalization (single-user, local only)
  personalization: boolean;
  /** When on, plays/skips/time from now on are not written to history or
      stats — listening still works, but the taste profile never sees it
      (Apple Music's "don't count this session", per the competitor research). */
  sessionPrivate: boolean;
  tasteHalfLifeDays: number;
  discoveryIntensity: number; // 0..1 how much to favor new artists
  mixRefreshMinutes: number;
  // Auto-sync / release radar (local, no account)
  autoSync: boolean;
  syncIntervalMinutes: number;
  syncOnStart: boolean;
  syncArtists: boolean;
  syncPlaylists: boolean;
  syncNotifications: boolean;
}

export interface PlayerSnapshot {
  queue: Track[];
  index: number;
  current: Track | null;
  playing: boolean;
  loading: boolean;
  time: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  engine: EngineKind;
  error: string | null;
  sleepRemaining: number;
  sleepEndOfTrack: boolean;
  crossfading: boolean;
  codec: string;
  bufferedAhead?: number;
  sbSegments?: { start: number; end: number; category: string }[];
}

export interface BackupData {
  app: 'vinyl';
  version: 1;
  exportedAt: number;
  settings: Settings;
  tracks: Track[];
  playlists: Playlist[];
  liked: string[];
  history: HistoryEntry[];
  stats: PlayStat[];
  searchHistory: string[];
  following?: FollowedArtist[];
  drops?: Drop[];
  sync?: SyncState;
  // Cloud-sync merge metadata
  tombstones?: Record<string, number>; // key -> deletedAt (track:/playlist:/like:/follow:)
  likedAt?: Record<string, number>; // trackId -> likedAt
  settingsUpdatedAt?: number;
}
