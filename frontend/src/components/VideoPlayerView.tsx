import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  RefreshCw,
  ExternalLink,
  VolumeOff,
  AlertTriangle,
  MonitorPlay,
  Search,
  Trash2,
  Headphones,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { PlayerState } from "../types";
import { extractYouTubeVideoId, formatDuration } from "../utils";
import { useActionFeedback } from "./ActionFeedback";

const SYNC_OFFSET_STORAGE_KEY = "muzik_video_sync_offset_ms";
const DRIFT_THRESHOLD_SECONDS = 0.65;
const SUPPORTED_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

interface YTPlayerInstance {
  destroy: () => void;
  mute: () => void;
  isMuted: () => boolean;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  getAvailablePlaybackRates?: () => number[];
  setPlaybackRate: (rate: number) => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: {
          target: YTPlayerInstance;
          data: number;
        }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    const prevCallback = window.onYouTubeIframeAPIReady;

    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error("YouTube IFrame API yüklenemedi."));
      }
    };

    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error("YouTube IFrame API indirilemedi."));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function closestPlaybackRate(speed: number): number {
  let best = 1;
  let minDiff = Infinity;
  for (const rate of SUPPORTED_PLAYBACK_RATES) {
    const diff = Math.abs(rate - speed);
    if (diff < minDiff) {
      minDiff = diff;
      best = rate;
    }
  }
  return best;
}

function describeYtError(code: number): string {
  switch (code) {
    case 2:
      return "Geçersiz video kimliği.";
    case 5:
      return "Tarayıcı bu videoyu HTML5 oynatıcıda açamadı.";
    case 100:
      return "Video bulunamadı veya silinmiş/gizli.";
    case 101:
    case 150:
      return "Bu video gömülü oynatmaya kapalı. Ses Discord'dan çalmaya devam ediyor.";
    default:
      return "Video oynatılırken bir hata oluştu.";
  }
}

interface VideoPlayerViewProps {
  playerState: PlayerState;
  onPlay: () => void;
  onPause: () => void;
  onSkip: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onSetVolume: (volume: number) => void;
  onPlayNow: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onFocusSearch: () => void;
}

export function VideoPlayerView({
  playerState,
  onPlay,
  onPause,
  onSkip,
  onPrevious,
  onSeek,
  onSetVolume,
  onPlayNow,
  onRemoveTrack,
  onFocusSearch,
}: VideoPlayerViewProps) {
  const { triggerQueueFly } = useActionFeedback();
  const currentTrack = playerState.currentTrack;
  const videoId = useMemo(
    () => extractYouTubeVideoId(currentTrack?.uri),
    [currentTrack?.uri]
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const playerMountRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const latestStateRef = useRef(playerState);
  latestStateRef.current = playerState;

  const [apiError, setApiError] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState<number | null>(null);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [lastDriftMs, setLastDriftMs] = useState<number | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);

  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(() => {
    const raw = localStorage.getItem(SYNC_OFFSET_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed)
      ? Math.max(-3000, Math.min(3000, parsed))
      : 0;
  });
  const syncOffsetRef = useRef(syncOffsetMs);
  syncOffsetRef.current = syncOffsetMs;

  useEffect(() => {
    localStorage.setItem(SYNC_OFFSET_STORAGE_KEY, String(syncOffsetMs));
  }, [syncOffsetMs]);

  const computeTargetSeconds = useCallback((state: PlayerState): number => {
    const speed = state.audioSettings?.speed ?? 1.0;
    const baseMs =
      typeof state.positionMs === "number"
        ? state.positionMs
        : Math.round((state.position ?? 0) * 1000);
    const elapsedMs =
      state.isPlaying && typeof state.receivedAt === "number"
        ? Math.max(0, Date.now() - state.receivedAt) * speed
        : 0;
    const targetMs = Math.max(0, baseMs + elapsedMs + syncOffsetRef.current);
    const duration = state.currentTrack?.duration ?? 0;
    if (duration > 0) {
      return Math.min(targetMs / 1000, duration);
    }
    return targetMs / 1000;
  }, []);

  const syncPlayerNow = useCallback(
    (forceSeek = false) => {
      const player = ytPlayerRef.current;
      const state = latestStateRef.current;
      if (!player || !state.currentTrack) return;

      try {
        player.mute();
      } catch {
        // Ignore transient player state errors
      }

      const speed = state.audioSettings?.speed ?? 1.0;
      try {
        const desiredRate = closestPlaybackRate(speed);
        player.setPlaybackRate(desiredRate);
      } catch {
        // Ignore unsupported rate errors
      }

      const isLive = state.currentTrack.duration <= 0;
      const targetSec = computeTargetSeconds(state);

      try {
        if (!isLive) {
          const currentSec = player.getCurrentTime();
          const drift = targetSec - currentSec;
          setLastDriftMs(Math.round(drift * 1000));
          if (forceSeek || Math.abs(drift) > DRIFT_THRESHOLD_SECONDS) {
            player.seekTo(targetSec, true);
          }
        } else {
          setLastDriftMs(0);
        }

        const ytState = player.getPlayerState();
        if (state.isPlaying) {
          if (ytState !== 1 && ytState !== 3) {
            player.playVideo();
          }
        } else if (ytState === 1 || ytState === 3) {
          player.pauseVideo();
        }
      } catch {
        // Ignore transient IFrame errors before ready
      }
    },
    [computeTargetSeconds]
  );

  // Create / load YouTube IFrame player when videoId changes
  useEffect(() => {
    setEmbedError(null);
    setApiError(null);

    if (!videoId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // Ignore destroy errors
        }
        ytPlayerRef.current = null;
        loadedVideoIdRef.current = null;
      }
      setIsPlayerReady(false);
      setLastDriftMs(null);
      return;
    }

    // Reuse existing player instance for instant switching
    if (ytPlayerRef.current && isPlayerReady) {
      if (loadedVideoIdRef.current !== videoId) {
        loadedVideoIdRef.current = videoId;
        const startSec = computeTargetSeconds(latestStateRef.current);
        try {
          ytPlayerRef.current.mute();
          if (latestStateRef.current.isPlaying) {
            ytPlayerRef.current.loadVideoById({
              videoId,
              startSeconds: startSec,
            });
          } else {
            ytPlayerRef.current.cueVideoById({
              videoId,
              startSeconds: startSec,
            });
          }
        } catch {
          setEmbedError(5);
        }
      }
      return;
    }

    let cancelled = false;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerMountRef.current) return;

        // Clean up any stale instance
        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // Ignore
          }
          ytPlayerRef.current = null;
        }

        const innerDiv = document.createElement("div");
        innerDiv.className = "w-full h-full";
        playerMountRef.current.innerHTML = "";
        playerMountRef.current.appendChild(innerDiv);

        loadedVideoIdRef.current = videoId;
        const startSec = Math.floor(computeTargetSeconds(latestStateRef.current));

        const player = new YT.Player(innerDiv, {
          videoId,
          playerVars: {
            autoplay: latestStateRef.current.isPlaying ? 1 : 0,
            mute: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            start: startSec,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              event.target.mute();
              setIsPlayerReady(true);
              syncPlayerNow(true);
            },
            onStateChange: (event) => {
              if (cancelled) return;
              // Always keep muted so audio only comes from Discord bot
              if (!event.target.isMuted()) {
                event.target.mute();
              }
              if (event.data === 1) {
                syncPlayerNow(false);
              }
            },
            onError: (event) => {
              if (cancelled) return;
              setEmbedError(event.data);
            },
          },
        });

        ytPlayerRef.current = player;
      })
      .catch((err) => {
        if (cancelled) return;
        setApiError(
          err instanceof Error
            ? err.message
            : "YouTube oynatıcısı başlatılamadı."
        );
      });

    return () => {
      cancelled = true;
    };
    // Intentionally only re-run on videoId or manual retryTick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, retryTick]);

  // Destroy player on unmount
  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // Ignore
        }
        ytPlayerRef.current = null;
        loadedVideoIdRef.current = null;
      }
    };
  }, []);

  // Sync whenever bot playback state, timestamp, speed, or offset updates
  useEffect(() => {
    if (!isPlayerReady || embedError !== null) return;
    syncPlayerNow(false);
  }, [
    isPlayerReady,
    embedError,
    playerState.isPlaying,
    playerState.positionMs,
    playerState.receivedAt,
    playerState.audioSettings?.speed,
    syncOffsetMs,
    syncPlayerNow,
  ]);

  // Periodic drift correction while playing
  useEffect(() => {
    if (!isPlayerReady || embedError !== null || !videoId) return;
    const id = window.setInterval(() => {
      syncPlayerNow(false);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlayerReady, embedError, videoId, syncPlayerNow]);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!stageRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const duration = currentTrack?.duration ?? 0;
  const isLive = Boolean(currentTrack && duration <= 0);
  const displayPos = isSeeking ? seekPreview : Math.min(playerState.position, duration || 0);
  const progressPct = duration > 0 ? Math.min(100, (displayPos / duration) * 100) : 0;
  const speed = playerState.audioSettings?.speed ?? 1.0;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
            <MonitorPlay className="w-5 h-5 text-rose-400" />
          </div>
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F5F4F0] leading-tight">
              Video Oynatıcı
            </h1>
            <p className="text-xs text-neutral-400 flex items-center gap-1.5 mt-0.5">
              <Headphones className="w-3.5 h-3.5 text-indigo-400" />
              <span>
                Görüntü burada sessiz oynar, ses Discord botundan gelir
              </span>
            </p>
          </div>
        </div>

        <button
          onClick={onFocusSearch}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-[#F5F4F0] cursor-pointer btn-tactile"
        >
          <Search className="w-3.5 h-3.5 text-rose-400" />
          <span>YouTube&apos;da Video Ara</span>
        </button>
      </div>

      {/* Main Video Stage Card */}
      <div className="rounded-3xl bg-[#0E0E12]/95 border border-white/[0.09] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        {/* 16:9 Stage Container */}
        <div
          ref={stageRef}
          className={`relative w-full bg-black ${
            isFullscreen ? "h-screen flex flex-col justify-center" : "aspect-video"
          }`}
        >
          {videoId ? (
            <>
              <div
                ref={playerMountRef}
                className="w-full h-full pointer-events-none select-none"
              />

              {/* Subtle Top Status Pills */}
              <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-[11px] font-medium text-neutral-200">
                  <VolumeOff className="w-3.5 h-3.5 text-rose-400" />
                  <span>Sessiz Görüntü · Ses Discord&apos;da</span>
                </div>

                <div className="flex items-center gap-1.5">
                  {isLive && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600/90 text-[10px] font-bold text-white uppercase tracking-wider">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      Canlı
                    </span>
                  )}
                  {lastDriftMs !== null && !isLive && (
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-[10px] font-mono text-neutral-300 tabular-nums">
                      Senkron: {Math.abs(lastDriftMs) <= 650 ? "✓" : "↻"}{" "}
                      {lastDriftMs > 0 ? `+${lastDriftMs}` : lastDriftMs}ms
                    </span>
                  )}
                </div>
              </div>

              {/* Embed / API Error Fallback Overlay */}
              {(apiError || embedError !== null) && (
                <div className="absolute inset-0 bg-[#0A0A0E]/92 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center z-20 gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6 text-amber-400" />
                  </div>
                  <div className="space-y-1 max-w-md">
                    <p className="font-display font-semibold text-base text-[#F5F4F0]">
                      Video Görüntüsü Açılamadı
                    </p>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      {apiError ||
                        (embedError !== null ? describeYtError(embedError) : "")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                    <button
                      onClick={() => {
                        setEmbedError(null);
                        setApiError(null);
                        setRetryTick((t) => t + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer btn-tactile"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tekrar Dene</span>
                    </button>
                    {currentTrack?.uri && (
                      <a
                        href={currentTrack.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer btn-tactile"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>YouTube&apos;da Aç</span>
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Fullscreen exit floating button */}
              {isFullscreen && (
                <button
                  onClick={() => void toggleFullscreen()}
                  className="absolute bottom-4 right-4 z-20 p-2.5 rounded-xl bg-black/70 hover:bg-black/90 border border-white/15 text-white cursor-pointer btn-tactile"
                  title="Tam Ekrandan Çık"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              )}
            </>
          ) : currentTrack ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#111116] to-[#08080B] gap-3">
              <MonitorPlay className="w-10 h-10 text-neutral-600" />
              <div className="space-y-1 max-w-md">
                <p className="font-display font-semibold text-base text-[#F5F4F0]">
                  Bu parça için YouTube videosu bulunamadı
                </p>
                <p className="text-xs text-neutral-400">
                  Şu an çalan: <span className="text-neutral-200">{currentTrack.title}</span>
                </p>
              </div>
              <button
                onClick={onFocusSearch}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer btn-tactile mt-1"
              >
                <Search className="w-3.5 h-3.5" />
                <span>YouTube&apos;da Video Ara</span>
              </button>
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[radial-gradient(ellipse_at_center,rgba(225,29,72,0.14),transparent_65%),#09090D] gap-4">
              <div className="w-16 h-16 rounded-3xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center shadow-lg shadow-rose-500/10">
                <MonitorPlay className="w-8 h-8 text-rose-400" />
              </div>
              <div className="space-y-1.5 max-w-md">
                <p className="font-display font-bold text-lg sm:text-xl text-[#F5F4F0]">
                  Bir YouTube Videosu Seçin
                </p>
                <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
                  Yukarıdaki arama çubuğu artık YouTube videolarında arama yapar.
                  Video veya link seçtiğinizde görüntü burada sessiz oynar, ses
                  Discord botundan çalar.
                </p>
              </div>
              <button
                onClick={onFocusSearch}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F5F4F0] hover:bg-neutral-200 text-[#060608] text-xs font-bold cursor-pointer btn-tactile shadow-xl"
              >
                <Search className="w-4 h-4" />
                <span>Video Aramaya Başla</span>
              </button>
            </div>
          )}
        </div>

        {/* Synchronized Custom Controls Bar */}
        <div className="p-4 sm:p-5 space-y-4 border-t border-white/[0.07] bg-[#0B0B10]">
          {/* Seek Bar */}
          {currentTrack && !isLive && (
            <div className="space-y-1.5">
              <div className="relative h-2 rounded-full bg-white/10 group">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-rose-500 to-rose-400"
                  style={{ width: `${progressPct}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={1}
                  value={displayPos}
                  onChange={(e) => {
                    setIsSeeking(true);
                    setSeekPreview(Number(e.target.value));
                  }}
                  onMouseUp={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setIsSeeking(false);
                    onSeek(val);
                  }}
                  onTouchEnd={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setIsSeeking(false);
                    onSeek(val);
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  aria-label="Video konumu"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 tabular-nums">
                <span>{formatDuration(displayPos)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>
          )}

          {/* Track Meta & Controls */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Title & Channel */}
            <div className="min-w-0 flex-1">
              <p className="font-display font-semibold text-sm sm:text-base text-[#F5F4F0] truncate">
                {currentTrack?.title || "Şu an video oynatılmıyor"}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400 mt-0.5">
                <span className="truncate">
                  {currentTrack?.artist || "YouTube Video Modu"}
                </span>
                {speed !== 1 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-mono text-amber-300">
                    {speed.toFixed(2)}x
                  </span>
                )}
              </div>
            </div>

            {/* Playback Buttons */}
            <div className="flex items-center justify-center gap-2 shrink-0">
              <button
                onClick={onPrevious}
                disabled={playerState.history.length === 0}
                className="p-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-white cursor-pointer btn-tactile"
                title="Önceki"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                onClick={playerState.isPlaying ? onPause : onPlay}
                disabled={!currentTrack}
                className="w-11 h-11 rounded-full bg-[#F5F4F0] hover:bg-neutral-200 disabled:opacity-35 text-[#060608] flex items-center justify-center cursor-pointer btn-tactile shadow-lg"
                title={playerState.isPlaying ? "Duraklat" : "Oynat"}
              >
                {playerState.isPlaying ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                )}
              </button>

              <button
                onClick={onSkip}
                disabled={!currentTrack}
                className="p-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-white cursor-pointer btn-tactile"
                title="Sonraki"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>

            {/* Volume, Sync Offset & Fullscreen */}
            <div className="flex flex-wrap items-center justify-between md:justify-end gap-2.5 shrink-0">
              {/* Discord Bot Volume */}
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07]">
                <button
                  onClick={() => onSetVolume(playerState.volume > 0 ? 0 : 80)}
                  className="text-neutral-300 hover:text-white cursor-pointer"
                  title="Discord Bot Sesi"
                >
                  {playerState.volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={playerState.volume}
                  onChange={(e) => onSetVolume(Number(e.target.value))}
                  className="w-16 sm:w-20 accent-rose-500 cursor-pointer"
                  aria-label="Discord bot ses seviyesi"
                />
                <span className="text-[10px] font-mono text-neutral-400 w-7 text-right tabular-nums">
                  %{playerState.volume}
                </span>
              </div>

              {/* Manual Sync Offset */}
              <div
                className="flex items-center gap-1 px-1.5 py-1 rounded-xl bg-white/[0.04] border border-white/[0.07]"
                title="Görüntüyü Discord sesine göre ileri/geri kaydır"
              >
                <button
                  onClick={() =>
                    setSyncOffsetMs((v) => Math.max(-3000, v - 100))
                  }
                  className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
                  title="Videoyu 100ms geriye al"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="text-[10px] font-mono text-neutral-300 min-w-[46px] text-center tabular-nums">
                  {syncOffsetMs > 0
                    ? `+${(syncOffsetMs / 1000).toFixed(1)}s`
                    : `${(syncOffsetMs / 1000).toFixed(1)}s`}
                </span>
                <button
                  onClick={() =>
                    setSyncOffsetMs((v) => Math.min(3000, v + 100))
                  }
                  className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
                  title="Videoyu 100ms ileriye al"
                >
                  <Plus className="w-3 h-3" />
                </button>
                {syncOffsetMs !== 0 && (
                  <button
                    onClick={() => setSyncOffsetMs(0)}
                    className="p-1 rounded-lg text-neutral-400 hover:text-rose-300 hover:bg-white/10 cursor-pointer"
                    title="Gecikme ayarını sıfırla"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Manual Resync */}
              {videoId && (
                <button
                  onClick={() => syncPlayerNow(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-neutral-200 cursor-pointer btn-tactile"
                  title="Görüntüyü sesle yeniden eşitle"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Eşitle</span>
                </button>
              )}

              {/* External Link */}
              {currentTrack?.uri && (
                <a
                  href={currentTrack.uri}
                  target="_blank"
                  rel="noreferrer"
                  className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                  title="YouTube'da Aç"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}

              {/* Fullscreen */}
              {videoId && (
                <button
                  onClick={() => void toggleFullscreen()}
                  className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                  title={isFullscreen ? "Tam Ekrandan Çık" : "Tam Ekran"}
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Upcoming Videos / Queue Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#F5F4F0]">
            Sıradakiler{" "}
            <span className="font-mono text-xs font-normal text-neutral-500 ml-1">
              ({playerState.queue.length})
            </span>
          </h2>
        </div>

        {playerState.queue.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0E0E12]/50 p-6 text-center text-xs text-neutral-400">
            Sırada başka video yok. Yukarıdaki aramadan yeni videolar ekleyebilirsin.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {playerState.queue.map((track) => {
              const tid = extractYouTubeVideoId(track.uri);
              const thumb =
                track.thumbnail ||
                (tid ? `https://i.ytimg.com/vi/${tid}/hqdefault.jpg` : "");
              return (
                <div
                  key={track.id}
                  className="group rounded-2xl bg-[#0E0E12]/90 border border-white/[0.07] hover:border-white/[0.18] overflow-hidden card-lift flex flex-col"
                >
                  <button
                    onClick={(e) => {
                      triggerQueueFly(e.currentTarget, "playNow", thumb);
                      onPlayNow(track.id);
                    }}
                    className="relative aspect-video w-full bg-[#16161C] overflow-hidden cursor-pointer text-left"
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={track.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-neutral-600">
                        <MonitorPlay className="w-7 h-7" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="w-11 h-11 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    </div>
                    {track.duration > 0 && (
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                        {formatDuration(track.duration)}
                      </span>
                    )}
                  </button>

                  <div className="p-3 flex items-start justify-between gap-2 flex-1">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#F5F4F0] line-clamp-2 leading-snug">
                        {track.title}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate mt-1">
                        {track.artist}
                      </p>
                    </div>
                    <button
                      onClick={() => onRemoveTrack(track.id)}
                      className="p-1.5 rounded-lg text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                      title="Kuyruktan Kaldır"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
