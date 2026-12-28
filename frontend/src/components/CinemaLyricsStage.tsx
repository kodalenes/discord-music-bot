import { useEffect, useRef, type ChangeEvent } from "react";
import {
  Disc3,
  FileText,
  Heart,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { LyricsResult, Track } from "../types";
import { rgbCss, type CoverPalette } from "../colorPalette";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";

const MINI_SPECTRUM = [
  0.42, 0.72, 0.94, 0.56, 0.88, 0.64, 0.98, 0.51, 0.85, 0.68, 0.91, 0.46, 0.79,
  0.61, 0.87, 0.48, 0.74, 0.52,
];

interface SyncedLine {
  time: number;
  text: string;
}

interface CinemaLyricsStageProps {
  isActive: boolean;
  currentTrack: Track | null;
  palette: CoverPalette;
  isPlaying: boolean;
  currentPos: number;
  duration: number;
  progressPercent: number;
  isLiked: boolean;
  likeTick: number;
  skipTick: number;
  prevTick: number;
  lyricsData: LyricsResult | null;
  isLoadingLyrics: boolean;
  displayLines: SyncedLine[];
  activeLyricIndex: number;
  isExactSync: boolean;
  lyricOffset: number;
  onAdjustLyricOffset: (delta: number) => void;
  onResetLyricOffset: () => void;
  onToggleLike: () => void;
  onPlay: () => void;
  onPause: () => void;
  onSkip: () => void;
  onPrevious: () => void;
  onSeekChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onSeekCommit: () => void;
  onSeekToLine: (seconds: number) => void;
}

export function CinemaLyricsStage({
  isActive,
  currentTrack,
  palette,
  isPlaying,
  currentPos,
  duration,
  progressPercent,
  isLiked,
  likeTick,
  skipTick,
  prevTick,
  lyricsData,
  isLoadingLyrics,
  displayLines,
  activeLyricIndex,
  isExactSync,
  lyricOffset,
  onAdjustLyricOffset,
  onResetLyricOffset,
  onToggleLike,
  onPlay,
  onPause,
  onSkip,
  onPrevious,
  onSeekChange,
  onSeekCommit,
  onSeekToLine,
}: CinemaLyricsStageProps) {
  const { openTrackMenu } = useTrackMenu();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isActive || activeLyricIndex < 0) return;
    const container = scrollContainerRef.current;
    const target = activeLineRef.current;
    if (!container || !target) return;

    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const targetTop = Math.max(
      0,
      target.offsetTop - container.clientHeight * 0.46 + target.offsetHeight / 2
    );

    if (prefersReducedMotion) {
      container.scrollTop = targetTop;
      return;
    }

    const startTop = container.scrollTop;
    const delta = targetTop - startTop;
    if (Math.abs(delta) < 1) return;

    const durationMs = 420;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + delta * eased;
      if (t < 1) {
        scrollRafRef.current = requestAnimationFrame(step);
      } else {
        scrollRafRef.current = null;
      }
    };

    scrollRafRef.current = requestAnimationFrame(step);
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [activeLyricIndex, isActive]);

  const primary = rgbCss(palette.primary);
  const secondary = rgbCss(palette.secondary);
  const highlight = rgbCss(palette.highlight);

  return (
    <div className="relative z-10 flex-1 overflow-y-auto lg:overflow-hidden w-full max-w-7xl mx-auto px-4 sm:px-8 lg:px-10 py-6 flex flex-col lg:flex-row gap-8 lg:gap-12 items-center animate-view-enter">
      {/* Left Pedestal: Living Cover Art + Compact Transport */}
      <div className="w-full lg:w-[340px] shrink-0 flex flex-col items-center space-y-5">
        <div
          key={currentTrack?.id ?? "cinema-none"}
          className="relative flex items-center justify-center py-2 px-4 animate-cover-enter"
        >
          {/* Reactive Bloom Behind Cover */}
          <div
            className={`absolute w-64 h-64 rounded-full blur-[60px] transition-all duration-700 pointer-events-none ${
              isPlaying ? "opacity-75 scale-105" : "opacity-35 scale-95"
            }`}
            style={{
              background: `radial-gradient(circle, ${rgbCss(palette.primary, 0.8)} 0%, ${rgbCss(palette.secondary, 0.55)} 55%, transparent 78%)`,
            }}
          />

          {/* Subtle Vinyl Peek */}
          <div
            className={`hidden sm:flex absolute -right-4 w-52 h-52 rounded-full items-center justify-center transition-transform duration-700 pointer-events-none ${
              isPlaying ? "translate-x-[18%] opacity-90" : "translate-x-[2%] opacity-50"
            }`}
          >
            <div
              className={`w-full h-full rounded-full animate-vinyl-spin flex items-center justify-center ${
                !isPlaying ? "paused-anim" : ""
              }`}
              style={{
                background:
                  "repeating-radial-gradient(circle at center, #0e0e13 0px, #0e0e13 2px, #17171f 3px, #0b0b0f 5px)",
                border: `1px solid ${rgbCss(palette.highlight, 0.24)}`,
              }}
            >
              <div
                className="w-16 h-16 rounded-full border-4 border-[#0a0a0d] flex items-center justify-center"
                style={{
                  background: `linear-gradient(135deg, ${primary} 0%, ${secondary} 100%)`,
                }}
              >
                <div className="w-3 h-3 rounded-full bg-[#060608] border border-white/30" />
              </div>
            </div>
          </div>

          {/* Rotating Conic Chroma Cover Frame */}
          <div
            onContextMenu={(e) => {
              if (currentTrack) openTrackMenu(e, currentTrack);
            }}
            className={`relative z-10 p-[2.5px] rounded-[1.6rem] overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.85)] ${
              isPlaying ? "animate-cover-breathe" : ""
            }`}
            style={{
              boxShadow: `0 24px 65px rgba(0,0,0,0.8), 0 0 ${isPlaying ? "46px" : "18px"} ${rgbCss(palette.primary, isPlaying ? 0.45 : 0.2)}`,
            }}
          >
            <div
              className={`absolute -inset-1/2 animate-conic-glow ${
                !isPlaying ? "paused-anim opacity-40" : "opacity-95"
              }`}
              style={{
                background: `conic-gradient(from 0deg, ${primary}, ${highlight}, ${secondary}, ${primary})`,
              }}
            />

            <div className="relative w-52 h-52 sm:w-60 sm:h-60 rounded-[1.45rem] overflow-hidden bg-[#0E0E12]">
              {currentTrack?.thumbnail ? (
                <img
                  src={currentTrack.thumbnail}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-neutral-600">
                  <Disc3 className="w-16 h-16 opacity-40" />
                </div>
              )}

              <div
                className="absolute inset-x-0 bottom-0 h-20 pointer-events-none"
                style={{
                  background:
                    "linear-gradient(to top, rgba(6,6,8,0.88) 0%, transparent 100%)",
                }}
              />

              {currentTrack && (
                <div className="absolute inset-x-3.5 bottom-3 h-6 flex items-end justify-between gap-[2.5px] pointer-events-none">
                  {MINI_SPECTRUM.map((peak, idx) => (
                    <span
                      key={idx}
                      className={`flex-1 rounded-full eq-bar ${
                        !isPlaying ? "paused-anim opacity-30" : "opacity-95"
                      }`}
                      style={{
                        height: `${Math.round(peak * 100)}%`,
                        animationDuration: `${0.7 + ((idx * 17) % 8) * 0.08}s`,
                        animationDelay: `${((idx * 29) % 10) * -0.09}s`,
                        background: `linear-gradient(to top, ${primary}, ${highlight})`,
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Title + Like + Seek + Transport */}
        <div className="w-full max-w-[300px] space-y-3.5 text-center">
          <div>
            <div className="flex items-center justify-center gap-1.5">
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#F5F4F0] truncate">
                {currentTrack?.title || "Çalınan şarkı yok"}
              </h2>
              {currentTrack && (
                <button
                  onClick={onToggleLike}
                  className={`relative p-1.5 rounded-full cursor-pointer shrink-0 btn-tactile ${
                    isLiked
                      ? "text-rose-400 bg-rose-500/15"
                      : "text-neutral-400 hover:text-white hover:bg-white/10"
                  }`}
                >
                  {likeTick > 0 && isLiked && (
                    <span
                      key={`cring-${likeTick}`}
                      className="pointer-events-none absolute inset-0 rounded-full border border-rose-400/70 animate-burst-ring"
                    />
                  )}
                  <Heart
                    key={`cheart-${likeTick}`}
                    className={`w-4 h-4 ${isLiked ? "fill-current" : ""} ${
                      likeTick > 0 ? "animate-heart-burst" : ""
                    }`}
                  />
                </button>
              )}
            </div>
            <p className="text-xs sm:text-sm text-neutral-300 truncate mt-0.5">
              {currentTrack?.artist || "Bir şarkı seçin"}
            </p>
          </div>

          <div className="space-y-1">
            <div className="relative h-2 w-full flex items-center group/seek">
              <div className="absolute inset-x-0 h-1 bg-white/15 rounded-full" />
              <div
                className="absolute left-0 h-1 rounded-full"
                style={{
                  width: `${progressPercent}%`,
                  background: `linear-gradient(90deg, ${primary}, ${highlight})`,
                  boxShadow: `0 0 10px ${rgbCss(palette.primary, 0.7)}`,
                }}
              />
              <input
                type="range"
                min={0}
                max={duration}
                step={1}
                value={currentPos}
                disabled={!currentTrack}
                onChange={onSeekChange}
                onMouseUp={onSeekCommit}
                onTouchEnd={onSeekCommit}
                className="relative z-10 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-neutral-400 tabular-nums">
              <span>{formatDuration(currentPos)}</span>
              <span>{formatDuration(duration)}</span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-3">
            <button
              onClick={onPrevious}
              className="p-2 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white cursor-pointer btn-tactile"
              title="Önceki Parça"
            >
              <SkipBack
                key={`cprev-${prevTick}`}
                className={`w-4 h-4 ${prevTick > 0 ? "animate-nudge-left" : ""}`}
              />
            </button>

            {isPlaying ? (
              <button
                onClick={onPause}
                disabled={!currentTrack}
                style={{
                  boxShadow: `0 8px 24px ${rgbCss(palette.primary, 0.45)}`,
                }}
                className="w-11 h-11 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center cursor-pointer btn-tactile"
                title="Duraklat"
              >
                <Pause className="w-5 h-5 fill-current" />
              </button>
            ) : (
              <button
                onClick={onPlay}
                disabled={!currentTrack}
                className="w-11 h-11 rounded-full bg-[#F5F4F0] text-[#060608] flex items-center justify-center cursor-pointer pl-0.5 btn-tactile"
                title="Oynat"
              >
                <Play className="w-5 h-5 fill-current" />
              </button>
            )}

            <button
              onClick={onSkip}
              disabled={!currentTrack}
              className="p-2 rounded-full bg-white/[0.08] hover:bg-white/[0.16] text-white cursor-pointer btn-tactile"
              title="Sonraki Parça"
            >
              <SkipForward
                key={`cskip-${skipTick}`}
                className={`w-4 h-4 ${skipTick > 0 ? "animate-nudge-right" : ""}`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Right Stage: Giant Kinetic Typography Lyrics */}
      <div className="w-full flex-1 h-[54dvh] min-h-[300px] sm:h-[420px] lg:h-[calc(100dvh-132px)] flex flex-col relative pb-6 lg:pb-0">
        {lyricsData && (
          <div className="flex items-center justify-end gap-2 pb-2 shrink-0 flex-wrap">
            {displayLines.length > 0 && (
              <div className="inline-flex items-center gap-1 bg-white/[0.06] border border-white/[0.09] rounded-full px-2 py-0.5 text-[11px] font-mono text-neutral-300">
                <button
                  onClick={() => onAdjustLyricOffset(-0.5)}
                  className="px-1 hover:text-white cursor-pointer"
                  title="Sözleri 0.5sn geri al"
                >
                  -0.5s
                </button>
                <button
                  onClick={onResetLyricOffset}
                  className="px-1 text-neutral-100 hover:text-white cursor-pointer"
                  title="Senkronu sıfırla"
                >
                  {lyricOffset === 0
                    ? "0s"
                    : `${lyricOffset > 0 ? "+" : ""}${lyricOffset.toFixed(1)}s`}
                </button>
                <button
                  onClick={() => onAdjustLyricOffset(0.5)}
                  className="px-1 hover:text-white cursor-pointer"
                  title="Sözleri 0.5sn ileri al"
                >
                  +0.5s
                </button>
              </div>
            )}
            {displayLines.length > 0 && (
              <span
                className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                style={{
                  backgroundColor: rgbCss(palette.primary, 0.28),
                  color: highlight,
                  border: `1px solid ${rgbCss(palette.highlight, 0.4)}`,
                }}
              >
                {isExactSync ? "Senkron" : "Otomatik Senkron"}
              </span>
            )}
            <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-white/[0.07] text-neutral-300 border border-white/[0.08]">
              {lyricsData.source}
            </span>
          </div>
        )}

        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto px-2 sm:px-4 relative"
          style={{
            maskImage:
              "linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)",
          }}
        >
          {!currentTrack ? (
            <div className="h-full flex flex-col items-center justify-center text-neutral-400 gap-2">
              <FileText className="w-10 h-10 opacity-30" />
              <p className="font-display text-lg">Şu an çalan şarkı yok</p>
            </div>
          ) : isLoadingLyrics ? (
            <div className="h-full flex flex-col items-center justify-center text-neutral-300 gap-3">
              <Loader2
                className="w-8 h-8 animate-spin"
                style={{ color: highlight }}
              />
              <span className="text-sm">Sinema sözleri hazırlanıyor...</span>
            </div>
          ) : lyricsData ? (
            displayLines.length > 0 ? (
              <div className="py-16 sm:py-40 space-y-4 sm:space-y-5 pr-2 sm:pr-8 overflow-x-hidden">
                {displayLines.map((line, idx) => {
                  const isLineActive = idx === activeLyricIndex;
                  const dist =
                    activeLyricIndex >= 0
                      ? Math.abs(idx - activeLyricIndex)
                      : 2;
                  const isPast =
                    activeLyricIndex >= 0 && idx < activeLyricIndex;

                  return (
                    <button
                      key={`${line.time}-${idx}`}
                      ref={isLineActive ? activeLineRef : null}
                      onClick={() => onSeekToLine(Math.floor(line.time))}
                      style={
                        isLineActive
                          ? {
                              color: "#F5F4F0",
                              textShadow: `0 0 28px ${rgbCss(palette.highlight, 0.65)}, 0 0 10px ${rgbCss(palette.primary, 0.5)}`,
                            }
                          : undefined
                      }
                      className={`group w-full text-left flex items-start gap-3.5 font-display text-xl sm:text-3xl xl:text-[2.1rem] font-bold leading-[1.28] cursor-pointer origin-left will-change-transform transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        isLineActive
                          ? "scale-[1.05] opacity-100"
                          : dist === 1
                            ? `scale-[0.9] ${isPast ? "opacity-38" : "opacity-58"} hover:opacity-95`
                            : dist === 2
                              ? "scale-[0.84] opacity-24 hover:opacity-80"
                              : "scale-[0.82] opacity-14 hover:opacity-75"
                      }`}
                      title="Bu satıra atla"
                    >
                      <span
                        className={`mt-2.5 w-1.5 h-7 sm:h-9 rounded-full shrink-0 transition-opacity duration-400 ${
                          isLineActive ? "opacity-100" : "opacity-0"
                        }`}
                        style={{
                          background: `linear-gradient(to bottom, ${highlight}, ${primary})`,
                          boxShadow: `0 0 12px ${highlight}`,
                        }}
                      />
                      <span className="min-w-0 break-words">{line.text}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="py-12">
                <pre className="whitespace-pre-wrap font-display text-lg sm:text-2xl leading-relaxed text-neutral-200">
                  {lyricsData.lyrics}
                </pre>
              </div>
            )
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-neutral-400 gap-2 text-center">
              <FileText className="w-10 h-10 opacity-30" />
              <p className="font-display text-lg text-neutral-300">
                Bu şarkı için söz bulunamadı
              </p>
              <p className="text-xs text-neutral-500">
                Üstten Sahne veya VJ moduna geçebilirsin
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
