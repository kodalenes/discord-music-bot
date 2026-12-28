import { useEffect, useRef, useState } from "react";
import {
  Trash2,
  ChevronUp,
  ChevronDown,
  Disc3,
  Music,
  Radio,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  GripVertical,
  History,
  Clock,
  BarChart3,
  CopyMinus,
  Maximize2,
  Sparkles,
} from "lucide-react";
import type { Track } from "../types";
import { rgbCss, type CoverPalette } from "../colorPalette";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";

function formatTotalDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return "0 dk";
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  if (hours > 0) return `${hours} sa ${mins} dk`;
  if (mins > 0) return `${mins} dk ${secs} sn`;
  return `${secs} sn`;
}

interface QueueProps {
  currentTrack: Track | null;
  queue: Track[];
  history: Track[];
  sessionPlayCount: number;
  isPlaying: boolean;
  palette: CoverPalette;
  onExpandPlayer?: () => void;
  onTogglePlay?: () => void;
  onSkip?: () => void;
  onPrevious?: () => void;
  onRemoveTrack: (trackId: string) => void;
  onMoveTrack: (trackId: string, direction: "up" | "down") => void;
  onReorderTrack: (fromIndex: number, toIndex: number) => void;
  onPlayNow: (trackId: string) => void;
  onClearQueue: () => void;
  onDeduplicateQueue: () => void;
}

export function Queue({
  currentTrack,
  queue,
  history,
  sessionPlayCount,
  isPlaying,
  palette,
  onExpandPlayer,
  onTogglePlay,
  onSkip,
  onPrevious,
  onRemoveTrack,
  onMoveTrack,
  onReorderTrack,
  onPlayNow,
  onClearQueue,
  onDeduplicateQueue,
}: QueueProps) {
  const { openTrackMenu } = useTrackMenu();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [showHistory, setShowHistory] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);

  // Track newly-added queue track IDs for entrance highlight animation
  const knownIdsRef = useRef<Set<string> | null>(null);
  const [newlyAddedIds, setNewlyAddedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const currentIds = new Set(queue.map((t) => t.id));
    if (knownIdsRef.current === null) {
      knownIdsRef.current = currentIds;
      return;
    }

    const added: string[] = [];
    for (const id of currentIds) {
      if (!knownIdsRef.current.has(id)) {
        added.push(id);
      }
    }
    knownIdsRef.current = currentIds;

    if (added.length > 0) {
      setNewlyAddedIds((prev) => {
        const next = new Set(prev);
        for (const id of added) next.add(id);
        return next;
      });
      const timer = window.setTimeout(() => {
        setNewlyAddedIds((prev) => {
          const next = new Set(prev);
          for (const id of added) next.delete(id);
          return next;
        });
      }, 1700);
      return () => window.clearTimeout(timer);
    }
  }, [queue]);

  const totalQueueSeconds = queue.reduce((sum, t) => sum + (t.duration || 0), 0);

  const topRequester = (() => {
    const counts = new Map<string, number>();
    for (const t of [
      ...(currentTrack ? [currentTrack] : []),
      ...queue,
      ...history,
    ]) {
      const req = t.requester?.trim();
      if (!req || req.startsWith("Autoplay")) continue;
      counts.set(req, (counts.get(req) ?? 0) + 1);
    }
    let bestName = "";
    let bestCount = 0;
    for (const [name, count] of counts.entries()) {
      if (count > bestCount) {
        bestName = name;
        bestCount = count;
      }
    }
    return bestName ? `${bestName} (${bestCount})` : "—";
  })();

  const primary = rgbCss(palette.primary);
  const secondary = rgbCss(palette.secondary);
  const highlight = rgbCss(palette.highlight);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_0.95fr] gap-6 items-start">
      {/* Left Column: Soundstage Hero + Session Telemetry + Recent Tracks */}
      <div className="space-y-5">
        {/* Featured Now-Playing Stage */}
        {currentTrack ? (
          <div
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              onExpandPlayer?.();
            }}
            onContextMenu={(e) => openTrackMenu(e, currentTrack)}
            className="relative overflow-hidden bg-[#0E0E12] border border-white/[0.1] rounded-3xl p-5 sm:p-6 shadow-2xl group cursor-pointer transition-all hover:border-white/[0.18]"
          >
            {/* Dynamic cover-harmonized ambient glow */}
            <div
              className={`absolute -right-12 -top-16 w-80 h-80 rounded-full blur-3xl pointer-events-none transition-all duration-700 ${
                isPlaying ? "opacity-35 scale-105" : "opacity-15 scale-95"
              }`}
              style={{
                background: `radial-gradient(circle, ${primary} 0%, ${secondary} 48%, transparent 74%)`,
              }}
            />

            <div className="relative z-10 flex items-center justify-between gap-2 mb-5">
              <div className="inline-flex items-center gap-2">
                <Radio
                  className={`w-4 h-4 ${isPlaying ? "animate-pulse" : "text-neutral-500"}`}
                  style={isPlaying ? { color: highlight } : undefined}
                />
                <span
                  className="px-2.5 py-0.5 text-[11px] font-semibold rounded-full border"
                  style={{
                    backgroundColor: rgbCss(palette.primary, 0.16),
                    borderColor: rgbCss(palette.highlight, 0.3),
                    color: highlight,
                  }}
                >
                  {isPlaying ? "Canlı çalıyor" : "Duraklatıldı"}
                </span>
              </div>

              {onExpandPlayer && (
                <button
                  onClick={onExpandPlayer}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-[#F5F4F0] cursor-pointer btn-tactile"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Sahne Modu</span>
                </button>
              )}
            </div>

            <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-end gap-5">
              {/* Interactive Album Cover + Vinyl Peek */}
              <div className="relative shrink-0 sm:pr-5">
                <div
                  className={`hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-24 h-24 rounded-full items-center justify-center transition-all duration-500 pointer-events-none ${
                    isPlaying ? "translate-x-2 opacity-90" : "-translate-x-3 opacity-45"
                  }`}
                >
                  <div
                    className={`w-full h-full rounded-full animate-vinyl-spin flex items-center justify-center ${
                      !isPlaying ? "paused-anim" : ""
                    }`}
                    style={{
                      background:
                        "repeating-radial-gradient(circle at center, #0d0d12 0px, #0d0d12 2px, #1a1a22 3px, #09090d 5px)",
                      border: `1px solid ${rgbCss(palette.highlight, 0.25)}`,
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-full border-2 border-[#09090d]"
                      style={{
                        background: `linear-gradient(135deg, ${primary}, ${secondary})`,
                      }}
                    />
                  </div>
                </div>

                <div
                  className="relative z-10 w-28 h-28 sm:w-32 sm:h-32 rounded-2xl overflow-hidden bg-[#16161C] border border-white/15 shadow-2xl group-hover:scale-[1.03] transition-transform duration-300"
                  style={
                    isPlaying
                      ? { boxShadow: `0 14px 36px ${rgbCss(palette.primary, 0.4)}` }
                      : undefined
                  }
                >
                  {currentTrack.thumbnail ? (
                    <img
                      src={currentTrack.thumbnail}
                      alt={currentTrack.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-neutral-600">
                      <Disc3 className="w-10 h-10" />
                    </div>
                  )}

                  {isPlaying && (
                    <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/80 to-transparent flex items-end justify-center pb-2 gap-1">
                      <span
                        className="w-1 h-4 rounded-full eq-bar"
                        style={{ backgroundColor: primary, animationDuration: "0.75s" }}
                      />
                      <span
                        className="w-1 h-6 rounded-full eq-bar"
                        style={{
                          backgroundColor: "#F5F4F0",
                          animationDuration: "0.92s",
                          animationDelay: "-0.2s",
                        }}
                      />
                      <span
                        className="w-1 h-3.5 rounded-full eq-bar"
                        style={{
                          backgroundColor: highlight,
                          animationDuration: "0.7s",
                          animationDelay: "-0.45s",
                        }}
                      />
                      <span
                        className="w-1 h-5 rounded-full eq-bar"
                        style={{
                          backgroundColor: "#F5F4F0",
                          animationDuration: "0.85s",
                          animationDelay: "-0.6s",
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Track Info & Inline Transport */}
              <div className="min-w-0 flex-1 text-center sm:text-left">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F5F4F0] tracking-tight truncate">
                  {currentTrack.title}
                </h2>
                <p className="text-sm text-neutral-300 truncate mt-1">
                  {currentTrack.artist}
                </p>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mt-2.5 text-xs text-neutral-400">
                  <span className="font-mono px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-neutral-300 tabular-nums">
                    {formatDuration(currentTrack.duration)}
                  </span>
                  {currentTrack.requester && (
                    <span>
                      Ekleyen:{" "}
                      <span className="text-neutral-200 font-medium">
                        {currentTrack.requester}
                      </span>
                    </span>
                  )}
                </div>

                {/* Inline Studio Transport Controls */}
                <div className="flex items-center justify-center sm:justify-start gap-2 mt-4">
                  <button
                    onClick={onPrevious}
                    disabled={history.length === 0}
                    className="p-2 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.08] text-neutral-200 disabled:opacity-30 cursor-pointer btn-tactile"
                    title="Önceki Parça"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    onClick={onTogglePlay}
                    style={{
                      boxShadow: `0 6px 20px ${rgbCss(palette.primary, 0.4)}`,
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#F5F4F0] text-[#060608] text-xs font-bold hover:bg-neutral-200 cursor-pointer btn-tactile"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 fill-current" />
                        <span>Duraklat</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Oynat</span>
                      </>
                    )}
                  </button>
                  <button
                    onClick={onSkip}
                    className="p-2 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/[0.08] text-neutral-200 cursor-pointer btn-tactile"
                    title="Sonraki Parça"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-10 text-center text-neutral-500">
            <Disc3 className="w-12 h-12 mx-auto mb-3 opacity-30 animate-[spin_12s_linear_infinite]" />
            <p className="font-display text-base font-semibold text-neutral-200">
              Şu an çalan şarkı yok
            </p>
            <p className="text-xs text-neutral-500 mt-1">
              Arama çubuğundan parça ekle veya sol menüden Şarkı Kasası aç
            </p>
          </div>
        )}

        {/* Session Telemetry Cards */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="bg-[#0E0E12] border border-white/[0.07] rounded-2xl p-2.5 sm:p-4 min-w-0">
            <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-neutral-400 mb-1 truncate">
              <BarChart3 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">Oturum</span>
            </div>
            <p className="font-display text-sm sm:text-lg font-bold text-[#F5F4F0] tabular-nums truncate">
              {sessionPlayCount} şarkı
            </p>
          </div>

          <div className="bg-[#0E0E12] border border-white/[0.07] rounded-2xl p-2.5 sm:p-4 min-w-0">
            <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-neutral-400 mb-1 truncate">
              <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">Süre</span>
            </div>
            <p className="font-display text-sm sm:text-lg font-bold text-[#F5F4F0] tabular-nums truncate">
              {formatTotalDuration(totalQueueSeconds)}
            </p>
          </div>

          <div className="bg-[#0E0E12] border border-white/[0.07] rounded-2xl p-2.5 sm:p-4 min-w-0">
            <div className="flex items-center gap-1 text-[10px] sm:text-[11px] text-neutral-400 mb-1 truncate">
              <Music className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">Aktif DJ</span>
            </div>
            <p className="font-display text-xs sm:text-base font-bold text-[#F5F4F0] truncate">
              {topRequester}
            </p>
          </div>
        </div>

        {/* Recently Played History Panel */}
        {history.length > 0 && (
          <div className="bg-[#0E0E12] border border-white/[0.07] rounded-3xl p-4 sm:p-5">
            <button
              onClick={() => setShowHistory((prev) => !prev)}
              className="flex items-center justify-between w-full text-left cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-neutral-400" />
                <h3 className="font-display text-sm font-semibold text-neutral-200 group-hover:text-white transition-colors">
                  Son Çalınanlar ({history.length})
                </h3>
              </div>
              <span className="text-xs text-neutral-500 group-hover:text-neutral-300">
                {showHistory ? "Gizle" : "Göster"}
              </span>
            </button>

            {showHistory && (
              <div className="mt-3 divide-y divide-white/[0.05] max-h-64 overflow-y-auto pr-1 animate-view-enter">
                {history.slice(0, 10).map((track) => (
                  <div
                    key={track.id}
                    onContextMenu={(e) => openTrackMenu(e, track)}
                    className="flex items-center gap-3 py-2.5 px-2 -mx-2 rounded-xl hover:bg-white/[0.04] transition-colors group track-row-live"
                  >
                    <button
                      onClick={() => onPlayNow(track.id)}
                      className="relative w-9 h-9 rounded-lg overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
                      title="Tekrar Çal"
                    >
                      {track.thumbnail && (
                        <img
                          src={track.thumbnail}
                          alt={track.title}
                          className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                          loading="lazy"
                        />
                      )}
                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="w-3.5 h-3.5 text-white fill-current" />
                      </div>
                    </button>

                    <button
                      onClick={() => onPlayNow(track.id)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                      title="Tekrar Çal"
                    >
                      <p className="text-xs sm:text-sm font-medium text-neutral-200 truncate group-hover:text-rose-400 transition-colors">
                        {track.title}
                      </p>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {track.artist}
                      </p>
                    </button>

                    <span className="text-[11px] text-neutral-500 font-mono shrink-0 tabular-nums">
                      {formatDuration(track.duration)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Column: Live Up-Next Queue Deck */}
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-4 sm:px-5 py-4 border-b border-white/[0.07] bg-white/[0.015] gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Music className="w-4 h-4 text-rose-400" />
            <h2 className="font-display text-sm sm:text-base font-bold text-[#F5F4F0]">
              Sıradaki Parçalar
            </h2>
            <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-white/[0.06] text-neutral-300 border border-white/[0.08] tabular-nums">
              {queue.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {queue.length > 1 && (
              <button
                onClick={onDeduplicateQueue}
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 bg-white/[0.05] hover:bg-white/[0.12] text-neutral-300 hover:text-white rounded-full border border-white/[0.09] cursor-pointer btn-tactile"
                title="Kuyruktaki aynı şarkıları kaldır"
              >
                <CopyMinus className="w-3 h-3 text-sky-400" />
                <span>Tekrarları Sil</span>
              </button>
            )}
            {queue.length > 0 && (
              <button
                onClick={() => {
                  if (confirmClear) {
                    onClearQueue();
                    setConfirmClear(false);
                  } else {
                    setConfirmClear(true);
                    window.setTimeout(() => setConfirmClear(false), 3000);
                  }
                }}
                className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border cursor-pointer btn-tactile ${
                  confirmClear
                    ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                    : "bg-white/[0.05] hover:bg-rose-500/15 text-neutral-300 hover:text-rose-300 border-white/[0.09]"
                }`}
                title="Kuyruğu Temizle"
              >
                <Trash2 className="w-3 h-3" />
                <span>{confirmClear ? "Emin misin?" : "Temizle"}</span>
              </button>
            )}
          </div>
        </div>

        {queue.length === 0 ? (
          <div className="p-12 text-center text-neutral-500">
            <Music className="w-8 h-8 mx-auto mb-2 opacity-25" />
            <p className="text-sm font-medium text-neutral-300">Kuyruk boş</p>
            <p className="text-xs text-neutral-500 mt-1">
              Eklenen parçalar animasyonla burada sıraya girer
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] max-h-[640px] overflow-y-auto">
            {queue.map((track, index) => {
              const isFirst = index === 0;
              const isLast = index === queue.length - 1;
              const isDragging = dragIndex === index;
              const isDragOver = dragOverIndex === index && dragIndex !== index;
              const isNewlyAdded = newlyAddedIds.has(track.id);

              return (
                <div
                  key={track.id}
                  onContextMenu={(e) =>
                    openTrackMenu(e, track, { queueTrackId: track.id })
                  }
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== index) setDragOverIndex(index);
                  }}
                  onDrop={() => {
                    if (dragIndex !== null && dragIndex !== index) {
                      onReorderTrack(dragIndex, index);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`relative flex items-center gap-2.5 sm:gap-3 p-3 sm:px-4 transition-colors group track-row-live ${
                    isNewlyAdded ? "animate-track-added" : ""
                  } ${
                    isDragging
                      ? "opacity-40 bg-white/5"
                      : isDragOver
                        ? "bg-rose-500/10 border-t-2 border-rose-500"
                        : "hover:bg-white/[0.03]"
                  }`}
                >
                  <div
                    className="text-neutral-600 hover:text-neutral-300 cursor-grab active:cursor-grabbing shrink-0 hidden sm:flex"
                    title="Sürükle"
                  >
                    <GripVertical className="w-4 h-4" />
                  </div>

                  <span className="w-5 text-center text-xs font-mono font-medium text-neutral-500 shrink-0 tabular-nums">
                    {index + 1}
                  </span>

                  <button
                    onClick={() => onPlayNow(track.id)}
                    className="relative w-11 h-11 rounded-xl overflow-hidden bg-[#16161C] shrink-0 border border-white/[0.08] cursor-pointer group/thumb btn-tactile"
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
                    <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                      <Play className="w-4 h-4 text-white fill-current" />
                    </div>
                  </button>

                  <button
                    onClick={() => onPlayNow(track.id)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    title="Şimdi Çal"
                  >
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-medium text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                        {track.title}
                      </p>
                      {isNewlyAdded && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/35 shrink-0">
                          <Sparkles className="w-2.5 h-2.5" />
                          Yeni
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-400 truncate mt-0.5">
                      {track.artist}
                      <span className="sm:hidden font-mono">
                        {track.duration > 0 ? ` · ${formatDuration(track.duration)}` : ""}
                      </span>
                      {track.requester ? ` · ${track.requester}` : ""}
                    </p>
                  </button>

                  <span className="hidden sm:inline text-xs text-neutral-500 shrink-0 font-mono tabular-nums">
                    {formatDuration(track.duration)}
                  </span>

                  <div className="flex items-center gap-0.5 shrink-0 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => onPlayNow(track.id)}
                      className="hidden sm:inline-flex p-1.5 rounded-lg text-rose-400 hover:text-white hover:bg-rose-600 cursor-pointer btn-tactile"
                      title="Şimdi Çal"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                    <button
                      onClick={() => onMoveTrack(track.id, "up")}
                      disabled={isFirst}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-20 cursor-pointer btn-tactile"
                      title="Yukarı Taşı"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onMoveTrack(track.id, "down")}
                      disabled={isLast}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 disabled:opacity-20 cursor-pointer btn-tactile"
                      title="Aşağı Taşı"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onRemoveTrack(track.id)}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer btn-tactile"
                      title="Kuyruktan Çıkar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
