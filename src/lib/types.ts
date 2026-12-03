export type SourceKind = 'youtube' | 'local' | 'demo';
export type EngineKind = 'audio' | 'youtube' | 'none';
export type RepeatMode = 'off' | 'all' | 'one';
export type ThemeMode = 'dark' | 'light' | 'system';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number; // seconds, 0 if unknown
  thumbnail?: string;
  source: SourceKind;
  videoId?: string;
  url?: string; // direct audio URL or idb:<id>
  mime?: string;
  explicit?: boolean;
  addedAt?: number;
  channelId?: string;
  playlistId?: string;
  offline?: boolean;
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

export interface LyricLine { time: number; text: string; translation?: string; romaji?: string; }
export interface Lyrics { synced: LyricLine[]; plain: string; source: string; instrumental?: boolean; }

export interface HistoryEntry { trackId: string; at: number; seconds: number; }
export interface PlayStat { trackId: string; count: number; seconds: number; lastPlayed: number; }

export interface EqSettings { enabled: boolean; bands: number[]; preamp: number; }
export interface Settings {
  theme: ThemeMode;
  accent: string;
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
  language: string;
  hideExplicit: boolean;
  safeSearch: boolean;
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
  scrobbleThreshold: number;
  prefetch: boolean;
  showCodecInfo: boolean;
  swipeToSong: boolean;
  hidePlayerThumbnail: boolean;
  marquee: boolean;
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
}
