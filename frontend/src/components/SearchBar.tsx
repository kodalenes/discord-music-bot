import { useState, useEffect, useRef, type ChangeEvent } from "react";
import {
  Search,
  X,
  Plus,
  Play,
  Clock,
  Check,
  Loader2,
  User,
  ListMusic,
  ListPlus,
  ChevronRight,
  MonitorPlay,
} from "lucide-react";
import type {
  ArtistSearchResult,
  BrowseSearchResult,
  PlaylistSearchResult,
  SearchResult,
  VideoSearchResult,
} from "../types";
import { extractYouTubeVideoId, formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";

type SearchTab = "tracks" | "artists" | "playlists";
export type SearchMode = "music" | "video";

interface SearchBarProps {
  mode?: SearchMode;
  inputId?: string;
  onBrowseSearch: (query: string) => Promise<BrowseSearchResult>;
  onVideoSearch?: (query: string) => Promise<VideoSearchResult[]>;
  onAddTrack: (track: {
    uri: string;
    title?: string;
    artist?: string;
    thumbnail?: string;
    duration?: number;
  }) => void;
  onPlayNow: (uri: string) => void;
  onPlayNext?: (uri: string) => void;
  onOpenArtist: (artistId: string) => void;
  onOpenPlaylist: (idOrUrl: string, isAlbum?: boolean) => void;
}

const EMPTY_RESULTS: BrowseSearchResult = {
  tracks: [],
  artists: [],
  playlists: [],
};

export function SearchBar({
  mode = "music",
  inputId = "global-search-input",
  onBrowseSearch,
  onVideoSearch,
  onAddTrack,
  onPlayNow,
  onPlayNext,
  onOpenArtist,
  onOpenPlaylist,
}: SearchBarProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent, isPlaying } = useActionFeedback();
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<SearchTab>("tracks");
  const [results, setResults] = useState<BrowseSearchResult>(EMPTY_RESULTS);
  const [videoResults, setVideoResults] = useState<VideoSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());

  const containerRef = useRef<HTMLDivElement>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const requestSeqRef = useRef(0);

  // Clear stale results immediately when switching between music and video mode
  useEffect(() => {
    setResults(EMPTY_RESULTS);
    setVideoResults([]);
  }, [mode]);

  useEffect(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setResults(EMPTY_RESULTS);
      setVideoResults([]);
      setIsLoading(false);
      setIsOpen(false);
      return;
    }

    setIsLoading(true);
    setIsOpen(true);
    const reqId = ++requestSeqRef.current;

    debounceTimerRef.current = window.setTimeout(async () => {
      try {
        if (mode === "video" && onVideoSearch) {
          const videos = await onVideoSearch(trimmed);
          if (requestSeqRef.current === reqId) {
            setVideoResults(videos);
          }
        } else {
          const data = await onBrowseSearch(trimmed);
          if (requestSeqRef.current === reqId) {
            setResults(data);
          }
        }
      } catch {
        if (requestSeqRef.current === reqId) {
          if (mode === "video") {
            setVideoResults([]);
          } else {
            setResults(EMPTY_RESULTS);
          }
        }
      } finally {
        if (requestSeqRef.current === reqId) {
          setIsLoading(false);
        }
      }
    }, 380);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [query, mode, onBrowseSearch, onVideoSearch]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleClear = () => {
    setQuery("");
    setResults(EMPTY_RESULTS);
    setVideoResults([]);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && mode === "video") {
      const trimmed = query.trim();
      const directId = extractYouTubeVideoId(trimmed);
      if (directId && /^https?:\/\//i.test(trimmed)) {
        e.preventDefault();
        onPlayNow(`https://www.youtube.com/watch?v=${directId}`);
        setIsOpen(false);
      }
    }
  };

  const handleAdd = (item: SearchResult, btnEl: HTMLElement | null) => {
    triggerQueueFly(btnEl, "queue", item.thumbnail);
    onAddTrack({
      uri: item.uri,
      title: item.title,
      artist: item.artist,
      thumbnail: item.thumbnail,
      duration: item.duration,
    });

    setAddedIds((prev) => new Set(prev).add(item.id));
    setTimeout(() => {
      setAddedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }, 2000);
  };

  const handleArtistClick = (artist: ArtistSearchResult) => {
    setIsOpen(false);
    onOpenArtist(artist.id);
  };

  const handlePlaylistClick = (pl: PlaylistSearchResult) => {
    setIsOpen(false);
    onOpenPlaylist(pl.id, pl.isAlbum);
  };

  const totalCount =
    mode === "video"
      ? videoResults.length
      : results.tracks.length + results.artists.length + results.playlists.length;

  return (
    <div ref={containerRef} className="relative w-full max-w-2xl mx-auto">
      <div className="relative flex items-center">
        <div className="absolute left-4 pointer-events-none text-neutral-400">
          {mode === "video" ? (
            <MonitorPlay className="w-4 h-4 sm:w-5 sm:h-5 text-rose-400" />
          ) : (
            <Search className="w-4 h-4 sm:w-5 sm:h-5" />
          )}
        </div>
        <input
          id={inputId}
          type="text"
          value={query}
          onChange={(e: ChangeEvent<HTMLInputElement>) =>
            setQuery(e.target.value)
          }
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (totalCount > 0 || query.trim().length > 0) {
              setIsOpen(true);
            }
          }}
          placeholder={
            mode === "video"
              ? "YouTube'da video ara veya link yapıştır..."
              : "Şarkı, sanatçı veya çalma listesi ara..."
          }
          className={`w-full bg-[#121218]/90 hover:bg-[#181820] focus:bg-[#1A1A24] text-[#F5F4F0] text-sm pl-11 ${
            mode === "video" ? "pr-28" : "pr-10"
          } py-2.5 sm:py-3 rounded-full border ${
            mode === "video"
              ? "border-rose-500/35 focus:border-rose-400/70"
              : "border-white/[0.08] focus:border-white/25"
          } focus:outline-none transition-all shadow-lg placeholder:text-neutral-500`}
        />
        {mode === "video" && (
          <span
            className={`hidden sm:inline-flex items-center gap-1 absolute ${
              query ? "right-10" : "right-3.5"
            } px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 pointer-events-none`}
          >
            YouTube
          </span>
        )}
        {query ? (
          <button
            onClick={handleClear}
            className="absolute right-3 p-1 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Temizle"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      {isOpen && mode === "video" && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-[#0E0E13]/98 backdrop-blur-2xl border border-white/12 rounded-2xl shadow-[0_24px_70px_rgba(0,0,0,0.85)] overflow-hidden z-40 animate-modal-pop">
          <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-2.5 border-b border-white/[0.08] bg-white/[0.02]">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5F4F0]">
              <MonitorPlay className="w-3.5 h-3.5 text-rose-400" />
              YouTube Videoları ({videoResults.length})
            </span>
            <span className="text-[10px] text-neutral-500 hidden sm:inline">
              Ses Discord&apos;dan çalar
            </span>
          </div>

          <div className="max-h-[60dvh] sm:max-h-[460px] overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center justify-center py-10 text-neutral-400 gap-2 text-sm">
                <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                <span>YouTube&apos;da video aranıyor...</span>
              </div>
            ) : videoResults.length === 0 ? (
              <div className="py-8 text-center text-sm text-neutral-500">
                &quot;{query}&quot; için YouTube videosu bulunamadı
              </div>
            ) : (
              <div className="py-1.5 divide-y divide-white/[0.05]">
                {videoResults.map((video) => {
                  const isAdded = addedIds.has(video.id);
                  const isCurrent = isTrackCurrent(video);
                  return (
                    <div
                      key={video.id}
                      onContextMenu={(e) => openTrackMenu(e, video)}
                      className={`flex items-center gap-3 px-4 py-2.5 transition-colors group track-row-live ${
                        isCurrent
                          ? "bg-rose-500/[0.1] border-l-2 border-rose-500"
                          : "hover:bg-white/[0.05]"
                      }`}
                    >
                      <button
                        onClick={(e) => {
                          triggerQueueFly(
                            e.currentTarget,
                            "playNow",
                            video.thumbnail
                          );
                          onPlayNow(video.uri);
                          setIsOpen(false);
                        }}
                        className="relative w-20 sm:w-28 aspect-video rounded-lg overflow-hidden bg-[#16161C] shrink-0 shadow cursor-pointer group/thumb btn-tactile"
                        title="Hemen İzle"
                      >
                        {video.thumbnail ? (
                          <img
                            src={video.thumbnail}
                            alt={video.title}
                            className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-600">
                            <MonitorPlay className="w-5 h-5" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                          <Play className="w-5 h-5 text-white fill-current" />
                        </div>
                        {video.isLive ? (
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-rose-600 text-[9px] font-bold text-white uppercase">
                            Canlı
                          </span>
                        ) : video.duration > 0 ? (
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                            {formatDuration(video.duration)}
                          </span>
                        ) : null}
                      </button>

                      <button
                        onClick={(e) => {
                          triggerQueueFly(
                            e.currentTarget,
                            "playNow",
                            video.thumbnail
                          );
                          onPlayNow(video.uri);
                          setIsOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p
                          className={`text-sm font-medium line-clamp-2 leading-snug transition-colors ${
                            isCurrent
                              ? "text-rose-300"
                              : "text-[#F5F4F0] group-hover:text-rose-400"
                          }`}
                        >
                          {video.title}
                        </p>
                        <p className="text-xs text-neutral-400 truncate mt-1">
                          {[video.artist, video.views, video.published]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={(e) => {
                            triggerQueueFly(
                              e.currentTarget,
                              "playNow",
                              video.thumbnail
                            );
                            onPlayNow(video.uri);
                            setIsOpen(false);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer btn-tactile"
                          title="Şimdi İzle"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span className="hidden sm:inline">İzle</span>
                        </button>

                        {onPlayNext && (
                          <button
                            onClick={(e) => {
                              triggerQueueFly(
                                e.currentTarget,
                                "playNext",
                                video.thumbnail
                              );
                              onPlayNext(video.uri);
                              setIsOpen(false);
                            }}
                            className="p-2 rounded-full bg-white/[0.06] hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                            title="Sıradaki Olarak Ekle"
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          onClick={(e) => handleAdd(video, e.currentTarget)}
                          disabled={isAdded}
                          className={`p-2 rounded-full cursor-pointer btn-tactile ${
                            isAdded
                              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 animate-btn-pop"
                              : "bg-white/10 hover:bg-[#F5F4F0] text-white hover:text-[#060608]"
                          }`}
                          title="Kuyruğa Ekle"
                        >
                          {isAdded ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {isOpen && mode === "music" && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-[#0E0E13]/98 backdrop-blur-2xl border border-white/12 rounded-2xl shadow-[0_24px_70px_rgba(0,0,0,0.85)] overflow-hidden z-40 animate-modal-pop">
          {/* Tabs */}
          <div className="flex items-center gap-1 px-3 pt-2.5 pb-2 border-b border-white/[0.08] bg-white/[0.02] overflow-x-auto no-scrollbar whitespace-nowrap">
            <button
              onClick={() => setActiveTab("tracks")}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "tracks"
                  ? "bg-[#F5F4F0] text-[#060608]"
                  : "text-neutral-400 hover:text-white hover:bg-white/10"
              }`}
            >
              Şarkılar ({results.tracks.length})
            </button>
            <button
              onClick={() => setActiveTab("artists")}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "artists"
                  ? "bg-[#F5F4F0] text-[#060608]"
                  : "text-neutral-400 hover:text-white hover:bg-white/10"
              }`}
            >
              Sanatçılar ({results.artists.length})
            </button>
            <button
              onClick={() => setActiveTab("playlists")}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === "playlists"
                  ? "bg-[#F5F4F0] text-[#060608]"
                  : "text-neutral-400 hover:text-white hover:bg-white/10"
              }`}
            >
              Çalma Listeleri ({results.playlists.length})
            </button>
          </div>

          <div className="max-h-[60dvh] sm:max-h-[420px] overflow-y-auto">
            {isLoading ? (
              <div className="flex items-center justify-center py-10 text-neutral-400 gap-2 text-sm">
                <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
                <span>YouTube Music&apos;te aranıyor...</span>
              </div>
            ) : activeTab === "tracks" ? (
              results.tracks.length === 0 ? (
                <div className="py-8 text-center text-sm text-neutral-500">
                  &quot;{query}&quot; için şarkı bulunamadı
                </div>
              ) : (
                <div className="py-1.5 divide-y divide-white/[0.05]">
                  {results.tracks.map((item) => {
                    const isAdded = addedIds.has(item.id);
                    const isCurrent = isTrackCurrent(item);
                    return (
                      <div
                        key={item.id}
                        onContextMenu={(e) => openTrackMenu(e, item)}
                        className={`flex items-center gap-3 px-4 py-2.5 transition-colors group track-row-live ${
                          isCurrent
                            ? "bg-rose-500/[0.1] border-l-2 border-rose-500"
                            : "hover:bg-white/[0.05]"
                        }`}
                      >
                        <button
                          onClick={(e) => {
                            triggerQueueFly(e.currentTarget, "playNow", item.thumbnail);
                            onPlayNow(item.uri);
                            setIsOpen(false);
                          }}
                          className="relative w-11 h-11 rounded-lg overflow-hidden bg-[#16161C] shrink-0 shadow cursor-pointer group/thumb btn-tactile"
                          title="Şimdi Çal"
                        >
                          {item.thumbnail ? (
                            <img
                              src={item.thumbnail}
                              alt={item.title}
                              className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                              loading="lazy"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-neutral-600">
                              <Search className="w-4 h-4" />
                            </div>
                          )}
                          {isCurrent && isPlaying ? (
                            <div className="absolute inset-0 bg-black/50 flex items-end justify-center pb-1.5 gap-[2px]">
                              <span className="w-[3px] h-3.5 bg-rose-400 rounded-full eq-bar" />
                              <span
                                className="w-[3px] h-4.5 bg-white rounded-full eq-bar"
                                style={{ animationDelay: "-0.2s" }}
                              />
                              <span
                                className="w-[3px] h-3 bg-rose-400 rounded-full eq-bar"
                                style={{ animationDelay: "-0.4s" }}
                              />
                            </div>
                          ) : (
                            <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                              <Play className="w-4 h-4 text-white fill-current" />
                            </div>
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p
                              className={`text-sm font-medium truncate transition-colors ${
                                isCurrent
                                  ? "text-rose-300"
                                  : "text-[#F5F4F0] group-hover:text-rose-400"
                              }`}
                            >
                              {item.title}
                            </p>
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                                Çalıyor
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-neutral-400 truncate mt-0.5">
                            {item.artist}
                          </p>
                        </div>

                        <div className="hidden sm:flex items-center gap-1 text-xs font-mono text-neutral-500 shrink-0 mr-1 tabular-nums">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{formatDuration(item.duration)}</span>
                        </div>

                        <button
                          onClick={(e) => {
                            triggerQueueFly(e.currentTarget, "playNow", item.thumbnail);
                            onPlayNow(item.uri);
                            setIsOpen(false);
                          }}
                          className="shrink-0 p-2 rounded-full bg-rose-600/20 hover:bg-rose-600 text-rose-400 hover:text-white cursor-pointer btn-tactile"
                          title="Şimdi Çal"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>

                        {onPlayNext && (
                          <button
                            onClick={(e) => {
                              triggerQueueFly(e.currentTarget, "playNext", item.thumbnail);
                              onPlayNext(item.uri);
                              setIsOpen(false);
                            }}
                            className="shrink-0 p-2 rounded-full bg-white/[0.06] hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                            title="Sıradaki Olarak Çal"
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          onClick={(e) => handleAdd(item, e.currentTarget)}
                          disabled={isAdded}
                          className={`shrink-0 flex items-center gap-1 p-2 sm:px-3 sm:py-1.5 rounded-full text-xs font-semibold cursor-pointer btn-tactile ${
                            isAdded
                              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 animate-btn-pop"
                              : "bg-white/10 hover:bg-[#F5F4F0] text-white hover:text-[#060608]"
                          }`}
                          title="Kuyruğa Ekle"
                        >
                          {isAdded ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Eklendi</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Ekle</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )
            ) : activeTab === "artists" ? (
              results.artists.length === 0 ? (
                <div className="py-8 text-center text-sm text-neutral-500">
                  &quot;{query}&quot; için sanatçı bulunamadı
                </div>
              ) : (
                <div className="py-1.5 divide-y divide-white/[0.05]">
                  {results.artists.map((artist) => (
                    <button
                      key={artist.id}
                      onClick={() => handleArtistClick(artist)}
                      className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-white/[0.05] transition-colors text-left cursor-pointer group"
                    >
                      <div className="w-11 h-11 rounded-full overflow-hidden bg-[#16161C] shrink-0 shadow">
                        {artist.thumbnail ? (
                          <img
                            src={artist.thumbnail}
                            alt={artist.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-500">
                            <User className="w-5 h-5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                          {artist.name}
                        </p>
                        <p className="text-xs text-neutral-400 truncate mt-0.5">
                          {artist.subscribers || "Sanatçı"}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-neutral-500 group-hover:text-white shrink-0" />
                    </button>
                  ))}
                </div>
              )
            ) : results.playlists.length === 0 ? (
              <div className="py-8 text-center text-sm text-neutral-500">
                &quot;{query}&quot; için çalma listesi bulunamadı
              </div>
            ) : (
              <div className="py-1.5 divide-y divide-white/[0.05]">
                {results.playlists.map((pl) => (
                  <button
                    key={pl.id}
                    onClick={() => handlePlaylistClick(pl)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-white/[0.05] transition-colors text-left cursor-pointer group"
                  >
                    <div className="w-11 h-11 rounded-lg overflow-hidden bg-[#16161C] shrink-0 shadow">
                      {pl.thumbnail ? (
                        <img
                          src={pl.thumbnail}
                          alt={pl.title}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-neutral-500">
                          <ListMusic className="w-5 h-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                        {pl.title}
                      </p>
                      <p className="text-xs text-neutral-400 truncate mt-0.5">
                        {[pl.author, pl.itemCount].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-500 group-hover:text-white shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
