import { useState } from "react";
import {
  ArrowLeft,
  Clock,
  CopyPlus,
  Disc3,
  ListPlus,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Sparkles,
} from "lucide-react";
import type { AutoPlaylist } from "../types";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";

interface AutoPlaylistViewProps {
  playlist: AutoPlaylist | null;
  isLoading: boolean;
  minPlays: number;
  onChangeMinPlays: (minPlays: number) => void;
  onReshuffle: () => void;
  onPlayRandom: () => Promise<void>;
  onAddAll: (uris: string[]) => void;
  onPlayNow: (uri: string) => void;
  onPlayNext: (uri: string) => void;
  onAddTrack: (uri: string) => void;
  onSaveAsCustomPlaylist: (playlist: AutoPlaylist) => Promise<void>;
  onBack: () => void;
}

const THRESHOLD_OPTIONS = [
  { value: 3, label: "3+" },
  { value: 4, label: "4+ (3'ten fazla)" },
  { value: 5, label: "5+" },
  { value: 10, label: "10+" },
];

function formatTotalDuration(totalSeconds: number): string {
  if (totalSeconds <= 0) return "0 dk";
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  if (hrs > 0) return `${hrs} sa ${mins} dk`;
  return `${Math.max(1, mins)} dk`;
}

export function AutoPlaylistView({
  playlist,
  isLoading,
  minPlays,
  onChangeMinPlays,
  onReshuffle,
  onPlayRandom,
  onAddAll,
  onPlayNow,
  onPlayNext,
  onAddTrack,
  onSaveAsCustomPlaylist,
  onBack,
}: AutoPlaylistViewProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent, isPlaying } = useActionFeedback();
  const [isStartingRandom, setIsStartingRandom] = useState(false);
  const [isSavingCopy, setIsSavingCopy] = useState(false);

  const tracks = playlist?.tracks ?? [];
  const totalSeconds = playlist?.totalDurationSeconds ?? 0;

  const handlePlayRandom = async () => {
    if (isStartingRandom) return;
    setIsStartingRandom(true);
    try {
      await onPlayRandom();
    } finally {
      setIsStartingRandom(false);
    }
  };

  const handleSaveCopy = async () => {
    if (!playlist || tracks.length === 0 || isSavingCopy) return;
    setIsSavingCopy(true);
    try {
      await onSaveAsCustomPlaylist(playlist);
    } finally {
      setIsSavingCopy(false);
    }
  };

  return (
    <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl overflow-hidden flex flex-col shadow-xl">
      <div className="relative p-4 sm:p-6 bg-gradient-to-br from-rose-950/40 via-amber-950/20 to-[#0E0E12] border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/40 hover:bg-black/60 text-neutral-300 hover:text-white text-xs font-medium transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Listelerime Dön
          </button>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/25 text-amber-200 text-[11px] font-semibold">
            <Sparkles className="w-3 h-3 text-amber-300" />
            <span>Her açılışta rastgele sıra</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-5">
          <div className="w-28 h-28 rounded-2xl overflow-hidden bg-[#16161C] shrink-0 shadow-2xl border border-amber-400/20">
            {tracks.length >= 4 ? (
              <div className="grid grid-cols-2 grid-rows-2 w-full h-full">
                {tracks.slice(0, 4).map((t, i) => (
                  <img
                    key={`${t.id}-${i}`}
                    src={t.thumbnail}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ))}
              </div>
            ) : tracks[0]?.thumbnail ? (
              <img
                src={tracks[0].thumbnail}
                alt={playlist?.name || "Otomatik Liste"}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-rose-500/20 to-amber-500/20 text-amber-300">
                <Shuffle className="w-10 h-10" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-amber-300">
              Otomatik Çalma Listesi
            </span>
            <h2 className="text-xl sm:text-2xl font-bold text-white truncate mt-0.5">
              {playlist?.name || "Otomatik Favori Karışımı"}
            </h2>
            <p className="text-xs text-neutral-300 mt-1">
              {playlist?.description ||
                "3'ten fazla kez çalınan şarkılar · Her seferinde rastgele sıralanır"}
            </p>
            <p className="text-xs text-neutral-400 mt-1.5 flex flex-wrap items-center gap-1.5">
              <span>{tracks.length} şarkı</span>
              <span>•</span>
              <Clock className="w-3 h-3" />
              <span>{formatTotalDuration(totalSeconds)}</span>
              <span>•</span>
              <span className="text-neutral-500">
                Beğenilmeyen şarkılar otomatik hariç tutulur
              </span>
            </p>

            {/* Min play threshold selector */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-neutral-400 mr-1">
                Min. çalma:
              </span>
              {THRESHOLD_OPTIONS.map((opt) => {
                const active = minPlays === opt.value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => onChangeMinPlays(opt.value)}
                    disabled={isLoading}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer border btn-tactile ${
                      active
                        ? "bg-[#F5F4F0] text-[#060608] border-[#F5F4F0]"
                        : "bg-white/[0.04] hover:bg-white/[0.1] text-neutral-300 border-white/10"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {tracks.length > 0 && (
                <>
                  <button
                    onClick={() => void handlePlayRandom()}
                    disabled={isStartingRandom || isLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold transition-all cursor-pointer shadow-lg shadow-rose-600/20 btn-tactile"
                  >
                    {isStartingRandom ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    <span>Rastgele Çal</span>
                  </button>
                  <button
                    onClick={onReshuffle}
                    disabled={isLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white text-xs font-semibold transition-all cursor-pointer btn-tactile"
                  >
                    {isLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Shuffle className="w-3.5 h-3.5" />
                    )}
                    <span>Yeniden Karıştır</span>
                  </button>
                  <button
                    onClick={() => onAddAll(tracks.map((t) => t.uri))}
                    disabled={isLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-neutral-200 text-xs font-semibold transition-all cursor-pointer btn-tactile"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tümünü Kuyruğa Ekle</span>
                  </button>
                  <button
                    onClick={() => void handleSaveCopy()}
                    disabled={isSavingCopy || isLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-semibold transition-all cursor-pointer btn-tactile"
                  >
                    {isSavingCopy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CopyPlus className="w-3.5 h-3.5" />
                    )}
                    <span>Özel Listeye Kaydet</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Track List */}
      <div className="p-4 sm:p-6">
        {isLoading && tracks.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-neutral-400">
            <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
            <span className="text-sm">Otomatik liste hazırlanıyor...</span>
          </div>
        ) : tracks.length === 0 ? (
          <div className="py-14 text-center space-y-2 text-neutral-500">
            <Disc3 className="w-8 h-8 mx-auto opacity-30" />
            <p className="text-sm text-neutral-300">
              Bu eşiğe uyan şarkı henüz yok.
            </p>
            <p className="text-xs text-neutral-500">
              {minPlays === 4
                ? "Şarkılar 3'ten fazla kez çalındığında otomatik olarak buraya eklenecek."
                : `En az ${minPlays} kez çalınan şarkılar burada otomatik toplanacak.`}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05] rounded-2xl bg-white/[0.02] border border-white/[0.06] overflow-hidden">
            {tracks.map((track, idx) => {
              const isCurrent = isTrackCurrent(track);
              return (
                <div
                  key={`${track.key}-${idx}`}
                  onContextMenu={(e) => openTrackMenu(e, track)}
                  className={`flex items-center gap-3 px-3.5 py-2.5 transition-colors group track-row-live ${
                    isCurrent
                      ? "bg-rose-500/[0.1] border-l-2 border-rose-500"
                      : "hover:bg-white/[0.05]"
                  }`}
                >
                  <span className="w-6 text-center text-xs text-neutral-500 font-mono shrink-0">
                    {idx + 1}
                  </span>

                  <button
                    onClick={(e) => {
                      triggerQueueFly(
                        e.currentTarget,
                        "playNow",
                        track.thumbnail
                      );
                      onPlayNow(track.uri);
                    }}
                    className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
                    title="Hemen Çal"
                  >
                    {track.thumbnail ? (
                      <img
                        src={track.thumbnail}
                        alt={track.title}
                        className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Disc3 className="w-4 h-4 text-neutral-600" />
                      </div>
                    )}
                    {isCurrent && isPlaying ? (
                      <div className="absolute inset-0 bg-black/45 flex items-end justify-center pb-1.5 gap-[2px]">
                        <span className="w-[2px] h-3 bg-rose-400 rounded-full eq-bar" />
                        <span
                          className="w-[2px] h-4 bg-white rounded-full eq-bar"
                          style={{ animationDelay: "-0.2s" }}
                        />
                        <span
                          className="w-[2px] h-2.5 bg-rose-400 rounded-full eq-bar"
                          style={{ animationDelay: "-0.4s" }}
                        />
                      </div>
                    ) : (
                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="w-4 h-4 text-white fill-current" />
                      </div>
                    )}
                  </button>

                  <button
                    onClick={(e) => {
                      triggerQueueFly(
                        e.currentTarget,
                        "playNow",
                        track.thumbnail
                      );
                      onPlayNow(track.uri);
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    title="Hemen Çal"
                  >
                    <div className="flex items-center gap-1.5">
                      <p
                        className={`text-sm font-medium truncate transition-colors ${
                          isCurrent
                            ? "text-rose-300"
                            : "text-[#F5F4F0] group-hover:text-rose-400"
                        }`}
                      >
                        {track.title}
                      </p>
                      {isCurrent && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30 shrink-0">
                          Çalıyor
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-400 truncate mt-0.5">
                      {track.artist}
                    </p>
                  </button>

                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/12 text-amber-300 border border-amber-400/20 font-mono shrink-0"
                    title={`${track.playCount} kez çalındı`}
                  >
                    {track.playCount}x
                  </span>

                  <span className="hidden sm:inline text-xs text-neutral-500 font-mono w-10 text-right shrink-0">
                    {formatDuration(track.duration)}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => {
                        triggerQueueFly(
                          e.currentTarget,
                          "playNext",
                          track.thumbnail
                        );
                        onPlayNext(track.uri);
                      }}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer btn-tactile"
                      title="Sıradaki Olarak Çal"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        triggerQueueFly(
                          e.currentTarget,
                          "queue",
                          track.thumbnail
                        );
                        onAddTrack(track.uri);
                      }}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-black hover:bg-white cursor-pointer btn-tactile"
                      title="Kuyruğa Ekle"
                    >
                      <Plus className="w-3.5 h-3.5" />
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
