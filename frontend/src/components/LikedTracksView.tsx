import { useState } from "react";
import {
  ChevronDown,
  Disc3,
  Heart,
  ListPlus,
  Play,
  Plus,
  RotateCcw,
  ThumbsDown,
} from "lucide-react";
import type { DislikedTrack, LikedTrack } from "../types";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";

interface LikedTracksViewProps {
  tracks: LikedTrack[];
  dislikedTracks: DislikedTrack[];
  onPlayNow: (uri: string) => void;
  onPlayNext: (uri: string) => void;
  onAddTrack: (uri: string) => void;
  onAddAll: (uris: string[]) => void;
  onToggleLike: (track: LikedTrack) => void;
  onToggleDislike: (track: DislikedTrack) => void;
}

export function LikedTracksView({
  tracks,
  dislikedTracks,
  onPlayNow,
  onPlayNext,
  onAddTrack,
  onAddAll,
  onToggleLike,
  onToggleDislike,
}: LikedTracksViewProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent, isPlaying } = useActionFeedback();
  const [showDisliked, setShowDisliked] = useState(false);
  const validUris = tracks.map((t) => t.uri).filter(Boolean);

  return (
    <div className="space-y-5">
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-rose-500 to-red-600 flex items-center justify-center shadow-lg">
              <Heart className="w-5 h-5 text-white fill-current" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-[#F5F4F0]">
                Beğenilen Şarkılar
              </h1>
              <p className="text-xs text-neutral-400">
                {tracks.length} şarkı · Kalıcı olarak kaydedilir
              </p>
            </div>
          </div>

          {validUris.length > 0 && (
            <button
              onClick={() => onAddAll(validUris)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Tümünü Kuyruğa Ekle</span>
            </button>
          )}
        </div>

        {tracks.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Heart className="w-10 h-10 text-neutral-700 mx-auto" />
            <p className="text-sm text-neutral-400">
              Henüz beğendiğiniz bir şarkı yok.
            </p>
            <p className="text-xs text-neutral-500">
              Oynatıcıdaki ♥ kalp ikonuna basarak şarkıları burada toplayabilirsiniz.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {tracks.map((track) => {
              const isCurrent = isTrackCurrent(track);
              return (
              <div
                key={track.id}
                onContextMenu={(e) => openTrackMenu(e, track)}
                className={`flex items-center gap-3 py-2.5 px-2 -mx-2 rounded-xl transition-colors group track-row-live ${
                  isCurrent
                    ? "bg-rose-500/[0.1] border-l-2 border-rose-500"
                    : "hover:bg-white/[0.04]"
                }`}
              >
                <button
                  onClick={(e) => {
                    if (track.uri) {
                      triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
                      onPlayNow(track.uri);
                    }
                  }}
                  className="relative w-11 h-11 rounded-lg overflow-hidden bg-[#16161C] shrink-0 border border-white/10 cursor-pointer btn-tactile"
                  title="Hemen Çal"
                >
                  {track.thumbnail ? (
                    <img
                      src={track.thumbnail}
                      alt={track.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Disc3 className="w-4 h-4 text-neutral-600" />
                    </div>
                  )}
                  {isCurrent && isPlaying ? (
                    <div className="absolute inset-0 bg-black/45 flex items-end justify-center pb-1.5 gap-[2px]">
                      <span className="w-[3px] h-3.5 bg-rose-400 rounded-full eq-bar" />
                      <span className="w-[3px] h-4.5 bg-white rounded-full eq-bar" style={{ animationDelay: "-0.2s" }} />
                      <span className="w-[3px] h-3 bg-rose-400 rounded-full eq-bar" style={{ animationDelay: "-0.4s" }} />
                    </div>
                  ) : (
                    <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Play className="w-4 h-4 text-white fill-current" />
                    </div>
                  )}
                </button>

                <button
                  onClick={(e) => {
                    if (track.uri) {
                      triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
                      onPlayNow(track.uri);
                    }
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                  title="Hemen Çal"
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

                <div className="flex items-center gap-1.5 shrink-0">
                  {track.uri && (
                    <>
                      <button
                        onClick={(e) => {
                          triggerQueueFly(e.currentTarget, "playNext", track.thumbnail);
                          onPlayNext(track.uri);
                        }}
                        className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                        title="Sıradaki Olarak Çal"
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                      <button
                        onClick={(e) => {
                          triggerQueueFly(e.currentTarget, "queue", track.thumbnail);
                          onAddTrack(track.uri);
                        }}
                        className="p-2 rounded-lg bg-white/5 hover:bg-white text-neutral-300 hover:text-black cursor-pointer btn-tactile"
                        title="Kuyruğa Ekle"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => onToggleLike(track)}
                    className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer btn-tactile"
                    title="Beğenilerden Kaldır"
                  >
                    <Heart className="w-4 h-4 fill-current" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Disliked / Hidden from Discovery */}
      {dislikedTracks.length > 0 && (
        <div className="bg-[#121212] border border-white/10 rounded-3xl p-5 shadow-xl">
          <button
            onClick={() => setShowDisliked((prev) => !prev)}
            className="w-full flex items-center justify-between text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <ThumbsDown className="w-4 h-4 text-amber-400" />
              <div>
                <h2 className="text-sm font-bold text-white">
                  Beğenilmeyen & Önerilmeyen Şarkılar ({dislikedTracks.length})
                </h2>
                <p className="text-xs text-neutral-400">
                  Keşfet ve Otomatik Radyo bu şarkıları otomatik olarak atlar
                </p>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-neutral-400 transition-transform ${
                showDisliked ? "rotate-180" : ""
              }`}
            />
          </button>

          {showDisliked && (
            <div className="mt-4 divide-y divide-white/5">
              {dislikedTracks.map((track) => (
                <div
                  key={track.id}
                  onContextMenu={(e) => openTrackMenu(e, track)}
                  className="flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl hover:bg-white/[0.03]"
                >
                  <div className="w-9 h-9 rounded-lg overflow-hidden bg-neutral-900 shrink-0 border border-white/5">
                    {track.thumbnail ? (
                      <img
                        src={track.thumbnail}
                        alt={track.title}
                        className="w-full h-full object-cover opacity-60"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Disc3 className="w-4 h-4 text-neutral-600" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-neutral-300 truncate">
                      {track.title}
                    </p>
                    <p className="text-[11px] text-neutral-500 truncate">
                      {track.artist}
                    </p>
                  </div>
                  <button
                    onClick={() => onToggleDislike(track)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/15 text-[11px] font-medium text-neutral-300 hover:text-white transition-colors cursor-pointer shrink-0"
                    title="Beğenmedim işaretini kaldır"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Geri Al</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
