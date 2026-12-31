import { useState, type ChangeEvent } from "react";
import {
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
  ChevronUp,
  Infinity as InfinityIcon,
  SlidersHorizontal,
  Heart,
} from "lucide-react";
import type { AudioFilterPreset, PlayerState } from "../types";
import { rgbCss, type CoverPalette } from "../colorPalette";
import { formatDuration } from "../utils";
import { AUDIO_PRESET_LIST } from "./AudioStudioModal";
import { useTrackMenu } from "./TrackContextMenu";

interface PlayerBarProps {
  playerState: PlayerState;
  palette: CoverPalette;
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
  onExpand: () => void;
  isLiked: boolean;
  onToggleLike: () => void;
}

export function PlayerBar({
  playerState,
  palette,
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
  onExpand,
  isLiked,
  onToggleLike,
}: PlayerBarProps) {
  const { openTrackMenu } = useTrackMenu();
  const {
    currentTrack,
    isPlaying,
    position,
    volume,
    loopMode,
    autoplay,
    audioFilter,
    djMixEnabled,
    djState,
    history,
    queue,
  } = playerState;
  const [previousVolume, setPreviousVolume] = useState(volume || 80);
  const [isSeeking, setIsSeeking] = useState(false);
  const [localSeekPos, setLocalSeekPos] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const [likeTick, setLikeTick] = useState(0);
  const [shuffleTick, setShuffleTick] = useState(0);
  const [skipTick, setSkipTick] = useState(0);
  const [prevTick, setPrevTick] = useState(0);
  const [loopTick, setLoopTick] = useState(0);

  const duration = currentTrack?.duration || 0;
  const currentPos = isSeeking ? localSeekPos : position;
  const progressPercent =
    duration > 0 ? Math.min(100, Math.max(0, (currentPos / duration) * 100)) : 0;

  const handleSeekChange = (e: ChangeEvent<HTMLInputElement>) => {
    setIsSeeking(true);
    setLocalSeekPos(Number(e.target.value));
  };

  const handleSeekCommit = () => {
    setIsSeeking(false);
    onSeek(localSeekPos);
  };

  const handleVolumeChange = (e: ChangeEvent<HTMLInputElement>) => {
    onSetVolume(Number(e.target.value));
  };

  const handleToggleMute = () => {
    if (volume > 0) {
      setPreviousVolume(volume);
      onSetVolume(0);
    } else {
      onSetVolume(previousVolume || 80);
    }
  };

  const VolumeIcon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
  const primary = rgbCss(palette.primary);
  const highlight = rgbCss(palette.highlight);

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 bg-[#0B0B0F]/94 backdrop-blur-2xl border-t border-white/[0.08] select-none transition-colors pb-safe">
      {/* Subtle cover-harmonized ambient edge wash */}
      {currentTrack && (
        <div
          className="pointer-events-none absolute inset-0 opacity-20 transition-all duration-700"
          style={{
            background: `linear-gradient(90deg, ${rgbCss(palette.primary, 0.25)} 0%, transparent 45%, ${rgbCss(palette.secondary, 0.14)} 100%)`,
          }}
        />
      )}

      {/* Live DJ Mix Transition Ribbon on Minimized PlayerBar */}
      {djMixEnabled && djState?.phase === "mixing" && (
        <div className="relative z-20 bg-gradient-to-r from-fuchsia-950/90 via-[#160B24]/95 to-emerald-950/90 border-b border-fuchsia-400/25 px-3 sm:px-6 py-1 flex items-center justify-between gap-3 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <Disc3 className="w-3.5 h-3.5 text-fuchsia-300 animate-spin shrink-0" />
            <span className="font-bold text-fuchsia-200 shrink-0">
              {djState.bassSwapped ? "BASS SWAP" : "DJ MIX"}
            </span>
            <span className="text-neutral-300 truncate">
              → <strong className="text-white">{djState.nextTitle}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {djState.activeBpm && djState.nextBpm && (
              <span className="hidden sm:inline font-mono text-[10px] text-emerald-300">
                {Math.round(djState.activeBpm)} → {Math.round(djState.nextBpm)} BPM
              </span>
            )}
            <div className="w-20 sm:w-28 h-1.5 rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-fuchsia-400 to-emerald-400 transition-all duration-150"
                style={{ width: `${Math.round(djState.progress * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Seekable Progress Bar along top edge (larger touch target on mobile) */}
      <div className="relative group/progress h-3.5 sm:h-2 w-full cursor-pointer flex items-center -top-1.5 sm:-top-1 -mb-1.5 sm:mb-0">
        <div className="absolute inset-x-0 h-1 bg-white/10 group-hover/progress:h-1.5 transition-all" />
        <div
          className="absolute left-0 h-1 group-hover/progress:h-1.5 transition-all"
          style={{
            width: `${progressPercent}%`,
            background: currentTrack
              ? `linear-gradient(90deg, ${primary} 0%, ${highlight} 100%)`
              : "#ff3b4e",
            boxShadow: currentTrack
              ? `0 0 12px ${rgbCss(palette.primary, 0.7)}`
              : undefined,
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
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
          title="Parçada gezin"
        />
        <div
          className="absolute top-1/2 -translate-y-1/2 -ml-2 w-3.5 h-3.5 bg-white rounded-full shadow-md scale-0 group-hover/progress:scale-100 transition-transform pointer-events-none"
          style={{
            left: `${progressPercent}%`,
            boxShadow: `0 0 8px ${highlight}`,
          }}
        />
      </div>

      <div
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button, input")) return;
          onExpand();
        }}
        className="relative z-10 max-w-7xl mx-auto px-3 sm:px-6 py-2 sm:py-3 flex sm:grid sm:grid-cols-[1fr_auto_1fr] items-center justify-between gap-2 sm:gap-4 cursor-pointer hover:bg-white/[0.02] transition-colors"
        title="Sahne Modunu Aç"
      >
        {/* Left: Track Information */}
        <div
          onContextMenu={(e) => {
            if (currentTrack) openTrackMenu(e, currentTrack);
          }}
          className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 sm:flex-none"
        >
          <div
            className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-xl overflow-hidden bg-[#14141A] shrink-0 border border-white/10 group/art transition-transform duration-300 hover:scale-105"
            style={
              currentTrack && isPlaying
                ? { boxShadow: `0 0 18px ${rgbCss(palette.primary, 0.45)}` }
                : undefined
            }
          >
            {currentTrack?.thumbnail ? (
              <img
                src={currentTrack.thumbnail}
                alt={currentTrack.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-neutral-600">
                <Disc3 className="w-6 h-6" />
              </div>
            )}
            {isPlaying && currentTrack && (
              <div className="absolute inset-0 bg-black/35 flex items-end justify-center pb-1.5 gap-[2px]">
                <span
                  className="w-[3px] h-3.5 rounded-full eq-bar"
                  style={{ backgroundColor: highlight, animationDuration: "0.75s" }}
                />
                <span
                  className="w-[3px] h-4 rounded-full eq-bar"
                  style={{
                    backgroundColor: "#fff",
                    animationDuration: "0.9s",
                    animationDelay: "-0.25s",
                  }}
                />
                <span
                  className="w-[3px] h-3 rounded-full eq-bar"
                  style={{
                    backgroundColor: primary,
                    animationDuration: "0.68s",
                    animationDelay: "-0.45s",
                  }}
                />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#F5F4F0] truncate">
              {currentTrack?.title || "Çalınan şarkı yok"}
            </p>
            <p className="text-xs text-neutral-400 truncate mt-0.5">
              {currentTrack?.artist || "Bir şarkı seçin"}
            </p>
          </div>

          {currentTrack && (
            <button
              onClick={() => {
                setLikeTick((t) => t + 1);
                onToggleLike();
              }}
              className={`relative p-2 rounded-full transition-colors cursor-pointer shrink-0 btn-tactile ${
                isLiked
                  ? "text-rose-400 hover:bg-rose-500/15"
                  : "text-neutral-400 hover:text-white hover:bg-white/5"
              }`}
              title={isLiked ? "Beğenilerden Kaldır" : "Beğenilenlere Ekle"}
            >
              {likeTick > 0 && isLiked && (
                <span
                  key={`ring-${likeTick}`}
                  className="pointer-events-none absolute inset-0 rounded-full border border-rose-400/70 animate-burst-ring"
                />
              )}
              <Heart
                key={`heart-${likeTick}`}
                className={`w-4 h-4 ${isLiked ? "fill-current" : ""} ${
                  likeTick > 0 ? "animate-heart-burst" : ""
                }`}
              />
            </button>
          )}
        </div>

        {/* Center: Playback Controls */}
        <div className="flex flex-col items-center gap-1 justify-self-center shrink-0">
          <div className="flex items-center gap-1 sm:gap-3">
            <button
              onClick={() => {
                setShuffleTick((t) => t + 1);
                onShuffle();
              }}
              disabled={queue.length < 2}
              className="hidden sm:inline-flex p-2 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer btn-tactile"
              title="Kuyruğu Karıştır"
            >
              <Shuffle
                key={`shuf-${shuffleTick}`}
                className={`w-4 h-4 ${shuffleTick > 0 ? "animate-spin-nudge" : ""}`}
              />
            </button>

            <button
              onClick={() => {
                setPrevTick((t) => t + 1);
                onPrevious();
              }}
              disabled={history.length === 0}
              className="hidden sm:inline-flex p-2 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-30 cursor-pointer btn-tactile"
              title="Önceki Parça (Shift+P)"
            >
              <SkipBack
                key={`prev-${prevTick}`}
                className={`w-4 h-4 sm:w-5 sm:h-5 ${prevTick > 0 ? "animate-nudge-left" : ""}`}
              />
            </button>

            {isPlaying ? (
              <button
                onClick={onPause}
                disabled={!currentTrack}
                style={{
                  boxShadow: currentTrack
                    ? `0 6px 20px ${rgbCss(palette.primary, 0.4)}`
                    : undefined,
                }}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center shadow-lg hover:scale-105 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer btn-tactile"
                title="Duraklat (Space)"
              >
                <Pause className="w-5 h-5 fill-current" />
              </button>
            ) : (
              <button
                onClick={onPlay}
                disabled={!currentTrack}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center shadow-lg hover:scale-105 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer pl-0.5 btn-tactile"
                title="Oynat (Space)"
              >
                <Play className="w-5 h-5 fill-current" />
              </button>
            )}

            <button
              onClick={() => {
                setSkipTick((t) => t + 1);
                onSkip();
              }}
              disabled={!currentTrack}
              className="p-2 sm:p-2.5 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-400 cursor-pointer btn-tactile"
              title="Sonraki Parça (Shift+N)"
            >
              <SkipForward
                key={`skip-${skipTick}`}
                className={`w-4 h-4 sm:w-5 sm:h-5 ${skipTick > 0 ? "animate-nudge-right" : ""}`}
              />
            </button>

            <button
              onClick={() => {
                setLoopTick((t) => t + 1);
                onCycleLoop();
              }}
              className={`hidden sm:inline-flex p-2 rounded-full cursor-pointer btn-tactile ${
                loopMode !== "off"
                  ? "text-rose-400 bg-rose-500/15 hover:bg-rose-500/25"
                  : "text-neutral-400 hover:text-white hover:bg-white/10"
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
                  key={`loop1-${loopTick}`}
                  className={`w-4 h-4 ${loopTick > 0 ? "animate-btn-pop" : ""}`}
                />
              ) : (
                <Repeat
                  key={`loop-${loopTick}`}
                  className={`w-4 h-4 ${loopTick > 0 ? "animate-btn-pop" : ""}`}
                />
              )}
            </button>
          </div>

          <div className="text-[11px] font-mono text-neutral-500 hidden sm:flex items-center gap-1 tabular-nums">
            <span>{formatDuration(currentPos)}</span>
            <span>/</span>
            <span>{formatDuration(duration)}</span>
          </div>
        </div>

        {/* Right: Autoplay, Filter, Volume & Expand (hidden extra items on narrow mobile) */}
        <div className="hidden sm:flex items-center justify-end gap-1.5 sm:gap-2.5 min-w-0 relative">

          <button
            onClick={onToggleAutoplay}
            className={`hidden md:inline-flex p-1.5 rounded-lg transition-colors cursor-pointer ${
              autoplay
                ? "text-rose-400 bg-rose-500/15 hover:bg-rose-500/25"
                : "text-neutral-400 hover:text-white hover:bg-white/10"
            }`}
            title={
              autoplay
                ? "Otomatik Devam (Radyo): Açık"
                : "Otomatik Devam (Radyo): Kapalı"
            }
          >
            <InfinityIcon className="w-4 h-4" />
          </button>

          <div className="relative hidden md:block">
            <button
              onClick={() => setShowFilters((prev) => !prev)}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                audioFilter !== "off"
                  ? "text-rose-400 bg-rose-500/15 hover:bg-rose-500/25"
                  : "text-neutral-400 hover:text-white hover:bg-white/10"
              }`}
              title={`Ses Efekti: ${audioFilter}`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            {showFilters && (
              <div className="absolute bottom-full right-0 mb-3 w-48 bg-[#121218]/98 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl p-2 z-50 space-y-1 max-h-80 overflow-y-auto animate-modal-pop">
                <button
                  onClick={() => {
                    setShowFilters(false);
                    onOpenAudioStudio();
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 transition-colors cursor-pointer mb-1"
                >
                  <span>Ses Stüdyosu (EQ)</span>
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
                <p className="text-[11px] font-medium text-neutral-400 px-2 py-1">
                  Hazır modlar
                </p>
                {AUDIO_PRESET_LIST.map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => {
                      onSetAudioFilter(opt.id);
                      setShowFilters(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      audioFilter === opt.id
                        ? "bg-rose-600 text-white"
                        : "text-neutral-300 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 group/volume">
            <button
              onClick={handleToggleMute}
              className="p-1.5 text-neutral-400 hover:text-white transition-colors cursor-pointer"
              title={volume === 0 ? "Sesi Aç" : "Sesi Kapat"}
            >
              <VolumeIcon className="w-5 h-5" />
            </button>

            <div className="w-16 sm:w-24 relative flex items-center">
              <input
                type="range"
                min={0}
                max={100}
                value={volume}
                onChange={handleVolumeChange}
                style={{ accentColor: currentTrack ? highlight : "#fff" }}
                className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer focus:outline-none"
                title={`Ses: %${volume}`}
              />
            </div>
          </div>

          <button
            onClick={onExpand}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition-all cursor-pointer hover:-translate-y-0.5"
            title="Sahne Modunu Aç"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
