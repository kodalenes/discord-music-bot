export interface Track {
  id: string;
  title: string;
  artist: string;
  duration: number; // in seconds
  thumbnail: string;
  uri: string;
  requester?: string;
}

export type LoopMode = "off" | "track" | "queue";

export type AudioFilterPreset =
  | "off"
  | "studio"
  | "vocal"
  | "bassboost"
  | "subbass"
  | "nightcore"
  | "vaporwave"
  | "8d"
  | "lofi"
  | "rock"
  | "pop"
  | "club"
  | "soft"
  | "karaoke"
  | "custom";

export interface CustomAudioSettings {
  preset: AudioFilterPreset;
  eqBands: [number, number, number, number, number, number];
  speed: number;
  pitch: number;
  rotationHz: number;
  lowPass: number;
  tremolo: boolean;
  karaoke: boolean;
}

export interface ConnectedUser {
  id: string;
  nickname: string;
}

export interface ActivityNotice {
  id: string;
  message: string;
  timestamp: number;
}

export interface PersonalizedTrackRecommendation extends SearchResult {
  reason: string;
  score?: number;
}

export type CaseRarity =
  | "milspec"
  | "restricted"
  | "classified"
  | "covert"
  | "gold";

export interface CaseTrackItem extends SearchResult {
  rarity: CaseRarity;
  reason: string;
}

export interface ExploreFeed {
  personalizedTracks: PersonalizedTrackRecommendation[];
  rediscoverTracks: PersonalizedTrackRecommendation[];
  trendingTracks: SearchResult[];
  playlists: PlaylistSearchResult[];
}

export interface LikedTrack {
  id: string;
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
  duration: number;
  likedAt: number;
}

export interface DislikedTrack {
  id: string;
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
  duration: number;
  dislikedAt: number;
}

export interface CustomPlaylistTrack {
  id: string;
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
  duration: number;
  addedAt: number;
}

export interface CustomPlaylist {
  id: string;
  name: string;
  description?: string;
  thumbnail: string;
  tracks: CustomPlaylistTrack[];
  createdAt: number;
  updatedAt: number;
}

export interface AutoPlaylistTrack {
  id: string;
  key: string;
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
  duration: number;
  playCount: number;
  lastPlayedAt: number;
}

export interface AutoPlaylist {
  id: "auto:frequently-played";
  name: string;
  description: string;
  minPlays: number;
  tracks: AutoPlaylistTrack[];
  totalDurationSeconds: number;
  generatedAt: number;
}

export interface VoiceChannelInfo {
  channelName: string;
  listenerCount: number;
}

export interface SyncTickPayload {
  trackId: string;
  positionMs: number;
  speed: number;
  isPlaying: boolean;
  voicePingMs: number;
  serverTimestamp: number;
}

export interface VideoSyncSnapshot {
  trackId: string | null;
  positionMs: number;
  receivedAt: number; // local client epoch ms
  speed: number;
  isPlaying: boolean;
  voicePingMs: number;
  rttMs: number;
}

export interface DjLiveState {
  phase: "idle" | "preparing" | "mixing";
  progress: number;
  activeBpm: number | null;
  activeKey: string | null;
  nextBpm: number | null;
  nextKey: string | null;
  nextTitle: string | null;
  nextArtist: string | null;
  nextThumbnail: string | null;
  tempoMatched: boolean;
  bassSwapped: boolean;
}

export interface PlayerState {
  currentTrack: Track | null;
  queue: Track[];
  history: Track[];
  paused?: boolean;
  isPlaying: boolean;
  position: number; // in seconds
  positionMs?: number; // milliseconds (for tight video sync)
  serverTimestamp?: number; // server epoch ms when sampled
  receivedAt?: number; // client local epoch ms when state:sync arrived (avoids clock skew)
  voicePingMs?: number; // Discord voice gateway ping in ms
  volume: number; // 0 to 100
  loopMode: LoopMode;
  autoplay: boolean;
  audioFilter: AudioFilterPreset;
  audioSettings?: CustomAudioSettings;
  djMixEnabled?: boolean;
  djCrossfadeSec?: number;
  djState?: DjLiveState;
  sessionPlayCount: number;
  voiceChannel?: VoiceChannelInfo | null;
}

export interface SearchResult {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  duration: number; // in seconds
  thumbnail: string;
  uri: string;
}

export interface VideoSearchResult extends SearchResult {
  views?: string;
  published?: string;
  isLive?: boolean;
}

export interface ArtistSong extends SearchResult {
  plays?: string;
  album?: string;
}

export interface ArtistSearchResult {
  id: string;
  name: string;
  subscribers: string;
  thumbnail: string;
}

export interface PlaylistSearchResult {
  id: string;
  title: string;
  author: string;
  itemCount: string;
  thumbnail: string;
  isAlbum: boolean;
  year?: string;
}

export interface BrowseSearchResult {
  tracks: SearchResult[];
  artists: ArtistSearchResult[];
  playlists: PlaylistSearchResult[];
}

export interface ArtistProfile {
  id: string;
  name: string;
  thumbnail: string;
  description: string;
  subscribers?: string;
  allSongsPlaylistId?: string;
  hasMoreSongs?: boolean;
  topSongs: ArtistSong[];
  albums: PlaylistSearchResult[];
  singles?: PlaylistSearchResult[];
  videos?: ArtistSong[];
  playlists?: PlaylistSearchResult[];
  relatedArtists?: ArtistSearchResult[];
}

export interface ResolvedArtist {
  id: string;
  name: string;
}

export interface PlaylistDetails {
  id: string;
  title: string;
  author: string;
  thumbnail: string;
  isAlbum: boolean;
  tracks: SearchResult[];
}

export interface SavedPlaylist {
  id: string;
  title: string;
  author: string;
  thumbnail: string;
  trackCount: number;
  url: string;
}

export interface SyncedLyricLine {
  time: number; // seconds
  text: string;
}

export interface LyricsResult {
  lyrics: string;
  syncedLines?: SyncedLyricLine[];
  source: string;
}

export interface TopTrackStat {
  key: string;
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
  duration: number;
  playCount: number;
  lastPlayedAt: number;
}

export interface TopArtistStat {
  artist: string;
  playCount: number;
}

export interface TopRequesterStat {
  nickname: string;
  playCount: number;
}

export interface ListeningStats {
  totalPlays: number;
  totalDurationSeconds: number;
  topTracks: TopTrackStat[];
  topArtists: TopArtistStat[];
  topRequesters: TopRequesterStat[];
  updatedAt: number;
}

export interface ActionAck {
  ok: boolean;
  error?: string;
}

export interface ReorderPayload {
  fromIndex?: number;
  toIndex?: number;
  trackId?: string;
  direction?: "up" | "down";
}

export interface ClientToServerEvents {
  "track:search": (
    query: string,
    callback: (results: SearchResult[]) => void
  ) => void;
  "track:add": (
    payload: string | { uri: string; requester?: string },
    callback?: (ack: ActionAck) => void
  ) => void;
  "track:addMany": (
    uris: string[],
    callback?: (ack: ActionAck) => void
  ) => void;
  "track:playNow": (
    payload: { trackId?: string; uri?: string; requester?: string },
    callback?: (ack: ActionAck) => void
  ) => void;
  "track:remove": (trackId: string, callback?: (ack: ActionAck) => void) => void;
  "track:reorder": (
    payload: ReorderPayload,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:togglePause": (callback?: (ack: ActionAck) => void) => void;
  "player:skip": (callback?: (ack: ActionAck) => void) => void;
  "player:previous": (callback?: (ack: ActionAck) => void) => void;
  "player:shuffle": (callback?: (ack: ActionAck) => void) => void;
  "player:loop": (
    mode?: LoopMode,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:autoplay": (
    enabled?: boolean,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:filter": (
    preset: AudioFilterPreset,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:audioSettings": (
    settings: CustomAudioSettings,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:seek": (
    positionSeconds: number,
    callback?: (ack: ActionAck) => void
  ) => void;
  "player:volume": (volume: number, callback?: (ack: ActionAck) => void) => void;
  "player:setDjMix": (
    payload: { enabled?: boolean; crossfadeSec?: number },
    callback?: (ack: ActionAck) => void
  ) => void;
  "queue:smartSort": (
    callback?: (ack: ActionAck & { sorted?: number }) => void
  ) => void;
  "user:setNickname": (nickname: string) => void;
  "browse:explore": (
    optionsOrCallback:
      | { force?: boolean }
      | ((feed: ExploreFeed) => void),
    callback?: (feed: ExploreFeed) => void
  ) => void;
  "browse:search": (
    query: string,
    callback: (results: BrowseSearchResult) => void
  ) => void;
  "browse:videos": (
    query: string,
    callback: (results: VideoSearchResult[]) => void
  ) => void;
  "browse:artist": (
    artistId: string,
    callback: (profile: ArtistProfile | null) => void
  ) => void;
  "browse:artistAllSongs": (
    payload: { playlistId: string },
    callback: (songs: ArtistSong[]) => void
  ) => void;
  "browse:resolveArtist": (
    payload: {
      artist?: string;
      artistId?: string;
      title?: string;
      uri?: string;
    },
    callback: (artist: ResolvedArtist | null) => void
  ) => void;
  "browse:playlist": (
    payload: { idOrUrl: string; isAlbum?: boolean },
    callback: (details: PlaylistDetails | null) => void
  ) => void;
  "playlists:list": (callback: (items: SavedPlaylist[]) => void) => void;
  "playlists:auto": (
    optionsOrCallback:
      | { minPlays?: number }
      | ((playlist: AutoPlaylist) => void),
    callback?: (playlist: AutoPlaylist) => void
  ) => void;
  "playlists:save": (
    urlOrId: string,
    callback: (res: {
      ok: boolean;
      playlist?: SavedPlaylist;
      error?: string;
    }) => void
  ) => void;
  "playlists:delete": (
    id: string,
    callback?: (ack: ActionAck) => void
  ) => void;
  "track:lyrics": (
    payload: { uri?: string; title: string; artist: string; duration?: number },
    callback: (result: LyricsResult | null) => void
  ) => void;
  "stats:get": (callback: (stats: ListeningStats) => void) => void;
  "track:playNext": (
    payload: string | { uri: string; requester?: string },
    callback?: (ack: ActionAck) => void
  ) => void;
  "queue:clear": (callback?: (ack: ActionAck) => void) => void;
  "queue:deduplicate": (
    callback?: (ack: { ok: boolean; removedCount: number; error?: string }) => void
  ) => void;
  "likes:list": (callback: (items: LikedTrack[]) => void) => void;
  "likes:toggle": (
    track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail: string;
      uri: string;
      duration: number;
    },
    callback?: (res: { liked: boolean; items: LikedTrack[] }) => void
  ) => void;
  "explore:dismiss": (
    track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail?: string;
      uri?: string;
      duration?: number;
    },
    callback?: (ack: ActionAck) => void
  ) => void;
  "dislikes:list": (callback: (items: DislikedTrack[]) => void) => void;
  "dislikes:toggle": (
    track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail?: string;
      uri?: string;
      duration?: number;
    },
    callback?: (res: { disliked: boolean; items: DislikedTrack[] }) => void
  ) => void;
  "customPlaylists:list": (callback: (items: CustomPlaylist[]) => void) => void;
  "customPlaylists:create": (
    payload: {
      name: string;
      description?: string;
      thumbnail?: string;
      tracks?: Array<Omit<CustomPlaylistTrack, "addedAt">>;
    },
    callback?: (res: {
      ok: boolean;
      playlist?: CustomPlaylist;
      error?: string;
    }) => void
  ) => void;
  "customPlaylists:update": (
    payload: { id: string; name: string; description?: string },
    callback?: (ack: ActionAck) => void
  ) => void;
  "customPlaylists:delete": (
    id: string,
    callback?: (ack: ActionAck) => void
  ) => void;
  "customPlaylists:addTrack": (
    payload: {
      playlistId: string;
      track: Omit<CustomPlaylistTrack, "addedAt">;
    },
    callback?: (ack: ActionAck) => void
  ) => void;
  "customPlaylists:removeTrack": (
    payload: { playlistId: string; trackId: string },
    callback?: (ack: ActionAck) => void
  ) => void;
  "customPlaylists:reorderTrack": (
    payload: { playlistId: string; fromIndex: number; toIndex: number },
    callback?: (ack: ActionAck) => void
  ) => void;
  "browse:casePool": (callback: (items: CaseTrackItem[]) => void) => void;
  "sync:ping": (callback: (serverTimestamp: number) => void) => void;
}

export interface ServerToClientEvents {
  "state:sync": (state: PlayerState) => void;
  "sync:tick": (payload: SyncTickPayload) => void;
  "playlists:updated": (items: SavedPlaylist[]) => void;
  "customPlaylists:updated": (items: CustomPlaylist[]) => void;
  "likes:updated": (items: LikedTrack[]) => void;
  "dislikes:updated": (items: DislikedTrack[]) => void;
  "users:updated": (users: ConnectedUser[]) => void;
  "activity:notice": (notice: ActivityNotice) => void;
  "stats:updated": (stats: ListeningStats) => void;
  error: (error: { message: string }) => void;
}

export type VoiceAssistantStatus =
  | "off"
  | "loading"
  | "listening"
  | "capturing"
  | "processing"
  | "error";

export type VoiceAction =
  | "play_now"
  | "queue"
  | "play_next"
  | "skip"
  | "previous"
  | "pause"
  | "resume"
  | "volume"
  | "shuffle"
  | "none";

export interface VoiceModelAsset {
  filename: string;
  url: string;
  etag: string;
}

export interface VoiceConfigResponse {
  enabled: boolean;
  wakeWordReady: boolean;
  wakeWordLabel: string;
  wakeWordLabels?: string[];
  configuredWakeWordLabel: string;
  keywordModelFile: string;
  missingCustomModel: boolean;
  configuredKeywordFile: string;
  cooldownMs: number;
  models: {
    melspectrogram: VoiceModelAsset | null;
    embedding: VoiceModelAsset | null;
    keyword: VoiceModelAsset | null;
    keywords?: VoiceModelAsset[];
  };
}

export interface VoiceCommandTrackSummary {
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
}

export interface VoiceCommandResponse {
  ok: boolean;
  duplicate?: boolean;
  transcript: string;
  action: VoiceAction;
  track?: VoiceCommandTrackSummary;
  volume?: number;
  message: string;
}
