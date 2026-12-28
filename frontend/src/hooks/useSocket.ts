import { useEffect, useState, useCallback, useRef } from "react";
import { socket } from "../socket";
import type {
  ActivityNotice,
  ArtistProfile,
  ArtistSong,
  AudioFilterPreset,
  AutoPlaylist,
  BrowseSearchResult,
  CaseTrackItem,
  ConnectedUser,
  CustomAudioSettings,
  CustomPlaylist,
  CustomPlaylistTrack,
  DislikedTrack,
  ExploreFeed,
  LikedTrack,
  ListeningStats,
  LoopMode,
  LyricsResult,
  PlayerState,
  PlaylistDetails,
  ResolvedArtist,
  SavedPlaylist,
  SearchResult,
  SyncTickPayload,
  VideoSearchResult,
  VideoSyncSnapshot,
} from "../types";

const INITIAL_STATS: ListeningStats = {
  totalPlays: 0,
  totalDurationSeconds: 0,
  topTracks: [],
  topArtists: [],
  topRequesters: [],
  updatedAt: 0,
};

const INITIAL_PLAYER_STATE: PlayerState = {
  currentTrack: null,
  queue: [],
  history: [],
  paused: false,
  isPlaying: false,
  position: 0,
  volume: 80,
  loopMode: "off",
  autoplay: false,
  audioFilter: "off",
  audioSettings: {
    preset: "off",
    eqBands: [0, 0, 0, 0, 0, 0],
    speed: 1.0,
    pitch: 1.0,
    rotationHz: 0,
    lowPass: 0,
    tremolo: false,
    karaoke: false,
  },
  sessionPlayCount: 0,
};

export function useSocket(pin: string | null, nickname: string) {
  const [playerState, setPlayerState] = useState<PlayerState>(INITIAL_PLAYER_STATE);
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>([]);
  const [customPlaylists, setCustomPlaylists] = useState<CustomPlaylist[]>([]);
  const [likedTracks, setLikedTracks] = useState<LikedTrack[]>([]);
  const [dislikedTracks, setDislikedTracks] = useState<DislikedTrack[]>([]);
  const [stats, setStats] = useState<ListeningStats>(INITIAL_STATS);
  const [connectedUsers, setConnectedUsers] = useState<ConnectedUser[]>([]);
  const [notices, setNotices] = useState<ActivityNotice[]>([]);
  const [isConnected, setIsConnected] = useState(socket.connected);
  const [lastError, setLastError] = useState<string | null>(null);
  const positionTimerRef = useRef<number | null>(null);
  const rttMsRef = useRef(0);
  const [syncSnapshot, setSyncSnapshot] = useState<VideoSyncSnapshot>({
    trackId: null,
    positionMs: 0,
    receivedAt: 0,
    speed: 1.0,
    isPlaying: false,
    voicePingMs: 0,
    rttMs: 0,
  });

  // Connection management
  useEffect(() => {
    if (!pin) {
      if (socket.connected) {
        socket.disconnect();
      }
      return;
    }

    // Set handshake auth token/pin + nickname
    socket.auth = { pin, nickname };
    (socket.io.opts as { query?: Record<string, string> }).query = {
      pin,
      nickname,
    };

    if (!socket.connected) {
      socket.connect();
    }

    const measureRtt = () => {
      const sentAt = performance.now();
      socket.emit("sync:ping", () => {
        const measured = Math.max(0, Math.round(performance.now() - sentAt));
        // Smooth RTT with light EMA so jitter spikes don't warp sync
        rttMsRef.current =
          rttMsRef.current > 0
            ? Math.round(rttMsRef.current * 0.6 + measured * 0.4)
            : measured;
        setSyncSnapshot((prev) =>
          prev.rttMs === rttMsRef.current
            ? prev
            : { ...prev, rttMs: rttMsRef.current }
        );
      });
    };

    const rttInterval = window.setInterval(() => {
      if (socket.connected) measureRtt();
    }, 8000);

    const onConnect = () => {
      setIsConnected(true);
      setLastError(null);
      measureRtt();
      socket.emit("playlists:list", (items) => {
        if (Array.isArray(items)) setSavedPlaylists(items);
      });
      socket.emit("customPlaylists:list", (items) => {
        if (Array.isArray(items)) setCustomPlaylists(items);
      });
      socket.emit("likes:list", (items) => {
        if (Array.isArray(items)) setLikedTracks(items);
      });
      socket.emit("dislikes:list", (items) => {
        if (Array.isArray(items)) setDislikedTracks(items);
      });
      socket.emit("stats:get", (s) => {
        if (s) setStats(s);
      });
    };

    const onDisconnect = () => {
      setIsConnected(false);
    };

    const onConnectError = (err: Error) => {
      setIsConnected(false);
      setLastError(err.message || "Bağlantı hatası");
    };

    const onStateSync = (newState: PlayerState) => {
      const receivedAt = Date.now();
      const posMs =
        typeof newState.positionMs === "number"
          ? newState.positionMs
          : Math.round((newState.position ?? 0) * 1000);
      setPlayerState((prev) => ({
        ...prev,
        ...newState,
        positionMs: posMs,
        receivedAt,
      }));
      setSyncSnapshot({
        trackId: newState.currentTrack?.id ?? null,
        positionMs: posMs,
        receivedAt,
        speed: newState.audioSettings?.speed ?? 1.0,
        isPlaying: Boolean(newState.isPlaying),
        voicePingMs: newState.voicePingMs ?? 0,
        rttMs: rttMsRef.current,
      });
    };

    const onSyncTick = (tick: SyncTickPayload) => {
      const receivedAt = Date.now();
      setSyncSnapshot({
        trackId: tick.trackId,
        positionMs: tick.positionMs,
        receivedAt,
        speed: tick.speed,
        isPlaying: tick.isPlaying,
        voicePingMs: tick.voicePingMs,
        rttMs: rttMsRef.current,
      });
    };

    const onPlaylistsUpdated = (items: SavedPlaylist[]) => {
      setSavedPlaylists(items);
    };

    const onCustomPlaylistsUpdated = (items: CustomPlaylist[]) => {
      setCustomPlaylists(items);
    };

    const onLikesUpdated = (items: LikedTrack[]) => {
      setLikedTracks(items);
    };

    const onDislikesUpdated = (items: DislikedTrack[]) => {
      setDislikedTracks(items);
    };

    const onUsersUpdated = (users: ConnectedUser[]) => {
      setConnectedUsers(users);
    };

    const onStatsUpdated = (updated: ListeningStats) => {
      setStats(updated);
    };

    const onActivityNotice = (notice: ActivityNotice) => {
      setNotices((prev) => [...prev.slice(-3), notice]);
      window.setTimeout(() => {
        setNotices((prev) => prev.filter((n) => n.id !== notice.id));
      }, 4000);
    };

    const onError = (error: { message: string }) => {
      setLastError(error.message);
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("state:sync", onStateSync);
    socket.on("sync:tick", onSyncTick);
    socket.on("playlists:updated", onPlaylistsUpdated);
    socket.on("customPlaylists:updated", onCustomPlaylistsUpdated);
    socket.on("likes:updated", onLikesUpdated);
    socket.on("dislikes:updated", onDislikesUpdated);
    socket.on("users:updated", onUsersUpdated);
    socket.on("activity:notice", onActivityNotice);
    socket.on("stats:updated", onStatsUpdated);
    socket.on("error", onError);

    return () => {
      window.clearInterval(rttInterval);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("state:sync", onStateSync);
      socket.off("sync:tick", onSyncTick);
      socket.off("playlists:updated", onPlaylistsUpdated);
      socket.off("customPlaylists:updated", onCustomPlaylistsUpdated);
      socket.off("likes:updated", onLikesUpdated);
      socket.off("dislikes:updated", onDislikesUpdated);
      socket.off("users:updated", onUsersUpdated);
      socket.off("activity:notice", onActivityNotice);
      socket.off("stats:updated", onStatsUpdated);
      socket.off("error", onError);
    };
  }, [pin, nickname]);

  // Smooth 250ms position ticker scaled by playback speed (for crisp lyric sync)
  useEffect(() => {
    if (positionTimerRef.current !== null) {
      clearInterval(positionTimerRef.current);
      positionTimerRef.current = null;
    }

    if (playerState.isPlaying && playerState.currentTrack) {
      const speed = playerState.audioSettings?.speed ?? 1.0;
      positionTimerRef.current = window.setInterval(() => {
        setPlayerState((prev) => {
          if (!prev.isPlaying || !prev.currentTrack) return prev;
          const nextPos = prev.position + 0.25 * speed;
          if (nextPos >= prev.currentTrack.duration) {
            return { ...prev, position: prev.currentTrack.duration };
          }
          return { ...prev, position: nextPos };
        });
      }, 250);
    }

    return () => {
      if (positionTimerRef.current !== null) {
        clearInterval(positionTimerRef.current);
      }
    };
  }, [
    playerState.isPlaying,
    playerState.currentTrack,
    playerState.audioSettings?.speed,
  ]);

  const search = useCallback((query: string): Promise<SearchResult[]> => {
    return new Promise((resolve) => {
      if (!query.trim()) {
        resolve([]);
        return;
      }
      socket.emit("track:search", query, (results) => {
        resolve(results || []);
      });
    });
  }, []);

  const addTrack = useCallback(
    (track: { uri: string; title?: string; artist?: string; thumbnail?: string; duration?: number }) => {
      socket.emit("track:add", { uri: track.uri });
    },
    []
  );

  const removeTrack = useCallback((trackId: string) => {
    socket.emit("track:remove", trackId);
  }, []);

  const moveTrack = useCallback((trackId: string, direction: "up" | "down") => {
    socket.emit("track:reorder", { trackId, direction });
  }, []);

  const reorderTrack = useCallback((fromIndex: number, toIndex: number) => {
    socket.emit("track:reorder", { fromIndex, toIndex });
  }, []);

  const play = useCallback(() => {
    setPlayerState((prev) => ({
      ...prev,
      isPlaying: true,
      paused: false,
      receivedAt: Date.now(),
    }));
    socket.emit("player:togglePause");
  }, []);

  const pause = useCallback(() => {
    setPlayerState((prev) => ({
      ...prev,
      isPlaying: false,
      paused: true,
      positionMs: Math.round(prev.position * 1000),
      receivedAt: Date.now(),
    }));
    socket.emit("player:togglePause");
  }, []);

  const skip = useCallback(() => {
    socket.emit("player:skip");
  }, []);

  const previous = useCallback(() => {
    socket.emit("player:previous");
  }, []);

  const shuffle = useCallback(() => {
    socket.emit("player:shuffle");
  }, []);

  const cycleLoop = useCallback((mode?: LoopMode) => {
    socket.emit("player:loop", mode);
  }, []);

  const toggleAutoplay = useCallback((enabled?: boolean) => {
    socket.emit("player:autoplay", enabled);
  }, []);

  const setAudioFilter = useCallback((preset: AudioFilterPreset) => {
    socket.emit("player:filter", preset);
  }, []);

  const updateNickname = useCallback((nextNick: string) => {
    socket.emit("user:setNickname", nextNick);
  }, []);

  const getExploreFeed = useCallback((force = false): Promise<ExploreFeed> => {
    return new Promise((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({
            personalizedTracks: [],
            rediscoverTracks: [],
            trendingTracks: [],
            playlists: [],
          });
        }
      }, 8000);

      socket.emit("browse:explore", { force }, (feed) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(
            feed || {
              personalizedTracks: [],
              rediscoverTracks: [],
              trendingTracks: [],
              playlists: [],
            }
          );
        }
      });
    });
  }, []);

  const getCasePool = useCallback((): Promise<CaseTrackItem[]> => {
    return new Promise((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve([]);
        }
      }, 9000);

      socket.emit("browse:casePool", (items) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(Array.isArray(items) ? items : []);
        }
      });
    });
  }, []);

  const seek = useCallback((position: number) => {
    setPlayerState((prev) => ({
      ...prev,
      position,
      positionMs: Math.round(position * 1000),
      receivedAt: Date.now(),
    }));
    socket.emit("player:seek", position);
  }, []);

  const setVolume = useCallback((volume: number) => {
    setPlayerState((prev) => ({ ...prev, volume }));
    socket.emit("player:volume", volume);
  }, []);

  const browseSearch = useCallback(
    (query: string): Promise<BrowseSearchResult> => {
      return new Promise((resolve) => {
        if (!query.trim()) {
          resolve({ tracks: [], artists: [], playlists: [] });
          return;
        }
        socket.emit("browse:search", query, (results) => {
          resolve(results || { tracks: [], artists: [], playlists: [] });
        });
      });
    },
    []
  );

  const searchVideos = useCallback(
    (query: string): Promise<VideoSearchResult[]> => {
      return new Promise((resolve) => {
        if (!query.trim()) {
          resolve([]);
          return;
        }
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve([]);
          }
        }, 12000);
        socket.emit("browse:videos", query, (results) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(Array.isArray(results) ? results : []);
          }
        });
      });
    },
    []
  );

  const getArtistProfile = useCallback(
    (artistId: string): Promise<ArtistProfile | null> => {
      return new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 12000);
        socket.emit("browse:artist", artistId, (profile) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(profile ?? null);
          }
        });
      });
    },
    []
  );

  const getAllArtistSongs = useCallback(
    (playlistId: string): Promise<ArtistSong[]> => {
      return new Promise((resolve) => {
        if (!playlistId) {
          resolve([]);
          return;
        }
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve([]);
          }
        }, 15000);
        socket.emit("browse:artistAllSongs", { playlistId }, (songs) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(Array.isArray(songs) ? songs : []);
          }
        });
      });
    },
    []
  );

  const resolveArtist = useCallback(
    (payload: {
      artist?: string;
      artistId?: string;
      title?: string;
      uri?: string;
    }): Promise<ResolvedArtist | null> => {
      return new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 10000);
        socket.emit("browse:resolveArtist", payload, (artist) => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(artist ?? null);
          }
        });
      });
    },
    []
  );

  const getPlaylistDetails = useCallback(
    (idOrUrl: string, isAlbum?: boolean): Promise<PlaylistDetails | null> => {
      return new Promise((resolve) => {
        socket.emit("browse:playlist", { idOrUrl, isAlbum }, (details) => {
          resolve(details ?? null);
        });
      });
    },
    []
  );

  const addTracks = useCallback((uris: string[]): Promise<boolean> => {
    return new Promise((resolve) => {
      if (uris.length === 0) {
        resolve(false);
        return;
      }
      socket.emit("track:addMany", uris, (ack) => {
        resolve(Boolean(ack?.ok));
      });
    });
  }, []);

  const playNow = useCallback(
    (payload: { trackId?: string; uri?: string }): Promise<boolean> => {
      return new Promise((resolve) => {
        socket.emit("track:playNow", payload, (ack) => {
          resolve(Boolean(ack?.ok));
        });
      });
    },
    []
  );

  const savePlaylist = useCallback(
    (
      urlOrId: string
    ): Promise<{ ok: boolean; playlist?: SavedPlaylist; error?: string }> => {
      return new Promise((resolve) => {
        socket.emit("playlists:save", urlOrId, (res) => {
          resolve(res);
        });
      });
    },
    []
  );

  const deletePlaylist = useCallback((id: string) => {
    socket.emit("playlists:delete", id);
  }, []);

  const getAutoPlaylist = useCallback(
    (minPlays?: number): Promise<AutoPlaylist | null> => {
      return new Promise((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 8000);

        socket.emit(
          "playlists:auto",
          minPlays !== undefined ? { minPlays } : {},
          (playlist) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(playlist ?? null);
            }
          }
        );
      });
    },
    []
  );

  const playNextTrack = useCallback(
    (payload: string | { uri: string; requester?: string }) => {
      socket.emit("track:playNext", payload);
    },
    []
  );

  const clearQueue = useCallback(() => {
    socket.emit("queue:clear");
  }, []);

  const deduplicateQueue = useCallback(() => {
    socket.emit("queue:deduplicate");
  }, []);

  const toggleLike = useCallback(
    (track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail: string;
      uri: string;
      duration: number;
    }) => {
      socket.emit("likes:toggle", track);
    },
    []
  );

  const setAudioSettings = useCallback((settings: CustomAudioSettings) => {
    setPlayerState((prev) => ({
      ...prev,
      audioFilter: settings.preset,
      audioSettings: settings,
    }));
    socket.emit("player:audioSettings", settings);
  }, []);

  const dismissExploreTrack = useCallback(
    (track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail?: string;
      uri?: string;
      duration?: number;
    }) => {
      socket.emit("explore:dismiss", track);
    },
    []
  );

  const toggleDislike = useCallback(
    (track: {
      id?: string;
      title: string;
      artist: string;
      thumbnail?: string;
      uri?: string;
      duration?: number;
    }) => {
      socket.emit("dislikes:toggle", track);
    },
    []
  );

  const createCustomPlaylist = useCallback(
    (payload: {
      name: string;
      description?: string;
      thumbnail?: string;
      tracks?: Array<Omit<CustomPlaylistTrack, "addedAt">>;
    }): Promise<{ ok: boolean; playlist?: CustomPlaylist; error?: string }> => {
      return new Promise((resolve) => {
        socket.emit("customPlaylists:create", payload, (res) => {
          resolve(res ?? { ok: false, error: "Sunucu yanıt vermedi." });
        });
      });
    },
    []
  );

  const updateCustomPlaylist = useCallback(
    (payload: { id: string; name: string; description?: string }) => {
      socket.emit("customPlaylists:update", payload);
    },
    []
  );

  const deleteCustomPlaylist = useCallback((id: string) => {
    socket.emit("customPlaylists:delete", id);
  }, []);

  const addTrackToCustomPlaylist = useCallback(
    (
      playlistId: string,
      track: Omit<CustomPlaylistTrack, "addedAt">
    ) => {
      socket.emit("customPlaylists:addTrack", { playlistId, track });
    },
    []
  );

  const removeTrackFromCustomPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      socket.emit("customPlaylists:removeTrack", { playlistId, trackId });
    },
    []
  );

  const reorderCustomPlaylistTrack = useCallback(
    (playlistId: string, fromIndex: number, toIndex: number) => {
      socket.emit("customPlaylists:reorderTrack", {
        playlistId,
        fromIndex,
        toIndex,
      });
    },
    []
  );

  const getLyrics = useCallback(
    (payload: {
      uri?: string;
      title: string;
      artist: string;
      duration?: number;
    }): Promise<LyricsResult | null> => {
      return new Promise((resolve) => {
        socket.emit("track:lyrics", payload, (result) => {
          resolve(result ?? null);
        });
      });
    },
    []
  );

  return {
    playerState,
    syncSnapshot,
    savedPlaylists,
    customPlaylists,
    likedTracks,
    dislikedTracks,
    stats,
    connectedUsers,
    notices,
    isConnected,
    lastError,
    clearError: () => setLastError(null),
    search,
    browseSearch,
    searchVideos,
    getArtistProfile,
    getAllArtistSongs,
    resolveArtist,
    getPlaylistDetails,
    getExploreFeed,
    getCasePool,
    addTrack,
    addTracks,
    playNow,
    playNextTrack,
    clearQueue,
    deduplicateQueue,
    toggleLike,
    toggleDislike,
    dismissExploreTrack,
    createCustomPlaylist,
    updateCustomPlaylist,
    deleteCustomPlaylist,
    addTrackToCustomPlaylist,
    removeTrackFromCustomPlaylist,
    reorderCustomPlaylistTrack,
    removeTrack,
    moveTrack,
    reorderTrack,
    play,
    pause,
    skip,
    previous,
    shuffle,
    cycleLoop,
    toggleAutoplay,
    setAudioFilter,
    setAudioSettings,
    seek,
    setVolume,
    savePlaylist,
    deletePlaylist,
    getAutoPlaylist,
    getLyrics,
    updateNickname,
  };
}
