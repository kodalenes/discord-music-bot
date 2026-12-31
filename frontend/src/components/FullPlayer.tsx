import {
  useState,
  useEffect,
  useRef,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  ChevronDown,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  Volume1,
  VolumeX,
  Disc3,
  Music,
  ChevronUp,
  Trash2,
  ListMusic,
  FileText,
  Loader2,
  Radio,
  ArrowLeft,
  Plus,
  Infinity as InfinityIcon,
  Heart,
  SlidersHorizontal,
  Sparkles,
  Captions,
  Activity,
  Mic,
  MonitorSpeaker,
  Flame,
  X,
} from "lucide-react";
import type {
  AudioFilterPreset,
  LyricsResult,
  PlayerState,
  PlaylistDetails,
  SavedPlaylist,
} from "../types";
import { rgbCss, type CoverPalette } from "../colorPalette";
import { formatDuration, extractYouTubeVideoId } from "../utils";
import { socket } from "../socket";
import { AUDIO_PRESET_LIST } from "./AudioStudioModal";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";
import {
  VisualizerCanvas,
  VISUAL_SCENE_LIST,
  type VisualScenePreset,
} from "./VisualizerCanvas";
import { CinemaLyricsStage } from "./CinemaLyricsStage";
import {
  useAudioReactor,
  type AudioReactorFrame,
  type ReactorIntensity,
} from "../hooks/useAudioReactor";

type RightTab = "queue" | "lyrics" | "playlists";
type StageMode = "stage" | "cinema" | "vj";

const SPECTRUM_BARS = [
  0.38, 0.62, 0.85, 0.52, 0.94, 0.71, 0.44, 0.88, 0.65, 0.98, 0.57, 0.79, 0.42,
  0.91, 0.68, 0.84, 0.49, 0.96, 0.61, 0.77, 0.45, 0.87, 0.54, 0.72, 0.36, 0.58,
];

interface FullPlayerProps {
  isOpen: boolean;
  onClose: () => void;
  playerState: PlayerState;
  palette: CoverPalette;
  savedPlaylists: SavedPlaylist[];
  onPlay: () => void;
  onPause: () => void;
  onSkip: () => void;
  onPrevious: () => void;
  onShuffle: () => void;
  onCycleLoop: () => void;
  onToggleAutoplay: () => void;
  onSetAudioFilter: (preset: AudioFilterPreset) => void;
  onOpenAudioStudio: () => void;
  onSeek: (position: number) => void;
  onSetVolume: (volume: number) => void;
  onPlayNow: (trackId: string) => void;
  onPlayNowUri: (uri: string) => void;
  onAddTrack: (uri: string) => void;
  onAddAll: (uris: string[]) => void;
  onRemoveTrack: (trackId: string) => void;
  onMoveTrack: (trackId: string, direction: "up" | "down") => void;
  onGetPlaylistDetails: (
    idOrUrl: string,
    isAlbum?: boolean
  ) => Promise<PlaylistDetails | null>;
  onGetLyrics: (payload: {
    uri?: string;
    title: string;
    artist: string;
    duration?: number;
  }) => Promise<LyricsResult | null>;
  isLiked: boolean;
  onToggleLike: () => void;
}

export function FullPlayer({
  isOpen,
  onClose,
  playerState,
  palette,
  savedPlaylists,
  onPlay,
  onPause,
  onSkip,
  onPrevious,
  onShuffle,
  onCycleLoop,
  onToggleAutoplay,
  onSetAudioFilter,
  onOpenAudioStudio,
  onSeek,
  onSetVolume,
  onPlayNow,
  onPlayNowUri,
  onAddTrack,
  onAddAll,
  onRemoveTrack,
  onMoveTrack,
  onGetPlaylistDetails,
  onGetLyrics,
  isLiked,
  onToggleLike,
}: FullPlayerProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent } = useActionFeedback();
  const [likeTick, setLikeTick] = useState(0);
  const [shuffleTick, setShuffleTick] = useState(0);
  const [skipTick, setSkipTick] = useState(0);
  const [prevTick, setPrevTick] = useState(0);
  const [loopTick, setLoopTick] = useState(0);
  const {
    currentTrack,
    queue,
    history,
    isPlaying,
    position,
    positionMs,
    receivedAt,
    voicePingMs,
    audioSettings,
    djMixEnabled,
    djCrossfadeSec,
    djState,
    volume,
    loopMode,
    autoplay,
    audioFilter,
  } = playerState;

  const [rightTab, setRightTab] = useState<RightTab>("queue");
  const [stageMode, setStageMode] = useState<StageMode>("stage");
  const [vjBgEnabled, setVjBgEnabled] = useState(true);
  const [reactorIntensity, setReactorIntensity] =
    useState<ReactorIntensity>("extreme");
  const [scenePreset, setScenePreset] = useState<VisualScenePreset>("auto");
  const [showAudioMenu, setShowAudioMenu] = useState(false);
  const [showDjMenu, setShowDjMenu] = useState(false);
  const [isSmartSorting, setIsSmartSorting] = useState(false);
  const [tapFeedback, setTapFeedback] = useState<string | null>(null);
  const [isSeeking, setIsSeeking] = useState(false);
  const [localSeekPos, setLocalSeekPos] = useState(0);
  const [previousVolume, setPreviousVolume] = useState(volume || 80);
  const [tilt, setTilt] = useState({ x: 0, y: 0, hovered: false });

  // Zero-rerender GPU DOM refs driven directly by the audio reactor loop
  const stageShakeRef = useRef<HTMLDivElement | null>(null);
  const coverPulseRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const chromaLeftRef = useRef<HTMLImageElement | null>(null);
  const chromaRightRef = useRef<HTMLImageElement | null>(null);
  const spectrumBarRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const currentVideoId = currentTrack?.uri
    ? extractYouTubeVideoId(currentTrack.uri)
    : null;

  const {
    subscribe: subscribeAudioFrame,
    sourceMode: audioSourceMode,
    statusError: audioStatusError,
    syncOffsetMs,
    setSyncOffsetMs,
    clearError: clearAudioError,
    retryAutoAnalyze,
    tapSyncToBeat,
    startMicAudio,
    stopMicAudio,
  } = useAudioReactor({
    active: isOpen,
    isPlaying,
    audioFilter,
    intensity: reactorIntensity,
    trackId: currentTrack?.id ?? "",
    videoId: currentVideoId,
    position,
    positionMs,
    receivedAt,
    voicePingMs,
    playbackSpeed: audioSettings?.speed ?? 1.0,
    duration: currentTrack?.duration ?? 0,
  });

  // Direct DOM reactive updates (60fps GPU-composited transforms, 0 React re-renders)
  useEffect(() => {
    if (!isOpen) return;

    const onFrame = (frame: AudioReactorFrame) => {
      const mult =
        reactorIntensity === "chaos"
          ? 1.45
          : reactorIntensity === "extreme"
            ? 1.0
            : 0.55;
      const isAmbient = frame.phase === "ambient";

      // 1. Bass Screen Shake on the whole stage (suppressed during calm ambient parts)
      if (stageShakeRef.current) {
        if (
          !isAmbient &&
          (frame.shakeX !== 0 || frame.shakeY !== 0 || frame.shakeRot !== 0)
        ) {
          stageShakeRef.current.style.transform = `translate3d(${frame.shakeX.toFixed(2)}px, ${frame.shakeY.toFixed(2)}px, 0) rotate(${frame.shakeRot.toFixed(3)}deg)`;
        } else if (stageShakeRef.current.style.transform !== "") {
          stageShakeRef.current.style.transform = "";
        }
      }

      // 2. Exaggerated Cover Art Bass Kick Zoom
      if (coverPulseRef.current) {
        const scale = isAmbient
          ? 1 + frame.bass * 0.025
          : 1 +
            (frame.bass * 0.068 + frame.beat * 0.09 + frame.drop * 0.08) * mult;
        coverPulseRef.current.style.transform = `scale3d(${scale.toFixed(4)}, ${scale.toFixed(4)}, 1)`;
      }

      // 3. Dynamic Neon Bloom Halo behind cover
      if (haloRef.current) {
        const haloScale =
          0.95 + (frame.bass * 0.36 + frame.beat * 0.28 + frame.drop * 0.26) * mult;
        const haloOpacity = Math.min(
          1,
          (isPlaying || frame.isLive ? 0.45 : 0.22) +
            (frame.bass * 0.38 + frame.beat * 0.25) * mult
        );
        haloRef.current.style.transform = `scale3d(${haloScale.toFixed(3)}, ${haloScale.toFixed(3)}, 1)`;
        haloRef.current.style.opacity = haloOpacity.toFixed(3);
      }

      // 4. RGB Chromatic Aberration Glitch Split on heavy kicks/drops
      const chromaShift = isAmbient ? 0 : frame.chroma * 15 * mult;
      const chromaOpacity = isAmbient ? 0 : Math.min(0.78, frame.chroma * 0.68 * mult);
      if (chromaLeftRef.current) {
        if (chromaOpacity > 0.02) {
          chromaLeftRef.current.style.opacity = chromaOpacity.toFixed(3);
          chromaLeftRef.current.style.transform = `translate3d(${(-chromaShift).toFixed(2)}px, 0, 0) scale(1.03)`;
        } else if (chromaLeftRef.current.style.opacity !== "0") {
          chromaLeftRef.current.style.opacity = "0";
        }
      }
      if (chromaRightRef.current) {
        if (chromaOpacity > 0.02) {
          chromaRightRef.current.style.opacity = chromaOpacity.toFixed(3);
          chromaRightRef.current.style.transform = `translate3d(${chromaShift.toFixed(2)}px, 0, 0) scale(1.03)`;
        } else if (chromaRightRef.current.style.opacity !== "0") {
          chromaRightRef.current.style.opacity = "0";
        }
      }

      // 5. Real-time 26-band Spectrum Bars (GPU scaleY only)
      const bars = spectrumBarRefs.current;
      for (let i = 0; i < bars.length; i++) {
        const el = bars[i];
        if (!el) continue;
        const val = frame.bars[i] ?? 0;
        const sy = Math.max(0.08, Math.min(1, 0.08 + val * (0.96 + frame.beat * 0.25)));
        el.style.transform = `scaleY(${sy.toFixed(3)})`;
      }
    };

    return subscribeAudioFrame(onFrame);
  }, [isOpen, isPlaying, reactorIntensity, subscribeAudioFrame]);

  const cycleReactorIntensity = () => {
    setReactorIntensity((prev) =>
      prev === "normal" ? "extreme" : prev === "extreme" ? "chaos" : "normal"
    );
  };

  const cycleScenePreset = () => {
    setScenePreset((prev) => {
      const idx = VISUAL_SCENE_LIST.findIndex((s) => s.id === prev);
      return VISUAL_SCENE_LIST[(idx + 1) % VISUAL_SCENE_LIST.length].id;
    });
  };

  const currentSceneLabel =
    VISUAL_SCENE_LIST.find((s) => s.id === scenePreset)?.label ?? "Oto";

  const intensityLabel =
    reactorIntensity === "chaos"
      ? "Kaos"
      : reactorIntensity === "extreme"
        ? "Abartı"
        : "Normal";

  const [lyricsData, setLyricsData] = useState<LyricsResult | null>(null);
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
  const [lyricOffsetMap, setLyricOffsetMap] = useState<Record<string, number>>(
    {}
  );
  const lyricsCacheRef = useRef<Map<string, LyricsResult | null>>(new Map());
  const lyricsTrackKeyRef = useRef<string>("");

  const [selectedPlaylist, setSelectedPlaylist] =
    useState<PlaylistDetails | null>(null);
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  // Pre-fetch and cache lyrics whenever currentTrack changes
  useEffect(() => {
    if (!currentTrack) {
      lyricsTrackKeyRef.current = "";
      setLyricsData(null);
      setIsLoadingLyrics(false);
      return;
    }

    const key = `${currentTrack.id}|${currentTrack.title}`;
    if (lyricsCacheRef.current.has(key)) {
      lyricsTrackKeyRef.current = key;
      setLyricsData(lyricsCacheRef.current.get(key) ?? null);
      setIsLoadingLyrics(false);
      return;
    }

    if (key === lyricsTrackKeyRef.current) return;

    let cancelled = false;
    lyricsTrackKeyRef.current = key;
    setLyricsData(null);
    setIsLoadingLyrics(true);

    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        setIsLoadingLyrics(false);
      }
    }, 6000);

    void onGetLyrics({
      uri: currentTrack.uri,
      title: currentTrack.title,
      artist: currentTrack.artist,
      duration: currentTrack.duration,
    })
      .then((res) => {
        lyricsCacheRef.current.set(key, res);
        if (!cancelled) {
          setLyricsData(res);
          setIsLoadingLyrics(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyricsData(null);
          setIsLoadingLyrics(false);
        }
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [currentTrack, onGetLyrics]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handleSelectPlaylist = async (id: string) => {
    setSelectedPlaylist(null);
    setIsLoadingPlaylist(true);
    const details = await onGetPlaylistDetails(id, false);
    setSelectedPlaylist(details);
    setIsLoadingPlaylist(false);
  };

  const handleCoverMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      x: -ny * 12,
      y: nx * 12,
      hovered: true,
    });
  };

  const handleCoverLeave = () => {
    setTilt({ x: 0, y: 0, hovered: false });
  };

  const duration = currentTrack?.duration || 0;
  const currentPos = isSeeking ? localSeekPos : position;
  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentPos / duration) * 100)) : 0;

  const VolumeIcon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;

  const handleSeekChange = (e: ChangeEvent<HTMLInputElement>) => {
    setIsSeeking(true);
    setLocalSeekPos(Number(e.target.value));
  };

  const handleSeekCommit = () => {
    setIsSeeking(false);
    onSeek(localSeekPos);
  };

  const handleToggleMute = () => {
    if (volume > 0) {
      setPreviousVolume(volume);
      onSetVolume(0);
    } else {
      onSetVolume(previousVolume || 80);
    }
  };

  const isExactSync = Boolean(
    lyricsData?.syncedLines && lyricsData.syncedLines.length > 0
  );

  const displayLines = (() => {
    if (!lyricsData) return [];
    if (lyricsData.syncedLines && lyricsData.syncedLines.length > 0) {
      return lyricsData.syncedLines;
    }
    const plainLines = lyricsData.lyrics
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (plainLines.length === 0 || duration <= 0) return [];
    const startSec = Math.min(8, duration * 0.05);
    const endSec = Math.max(startSec + 1, duration * 0.94);
    const span = endSec - startSec;
    return plainLines.map((text, idx) => ({
      time: startSec + (idx / plainLines.length) * span,
      text,
    }));
  })();

  const currentTrackLyricKey = currentTrack
    ? `${currentTrack.id}|${currentTrack.title}`
    : "";
  const lyricOffset = currentTrackLyricKey
    ? (lyricOffsetMap[currentTrackLyricKey] ?? 0)
    : 0;
  const adjustLyricOffset = (delta: number) => {
    if (!currentTrackLyricKey) return;
    setLyricOffsetMap((prev) => {
      const nextVal = Math.max(
        -10,
        Math.min(10, Math.round(((prev[currentTrackLyricKey] ?? 0) + delta) * 10) / 10)
      );
      return { ...prev, [currentTrackLyricKey]: nextVal };
    });
  };
  const resetLyricOffset = () => {
    if (!currentTrackLyricKey) return;
    setLyricOffsetMap((prev) => ({ ...prev, [currentTrackLyricKey]: 0 }));
  };

  const activeLyricIndex = (() => {
    if (displayLines.length === 0) return -1;
    const syncTime = currentPos + 0.35 + lyricOffset;
    let active = -1;
    for (let i = 0; i < displayLines.length; i++) {
      if (displayLines[i].time <= syncTime) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  })();

  useEffect(() => {
    if (!isOpen || rightTab !== "lyrics" || activeLyricIndex < 0) return;
    activeLyricRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [activeLyricIndex, isOpen, rightTab]);

  const primary = rgbCss(palette.primary);
  const secondary = rgbCss(palette.secondary);
  const highlight = rgbCss(palette.highlight);

  return (
    <div
      className={`fixed inset-0 z-[65] pt-safe pb-safe flex flex-col bg-[#060608] text-[#F5F4F0] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
        isOpen
          ? "translate-y-0 opacity-100 pointer-events-auto"
          : "translate-y-8 opacity-0 pointer-events-none"
      }`}
    >
      {/* Dynamic Cover-Art Ambient Stage (GPU-lightweight — zero heavy CSS filter: blur() over live canvas!) */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {currentTrack?.thumbnail && !vjBgEnabled && stageMode !== "vj" && (
          <img
            key={currentTrack.thumbnail}
            src={currentTrack.thumbnail}
            alt=""
            className="w-full h-full object-cover blur-[64px] scale-115 opacity-28 transition-all duration-1000"
          />
        )}

        <div
          className="absolute inset-0 transition-all duration-700"
          style={{
            background: `radial-gradient(circle at 26% 44%, ${rgbCss(palette.primary, 0.24)} 0%, ${rgbCss(palette.secondary, 0.12)} 42%, rgba(6, 6, 8, 0.96) 100%)`,
          }}
        />

        {/* Audio-Reactive Volumetric Smoke & Atmosphere Canvas (only mounted when open!) */}
        {isOpen && (vjBgEnabled || stageMode === "vj") && (
          <VisualizerCanvas
            palette={palette}
            isPlaying={isPlaying}
            audioFilter={audioFilter}
            stageMode={stageMode}
            reactorIntensity={reactorIntensity}
            scenePreset={scenePreset}
            djMixProgress={
              djMixEnabled && djState?.phase === "mixing" ? djState.progress : 0
            }
            djBassSwapped={
              Boolean(djMixEnabled && djState?.phase === "mixing" && djState.bassSwapped)
            }
            subscribe={subscribeAudioFrame}
          />
        )}
      </div>

      {/* Top Header */}
      <div className="relative z-30 flex items-center justify-between gap-2 px-3 sm:px-8 py-2.5 sm:py-3.5 border-b border-white/[0.08] bg-[#060608]/80">
        <button
          onClick={onClose}
          className="inline-flex items-center gap-2 px-2.5 sm:px-3.5 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white text-xs font-semibold cursor-pointer btn-tactile shrink-0"
          title="Küçült (Esc)"
        >
          <ChevronDown className="w-4 h-4" />
          <span className="hidden sm:inline">Küçült</span>
        </button>

        {/* Stage Mode Switcher */}
        <div className="inline-flex items-center gap-0.5 sm:gap-1 p-1 rounded-full bg-white/[0.07] border border-white/[0.1] overflow-x-auto no-scrollbar max-w-full">
          <button
            onClick={() => setStageMode("stage")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer btn-tactile shrink-0 ${
              stageMode === "stage"
                ? "bg-[#F5F4F0] text-[#060608] shadow"
                : "text-neutral-300 hover:text-white"
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Sahne</span>
          </button>

          <button
            onClick={() => setStageMode("cinema")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer btn-tactile shrink-0 ${
              stageMode === "cinema"
                ? "bg-[#F5F4F0] text-[#060608] shadow"
                : "text-neutral-300 hover:text-white"
            }`}
          >
            <Captions className="w-3.5 h-3.5" />
            <span className="sm:hidden">Sözler</span>
            <span className="hidden sm:inline">Sinema Sözleri</span>
          </button>

          <button
            onClick={() => setStageMode("vj")}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer btn-tactile shrink-0 ${
              stageMode === "vj"
                ? "bg-[#F5F4F0] text-[#060608] shadow"
                : "text-neutral-300 hover:text-white"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="sm:hidden">VJ</span>
            <span className="hidden sm:inline">VJ Sahne</span>
          </button>
        </div>

        <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 relative">
          {/* Auto-DJ Level-3 Mixer Controls (Crossfade + Bass Swap + Harmonic Sort) */}
          <div className="relative">
            <button
              onClick={() => {
                setShowDjMenu((prev) => !prev);
                setShowAudioMenu(false);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer btn-tactile ${
                djState?.phase === "mixing"
                  ? "bg-fuchsia-500/30 border-fuchsia-400/60 text-fuchsia-100 shadow-[0_0_18px_rgba(217,70,239,0.4)] animate-pulse"
                  : djMixEnabled
                    ? "bg-fuchsia-500/18 border-fuchsia-400/40 text-fuchsia-200"
                    : "bg-white/[0.06] border-white/12 text-neutral-300 hover:bg-white/[0.14]"
              }`}
              title="Auto-DJ Mix (Beat-Match, Tempo Eşitleme & Bass Swap)"
            >
              <Disc3
                className={`w-3.5 h-3.5 ${
                  djState?.phase === "mixing" ? "animate-spin" : ""
                }`}
              />
              <span className="hidden sm:inline">
                {djState?.phase === "mixing"
                  ? "DJ Mix Aktif"
                  : djMixEnabled
                    ? djState?.activeBpm
                      ? `DJ · ${Math.round(djState.activeBpm)} BPM`
                      : "DJ Mix"
                    : "DJ Kapalı"}
              </span>
            </button>

            {showDjMenu && (
              <div className="absolute right-0 mt-2 w-68 rounded-2xl bg-[#111117]/95 border border-white/12 shadow-2xl p-3 z-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-semibold text-white">
                      Auto-DJ Mix (Seviye 3)
                    </div>
                    <div className="text-[10px] text-neutral-400">
                      Beat-Match · Bass Swap · Tempo Eşitleme
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      socket.emit("player:setDjMix", {
                        enabled: !djMixEnabled,
                      });
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer transition-colors ${
                      djMixEnabled
                        ? "bg-fuchsia-500 text-white"
                        : "bg-white/10 text-neutral-300 hover:bg-white/20"
                    }`}
                  >
                    {djMixEnabled ? "AÇIK" : "KAPALI"}
                  </button>
                </div>

                {djState?.activeBpm && (
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/[0.05] text-[11px] font-mono text-fuchsia-200">
                    <span>Tempo: {djState.activeBpm} BPM</span>
                    <span>Ton: {djState.activeKey || "—"}</span>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-300">
                    <span>Geçiş Süresi (Crossfade)</span>
                    <span className="font-mono text-fuchsia-300">
                      {djCrossfadeSec ?? 8} sn
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {[4, 6, 8, 10, 12].map((sec) => (
                      <button
                        key={sec}
                        onClick={() => {
                          socket.emit("player:setDjMix", { crossfadeSec: sec });
                        }}
                        className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                          (djCrossfadeSec ?? 8) === sec
                            ? "bg-fuchsia-500/35 border border-fuchsia-400/50 text-fuchsia-100"
                            : "bg-white/8 hover:bg-white/16 text-neutral-300"
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-white/10 pt-2">
                  <button
                    disabled={queue.length < 2 || isSmartSorting}
                    onClick={() => {
                      setIsSmartSorting(true);
                      socket.emit("queue:smartSort", () => {
                        setIsSmartSorting(false);
                        setShowDjMenu(false);
                      });
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-fuchsia-500/20 hover:bg-fuchsia-500/30 disabled:opacity-40 border border-fuchsia-400/40 text-fuchsia-100 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    {isSmartSorting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isSmartSorting
                        ? "BPM & Ton Analiz Ediliyor..."
                        : "Sırayı Harmonik Diz (BPM + Ton)"}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Auto Audio Sync Status & Optional Sync Offset / Mic Menu */}
          <div className="relative">
            <button
              onClick={() => setShowAudioMenu((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer btn-tactile ${
                audioSourceMode === "auto" || audioSourceMode === "mic"
                  ? "bg-emerald-500/20 border-emerald-400/45 text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.22)]"
                  : audioSourceMode === "analyzing"
                    ? "bg-sky-500/20 border-sky-400/40 text-sky-200"
                    : "bg-white/[0.06] border-white/12 text-neutral-200 hover:bg-white/[0.14]"
              }`}
              title="Otomatik şarkı bas/ritim senkronizasyonu ve ayarları"
            >
              {audioSourceMode === "analyzing" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" />
              ) : (
                <span
                  className={`w-2 h-2 rounded-full ${
                    audioSourceMode === "auto" || audioSourceMode === "mic"
                      ? "bg-emerald-400 animate-pulse"
                      : "bg-amber-400/80"
                  }`}
                />
              )}
              <Activity className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {audioSourceMode === "auto"
                  ? "Oto Senkron"
                  : audioSourceMode === "analyzing"
                    ? "Analiz..."
                    : audioSourceMode === "mic"
                      ? "Canlı Mik"
                      : "Simülasyon"}
              </span>
            </button>

            {showAudioMenu && (
              <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#111117]/95 backdrop-blur-xl border border-white/12 shadow-2xl p-2.5 z-50 space-y-2">
                <div className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                  Otomatik Şarkı Senkronu
                </div>
                <div className="px-2 py-1.5 rounded-xl bg-white/[0.05] text-[11px] text-neutral-300 flex items-center justify-between gap-2">
                  <span>
                    {audioSourceMode === "auto"
                      ? "Şarkının gerçek bas, kick ve drop haritasına otomatik kilitli."
                      : audioSourceMode === "analyzing"
                        ? "Şarkının gerçek ses dalgası analiz ediliyor..."
                        : audioSourceMode === "mic"
                          ? "Mikrofon üzerinden canlı dinleniyor."
                          : "Otomatik analiz henüz bağlanmadı."}
                  </span>
                  {audioSourceMode === "sim" && currentVideoId && (
                    <button
                      onClick={() => retryAutoAnalyze()}
                      className="shrink-0 px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold cursor-pointer"
                    >
                      Tekrar Dene
                    </button>
                  )}
                </div>

                {/* Fine Sync Offset for Discord Audio Latency */}
                {audioSourceMode !== "mic" && (
                  <div className="px-1.5 pt-1 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-neutral-300">
                      <span>Discord Senkron Ayarı</span>
                      <span className="font-mono text-emerald-300">
                        {syncOffsetMs > 0 ? `+${syncOffsetMs}` : syncOffsetMs} ms
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          setSyncOffsetMs((v) => Math.max(-800, v - 25))
                        }
                        className="flex-1 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
                      >
                        -25ms
                      </button>
                      <button
                        onClick={() => setSyncOffsetMs(0)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] text-neutral-400 cursor-pointer"
                      >
                        Sıfırla
                      </button>
                      <button
                        onClick={() =>
                          setSyncOffsetMs((v) => Math.min(800, v + 25))
                        }
                        className="flex-1 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
                      >
                        +25ms
                      </button>
                    </div>
                    {audioSourceMode === "auto" && (
                      <button
                        onClick={() => {
                          const delta = tapSyncToBeat();
                          if (delta !== null) {
                            setTapFeedback(
                              delta === 0
                                ? "Tam kilitli!"
                                : `Hizalandı (${delta > 0 ? `+${delta}` : delta}ms)`
                            );
                          } else {
                            setTapFeedback("Yakın vuruş bulunamadı");
                          }
                          window.setTimeout(() => setTapFeedback(null), 1800);
                        }}
                        className="w-full py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold cursor-pointer transition-colors"
                        title="Duyduğun bas vuruşunda tıkla, en yakın gerçek vuruşa otomatik kilitlensin"
                      >
                        {tapFeedback || "Vuruşa Bas (Otomatik Hizala)"}
                      </button>
                    )}
                    {typeof voicePingMs === "number" && voicePingMs > 0 && (
                      <div className="flex items-center justify-between text-[10px] text-neutral-400 font-mono pt-0.5">
                        <span>Discord Ses Ping</span>
                        <span>{voicePingMs} ms</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="border-t border-white/10 pt-1.5">
                  {audioSourceMode === "mic" ? (
                    <button
                      onClick={() => {
                        setShowAudioMenu(false);
                        stopMicAudio();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-emerald-300 hover:bg-emerald-500/15 transition-colors cursor-pointer"
                    >
                      <MonitorSpeaker className="w-3.5 h-3.5" />
                      <span>Otomatik Senkrona Dön</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setShowAudioMenu(false);
                        void startMicAudio();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-neutral-300 hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5 text-sky-400" />
                      <span>İsteğe Bağlı: Mikrofonla Dinle</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Visual Scene Style Cycler (Oto + 5 Distinct Scenes) */}
          <button
            onClick={cycleScenePreset}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border bg-white/[0.06] border-white/12 text-neutral-200 hover:bg-white/[0.14] cursor-pointer btn-tactile"
            title="Görsel Sahne Stilini Değiştir (Oto: şarkıya ve drop'lara göre kendisi değişir)"
          >
            <Sparkles className="w-3.5 h-3.5 text-fuchsia-300" />
            <span>{scenePreset === "auto" ? "Oto Stil" : currentSceneLabel}</span>
          </button>

          {/* Reactor Intensity Cycler (Normal / Abartı / Kaos) */}
          <button
            onClick={cycleReactorIntensity}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer btn-tactile ${
              reactorIntensity === "chaos"
                ? "bg-rose-500/25 border-rose-400/50 text-rose-200 shadow-[0_0_16px_rgba(244,63,94,0.3)]"
                : reactorIntensity === "extreme"
                  ? "bg-amber-500/20 border-amber-400/45 text-amber-200"
                  : "bg-white/[0.06] border-white/10 text-neutral-300 hover:text-white"
            }`}
            title="Görsel Tepki Yoğunluğu: Normal / Abartı / Kaos"
          >
            <Flame className="w-3.5 h-3.5" />
            <span>{intensityLabel}</span>
          </button>

          {stageMode !== "vj" && (
            <button
              onClick={() => setVjBgEnabled((prev) => !prev)}
              style={
                vjBgEnabled
                  ? {
                      backgroundColor: rgbCss(palette.primary, 0.2),
                      borderColor: rgbCss(palette.highlight, 0.35),
                      color: highlight,
                    }
                  : undefined
              }
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer btn-tactile ${
                vjBgEnabled
                  ? ""
                  : "bg-white/[0.05] border-white/10 text-neutral-400 hover:text-white"
              }`}
              title="Arka Plan Parçacık & Lazer Efektini Aç/Kapat"
            >
              <Sparkles className="w-3 h-3" />
              <span>VJ Efekti</span>
            </button>
          )}
          {audioFilter !== "off" && (
            <button
              onClick={onOpenAudioStudio}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer btn-tactile"
              style={{
                backgroundColor: rgbCss(palette.primary, 0.18),
                borderColor: rgbCss(palette.highlight, 0.35),
                color: highlight,
              }}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>{audioFilter}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Auto-DJ Dual-Deck Crossfader Console */}
      {djMixEnabled && djState && djState.phase !== "idle" && (
        <div className="relative z-20 w-full max-w-3xl mx-auto px-3 sm:px-6 mt-2">
          {djState.phase === "mixing" ? (
            <div className="rounded-2xl bg-[#0D0A14]/90 border border-fuchsia-400/35 shadow-[0_12px_40px_rgba(192,38,211,0.28)] px-3.5 py-2.5 space-y-2">
              {/* Top Row: Deck A <-> Crossfader <-> Deck B */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                {/* DECK A (Outgoing) */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative w-10 h-10 rounded-xl overflow-hidden shrink-0 border border-white/15">
                    {currentTrack?.thumbnail ? (
                      <img
                        src={currentTrack.thumbnail}
                        alt=""
                        className="w-full h-full object-cover"
                        style={{ opacity: Math.max(0.35, 1 - djState.progress * 0.65) }}
                      />
                    ) : (
                      <div className="w-full h-full bg-white/10 flex items-center justify-center">
                        <Disc3 className="w-4 h-4 text-neutral-400" />
                      </div>
                    )}
                    <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[8px] font-bold text-center text-fuchsia-200 tracking-wider">
                      DECK A
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">
                      {currentTrack?.title || "Deck A"}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-neutral-400">
                      <span>{djState.activeBpm ? `${Math.round(djState.activeBpm)} BPM` : "—"}</span>
                      {djState.activeKey && <span>· {djState.activeKey}</span>}
                    </div>
                    {/* Deck A Live Bass EQ Meter (drops at Bass Swap) */}
                    <div className="mt-1 flex items-center gap-1">
                      <span className="text-[8px] font-mono text-neutral-400 w-6">BAS</span>
                      <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-fuchsia-400 transition-all duration-150"
                          style={{
                            width: `${Math.round(
                              (djState.progress < 0.45
                                ? 1
                                : djState.progress < 0.58
                                  ? 1 - (djState.progress - 0.45) / 0.13
                                  : 0) * 100
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* CENTER: Live DJ Badge & Bass Swap Indicator */}
                <div className="flex flex-col items-center gap-1 shrink-0 px-1">
                  <div
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide border transition-all ${
                      djState.bassSwapped
                        ? "bg-emerald-500/25 border-emerald-400/60 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.45)]"
                        : "bg-fuchsia-500/25 border-fuchsia-400/50 text-fuchsia-100"
                    }`}
                  >
                    <Disc3 className="w-3 h-3 animate-spin" />
                    <span>{djState.bassSwapped ? "BASS SWAP" : "DJ MIX"}</span>
                  </div>
                  {djState.tempoMatched && (
                    <span className="text-[9px] font-mono text-emerald-300/90">
                      Tempo Eşitlendi
                    </span>
                  )}
                </div>

                {/* DECK B (Incoming) */}
                <div className="flex items-center gap-2.5 min-w-0 flex-row-reverse text-right">
                  <div className="relative w-10 h-10 rounded-xl overflow-hidden shrink-0 border border-emerald-400/40 shadow-[0_0_12px_rgba(16,185,129,0.25)]">
                    {djState.nextThumbnail ? (
                      <img
                        src={djState.nextThumbnail}
                        alt=""
                        className="w-full h-full object-cover"
                        style={{ opacity: Math.min(1, 0.35 + djState.progress * 0.65) }}
                      />
                    ) : (
                      <div className="w-full h-full bg-white/10 flex items-center justify-center">
                        <Disc3 className="w-4 h-4 text-emerald-300" />
                      </div>
                    )}
                    <span className="absolute bottom-0 inset-x-0 bg-emerald-950/85 text-[8px] font-bold text-center text-emerald-200 tracking-wider">
                      DECK B
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">
                      {djState.nextTitle || "Deck B"}
                    </div>
                    <div className="flex items-center justify-end gap-1.5 text-[10px] font-mono text-emerald-300/90">
                      <span>{djState.nextBpm ? `${Math.round(djState.nextBpm)} BPM` : "—"}</span>
                      {djState.nextKey && <span>· {djState.nextKey}</span>}
                    </div>
                    {/* Deck B Live Bass EQ Meter (slams in at Bass Swap) */}
                    <div className="mt-1 flex items-center gap-1 flex-row-reverse">
                      <span className="text-[8px] font-mono text-emerald-300 w-6">BAS</span>
                      <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-emerald-400 transition-all duration-150 ml-auto"
                          style={{
                            width: `${Math.round(
                              (djState.progress < 0.45
                                ? 0.1
                                : djState.progress < 0.58
                                  ? 0.1 + 0.9 * ((djState.progress - 0.45) / 0.13)
                                  : 1) * 100
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Row: Animated Physical Crossfader Track */}
              <div className="relative h-4 flex items-center">
                <div className="absolute inset-x-0 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-fuchsia-500 via-violet-400 to-emerald-400 transition-all duration-150"
                    style={{ width: `${Math.round(djState.progress * 100)}%` }}
                  />
                </div>
                {/* Center Bass Swap Notch */}
                <div
                  className={`absolute left-1/2 -translate-x-1/2 w-0.5 h-3 rounded-full ${
                    djState.bassSwapped ? "bg-emerald-300 shadow-[0_0_8px_#34d399]" : "bg-white/30"
                  }`}
                />
                {/* Moving Crossfader Knob */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 -ml-2.5 w-5 h-3.5 rounded-md bg-[#F5F4F0] border border-black/40 shadow-[0_0_12px_rgba(217,70,239,0.7)] transition-all duration-150 flex items-center justify-center"
                  style={{ left: `${Math.round(djState.progress * 100)}%` }}
                >
                  <span className="w-0.5 h-2 rounded-full bg-fuchsia-600" />
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto w-fit px-3.5 py-1.5 rounded-full bg-fuchsia-950/75 border border-fuchsia-400/35 text-fuchsia-100 text-xs flex items-center gap-2 shadow-lg">
              {djState.nextThumbnail && (
                <img
                  src={djState.nextThumbnail}
                  alt=""
                  className="w-5 h-5 rounded-md object-cover shrink-0"
                />
              )}
              <Disc3 className="w-3.5 h-3.5 text-fuchsia-300 animate-spin shrink-0" />
              <span className="truncate max-w-[60vw]">
                Sonraki hazırlanıyor:{" "}
                <strong className="text-white">{djState.nextTitle || "..."}</strong>
                {djState.nextBpm ? ` (${Math.round(djState.nextBpm)} BPM)` : ""}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Non-intrusive Audio Error Banner */}
      {audioStatusError && (
        <div className="relative z-20 mx-auto mt-2 px-3.5 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-100 text-xs flex items-center gap-2 backdrop-blur-md">
          <span>{audioStatusError}</span>
          <button
            onClick={clearAudioError}
            className="p-0.5 rounded-full hover:bg-white/15 cursor-pointer"
            aria-label="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      {stageMode === "cinema" ? (
        <CinemaLyricsStage
          isActive={isOpen && stageMode === "cinema"}
          currentTrack={currentTrack}
          palette={palette}
          isPlaying={isPlaying}
          currentPos={currentPos}
          duration={duration}
          progressPercent={progressPercent}
          isLiked={isLiked}
          likeTick={likeTick}
          skipTick={skipTick}
          prevTick={prevTick}
          lyricsData={lyricsData}
          isLoadingLyrics={isLoadingLyrics}
          displayLines={displayLines}
          activeLyricIndex={activeLyricIndex}
          isExactSync={isExactSync}
          lyricOffset={lyricOffset}
          onAdjustLyricOffset={adjustLyricOffset}
          onResetLyricOffset={resetLyricOffset}
          onToggleLike={() => {
            setLikeTick((t) => t + 1);
            onToggleLike();
          }}
          onPlay={onPlay}
          onPause={onPause}
          onSkip={() => {
            setSkipTick((t) => t + 1);
            onSkip();
          }}
          onPrevious={() => {
            setPrevTick((t) => t + 1);
            onPrevious();
          }}
          onSeekChange={handleSeekChange}
          onSeekCommit={handleSeekCommit}
          onSeekToLine={(seconds) => onSeek(seconds)}
        />
      ) : (
      <div className="relative z-10 flex-1 overflow-y-auto lg:overflow-hidden w-full max-w-7xl mx-auto px-4 sm:px-8 lg:px-10 py-6 flex flex-col lg:flex-row gap-8 lg:gap-12 items-center">
        {/* Left: Living Color-Reactive Cover Art Stage & Controls (Shake applied ONLY here — avoids re-blurring Queue panel!) */}
        <div
          ref={stageShakeRef}
          className="w-full lg:flex-1 flex flex-col items-center justify-center space-y-6 will-change-transform"
        >
          {/* Cover Art Pedestal */}
          <div
            key={`${currentTrack?.id ?? "none"}-${isOpen ? "open" : "closed"}`}
            className="relative flex items-center justify-center py-3 px-6 sm:px-10 animate-cover-enter"
          >
            {/* Expanding Harmonic Pulse Rings when playing */}
            {isPlaying && currentTrack && (
              <>
                <div
                  className="absolute w-64 h-64 sm:w-80 sm:h-80 lg:w-[348px] lg:h-[348px] rounded-[2rem] pointer-events-none animate-ring-pulse"
                  style={{
                    border: `1.5px solid ${rgbCss(palette.highlight, 0.55)}`,
                    boxShadow: `0 0 36px ${rgbCss(palette.primary, 0.3)}`,
                  }}
                />
                <div
                  className="absolute w-64 h-64 sm:w-80 sm:h-80 lg:w-[348px] lg:h-[348px] rounded-[2rem] pointer-events-none animate-ring-pulse"
                  style={{
                    animationDelay: "1.4s",
                    border: `1.5px solid ${rgbCss(palette.secondary, 0.5)}`,
                  }}
                />
              </>
            )}

            {/* Deep Color Bloom Halo (Lightweight radial gradient — zero heavy CSS filter: blur()!) */}
            <div
              ref={haloRef}
              className="absolute w-80 h-80 sm:w-[440px] sm:h-[440px] rounded-full pointer-events-none will-change-transform"
              style={{
                opacity: isPlaying ? 0.65 : 0.3,
                background: `radial-gradient(circle, ${rgbCss(palette.primary, 0.72)} 0%, ${rgbCss(palette.secondary, 0.38)} 42%, transparent 72%)`,
              }}
            />

            {/* Peeking Spinning Vinyl Record */}
            <div
              className={`hidden sm:flex absolute right-0 sm:-right-4 lg:-right-6 w-56 h-56 sm:w-68 sm:h-68 lg:w-[310px] lg:h-[310px] rounded-full items-center justify-center transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-none ${
                isPlaying
                  ? "translate-x-[22%] opacity-95"
                  : "translate-x-[4%] opacity-60"
              }`}
              style={{
                boxShadow: `0 20px 55px rgba(0,0,0,0.75), 0 0 32px ${rgbCss(palette.primary, isPlaying ? 0.35 : 0.12)}`,
              }}
            >
              <div
                className={`w-full h-full rounded-full relative flex items-center justify-center animate-vinyl-spin ${
                  !isPlaying ? "paused-anim" : ""
                }`}
                style={{
                  background:
                    "repeating-radial-gradient(circle at center, #0e0e13 0px, #0e0e13 2px, #17171f 3px, #0b0b0f 5px)",
                  border: `1px solid ${rgbCss(palette.highlight, 0.22)}`,
                }}
              >
                {/* Specular vinyl sheen */}
                <div
                  className="absolute inset-0 rounded-full opacity-35"
                  style={{
                    background:
                      "conic-gradient(from 40deg, transparent 0deg, rgba(255,255,255,0.22) 32deg, transparent 70deg, transparent 180deg, rgba(255,255,255,0.16) 215deg, transparent 255deg)",
                  }}
                />
                {/* Vinyl Center Label harmonized with cover palette */}
                <div
                  className="w-20 h-20 lg:w-24 lg:h-24 rounded-full border-4 border-[#0a0a0d] shadow-inner flex items-center justify-center relative overflow-hidden"
                  style={{
                    background: `linear-gradient(135deg, ${primary} 0%, ${secondary} 100%)`,
                  }}
                >
                  {currentTrack?.thumbnail && (
                    <img
                      src={currentTrack.thumbnail}
                      alt=""
                      className="w-full h-full object-cover opacity-55 mix-blend-overlay"
                    />
                  )}
                  <div className="w-3.5 h-3.5 rounded-full bg-[#060608] border border-white/30 relative z-10" />
                </div>
              </div>
            </div>

            {/* Interactive 3D Sleeve + Bass Kick Pulse + Conic Chroma Frame */}
            <div ref={coverPulseRef} className="relative z-10 will-change-transform">
            <div
              onMouseMove={handleCoverMove}
              onMouseLeave={handleCoverLeave}
              onContextMenu={(e) => {
                if (currentTrack) openTrackMenu(e, currentTrack);
              }}
              style={{
                transform: `perspective(1000px) rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) ${
                  tilt.hovered ? "scale(1.025)" : ""
                }`,
              }}
              className="relative transition-transform duration-300 ease-out"
            >
              {/* Rotating Conic Chroma Rim */}
              <div
                className="relative p-[2.5px] rounded-[1.85rem] overflow-hidden shadow-[0_28px_80px_rgba(0,0,0,0.85)]"
                style={{
                  boxShadow: `0 28px 80px rgba(0,0,0,0.85), 0 0 ${isPlaying ? "55px" : "24px"} ${rgbCss(palette.primary, isPlaying ? 0.5 : 0.2)}`,
                }}
              >
                <div
                  className={`absolute -inset-1/2 animate-conic-glow ${!isPlaying ? "paused-anim opacity-40" : "opacity-95"}`}
                  style={{
                    background: `conic-gradient(from 0deg, ${primary}, ${highlight}, ${secondary}, ${primary})`,
                  }}
                />

                {/* Cover Image Frame */}
                <div className="relative w-52 h-52 sm:w-72 sm:h-72 lg:w-[340px] lg:h-[340px] rounded-[1.7rem] overflow-hidden bg-[#0E0E12]">
                  {currentTrack?.thumbnail ? (
                    <>
                      <img
                        src={currentTrack.thumbnail}
                        alt={currentTrack.title}
                        className="w-full h-full object-cover"
                      />
                      {/* RGB Chromatic Aberration Glitch Ghosts (GPU-only transform + opacity) */}
                      <img
                        ref={chromaLeftRef}
                        src={currentTrack.thumbnail}
                        alt=""
                        aria-hidden="true"
                        style={{ opacity: 0, filter: "hue-rotate(-45deg) saturate(2.4)" }}
                        className="pointer-events-none absolute inset-0 w-full h-full object-cover mix-blend-screen will-change-transform"
                      />
                      <img
                        ref={chromaRightRef}
                        src={currentTrack.thumbnail}
                        alt=""
                        aria-hidden="true"
                        style={{ opacity: 0, filter: "hue-rotate(155deg) saturate(2.4)" }}
                        className="pointer-events-none absolute inset-0 w-full h-full object-cover mix-blend-screen will-change-transform"
                      />
                      {/* Live DJ Incoming Deck B Cover Art Crossfade Morph */}
                      {djMixEnabled &&
                        djState?.phase === "mixing" &&
                        djState.nextThumbnail && (
                          <img
                            src={djState.nextThumbnail}
                            alt={djState.nextTitle || ""}
                            aria-hidden="true"
                            style={{
                              opacity: Math.max(0, Math.min(1, djState.progress)),
                              transform: `scale(${(1.08 - djState.progress * 0.08).toFixed(3)})`,
                            }}
                            className="pointer-events-none absolute inset-0 w-full h-full object-cover transition-all duration-150"
                          />
                        )}
                    </>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-neutral-600">
                      <Disc3 className="w-20 h-20 opacity-40" />
                    </div>
                  )}

                  {/* Subtle Bottom Edge Gradient for Spectrum Integration */}
                  <div
                    className="absolute inset-x-0 bottom-0 h-24 pointer-events-none transition-opacity duration-500"
                    style={{
                      background: `linear-gradient(to top, rgba(6,6,8,0.88) 0%, ${rgbCss(palette.primary, 0.14)} 55%, transparent 100%)`,
                      opacity: isPlaying ? 1 : 0.45,
                    }}
                  />

                  {/* Specular Shine Sweep on Track Open / Switch */}
                  {currentTrack && (
                    <div
                      key={`shine-${currentTrack.id}-${isOpen ? "open" : "closed"}`}
                      className="pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent animate-shine-sweep"
                    />
                  )}

                  {/* Real-Time Frequency-Reactive Spectrum Bars (GPU scaleY) */}
                  {currentTrack && (
                    <div className="absolute inset-x-4 bottom-3.5 h-10 flex items-end justify-between gap-[3px] pointer-events-none">
                      {SPECTRUM_BARS.map((_, idx) => (
                        <span
                          key={idx}
                          ref={(el) => {
                            spectrumBarRefs.current[idx] = el;
                          }}
                          className="flex-1 h-full rounded-full origin-bottom"
                          style={{
                            transform: "scaleY(0.1)",
                            background: `linear-gradient(to top, ${primary}, ${highlight})`,
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            </div>
          </div>

          {/* Track Meta, Seek & Controls */}
          <div className="w-full max-w-[390px] space-y-4">
            <div className="text-center relative">
              <div className="flex items-center justify-center gap-2">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F5F4F0] truncate tracking-tight">
                  {currentTrack?.title || "Çalınan şarkı yok"}
                </h2>
                {currentTrack && (
                  <button
                    onClick={() => {
                      setLikeTick((t) => t + 1);
                      onToggleLike();
                    }}
                    className={`relative p-1.5 rounded-full transition-all cursor-pointer shrink-0 btn-tactile ${
                      isLiked
                        ? "text-rose-400 bg-rose-500/15 hover:bg-rose-500/25"
                        : "text-neutral-400 hover:text-white hover:bg-white/10"
                    }`}
                    title={isLiked ? "Beğenilerden Kaldır" : "Beğenilenlere Ekle"}
                  >
                    {likeTick > 0 && isLiked && (
                      <span
                        key={`fring-${likeTick}`}
                        className="pointer-events-none absolute inset-0 rounded-full border border-rose-400/70 animate-burst-ring"
                      />
                    )}
                    <Heart
                      key={`fheart-${likeTick}`}
                      className={`w-5 h-5 ${isLiked ? "fill-current" : ""} ${
                        likeTick > 0 ? "animate-heart-burst" : ""
                      }`}
                    />
                  </button>
                )}
              </div>
              <p className="text-sm text-neutral-300 truncate mt-1">
                {currentTrack?.artist || "Bir şarkı seçin"}
              </p>
              {currentTrack?.requester && (
                <p className="text-xs text-neutral-400 mt-1">
                  Ekleyen:{" "}
                  <span className="text-neutral-200 font-medium">
                    {currentTrack.requester}
                  </span>
                </p>
              )}
            </div>

            {/* Seek Bar harmonized with cover palette */}
            <div className="space-y-1.5">
              <div className="relative h-2.5 w-full flex items-center group/seek">
                <div className="absolute inset-x-0 h-1.5 bg-white/15 rounded-full overflow-hidden" />
                <div
                  className="absolute left-0 h-1.5 rounded-full transition-all duration-150"
                  style={{
                    width: `${progressPercent}%`,
                    background: `linear-gradient(90deg, ${primary} 0%, ${highlight} 100%)`,
                    boxShadow: `0 0 14px ${rgbCss(palette.primary, 0.7)}`,
                  }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -ml-2 w-3.5 h-3.5 rounded-full bg-white shadow-md scale-0 group-hover/seek:scale-100 transition-transform pointer-events-none"
                  style={{
                    left: `${progressPercent}%`,
                    boxShadow: `0 0 10px ${highlight}`,
                  }}
                />
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={1}
                  value={currentPos}
                  disabled={!currentTrack}
                  onChange={handleSeekChange}
                  onMouseUp={handleSeekCommit}
                  onTouchEnd={handleSeekCommit}
                  className="relative z-10 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-neutral-400 tabular-nums">
                <span>{formatDuration(currentPos)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>

            {/* Playback & Volume Controls */}
            <div className="flex flex-col items-center gap-3.5 pt-1">
              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={() => {
                    setShuffleTick((t) => t + 1);
                    onShuffle();
                  }}
                  disabled={queue.length < 2}
                  className="p-2.5 rounded-full text-neutral-300 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer btn-tactile"
                  title="Kuyruğu Karıştır"
                >
                  <Shuffle
                    key={`fshuf-${shuffleTick}`}
                    className={`w-4 h-4 ${shuffleTick > 0 ? "animate-spin-nudge" : ""}`}
                  />
                </button>

                <button
                  onClick={() => {
                    setPrevTick((t) => t + 1);
                    onPrevious();
                  }}
                  disabled={history.length === 0}
                  className="p-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white disabled:opacity-30 cursor-pointer btn-tactile"
                  title="Önceki Parça"
                >
                  <SkipBack
                    key={`fprev-${prevTick}`}
                    className={`w-5 h-5 ${prevTick > 0 ? "animate-nudge-left" : ""}`}
                  />
                </button>

                {isPlaying ? (
                  <button
                    onClick={onPause}
                    disabled={!currentTrack}
                    style={{
                      boxShadow: `0 10px 30px ${rgbCss(palette.primary, 0.45)}`,
                    }}
                    className="w-14 h-14 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center hover:scale-105 disabled:opacity-40 cursor-pointer btn-tactile"
                    title="Duraklat"
                  >
                    <Pause className="w-6 h-6 fill-current" />
                  </button>
                ) : (
                  <button
                    onClick={onPlay}
                    disabled={!currentTrack}
                    style={{
                      boxShadow: currentTrack
                        ? `0 10px 28px ${rgbCss(palette.primary, 0.35)}`
                        : undefined,
                    }}
                    className="w-14 h-14 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center hover:scale-105 disabled:opacity-40 cursor-pointer pl-0.5 btn-tactile"
                    title="Oynat"
                  >
                    <Play className="w-6 h-6 fill-current" />
                  </button>
                )}

                <button
                  onClick={() => {
                    setSkipTick((t) => t + 1);
                    onSkip();
                  }}
                  disabled={!currentTrack}
                  className="p-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/10 text-white disabled:opacity-30 cursor-pointer btn-tactile"
                  title="Sonraki Parça"
                >
                  <SkipForward
                    key={`fskip-${skipTick}`}
                    className={`w-5 h-5 ${skipTick > 0 ? "animate-nudge-right" : ""}`}
                  />
                </button>

                <button
                  onClick={() => {
                    setLoopTick((t) => t + 1);
                    onCycleLoop();
                  }}
                  style={
                    loopMode !== "off"
                      ? {
                          backgroundColor: rgbCss(palette.primary, 0.25),
                          color: highlight,
                          borderColor: rgbCss(palette.highlight, 0.35),
                        }
                      : undefined
                  }
                  className={`p-2.5 rounded-full border border-transparent cursor-pointer btn-tactile ${
                    loopMode !== "off"
                      ? ""
                      : "text-neutral-300 hover:text-white hover:bg-white/10"
                  }`}
                  title={
                    loopMode === "track"
                      ? "Döngü: Tek Şarkı"
                      : loopMode === "queue"
                        ? "Döngü: Tüm Kuyruk"
                        : "Döngü: Kapalı"
                  }
                >
                  {loopMode === "track" ? (
                    <Repeat1
                      key={`floop1-${loopTick}`}
                      className={`w-4 h-4 ${loopTick > 0 ? "animate-btn-pop" : ""}`}
                    />
                  ) : (
                    <Repeat
                      key={`floop-${loopTick}`}
                      className={`w-4 h-4 ${loopTick > 0 ? "animate-btn-pop" : ""}`}
                    />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleToggleMute}
                  className="p-2 text-neutral-300 hover:text-white transition-colors cursor-pointer"
                  title={volume === 0 ? "Sesi Aç" : "Sesi Kapat"}
                >
                  <VolumeIcon className="w-5 h-5" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={volume}
                  onChange={(e) => onSetVolume(Number(e.target.value))}
                  style={{ accentColor: highlight }}
                  className="w-24 h-1 bg-white/25 rounded-lg appearance-none cursor-pointer"
                  title={`Ses: %${volume}`}
                />
              </div>

              {/* Autoplay & Audio Filter Pills */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                <button
                  onClick={onToggleAutoplay}
                  style={
                    autoplay
                      ? {
                          backgroundColor: primary,
                          boxShadow: `0 4px 16px ${rgbCss(palette.primary, 0.45)}`,
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                    autoplay
                      ? "text-white"
                      : "bg-white/[0.08] text-neutral-300 hover:bg-white/[0.16]"
                  }`}
                  title="Benzer şarkılarla otomatik devam"
                >
                  <InfinityIcon className="w-3.5 h-3.5" />
                  <span>Radyo</span>
                </button>

                <button
                  onClick={onOpenAudioStudio}
                  style={
                    audioFilter === "custom"
                      ? {
                          backgroundColor: primary,
                          boxShadow: `0 4px 16px ${rgbCss(palette.primary, 0.45)}`,
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                    audioFilter === "custom"
                      ? "text-white"
                      : "bg-white/[0.08] text-neutral-200 hover:bg-white/[0.16]"
                  }`}
                  title="Özel 6-Bant EQ ve Gelişmiş Efektler"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>EQ Stüdyosu</span>
                </button>

                {AUDIO_PRESET_LIST.slice(0, 6).map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => onSetAudioFilter(preset.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                      audioFilter === preset.id
                        ? "bg-[#F5F4F0] text-[#060608] shadow"
                        : "bg-white/[0.08] text-neutral-300 hover:bg-white/[0.16]"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Queue / Lyrics / Playlists Panel (hidden in pure VJ stage mode) */}
        {stageMode === "stage" && (
        <div className="w-full lg:w-[480px] xl:w-[530px] shrink-0 flex flex-col h-[52dvh] min-h-[360px] lg:h-[calc(100dvh-116px)] mb-6 lg:mb-0 bg-[#0A0A0E]/88 border border-white/[0.09] rounded-3xl overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
          {/* Tabs */}
          <div className="flex items-center gap-1 p-2 sm:p-2.5 border-b border-white/[0.08] bg-white/[0.02]">
            <button
              onClick={() => setRightTab("queue")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-2xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                rightTab === "queue"
                  ? "bg-[#F5F4F0] text-[#060608] shadow"
                  : "text-neutral-300 hover:text-white hover:bg-white/[0.07]"
              }`}
            >
              <Music className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Sıra ({queue.length})</span>
              <span className="hidden sm:inline">Sıradaki ({queue.length})</span>
            </button>

            <button
              onClick={() => setRightTab("lyrics")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-2xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                rightTab === "lyrics"
                  ? "bg-[#F5F4F0] text-[#060608] shadow"
                  : "text-neutral-300 hover:text-white hover:bg-white/[0.07]"
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Sözler</span>
              <span className="hidden sm:inline">Şarkı Sözleri</span>
            </button>

            <button
              onClick={() => setRightTab("playlists")}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2 sm:px-3 rounded-2xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                rightTab === "playlists"
                  ? "bg-[#F5F4F0] text-[#060608] shadow"
                  : "text-neutral-300 hover:text-white hover:bg-white/[0.07]"
              }`}
            >
              <ListMusic className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Liste ({savedPlaylists.length})</span>
              <span className="hidden sm:inline">Listelerim ({savedPlaylists.length})</span>
            </button>
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4">
            {rightTab === "queue" &&
              (queue.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-neutral-400 text-sm py-12">
                  <Music className="w-8 h-8 opacity-30 mb-2" />
                  <p>Sırada başka şarkı yok</p>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {queue.map((track, idx) => (
                    <div
                      key={track.id}
                      onContextMenu={(e) =>
                        openTrackMenu(e, track, { queueTrackId: track.id })
                      }
                      className="flex items-center gap-3 py-2.5 px-2 rounded-xl hover:bg-white/[0.05] transition-colors group track-row-live"
                    >
                      <span className="w-5 text-center text-xs font-mono text-neutral-500 shrink-0 tabular-nums">
                        {idx + 1}
                      </span>

                      <button
                        onClick={() => onPlayNow(track.id)}
                        className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
                        title="Şimdi Çal"
                      >
                        {track.thumbnail ? (
                          <img
                            src={track.thumbnail}
                            alt={track.title}
                            className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-600">
                            <Music className="w-4 h-4" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                          <Play className="w-4 h-4 text-white fill-current" />
                        </div>
                      </button>

                      <button
                        onClick={() => onPlayNow(track.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                        title="Şimdi Çal"
                      >
                        <p className="text-sm font-medium text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                          {track.title}
                        </p>
                        <p className="text-xs text-neutral-400 truncate">
                          {track.artist} • {formatDuration(track.duration)}
                        </p>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => onMoveTrack(track.id, "up")}
                          disabled={idx === 0}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-20 cursor-pointer"
                          title="Yukarı Taşı"
                        >
                          <ChevronUp className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onMoveTrack(track.id, "down")}
                          disabled={idx === queue.length - 1}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-20 cursor-pointer"
                          title="Aşağı Taşı"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onRemoveTrack(track.id)}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title="Kuyruktan Çıkar"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ))}

            {rightTab === "lyrics" &&
              (!currentTrack ? (
                <div className="h-full flex flex-col items-center justify-center text-neutral-400 text-sm py-12">
                  <FileText className="w-8 h-8 opacity-30 mb-2" />
                  <p>Şu an çalan şarkı yok</p>
                </div>
              ) : isLoadingLyrics ? (
                <div className="h-full flex flex-col items-center justify-center text-neutral-300 text-sm gap-2 py-12">
                  <Loader2
                    className="w-6 h-6 animate-spin"
                    style={{ color: highlight }}
                  />
                  <span>Şarkı sözleri aranıyor...</span>
                </div>
              ) : lyricsData ? (
                <div className="space-y-4 px-2 py-2">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400 border-b border-white/10 pb-2 sticky top-0 bg-[#0A0A0E]/85 backdrop-blur-md z-10 px-1 rounded-lg gap-2 flex-wrap">
                    <span className="font-semibold text-neutral-200 truncate">
                      {currentTrack.title}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {displayLines.length > 0 && (
                        <div className="inline-flex items-center gap-0.5 bg-white/[0.06] border border-white/[0.09] rounded-full px-1.5 py-0.5 text-[10px] font-mono text-neutral-300">
                          <button
                            onClick={() => adjustLyricOffset(-0.5)}
                            className="px-1 hover:text-white cursor-pointer"
                            title="Sözleri 0.5sn geri al"
                          >
                            -0.5s
                          </button>
                          <button
                            onClick={resetLyricOffset}
                            className="px-1 text-neutral-200 hover:text-white cursor-pointer"
                            title="Senkronu sıfırla"
                          >
                            {lyricOffset === 0
                              ? "0s"
                              : `${lyricOffset > 0 ? "+" : ""}${lyricOffset.toFixed(1)}s`}
                          </button>
                          <button
                            onClick={() => adjustLyricOffset(0.5)}
                            className="px-1 hover:text-white cursor-pointer"
                            title="Sözleri 0.5sn ileri al"
                          >
                            +0.5s
                          </button>
                        </div>
                      )}
                      {displayLines.length > 0 && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                          style={{
                            backgroundColor: rgbCss(palette.primary, 0.35),
                            color: highlight,
                            border: `1px solid ${rgbCss(palette.highlight, 0.45)}`,
                          }}
                        >
                          {isExactSync ? "Senkron" : "Otomatik Senkron"}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-white/10 text-neutral-300">
                        {lyricsData.source}
                      </span>
                    </div>
                  </div>

                  {displayLines.length > 0 ? (
                    <div className="space-y-2 py-8">
                      {displayLines.map((line, idx) => {
                        const isActive = idx === activeLyricIndex;
                        const isPast =
                          activeLyricIndex >= 0 && idx < activeLyricIndex;
                        return (
                          <button
                            key={`${line.time}-${idx}`}
                            ref={isActive ? activeLyricRef : null}
                            onClick={() => onSeek(Math.floor(line.time))}
                            style={
                              isActive
                                ? {
                                    background: `linear-gradient(90deg, ${rgbCss(palette.primary, 0.42)} 0%, ${rgbCss(palette.secondary, 0.14)} 100%)`,
                                    borderLeft: `3px solid ${highlight}`,
                                    textShadow: `0 0 18px ${rgbCss(palette.highlight, 0.55)}`,
                                  }
                                : undefined
                            }
                            className={`w-full text-left px-3.5 py-2.5 rounded-xl transition-all duration-300 ease-out cursor-pointer block ${
                              isActive
                                ? "text-white font-bold text-base sm:text-lg scale-[1.02] shadow-lg"
                                : isPast
                                  ? "text-neutral-500/75 text-sm sm:text-base hover:text-neutral-300"
                                  : "text-neutral-300/65 text-sm sm:text-base hover:text-white"
                            }`}
                            title="Bu satıra atla"
                          >
                            {line.text}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <pre className="whitespace-pre-wrap font-sans text-sm sm:text-base leading-relaxed text-neutral-100">
                      {lyricsData.lyrics}
                    </pre>
                  )}
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-neutral-400 text-sm py-12 text-center">
                  <FileText className="w-8 h-8 opacity-30 mb-2" />
                  <p>Bu şarkı için söz bulunamadı.</p>
                </div>
              ))}

            {rightTab === "playlists" &&
              (isLoadingPlaylist ? (
                <div className="h-full flex flex-col items-center justify-center text-neutral-300 text-sm gap-2 py-12">
                  <Loader2
                    className="w-6 h-6 animate-spin"
                    style={{ color: highlight }}
                  />
                  <span>Çalma listesi yükleniyor...</span>
                </div>
              ) : selectedPlaylist ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                    <button
                      onClick={() => setSelectedPlaylist(null)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Listelerim</span>
                    </button>
                    <p className="text-xs font-semibold text-white truncate flex-1 text-center">
                      {selectedPlaylist.title} ({selectedPlaylist.tracks.length})
                    </p>
                    {selectedPlaylist.tracks.length > 0 && (
                      <button
                        onClick={() =>
                          onAddAll(
                            selectedPlaylist.tracks.map((track) => track.uri)
                          )
                        }
                        style={{ backgroundColor: primary }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full hover:brightness-110 text-white text-xs font-semibold cursor-pointer shrink-0 transition-all"
                        title="Tümünü Sıraya Ekle"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Tümünü Ekle</span>
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-white/[0.05]">
                    {selectedPlaylist.tracks.map((track, idx) => {
                      const isCurrent = isTrackCurrent(track);
                      return (
                      <div
                        key={`${track.id}-${idx}`}
                        className={`flex items-center gap-3 py-2 px-1.5 rounded-xl transition-colors group track-row-live ${
                          isCurrent ? "bg-rose-500/[0.1]" : "hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="w-5 text-center text-xs font-mono text-neutral-500 shrink-0 tabular-nums">
                          {idx + 1}
                        </span>

                        <button
                          onClick={(e) => {
                            triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
                            onPlayNowUri(track.uri);
                          }}
                          className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
                          title="Şimdi Çal"
                        >
                          {track.thumbnail ? (
                            <img
                              src={track.thumbnail}
                              alt={track.title}
                              className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                              loading="lazy"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-neutral-600">
                              <Music className="w-4 h-4" />
                            </div>
                          )}
                          {isCurrent && isPlaying ? (
                            <div className="absolute inset-0 bg-black/45 flex items-end justify-center pb-1.5 gap-[2px]">
                              <span className="w-[2px] h-3 bg-rose-400 rounded-full eq-bar" />
                              <span className="w-[2px] h-4 bg-white rounded-full eq-bar" style={{ animationDelay: "-0.2s" }} />
                              <span className="w-[2px] h-2.5 bg-rose-400 rounded-full eq-bar" style={{ animationDelay: "-0.4s" }} />
                            </div>
                          ) : (
                            <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                              <Play className="w-4 h-4 text-white fill-current" />
                            </div>
                          )}
                        </button>

                        <button
                          onClick={(e) => {
                            triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
                            onPlayNowUri(track.uri);
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                          title="Şimdi Çal"
                        >
                          <p className={`text-sm font-medium truncate transition-colors ${isCurrent ? "text-rose-300" : "text-[#F5F4F0] group-hover:text-rose-400"}`}>
                            {track.title}
                          </p>
                          <p className="text-xs text-neutral-400 truncate">
                            {track.artist}
                            {track.duration > 0
                              ? ` · ${formatDuration(track.duration)}`
                              : ""}
                          </p>
                        </button>

                        <button
                          onClick={(e) => {
                            triggerQueueFly(e.currentTarget, "queue", track.thumbnail);
                            onAddTrack(track.uri);
                          }}
                          className="p-2 rounded-full bg-white/10 hover:bg-white text-white hover:text-black cursor-pointer shrink-0 btn-tactile"
                          title="Kuyruğa Ekle"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      );
                    })}
                  </div>
                </div>
              ) : savedPlaylists.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-neutral-400 text-sm py-12 text-center">
                  <ListMusic className="w-8 h-8 opacity-30 mb-2" />
                  <p>Henüz kayıtlı çalma listesi yok.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {savedPlaylists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => void handleSelectPlaylist(pl.id)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] transition-all text-left cursor-pointer group"
                    >
                      <div className="w-12 h-12 rounded-xl overflow-hidden bg-neutral-800 shrink-0">
                        {pl.thumbnail ? (
                          <img
                            src={pl.thumbnail}
                            alt={pl.title}
                            className="w-full h-full object-cover"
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
                          {[pl.author, `${pl.trackCount} şarkı`]
                            .filter(Boolean)
                            .join(" • ")}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              ))}
          </div>
        </div>
        )}
      </div>
      )}
    </div>
  );
}
