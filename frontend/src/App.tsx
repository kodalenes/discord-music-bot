import { useState, useEffect, useCallback, useRef } from "react";
import {
  Wifi,
  WifiOff,
  LogOut,
  ListMusic,
  Radio,
  Compass,
  Users,
  BarChart3,
  Heart,
  Headphones,
  Link2,
  Play,
  ListPlus,
  Plus,
  X,
  Sparkles,
  SlidersHorizontal,
  ChevronRight,
  MonitorPlay,
} from "lucide-react";
import { PinModal } from "./components/PinModal";
import { SearchBar } from "./components/SearchBar";
import { VoiceAssistantControl } from "./components/VoiceAssistantControl";
import { Queue } from "./components/Queue";
import { PlayerBar } from "./components/PlayerBar";
import { FullPlayer } from "./components/FullPlayer";
import { ArtistView } from "./components/ArtistView";
import { PlaylistView } from "./components/PlaylistView";
import { SavedPlaylists } from "./components/SavedPlaylists";
import { ExploreView } from "./components/ExploreView";
import { StatsView } from "./components/StatsView";
import { LikedTracksView } from "./components/LikedTracksView";
import { AudioStudioModal } from "./components/AudioStudioModal";
import { CaseOpeningModal } from "./components/CaseOpeningModal";
import { CustomPlaylistView } from "./components/CustomPlaylistView";
import { AutoPlaylistView } from "./components/AutoPlaylistView";
import { VideoPlayerView } from "./components/VideoPlayerView";
import { TrackMenuProvider, type ContextTrackInput } from "./components/TrackContextMenu";
import {
  ActionFeedbackProvider,
  useActionFeedback,
} from "./components/ActionFeedback";
import { useSocket } from "./hooks/useSocket";
import { useCoverPalette } from "./hooks/useCoverPalette";
import { rgbCss } from "./colorPalette";
import { isTrackLiked } from "./utils";
import type {
  ArtistProfile,
  AutoPlaylist,
  ExploreFeed,
  PlaylistDetails,
  SavedPlaylist,
} from "./types";

const PIN_STORAGE_KEY = "muzik_pin";
const NICKNAME_STORAGE_KEY = "muzik_nickname";

type ActiveView =
  | { kind: "queue" }
  | { kind: "video" }
  | { kind: "explore" }
  | { kind: "playlists" }
  | { kind: "autoPlaylist" }
  | { kind: "customPlaylist"; playlistId: string }
  | { kind: "likes" }
  | { kind: "stats" }
  | { kind: "artist"; artistId: string }
  | { kind: "playlist"; idOrUrl: string; isAlbum?: boolean };

export default function App() {
  const [pin, setPin] = useState<string | null>(() => {
    return localStorage.getItem(PIN_STORAGE_KEY);
  });
  const [nickname, setNickname] = useState<string>(() => {
    return localStorage.getItem(NICKNAME_STORAGE_KEY) || "Misafir";
  });

  const [view, setView] = useState<ActiveView>({ kind: "queue" });
  const [artistProfile, setArtistProfile] = useState<ArtistProfile | null>(
    null
  );
  const [isLoadingArtist, setIsLoadingArtist] = useState(false);
  const [isLoadingMoreArtistSongs, setIsLoadingMoreArtistSongs] =
    useState(false);
  const [resolvingArtistLabel, setResolvingArtistLabel] = useState<
    string | null
  >(null);
  const [playlistDetails, setPlaylistDetails] =
    useState<PlaylistDetails | null>(null);
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false);
  const [exploreFeed, setExploreFeed] = useState<ExploreFeed | null>(null);
  const [isLoadingExplore, setIsLoadingExplore] = useState(false);
  const [autoPlaylist, setAutoPlaylist] = useState<AutoPlaylist | null>(null);
  const [isLoadingAutoPlaylist, setIsLoadingAutoPlaylist] = useState(false);
  const [autoMinPlays, setAutoMinPlays] = useState(4);
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);
  const [showUsersMenu, setShowUsersMenu] = useState(false);
  const [pastedUrl, setPastedUrl] = useState<string | null>(null);
  const [isAudioStudioOpen, setIsAudioStudioOpen] = useState(false);
  const [isCaseModalOpen, setIsCaseModalOpen] = useState(false);

  const socketApi = useSocket(pin, nickname);

  return (
    <ActionFeedbackProvider
      currentTrack={socketApi.playerState.currentTrack}
      isPlaying={socketApi.playerState.isPlaying}
    >
      <AppShell
        pin={pin}
        setPin={setPin}
        nickname={nickname}
        setNickname={setNickname}
        view={view}
        setView={setView}
        artistProfile={artistProfile}
        setArtistProfile={setArtistProfile}
        isLoadingArtist={isLoadingArtist}
        setIsLoadingArtist={setIsLoadingArtist}
        isLoadingMoreArtistSongs={isLoadingMoreArtistSongs}
        setIsLoadingMoreArtistSongs={setIsLoadingMoreArtistSongs}
        resolvingArtistLabel={resolvingArtistLabel}
        setResolvingArtistLabel={setResolvingArtistLabel}
        playlistDetails={playlistDetails}
        setPlaylistDetails={setPlaylistDetails}
        isLoadingPlaylist={isLoadingPlaylist}
        setIsLoadingPlaylist={setIsLoadingPlaylist}
        exploreFeed={exploreFeed}
        setExploreFeed={setExploreFeed}
        isLoadingExplore={isLoadingExplore}
        setIsLoadingExplore={setIsLoadingExplore}
        autoPlaylist={autoPlaylist}
        setAutoPlaylist={setAutoPlaylist}
        isLoadingAutoPlaylist={isLoadingAutoPlaylist}
        setIsLoadingAutoPlaylist={setIsLoadingAutoPlaylist}
        autoMinPlays={autoMinPlays}
        setAutoMinPlays={setAutoMinPlays}
        isFullPlayerOpen={isFullPlayerOpen}
        setIsFullPlayerOpen={setIsFullPlayerOpen}
        showUsersMenu={showUsersMenu}
        setShowUsersMenu={setShowUsersMenu}
        pastedUrl={pastedUrl}
        setPastedUrl={setPastedUrl}
        isAudioStudioOpen={isAudioStudioOpen}
        setIsAudioStudioOpen={setIsAudioStudioOpen}
        isCaseModalOpen={isCaseModalOpen}
        setIsCaseModalOpen={setIsCaseModalOpen}
        socketApi={socketApi}
      />
    </ActionFeedbackProvider>
  );
}

interface AppShellProps {
  pin: string | null;
  setPin: React.Dispatch<React.SetStateAction<string | null>>;
  nickname: string;
  setNickname: React.Dispatch<React.SetStateAction<string>>;
  view: ActiveView;
  setView: React.Dispatch<React.SetStateAction<ActiveView>>;
  artistProfile: ArtistProfile | null;
  setArtistProfile: React.Dispatch<React.SetStateAction<ArtistProfile | null>>;
  isLoadingArtist: boolean;
  setIsLoadingArtist: React.Dispatch<React.SetStateAction<boolean>>;
  isLoadingMoreArtistSongs: boolean;
  setIsLoadingMoreArtistSongs: React.Dispatch<React.SetStateAction<boolean>>;
  resolvingArtistLabel: string | null;
  setResolvingArtistLabel: React.Dispatch<React.SetStateAction<string | null>>;
  playlistDetails: PlaylistDetails | null;
  setPlaylistDetails: React.Dispatch<
    React.SetStateAction<PlaylistDetails | null>
  >;
  isLoadingPlaylist: boolean;
  setIsLoadingPlaylist: React.Dispatch<React.SetStateAction<boolean>>;
  exploreFeed: ExploreFeed | null;
  setExploreFeed: React.Dispatch<React.SetStateAction<ExploreFeed | null>>;
  isLoadingExplore: boolean;
  setIsLoadingExplore: React.Dispatch<React.SetStateAction<boolean>>;
  autoPlaylist: AutoPlaylist | null;
  setAutoPlaylist: React.Dispatch<React.SetStateAction<AutoPlaylist | null>>;
  isLoadingAutoPlaylist: boolean;
  setIsLoadingAutoPlaylist: React.Dispatch<React.SetStateAction<boolean>>;
  autoMinPlays: number;
  setAutoMinPlays: React.Dispatch<React.SetStateAction<number>>;
  isFullPlayerOpen: boolean;
  setIsFullPlayerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  showUsersMenu: boolean;
  setShowUsersMenu: React.Dispatch<React.SetStateAction<boolean>>;
  pastedUrl: string | null;
  setPastedUrl: React.Dispatch<React.SetStateAction<string | null>>;
  isAudioStudioOpen: boolean;
  setIsAudioStudioOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isCaseModalOpen: boolean;
  setIsCaseModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  socketApi: ReturnType<typeof useSocket>;
}

function AppShell({
  pin,
  setPin,
  nickname,
  setNickname,
  view,
  setView,
  artistProfile,
  setArtistProfile,
  isLoadingArtist,
  setIsLoadingArtist,
  isLoadingMoreArtistSongs,
  setIsLoadingMoreArtistSongs,
  resolvingArtistLabel,
  setResolvingArtistLabel,
  playlistDetails,
  setPlaylistDetails,
  isLoadingPlaylist,
  setIsLoadingPlaylist,
  exploreFeed,
  setExploreFeed,
  isLoadingExplore,
  setIsLoadingExplore,
  autoPlaylist,
  setAutoPlaylist,
  isLoadingAutoPlaylist,
  setIsLoadingAutoPlaylist,
  autoMinPlays,
  setAutoMinPlays,
  isFullPlayerOpen,
  setIsFullPlayerOpen,
  showUsersMenu,
  setShowUsersMenu,
  pastedUrl,
  setPastedUrl,
  isAudioStudioOpen,
  setIsAudioStudioOpen,
  isCaseModalOpen,
  setIsCaseModalOpen,
  socketApi,
}: AppShellProps) {
  const { registerQueueTarget, queuePulseTick, triggerQueueFly } =
    useActionFeedback();

  const {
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
    clearError,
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
  } = socketApi;

  const coverPalette = useCoverPalette(playerState.currentTrack);
  const queueBadgeKey = `${playerState.queue.length}-${queuePulseTick}`;

  useEffect(() => {
    if (pin) {
      localStorage.setItem(PIN_STORAGE_KEY, pin);
    }
  }, [pin]);

  useEffect(() => {
    if (nickname) {
      localStorage.setItem(NICKNAME_STORAGE_KEY, nickname);
    }
  }, [nickname]);

  const handleLogin = (enteredPin: string, enteredNickname: string) => {
    setNickname(enteredNickname);
    setPin(enteredPin);
    clearError();
  };

  const handleLogout = () => {
    localStorage.removeItem(PIN_STORAGE_KEY);
    setPin(null);
    clearError();
  };

  const navigateTo = useCallback(
    (nextView: ActiveView, fullPlayer = false) => {
      setView(nextView);
      setIsFullPlayerOpen(fullPlayer);
      window.history.pushState(
        { view: nextView, fullPlayer },
        "",
        fullPlayer
          ? "#player"
          : nextView.kind === "queue"
            ? "#queue"
            : nextView.kind === "video"
              ? "#video"
              : nextView.kind === "explore"
              ? "#explore"
              : nextView.kind === "playlists"
                ? "#playlists"
                : nextView.kind === "autoPlaylist"
                  ? "#auto-playlist"
                  : nextView.kind === "customPlaylist"
                  ? `#custom-playlist/${nextView.playlistId}`
                  : nextView.kind === "likes"
                    ? "#likes"
                    : nextView.kind === "stats"
                      ? "#stats"
                      : nextView.kind === "artist"
                        ? `#artist/${nextView.artistId}`
                        : `#playlist/${nextView.idOrUrl}`
      );
    },
    []
  );

  // Global Ctrl+V link paste detector
  useEffect(() => {
    if (!pin) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData("text")?.trim() ?? "";
      if (
        /^https?:\/\/(www\.|music\.|m\.)?(youtube\.com|youtu\.be|open\.spotify\.com)\//i.test(
          text
        )
      ) {
        e.preventDefault();
        setPastedUrl(text);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [pin]);

  const loadExplore = useCallback(
    async (force = false) => {
      if (!force && exploreFeed) return;
      setIsLoadingExplore(true);
      const feed = await getExploreFeed(force);
      setExploreFeed(feed);
      setIsLoadingExplore(false);
    },
    [exploreFeed, getExploreFeed]
  );

  const handleOpenExplore = useCallback(
    (pushHistory = true) => {
      if (pushHistory) {
        navigateTo({ kind: "explore" }, false);
      } else {
        setView({ kind: "explore" });
      }
      void loadExplore(false);
    },
    [loadExplore, navigateTo]
  );

  const loadAutoPlaylist = useCallback(
    async (minPlays = autoMinPlays) => {
      setIsLoadingAutoPlaylist(true);
      const pl = await getAutoPlaylist(minPlays);
      if (pl) {
        setAutoPlaylist(pl);
      }
      setIsLoadingAutoPlaylist(false);
      return pl;
    },
    [autoMinPlays, getAutoPlaylist, setAutoPlaylist, setIsLoadingAutoPlaylist]
  );

  const handleOpenAutoPlaylist = useCallback(
    (pushHistory = true) => {
      setAutoMinPlays(4);
      if (pushHistory) {
        navigateTo({ kind: "autoPlaylist" }, false);
      } else {
        setView({ kind: "autoPlaylist" });
      }
      void loadAutoPlaylist(4);
    },
    [loadAutoPlaylist, navigateTo, setAutoMinPlays, setView]
  );

  const handlePlayAutoPlaylistRandom = useCallback(
    async (minPlays = 4) => {
      const fresh = await getAutoPlaylist(minPlays);
      if (!fresh || fresh.tracks.length === 0) return;
      if (minPlays === autoMinPlays) {
        setAutoPlaylist(fresh);
      }
      const uris = fresh.tracks.map((t) => t.uri).filter(Boolean);
      const [first, ...rest] = uris;
      if (!first) return;
      await playNow({ uri: first });
      if (rest.length > 0) {
        void addTracks(rest);
      }
    },
    [addTracks, autoMinPlays, getAutoPlaylist, playNow, setAutoPlaylist]
  );

  const handleSaveAutoAsCustomPlaylist = useCallback(
    async (pl: AutoPlaylist) => {
      const res = await createCustomPlaylist({
        name: pl.name,
        description: pl.description,
        thumbnail: pl.tracks[0]?.thumbnail || "",
        tracks: pl.tracks.map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          uri: t.uri,
          duration: t.duration,
        })),
      });
      if (res.ok && res.playlist) {
        navigateTo({ kind: "customPlaylist", playlistId: res.playlist.id });
      }
    },
    [createCustomPlaylist, navigateTo]
  );

  // Keep auto-playlist preview fresh when viewing Listelerim
  useEffect(() => {
    if (!isConnected || view.kind !== "playlists") return;
    void loadAutoPlaylist(4);
  }, [isConnected, view.kind, stats.totalPlays, loadAutoPlaylist]);

  const handleCloneSavedPlaylist = useCallback(
    async (pl: SavedPlaylist) => {
      const details = await getPlaylistDetails(pl.id, false);
      const res = await createCustomPlaylist({
        name: pl.title,
        description: pl.author ? `${pl.author} listesinden kopyalandı` : "",
        thumbnail: pl.thumbnail,
        tracks: (details?.tracks ?? []).map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          uri: t.uri,
          duration: t.duration,
        })),
      });
      if (res.ok && res.playlist) {
        navigateTo({ kind: "customPlaylist", playlistId: res.playlist.id });
      }
    },
    [createCustomPlaylist, getPlaylistDetails, navigateTo]
  );

  const handleClonePlaylistDetails = useCallback(
    async (details: PlaylistDetails) => {
      const res = await createCustomPlaylist({
        name: details.title,
        description: details.author
          ? `${details.author} listesinden kopyalandı`
          : "",
        thumbnail: details.thumbnail,
        tracks: details.tracks.map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          thumbnail: t.thumbnail,
          uri: t.uri,
          duration: t.duration,
        })),
      });
      if (res.ok && res.playlist) {
        navigateTo({ kind: "customPlaylist", playlistId: res.playlist.id });
      }
    },
    [createCustomPlaylist, navigateTo]
  );

  const artistRequestIdRef = useRef(0);

  const handleOpenArtist = useCallback(
    async (artistId: string, pushHistory = true) => {
      const requestId = ++artistRequestIdRef.current;
      const nextView: ActiveView = { kind: "artist", artistId };
      if (pushHistory) {
        navigateTo(nextView, false);
      } else {
        setView(nextView);
      }
      setResolvingArtistLabel(null);
      setArtistProfile(null);
      setIsLoadingArtist(true);
      setIsLoadingMoreArtistSongs(false);

      const profile = await getArtistProfile(artistId);
      if (artistRequestIdRef.current !== requestId) return;

      setArtistProfile(profile);
      setIsLoadingArtist(false);

      if (profile?.hasMoreSongs && profile.allSongsPlaylistId) {
        setIsLoadingMoreArtistSongs(true);
        const allSongs = await getAllArtistSongs(profile.allSongsPlaylistId);
        if (artistRequestIdRef.current !== requestId) return;

        if (allSongs.length > 0) {
          setArtistProfile((prev) => {
            if (!prev || prev.id !== profile.id) return prev;
            const seen = new Set<string>();
            const merged = [...prev.topSongs, ...allSongs].filter((s) => {
              if (seen.has(s.id)) return false;
              seen.add(s.id);
              return true;
            });
            return {
              ...prev,
              topSongs: merged,
              hasMoreSongs: false,
            };
          });
        }
        setIsLoadingMoreArtistSongs(false);
      }
    },
    [
      getArtistProfile,
      getAllArtistSongs,
      navigateTo,
      setArtistProfile,
      setIsLoadingArtist,
      setIsLoadingMoreArtistSongs,
      setResolvingArtistLabel,
    ]
  );

  const handleGoToArtist = useCallback(
    async (track: ContextTrackInput) => {
      if (track.artistId && track.artistId.startsWith("UC")) {
        void handleOpenArtist(track.artistId, true);
        return;
      }

      const requestId = ++artistRequestIdRef.current;
      const label = track.artist?.trim() || track.title?.trim() || "Sanatçı";
      const pendingView: ActiveView = {
        kind: "artist",
        artistId: `resolve:${encodeURIComponent(label)}`,
      };
      navigateTo(pendingView, false);
      setArtistProfile(null);
      setResolvingArtistLabel(label);
      setIsLoadingArtist(true);
      setIsLoadingMoreArtistSongs(false);

      const resolved = await resolveArtist({
        artist: track.artist,
        artistId: track.artistId,
        title: track.title,
        uri: track.uri,
      });
      if (artistRequestIdRef.current !== requestId) return;

      if (!resolved) {
        setIsLoadingArtist(false);
        return;
      }

      const finalView: ActiveView = { kind: "artist", artistId: resolved.id };
      window.history.replaceState(
        { view: finalView, fullPlayer: false },
        "",
        `#artist/${resolved.id}`
      );
      void handleOpenArtist(resolved.id, false);
    },
    [
      handleOpenArtist,
      navigateTo,
      resolveArtist,
      setArtistProfile,
      setIsLoadingArtist,
      setIsLoadingMoreArtistSongs,
      setResolvingArtistLabel,
    ]
  );

  const handleOpenPlaylist = useCallback(
    async (idOrUrl: string, isAlbum?: boolean, pushHistory = true) => {
      const nextView: ActiveView = { kind: "playlist", idOrUrl, isAlbum };
      if (pushHistory) {
        navigateTo(nextView, false);
      } else {
        setView(nextView);
      }
      setPlaylistDetails(null);
      setIsLoadingPlaylist(true);
      const details = await getPlaylistDetails(idOrUrl, isAlbum);
      setPlaylistDetails(details);
      setIsLoadingPlaylist(false);
    },
    [getPlaylistDetails, navigateTo]
  );

  // Browser Back / Forward navigation support
  useEffect(() => {
    if (!window.history.state?.view) {
      window.history.replaceState(
        { view: { kind: "queue" }, fullPlayer: false },
        "",
        "#queue"
      );
    }

    const onPopState = (event: PopStateEvent) => {
      const state = event.state as
        | { view?: ActiveView; fullPlayer?: boolean }
        | null;
      if (!state?.view) {
        setView({ kind: "queue" });
        setIsFullPlayerOpen(false);
        return;
      }

      setIsFullPlayerOpen(Boolean(state.fullPlayer));
      const target = state.view;
      if (target.kind === "artist") {
        if (!target.artistId.startsWith("resolve:")) {
          void handleOpenArtist(target.artistId, false);
        }
      } else if (target.kind === "playlist") {
        void handleOpenPlaylist(target.idOrUrl, target.isAlbum, false);
      } else if (target.kind === "explore") {
        handleOpenExplore(false);
      } else if (target.kind === "autoPlaylist") {
        handleOpenAutoPlaylist(false);
      } else {
        setView(target);
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [
    handleOpenArtist,
    handleOpenPlaylist,
    handleOpenExplore,
    handleOpenAutoPlaylist,
  ]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (!pin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        if (playerState.isPlaying) {
          pause();
        } else {
          play();
        }
      } else if (
        e.shiftKey &&
        (e.key === "N" || e.key === "n" || e.key === "ArrowRight")
      ) {
        e.preventDefault();
        skip();
      } else if (
        e.shiftKey &&
        (e.key === "P" || e.key === "p" || e.key === "ArrowLeft")
      ) {
        e.preventDefault();
        previous();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pin, playerState.isPlaying, play, pause, skip, previous]);

  // Windows / OS Media Session API integration
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    const track = playerState.currentTrack;
    if (track) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: "TARmusic",
        artwork: track.thumbnail
          ? [{ src: track.thumbnail, sizes: "512x512", type: "image/jpeg" }]
          : [{ src: "/Ikarus_Logo.webp", sizes: "512x512", type: "image/webp" }],
      });
      navigator.mediaSession.playbackState = playerState.isPlaying
        ? "playing"
        : "paused";
    } else {
      navigator.mediaSession.playbackState = "none";
    }

    navigator.mediaSession.setActionHandler("play", play);
    navigator.mediaSession.setActionHandler("pause", pause);
    navigator.mediaSession.setActionHandler("nexttrack", skip);
    navigator.mediaSession.setActionHandler("previoustrack", previous);
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        seek(Math.floor(details.seekTime));
      }
    });
  }, [
    playerState.currentTrack,
    playerState.isPlaying,
    play,
    pause,
    skip,
    previous,
    seek,
  ]);

  if (!pin) {
    return (
      <PinModal
        initialNickname={nickname === "Misafir" ? "" : nickname}
        onSuccess={handleLogin}
        error={lastError}
      />
    );
  }

  const viewKey =
    view.kind === "artist"
      ? `artist-${view.artistId}`
      : view.kind === "playlist"
        ? `playlist-${view.idOrUrl}`
        : view.kind === "customPlaylist"
          ? `custom-${view.playlistId}`
          : view.kind;

  const navItems = [
    {
      id: "queue",
      label: "Sahne & Kuyruk",
      icon: Radio,
      active: view.kind === "queue",
      count: playerState.queue.length,
      isQueue: true,
      onClick: () => navigateTo({ kind: "queue" }, false),
    },
    {
      id: "video",
      label: "Video",
      icon: MonitorPlay,
      active: view.kind === "video",
      onClick: () => navigateTo({ kind: "video" }, false),
    },
    {
      id: "explore",
      label: "Keşfet",
      icon: Compass,
      active: view.kind === "explore",
      onClick: () => handleOpenExplore(true),
    },
    {
      id: "playlists",
      label: "Listelerim",
      icon: ListMusic,
      active:
        view.kind === "playlists" ||
        view.kind === "customPlaylist" ||
        view.kind === "autoPlaylist",
      count: savedPlaylists.length + customPlaylists.length,
      onClick: () => navigateTo({ kind: "playlists" }, false),
    },
    {
      id: "likes",
      label: "Beğendiklerim",
      icon: Heart,
      active: view.kind === "likes",
      count: likedTracks.length,
      heart: true,
      onClick: () => navigateTo({ kind: "likes" }, false),
    },
    {
      id: "stats",
      label: "İstatistikler",
      icon: BarChart3,
      active: view.kind === "stats",
      onClick: () => navigateTo({ kind: "stats" }, false),
    },
  ];

  const primaryColor = rgbCss(coverPalette.primary);
  const highlightColor = rgbCss(coverPalette.highlight);

  return (
    <TrackMenuProvider
      likedTracks={likedTracks}
      dislikedTracks={dislikedTracks}
      customPlaylists={customPlaylists}
      onPlayNow={(uri) => void playNow({ uri })}
      onPlayNext={(uri) => playNextTrack({ uri })}
      onAddTrack={(uri) => addTrack({ uri })}
      onToggleLike={(track) => toggleLike(track)}
      onToggleDislike={(track) => {
        toggleDislike(track);
        setExploreFeed((prev) =>
          prev
            ? {
                ...prev,
                personalizedTracks: prev.personalizedTracks.filter(
                  (t) =>
                    !(
                      t.title.toLowerCase() === track.title.toLowerCase() &&
                      t.artist.toLowerCase() === track.artist.toLowerCase()
                    )
                ),
                rediscoverTracks: prev.rediscoverTracks.filter(
                  (t) =>
                    !(
                      t.title.toLowerCase() === track.title.toLowerCase() &&
                      t.artist.toLowerCase() === track.artist.toLowerCase()
                    )
                ),
              }
            : prev
        );
      }}
      onAddToCustomPlaylist={addTrackToCustomPlaylist}
      onCreateCustomPlaylistWithTrack={async (name, track) => {
        await createCustomPlaylist({ name, tracks: [track] });
      }}
      onRemoveFromCustomPlaylist={removeTrackFromCustomPlaylist}
      onRemoveFromQueue={removeTrack}
      onGoToArtist={(track) => void handleGoToArtist(track)}
    >
      <div className="relative min-h-[100dvh] bg-[#060608] text-[#F5F4F0] flex selection:bg-rose-500/30 selection:text-white overflow-x-clip">
        {/* Ambient Cover-Harmonized Stage Wash */}
        <div
          className="pointer-events-none fixed inset-0 transition-all duration-1000 opacity-50 z-0"
          style={{
            background: playerState.currentTrack
              ? `radial-gradient(ellipse 65% 45% at 62% 0%, ${rgbCss(coverPalette.primary, 0.18)} 0%, ${rgbCss(coverPalette.secondary, 0.08)} 48%, transparent 100%)`
              : "radial-gradient(ellipse 60% 45% at 62% 0%, rgba(225, 29, 72, 0.1) 0%, transparent 100%)",
          }}
        />

        {/* Desktop Left Studio Sidebar Rail (Fixed!) */}
        <aside className="hidden lg:flex flex-col w-64 xl:w-72 shrink-0 fixed inset-y-0 left-0 pb-24 border-r border-white/[0.08] bg-[#09090D]/92 backdrop-blur-2xl z-30 overflow-y-auto">
          {/* Brand Header */}
          <div className="p-5 pb-4 border-b border-white/[0.06]">
            <button
              onClick={() => navigateTo({ kind: "queue" }, false)}
              className="flex items-center gap-3 w-full text-left cursor-pointer group btn-tactile"
            >
              <div className="relative">
                <img
                  src="/Ikarus_Logo.webp"
                  alt="ikarusgg"
                  className="w-10 h-10 rounded-xl object-cover shadow-lg border border-white/15 group-hover:scale-105 transition-transform"
                />
                {playerState.isPlaying && (
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#09090D] animate-pulse"
                    style={{ backgroundColor: highlightColor }}
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <span className="font-display font-bold tracking-tight text-xl text-[#F5F4F0] block leading-none">
                  TARmusic
                </span>
                <span className="text-[11px] text-neutral-500 block mt-1 font-mono">
                  ikarusgg.me
                </span>
              </div>
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isConnected
                    ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]"
                    : "bg-amber-400 animate-pulse"
                }`}
                title={isConnected ? "Bağlı" : "Bağlanıyor"}
              />
            </button>
          </div>

          {/* Primary Navigation Rail */}
          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={item.onClick}
                  className={`relative w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl text-xs font-semibold cursor-pointer btn-tactile group ${
                    item.active
                      ? "bg-[#F5F4F0] text-[#060608] shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
                      : "text-neutral-400 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        item.heart
                          ? item.active
                            ? "text-rose-500 fill-current"
                            : "text-rose-400"
                          : ""
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>

                  {typeof item.count === "number" && (
                    <span
                      ref={item.isQueue ? registerQueueTarget : undefined}
                      key={item.isQueue ? `q-${queueBadgeKey}` : item.id}
                      className={`px-2 py-0.5 rounded-full font-mono text-[11px] tabular-nums ${
                        item.isQueue && queuePulseTick > 0 ? "animate-badge-bump" : ""
                      } ${
                        item.active
                          ? "bg-[#060608]/12 text-[#060608]"
                          : "bg-white/[0.07] text-neutral-300"
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Studio Feature Launchers */}
          <div className="px-3 py-2 space-y-2">
            <button
              onClick={() => setIsCaseModalOpen(true)}
              className="w-full p-3 rounded-2xl bg-gradient-to-br from-amber-500/20 via-orange-500/12 to-[#121218] hover:from-amber-500/30 hover:via-orange-500/20 border border-amber-400/35 text-left cursor-pointer btn-tactile group shadow-lg shadow-amber-500/5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-200">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300 group-hover:rotate-12 transition-transform" />
                  Şarkı Kasası Aç
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-amber-300/70 group-hover:translate-x-0.5 transition-transform" />
              </div>
              <p className="text-[11px] text-amber-100/60 mt-1">
                Zevkine göre sıradaki parçayı çek
              </p>
            </button>

            <button
              onClick={() => setIsAudioStudioOpen(true)}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-xs font-medium text-neutral-300 hover:text-white cursor-pointer btn-tactile"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal
                  className="w-3.5 h-3.5"
                  style={{
                    color:
                      playerState.audioFilter !== "off"
                        ? highlightColor
                        : "#9ca3af",
                  }}
                />
                <span>Ses Stüdyosu (EQ)</span>
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/[0.06] text-neutral-400">
                {playerState.audioFilter === "off"
                  ? "Normal"
                  : playerState.audioFilter}
              </span>
            </button>
          </div>

          {/* Live Room Presence Panel */}
          <div className="mt-auto p-3 border-t border-white/[0.06] space-y-2.5 overflow-y-auto">
            {playerState.voiceChannel && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-xs text-indigo-200">
                <Headphones className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span className="truncate flex-1 font-medium">
                  {playerState.voiceChannel.channelName}
                </span>
                <span className="font-mono text-[11px] text-indigo-300">
                  {playerState.voiceChannel.listenerCount}
                </span>
              </div>
            )}

            <div className="px-2 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-neutral-400">
                <span className="flex items-center gap-1.5 font-medium">
                  <Users className="w-3.5 h-3.5 text-rose-400" />
                  Odadakiler ({connectedUsers.length})
                </span>
                <button
                  onClick={() => setShowUsersMenu((prev) => !prev)}
                  className="text-neutral-400 hover:text-white underline cursor-pointer"
                >
                  {showUsersMenu ? "Kapat" : "Adım"}
                </button>
              </div>

              {showUsersMenu && (
                <input
                  type="text"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => {
                    setNickname(e.target.value);
                    updateNickname(e.target.value);
                  }}
                  placeholder="Takma adın..."
                  className="w-full bg-[#16161C] text-white text-xs px-2.5 py-1.5 rounded-xl border border-white/10 focus:border-rose-500 focus:outline-none animate-view-enter"
                />
              )}

              <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
                {connectedUsers.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center gap-2 text-xs text-neutral-300 px-2 py-1 rounded-lg bg-white/[0.03]"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="truncate">{u.nickname}</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.07] hover:border-rose-500/30 text-xs font-medium text-neutral-400 hover:text-rose-200 cursor-pointer btn-tactile"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>PIN Değiştir / Çıkış</span>
            </button>
          </div>
        </aside>

        {/* Right Main Column */}
        <div className="flex-1 min-w-0 flex flex-col relative z-10 lg:pl-64 xl:pl-72">
          {/* Live Activity Toast Notifications */}
          {notices.length > 0 && (
            <div className="fixed top-20 right-4 z-50 flex flex-col gap-2 pointer-events-none max-w-xs">
              {notices.map((n) => (
                <div
                  key={n.id}
                  className="px-3.5 py-2.5 rounded-xl bg-[#121218]/95 border border-white/10 shadow-2xl text-xs text-neutral-200 backdrop-blur-xl animate-toast-slide"
                >
                  {n.message}
                </div>
              ))}
            </div>
          )}

          {/* Top Command Bar (2-row on mobile for full-width search, 1-row on sm+) */}
          <header className="sticky top-0 z-[55] bg-[#060608]/88 backdrop-blur-2xl border-b border-white/[0.08] px-3.5 sm:px-6 lg:px-8 pt-2.5 sm:py-3 pb-2 pt-safe">
            <div className="max-w-6xl mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3">
              {/* Mobile Logo */}
              <button
                onClick={() => navigateTo({ kind: "queue" }, false)}
                className="flex lg:hidden items-center gap-2 shrink-0 cursor-pointer text-left order-1"
              >
                <img
                  src="/Ikarus_Logo.webp"
                  alt="ikarusgg"
                  className="w-8 h-8 rounded-xl object-cover border border-white/15"
                />
                <span className="font-display font-bold text-base text-[#F5F4F0]">
                  TARmusic
                </span>
              </button>

              {/* Prominent Search Bar (full-width second row on mobile) */}
              <div className="w-full sm:w-auto sm:flex-1 sm:max-w-2xl order-3 sm:order-2">
                <SearchBar
                  mode={view.kind === "video" ? "video" : "music"}
                  inputId="global-search-input"
                  onBrowseSearch={browseSearch}
                  onVideoSearch={searchVideos}
                  onAddTrack={addTrack}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onOpenArtist={(artistId) => void handleOpenArtist(artistId)}
                  onOpenPlaylist={(idOrUrl, isAlbum) =>
                    void handleOpenPlaylist(idOrUrl, isAlbum)
                  }
                />
              </div>

              {/* Right Quick Status / Voice / Mobile Actions */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative order-2 sm:order-3">
                <VoiceAssistantControl pin={pin} nickname={nickname} />
                {playerState.currentTrack && (
                  <button
                    onClick={() => navigateTo(view, true)}
                    className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[#F5F4F0] cursor-pointer btn-tactile"
                    title="Tam Ekran Sahne Modunu Aç"
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${playerState.isPlaying ? "animate-pulse" : "opacity-45"}`}
                      style={{ backgroundColor: primaryColor }}
                    />
                    <span>Sahne</span>
                  </button>
                )}

                {/* Mobile Users / Status / Logout */}
                <div className="flex lg:hidden items-center gap-1.5">
                  <button
                    onClick={() => setShowUsersMenu((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium bg-white/[0.05] border border-white/[0.09] text-neutral-300 cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5 text-rose-400" />
                    <span className="font-mono">{connectedUsers.length}</span>
                  </button>
                  <div
                    className={`p-1.5 rounded-full border ${
                      isConnected
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/25"
                        : "bg-amber-500/10 text-amber-400 border-amber-500/25"
                    }`}
                  >
                    {isConnected ? (
                      <Wifi className="w-3.5 h-3.5" />
                    ) : (
                      <WifiOff className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <button
                    onClick={handleLogout}
                    className="p-1.5 text-neutral-400 hover:text-white rounded-lg cursor-pointer"
                    title="Çıkış"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>

                  {showUsersMenu && (
                    <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] bg-[#121218]/98 backdrop-blur-xl border border-white/12 rounded-2xl shadow-2xl p-3.5 z-50 space-y-3 animate-modal-pop">
                      <div>
                        <label className="block text-[11px] font-medium text-neutral-400 mb-1.5">
                          Takma adın
                        </label>
                        <input
                          type="text"
                          maxLength={24}
                          value={nickname}
                          onChange={(e) => {
                            setNickname(e.target.value);
                            updateNickname(e.target.value);
                          }}
                          className="w-full bg-[#1a1a22] text-white text-xs px-3 py-2 rounded-xl border border-white/10 focus:border-rose-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400 mb-1.5">
                          Çevrimiçi ({connectedUsers.length})
                        </p>
                        <div className="max-h-36 overflow-y-auto space-y-1">
                          {connectedUsers.map((u) => (
                            <div
                              key={u.id}
                              className="flex items-center gap-2 text-xs text-neutral-200 px-2.5 py-1.5 rounded-lg bg-white/[0.04]"
                            >
                              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                              <span className="truncate">{u.nickname}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Mobile Horizontal Navigation Rail */}
            <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pt-2.5 pb-0.5 no-scrollbar">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={item.onClick}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer btn-tactile ${
                      item.active
                        ? "bg-[#F5F4F0] text-[#060608]"
                        : "bg-[#0E0E12] border border-white/[0.08] text-neutral-400"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                    {typeof item.count === "number" && (
                      <span
                        ref={item.isQueue ? registerQueueTarget : undefined}
                        key={item.isQueue ? `mq-${queueBadgeKey}` : item.id}
                        className={`font-mono text-[10px] opacity-75 ${
                          item.isQueue && queuePulseTick > 0 ? "animate-badge-bump" : ""
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
              <button
                onClick={() => setIsCaseModalOpen(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold shrink-0 bg-amber-500/20 text-amber-200 border border-amber-400/35 cursor-pointer btn-tactile"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Kasa</span>
              </button>
            </div>
          </header>

          {/* Optional Error Alert Banner */}
          {lastError && (
            <div className="bg-rose-500/10 border-b border-rose-500/20 px-4 py-2 text-center text-xs text-rose-300 flex items-center justify-center gap-2">
              <span>{lastError}</span>
              <button
                onClick={clearError}
                className="underline hover:text-rose-200 ml-2 cursor-pointer font-medium"
              >
                Kapat
              </button>
            </div>
          )}

          {/* Main Workspace Canvas */}
          <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] sm:pb-32">
            <div key={viewKey} className="animate-view-enter">
              {view.kind === "queue" && (
                <Queue
                  currentTrack={playerState.currentTrack}
                  queue={playerState.queue}
                  history={playerState.history}
                  sessionPlayCount={playerState.sessionPlayCount}
                  isPlaying={playerState.isPlaying}
                  palette={coverPalette}
                  onExpandPlayer={() => navigateTo(view, true)}
                  onTogglePlay={playerState.isPlaying ? pause : play}
                  onSkip={skip}
                  onPrevious={previous}
                  onRemoveTrack={removeTrack}
                  onMoveTrack={moveTrack}
                  onReorderTrack={reorderTrack}
                  onPlayNow={(trackId) => void playNow({ trackId })}
                  onClearQueue={clearQueue}
                  onDeduplicateQueue={deduplicateQueue}
                />
              )}

              {view.kind === "video" && (
                <VideoPlayerView
                  playerState={playerState}
                  syncSnapshot={syncSnapshot}
                  onPlay={play}
                  onPause={pause}
                  onSkip={skip}
                  onPrevious={previous}
                  onSeek={seek}
                  onSetVolume={setVolume}
                  onPlayNow={(trackId) => void playNow({ trackId })}
                  onRemoveTrack={removeTrack}
                  onFocusSearch={() => {
                    const input = document.getElementById(
                      "global-search-input"
                    ) as HTMLInputElement | null;
                    input?.focus();
                    input?.scrollIntoView({
                      behavior: "smooth",
                      block: "center",
                    });
                  }}
                />
              )}

              {view.kind === "explore" && (
                <ExploreView
                  feed={exploreFeed}
                  isLoading={isLoadingExplore}
                  onRefresh={() => void loadExplore(true)}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onDismissTrack={(track) => {
                    dismissExploreTrack(track);
                    setExploreFeed((prev) =>
                      prev
                        ? {
                            ...prev,
                            personalizedTracks: prev.personalizedTracks.filter(
                              (t) => t.id !== track.id
                            ),
                            rediscoverTracks: prev.rediscoverTracks.filter(
                              (t) => t.id !== track.id
                            ),
                          }
                        : prev
                    );
                  }}
                  onOpenPlaylist={(id, isAlbum) =>
                    void handleOpenPlaylist(id, isAlbum)
                  }
                />
              )}

              {view.kind === "playlists" && (
                <SavedPlaylists
                  playlists={savedPlaylists}
                  customPlaylists={customPlaylists}
                  autoPlaylistPreview={autoPlaylist}
                  onOpenAutoPlaylist={() => handleOpenAutoPlaylist(true)}
                  onPlayAutoPlaylistRandom={() =>
                    handlePlayAutoPlaylistRandom(4)
                  }
                  onSavePlaylist={savePlaylist}
                  onDeletePlaylist={deletePlaylist}
                  onOpenPlaylist={(id) => void handleOpenPlaylist(id, false)}
                  onCreateCustomPlaylist={createCustomPlaylist}
                  onDeleteCustomPlaylist={deleteCustomPlaylist}
                  onOpenCustomPlaylist={(playlistId) =>
                    navigateTo({ kind: "customPlaylist", playlistId })
                  }
                  onCloneSavedPlaylist={handleCloneSavedPlaylist}
                />
              )}

              {view.kind === "autoPlaylist" && (
                <AutoPlaylistView
                  playlist={autoPlaylist}
                  isLoading={isLoadingAutoPlaylist}
                  minPlays={autoMinPlays}
                  onChangeMinPlays={(next) => {
                    setAutoMinPlays(next);
                    void loadAutoPlaylist(next);
                  }}
                  onReshuffle={() => void loadAutoPlaylist(autoMinPlays)}
                  onPlayRandom={() => handlePlayAutoPlaylistRandom(autoMinPlays)}
                  onAddAll={(uris) => void addTracks(uris)}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onSaveAsCustomPlaylist={handleSaveAutoAsCustomPlaylist}
                  onBack={() => navigateTo({ kind: "playlists" }, false)}
                />
              )}

              {view.kind === "customPlaylist" && (
                <CustomPlaylistView
                  playlist={
                    customPlaylists.find((p) => p.id === view.playlistId) ??
                    null
                  }
                  onBack={() => navigateTo({ kind: "playlists" }, false)}
                  onUpdatePlaylist={updateCustomPlaylist}
                  onDeletePlaylist={deleteCustomPlaylist}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onAddAll={(uris) => void addTracks(uris)}
                  onAddTrackToPlaylist={addTrackToCustomPlaylist}
                  onRemoveTrack={removeTrackFromCustomPlaylist}
                  onReorderTrack={reorderCustomPlaylistTrack}
                  onBrowseSearch={browseSearch}
                />
              )}

              {view.kind === "likes" && (
                <LikedTracksView
                  tracks={likedTracks}
                  dislikedTracks={dislikedTracks}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onAddAll={(uris) => void addTracks(uris)}
                  onToggleLike={(track) => toggleLike(track)}
                  onToggleDislike={(track) => toggleDislike(track)}
                />
              )}

              {view.kind === "stats" && (
                <StatsView
                  stats={stats}
                  sessionPlayCount={playerState.sessionPlayCount}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onOpenAutoPlaylist={() => handleOpenAutoPlaylist(true)}
                />
              )}

              {view.kind === "artist" && (
                <ArtistView
                  profile={artistProfile}
                  isLoading={isLoadingArtist}
                  isLoadingMoreSongs={isLoadingMoreArtistSongs}
                  resolvingLabel={resolvingArtistLabel}
                  onBack={() => window.history.back()}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onPlayNext={(uri) => playNextTrack({ uri })}
                  onAddAll={(uris) => void addTracks(uris)}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onOpenPlaylist={(id, isAlbum) =>
                    void handleOpenPlaylist(id, isAlbum)
                  }
                  onOpenArtist={(artistId) => void handleOpenArtist(artistId)}
                />
              )}

              {view.kind === "playlist" && (
                <PlaylistView
                  details={playlistDetails}
                  isLoading={isLoadingPlaylist}
                  onBack={() => window.history.back()}
                  onAddTrack={(uri) => addTrack({ uri })}
                  onAddAll={(uris) => void addTracks(uris)}
                  onPlayNow={(uri) => void playNow({ uri })}
                  onSavePlaylist={(id) => void savePlaylist(id)}
                  onCloneAsCustomPlaylist={(details) =>
                    void handleClonePlaylistDetails(details)
                  }
                />
              )}
            </div>
          </main>
        </div>

        {/* Bottom Sticky Player */}
        <PlayerBar
          playerState={playerState}
          palette={coverPalette}
          onPlay={play}
          onPause={pause}
          onSkip={skip}
          onPrevious={previous}
          onShuffle={shuffle}
          onCycleLoop={() => cycleLoop()}
          onToggleAutoplay={() => toggleAutoplay()}
          onSetAudioFilter={setAudioFilter}
          onOpenAudioStudio={() => setIsAudioStudioOpen(true)}
          onSeek={seek}
          onSetVolume={setVolume}
          onExpand={() => navigateTo(view, true)}
          isLiked={isTrackLiked(likedTracks, playerState.currentTrack)}
          onToggleLike={() => {
            if (playerState.currentTrack) {
              toggleLike(playerState.currentTrack);
            }
          }}
        />

        {/* Quick Paste URL Toast (Ctrl+V) */}
        {pastedUrl && (
          <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:bottom-24 left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-1.5rem)] max-w-md bg-[#121218]/96 backdrop-blur-2xl border border-white/15 rounded-2xl p-3 sm:p-3.5 shadow-2xl space-y-2.5 animate-modal-pop">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 className="w-4 h-4 text-rose-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">
                    Müzik linki algılandı
                  </p>
                  <p className="text-[11px] text-neutral-400 truncate">
                    {pastedUrl}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setPastedUrl(null)}
                className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                title="Kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 sm:flex items-center gap-1.5 sm:gap-2">
              <button
                onClick={(e) => {
                  triggerQueueFly(e.currentTarget, "playNow");
                  void playNow({ uri: pastedUrl });
                  setPastedUrl(null);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] sm:text-xs font-semibold cursor-pointer btn-tactile whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Çal</span>
              </button>
              <button
                onClick={(e) => {
                  triggerQueueFly(e.currentTarget, "playNext");
                  playNextTrack({ uri: pastedUrl });
                  setPastedUrl(null);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] sm:text-xs font-semibold cursor-pointer btn-tactile whitespace-nowrap"
              >
                <ListPlus className="w-3.5 h-3.5 shrink-0" />
                <span>Sıradaki</span>
              </button>
              <button
                onClick={(e) => {
                  triggerQueueFly(e.currentTarget, "queue");
                  addTrack({ uri: pastedUrl });
                  setPastedUrl(null);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl bg-[#F5F4F0] text-[#060608] hover:bg-neutral-200 text-[11px] sm:text-xs font-semibold cursor-pointer btn-tactile whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Ekle</span>
              </button>
            </div>
          </div>
        )}

        {/* Fullscreen Now Playing Stage */}
        <FullPlayer
          isOpen={isFullPlayerOpen}
          onClose={() => {
            if (window.history.state?.fullPlayer) {
              window.history.back();
            } else {
              setIsFullPlayerOpen(false);
            }
          }}
          playerState={playerState}
          palette={coverPalette}
          savedPlaylists={savedPlaylists}
          onPlay={play}
          onPause={pause}
          onSkip={skip}
          onPrevious={previous}
          onShuffle={shuffle}
          onCycleLoop={() => cycleLoop()}
          onToggleAutoplay={() => toggleAutoplay()}
          onSetAudioFilter={setAudioFilter}
          onOpenAudioStudio={() => setIsAudioStudioOpen(true)}
          onSeek={seek}
          onSetVolume={setVolume}
          onPlayNow={(trackId) => void playNow({ trackId })}
          onPlayNowUri={(uri) => void playNow({ uri })}
          onAddTrack={(uri) => addTrack({ uri })}
          onAddAll={(uris) => void addTracks(uris)}
          onRemoveTrack={removeTrack}
          onMoveTrack={moveTrack}
          onGetPlaylistDetails={getPlaylistDetails}
          onGetLyrics={getLyrics}
          isLiked={isTrackLiked(likedTracks, playerState.currentTrack)}
          onToggleLike={() => {
            if (playerState.currentTrack) {
              toggleLike(playerState.currentTrack);
            }
          }}
        />

        <AudioStudioModal
          isOpen={isAudioStudioOpen}
          onClose={() => setIsAudioStudioOpen(false)}
          audioSettings={playerState.audioSettings}
          activePreset={playerState.audioFilter}
          onSelectPreset={setAudioFilter}
          onApplySettings={setAudioSettings}
        />

        <CaseOpeningModal
          isOpen={isCaseModalOpen}
          onClose={() => setIsCaseModalOpen(false)}
          onFetchPool={getCasePool}
          onPlayNext={(uri) => playNextTrack({ uri })}
          onPlayNow={(uri) => void playNow({ uri })}
        />
      </div>
    </TrackMenuProvider>
  );
}
