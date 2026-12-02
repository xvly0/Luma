export interface GenreItem {
  id: number;
  name: string;
}

export interface MediaItem {
  id: number;
  slug: string;
  name: string;
  type: 'movie' | 'tv' | string;
  year: string;
  score: string;
  quality: string;
  seasonsCount: number;
  cover: string;
  backdrop: string;
  poster: string;
  plot: string;
  genres: string[];
}

export interface HomeRow {
  id: string;
  title: string;
  items: MediaItem[];
}

export interface HomeResponse {
  hero: MediaItem | null;
  heroItems: MediaItem[];
  rows: HomeRow[];
  genres: GenreItem[];
}

export interface SearchResponse {
  items: MediaItem[];
  total: number;
  page: number;
  lastPage: number;
}

export interface SeasonInfo {
  id: number;
  number: number;
  name: string;
  episodesCount: number;
}

export interface EpisodeItem {
  id: number;
  number: number;
  name: string;
  plot: string;
  duration: number;
  cover: string;
}

export interface TitleDetail {
  id: number;
  slug: string;
  name: string;
  type: 'movie' | 'tv' | string;
  plot: string;
  year: string;
  score: string;
  runtime: number;
  quality: string;
  age: number | null;
  cover: string;
  backdrop: string;
  poster: string;
  genres: GenreItem[];
  cast: string[];
  directors: string[];
  seasons: SeasonInfo[];
  loadedSeasonNumber: number;
  episodes: EpisodeItem[];
  related: MediaItem[];
  hasPreview?: boolean;
  previewZoom?: number;
}

export interface SeasonEpisodesResponse {
  titleId: number;
  seasonNumber: number;
  episodes: EpisodeItem[];
}

export interface StreamResponse {
  titleId: number;
  episodeId: number | null;
  hlsUrl: string;
}

export interface EpisodeProgressEntry {
  currentTime: number;
  duration: number;
  completed: boolean;
  updatedAt: number;
}

export type EpisodeProgressMap = Record<string, EpisodeProgressEntry>;

export interface WatchProgressItem {
  id: number;
  slug: string;
  name: string;
  type: 'movie' | 'tv' | string;
  cover: string;
  year: string;
  currentTime: number;
  duration: number;
  seasonNumber?: number;
  episodeId?: number;
  episodeNumber?: number;
  episodeName?: string;
  updatedAt: number;
}

export interface PlaybackRequest {
  titleId: number;
  slug: string;
  titleName: string;
  type: 'movie' | 'tv' | string;
  cover: string;
  year: string;
  isTrailer?: boolean;
  seasonNumber?: number;
  episode?: EpisodeItem;
  episodes?: EpisodeItem[];
  resumeAt?: number;
}

export interface WatchPartyMedia {
  titleId: number;
  slug: string;
  titleName: string;
  type: 'movie' | 'tv' | string;
  cover: string;
  year: string;
  seasonNumber?: number;
  episode?: EpisodeItem;
}

export interface WatchPartyMember {
  peerId: string;
  name: string;
  color: string;
  avatar?: string;
  joinedAt: number;
  isHost: boolean;
}

export interface WatchPartyReplyRef {
  id: string;
  name: string;
  text: string;
}

export interface WatchPartyChatMessage {
  id: string;
  peerId: string;
  name: string;
  color: string;
  avatar?: string;
  text: string;
  system?: boolean;
  replyTo?: WatchPartyReplyRef;
  reactions?: Record<string, string[]>;
  seenBy?: string[];
  ts: number;
}

export interface WatchPartyRoomSnapshot {
  code: string;
  hostId: string;
  allowAllControls: boolean;
  media: WatchPartyMedia;
  playing: boolean;
  position: number;
  playbackRate: number;
  updatedAt: number;
  createdAt?: number;
}

export interface WatchPartySession {
  code: string;
  peerId: string;
  peerName: string;
  peerColor?: string;
  peerAvatar?: string;
  hostId: string;
  allowAllControls: boolean;
  isCreator?: boolean;
  initialPlaying?: boolean;
}

export type NavTab = 'home' | 'news' | 'explore' | 'library' | 'search';
export type MediaFilter = 'all' | 'movie' | 'tv';
export type CarouselVariant = 'poster' | 'ranked' | 'featured';
