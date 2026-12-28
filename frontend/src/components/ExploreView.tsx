import { useState } from "react";
import {
  Check,
  Flame,
  ListMusic,
  ListPlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type { ExploreFeed, SearchResult } from "../types";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";

interface ExploreViewProps {
  feed: ExploreFeed | null;
  isLoading: boolean;
  onRefresh: () => void;
  onPlayNow: (uri: string) => void;
  onPlayNext: (uri: string) => void;
  onAddTrack: (uri: string) => void;
  onDismissTrack?: (track: SearchResult) => void;
  onOpenPlaylist: (id: string, isAlbum: boolean) => void;
}

interface ExploreTrackCardProps {
  track: SearchResult & { reason?: string };
  reasonTone?: "amber" | "sky";
  onPlayNow: (uri: string) => void;
  onPlayNext: (uri: string) => void;
  onAddTrack: (uri: string) => void;
  onDismiss?: (track: SearchResult) => void;
}

function ExploreTrackCard({
  track,
  reasonTone = "amber",
  onPlayNow,
  onPlayNext,
  onAddTrack,
  onDismiss,
}: ExploreTrackCardProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent, isPlaying } = useActionFeedback();
  const [added, setAdded] = useState(false);
  const isCurrent = isTrackCurrent(track);

  const badgeClass =
    reasonTone === "sky"
      ? "bg-sky-500/10 text-sky-300 border-sky-500/20"
      : "bg-amber-500/10 text-amber-300 border-amber-500/20";

  const handleAdd = (btnEl: HTMLElement | null) => {
    triggerQueueFly(btnEl, "queue", track.thumbnail);
    onAddTrack(track.uri);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1600);
  };

  return (
    <div
      onContextMenu={(e) => openTrackMenu(e, track)}
      className={`flex items-center gap-3 p-2.5 rounded-2xl border transition-all group track-row-live ${
        isCurrent
          ? "bg-rose-500/[0.12] border-rose-500/35 shadow-[0_0_24px_rgba(244,63,94,0.18)]"
          : "bg-white/[0.025] hover:bg-white/[0.06] border-white/[0.06] hover:border-white/[0.12]"
      }`}
    >
      <button
        onClick={(e) => {
          triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
          onPlayNow(track.uri);
        }}
        className="relative w-12 h-12 rounded-xl overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
        title="Şimdi Çal"
      >
        {track.thumbnail && (
          <img
            src={track.thumbnail}
            alt={track.title}
            className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
            loading="lazy"
          />
        )}
        {isCurrent && isPlaying ? (
          <div className="absolute inset-0 bg-black/45 flex items-end justify-center pb-1.5 gap-[2px]">
            <span className="w-[3px] h-4 bg-rose-400 rounded-full eq-bar" />
            <span
              className="w-[3px] h-5 bg-white rounded-full eq-bar"
              style={{ animationDelay: "-0.2s" }}
            />
            <span
              className="w-[3px] h-3.5 bg-rose-400 rounded-full eq-bar"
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
          triggerQueueFly(e.currentTarget, "playNow", track.thumbnail);
          onPlayNow(track.uri);
        }}
        className="min-w-0 flex-1 text-left cursor-pointer"
        title="Şimdi Çal"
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
          {track.duration > 0 ? ` · ${formatDuration(track.duration)}` : ""}
        </p>
        {track.reason && (
          <span
            className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-medium border max-w-full truncate ${badgeClass}`}
          >
            {track.reason}
          </span>
        )}
      </button>

      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={(e) => {
            triggerQueueFly(e.currentTarget, "playNext", track.thumbnail);
            onPlayNext(track.uri);
          }}
          className="p-2 rounded-full bg-white/[0.05] hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer btn-tactile"
          title="Sıradaki Olarak Çal"
        >
          <ListPlus className="w-4 h-4" />
        </button>
        <button
          onClick={(e) => handleAdd(e.currentTarget)}
          className={`p-2 rounded-full cursor-pointer btn-tactile ${
            added
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/35 animate-btn-pop"
              : "bg-white/10 hover:bg-[#F5F4F0] text-white hover:text-[#060608]"
          }`}
          title="Kuyruğa Ekle"
        >
          {added ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        </button>
        {onDismiss && (
          <button
            onClick={() => onDismiss(track)}
            className="p-1.5 rounded-full text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer sm:opacity-0 sm:group-hover:opacity-100"
            title="İlgilenmiyorum (bir daha gösterme)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function ExploreView({
  feed,
  isLoading,
  onRefresh,
  onPlayNow,
  onPlayNext,
  onAddTrack,
  onDismissTrack,
  onOpenPlaylist,
}: ExploreViewProps) {
  const { triggerQueueFly } = useActionFeedback();
  const [spotlightAdded, setSpotlightAdded] = useState(false);

  if (isLoading) {
    return (
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-10 flex flex-col items-center justify-center min-h-[340px] gap-3 text-neutral-400">
        <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
        <span className="text-sm">
          Dinleme geçmişin analiz ediliyor ve öneriler hazırlanıyor...
        </span>
      </div>
    );
  }

  const personalized = feed?.personalizedTracks ?? [];
  const spotlight = personalized[0] ?? null;
  const remainingPersonalized = personalized.slice(1);
  const rediscover = feed?.rediscoverTracks ?? [];
  const trending = feed?.trendingTracks ?? [];

  return (
    <div className="space-y-6">
      {/* Top Spotlight + Refresh Header */}
      <section className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-4 sm:p-6 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#F5F4F0]">
                Dinlediklerinize Göre
              </h2>
              <p className="text-xs text-neutral-400">
                Çalma sıklığı, tamamlanma oranı ve saat dilimine göre seçildi
              </p>
            </div>
          </div>
          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-neutral-200 text-xs font-semibold cursor-pointer btn-tactile"
            title="Yenile"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Yenile</span>
          </button>
        </div>

        {spotlight && (
          <div className="relative overflow-hidden rounded-2xl border border-amber-400/25 bg-gradient-to-r from-amber-500/12 via-[#14141B] to-[#0E0E12] p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-4">
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-[#16161C] shrink-0 border border-white/15 shadow-xl">
              {spotlight.thumbnail && (
                <img
                  src={spotlight.thumbnail}
                  alt={spotlight.title}
                  className="w-full h-full object-cover"
                />
              )}
            </div>
            <div className="min-w-0 flex-1 text-center sm:text-left">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-400/20 text-amber-200 border border-amber-400/30 mb-1.5">
                <Sparkles className="w-3 h-3" />
                Günün Öne Çıkan Seçimi · {spotlight.reason}
              </span>
              <h3 className="font-display text-lg sm:text-xl font-bold text-[#F5F4F0] truncate">
                {spotlight.title}
              </h3>
              <p className="text-xs sm:text-sm text-neutral-300 truncate mt-0.5">
                {spotlight.artist}
                {spotlight.duration > 0
                  ? ` · ${formatDuration(spotlight.duration)}`
                  : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
              <button
                onClick={(e) => {
                  triggerQueueFly(e.currentTarget, "playNow", spotlight.thumbnail);
                  onPlayNow(spotlight.uri);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer btn-tactile shadow-lg shadow-rose-600/25"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Hemen Çal</span>
              </button>
              <button
                onClick={(e) => {
                  triggerQueueFly(e.currentTarget, "queue", spotlight.thumbnail);
                  onAddTrack(spotlight.uri);
                  setSpotlightAdded(true);
                  window.setTimeout(() => setSpotlightAdded(false), 1600);
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold cursor-pointer btn-tactile ${
                  spotlightAdded
                    ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 animate-btn-pop"
                    : "bg-[#F5F4F0] text-[#060608] hover:bg-neutral-200"
                }`}
              >
                {spotlightAdded ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Eklendi</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Kuyruğa Ekle</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {personalized.length === 0 ? (
          <p className="text-sm text-neutral-500 py-6 text-center">
            Dinleme geçmişiniz oluştukça burada zevkinize göre yeni şarkılar önerilecek.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {remainingPersonalized.map((track) => (
              <ExploreTrackCard
                key={`p-${track.id}`}
                track={track}
                reasonTone="amber"
                onPlayNow={onPlayNow}
                onPlayNext={onPlayNext}
                onAddTrack={onAddTrack}
                onDismiss={onDismissTrack}
              />
            ))}
          </div>
        )}
      </section>

      {/* Two-Column Discovery Bento: Rediscover + Trending */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {rediscover.length > 0 && (
          <section className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl">
            <div className="flex items-center gap-2 mb-4">
              <RotateCcw className="w-5 h-5 text-sky-400" />
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-[#F5F4F0]">
                  Tekrar Keşfet
                </h2>
                <p className="text-xs text-neutral-400">
                  Tüm zamanlarda sevdiğiniz parçalar
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {rediscover.map((track) => (
                <ExploreTrackCard
                  key={`r-${track.id}`}
                  track={track}
                  reasonTone="sky"
                  onPlayNow={onPlayNow}
                  onPlayNext={onPlayNext}
                  onAddTrack={onAddTrack}
                  onDismiss={onDismissTrack}
                />
              ))}
            </div>
          </section>
        )}

        <section
          className={`bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl ${
            rediscover.length === 0 ? "xl:col-span-2" : ""
          }`}
        >
          <div className="flex items-center gap-2 mb-4">
            <Flame className="w-5 h-5 text-rose-500" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#F5F4F0]">
              Trend Şarkılar
            </h2>
          </div>

          {trending.length === 0 ? (
            <p className="text-sm text-neutral-500 py-8 text-center">
              Şu an trend şarkı bulunamadı.
            </p>
          ) : (
            <div className="space-y-2.5">
              {trending.map((track) => (
                <ExploreTrackCard
                  key={`t-${track.id}`}
                  track={track}
                  onPlayNow={onPlayNow}
                  onPlayNext={onPlayNext}
                  onAddTrack={onAddTrack}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Featured Playlists & Moods */}
      {feed && feed.playlists.length > 0 && (
        <section className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl">
          <div className="flex items-center gap-2 mb-4">
            <ListMusic className="w-5 h-5 text-rose-500" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#F5F4F0]">
              Öne Çıkan Listeler & Ruh Halleri
            </h2>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {feed.playlists.map((pl) => (
              <button
                key={pl.id}
                onClick={() => onOpenPlaylist(pl.id, pl.isAlbum)}
                className="text-left p-2.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.14] cursor-pointer group btn-tactile card-lift"
              >
                <div className="aspect-square w-full rounded-xl overflow-hidden bg-[#16161C] mb-2">
                  {pl.thumbnail ? (
                    <img
                      src={pl.thumbnail}
                      alt={pl.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-neutral-600">
                      <ListMusic className="w-8 h-8" />
                    </div>
                  )}
                </div>
                <p className="text-xs font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                  {pl.title}
                </p>
                <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                  {pl.author || "YouTube Music"}
                </p>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
