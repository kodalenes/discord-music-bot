import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  Disc,
  Disc3,
  ListMusic,
  ListPlus,
  Loader2,
  Music2,
  Play,
  Plus,
  Search,
  Shuffle,
  User,
  Users,
  Video,
  X,
} from "lucide-react";
import type { ArtistProfile, ArtistSong, PlaylistSearchResult } from "../types";
import { formatDuration } from "../utils";
import { useTrackMenu } from "./TrackContextMenu";
import { useActionFeedback } from "./ActionFeedback";

interface ArtistViewProps {
  profile: ArtistProfile | null;
  isLoading: boolean;
  isLoadingMoreSongs?: boolean;
  resolvingLabel?: string | null;
  onBack: () => void;
  onAddTrack: (uri: string) => void;
  onPlayNext: (uri: string) => void;
  onAddAll: (uris: string[]) => void;
  onPlayNow: (uri: string) => void;
  onOpenPlaylist: (id: string, isAlbum: boolean) => void;
  onOpenArtist: (artistId: string) => void;
}

type ArtistTab =
  | "songs"
  | "albums"
  | "singles"
  | "videos"
  | "playlists"
  | "related";

type SortMode = "popular" | "title" | "album" | "durationAsc" | "durationDesc";

function formatPlaysLabel(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bplays?\b/i, "dinlenme")
    .replace(/\bviews?\b/i, "izlenme")
    .trim();
}

function normalizeFilterText(value: string): string {
  return value
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function ReleaseCard({
  item,
  fallbackSubtitle,
  onClick,
}: {
  item: PlaylistSearchResult;
  fallbackSubtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="text-left p-2.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.15] transition-all cursor-pointer group card-lift btn-tactile"
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#16161C] mb-2.5">
        {item.thumbnail ? (
          <img
            src={item.thumbnail}
            alt={item.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-neutral-600">
            <Disc className="w-8 h-8" />
          </div>
        )}
        <div className="absolute right-2 bottom-2 w-8 h-8 rounded-full bg-rose-600 text-white shadow-xl flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all">
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        </div>
        {item.year && (
          <span className="absolute left-2 top-2 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[10px] font-mono text-white/90 border border-white/10">
            {item.year}
          </span>
        )}
      </div>
      <p className="text-xs font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
        {item.title}
      </p>
      <p className="text-[11px] text-neutral-400 truncate mt-0.5">
        {item.author || fallbackSubtitle}
      </p>
    </button>
  );
}

export function ArtistView({
  profile,
  isLoading,
  isLoadingMoreSongs = false,
  resolvingLabel = null,
  onBack,
  onAddTrack,
  onPlayNext,
  onAddAll,
  onPlayNow,
  onOpenPlaylist,
  onOpenArtist,
}: ArtistViewProps) {
  const { openTrackMenu } = useTrackMenu();
  const { triggerQueueFly, isTrackCurrent, isPlaying } = useActionFeedback();

  const [activeTab, setActiveTab] = useState<ArtistTab>("songs");
  const [songQuery, setSongQuery] = useState("");
  const [albumFilter, setAlbumFilter] = useState<string>("all");
  const [sortMode, setSortMode] = useState<SortMode>("popular");
  const [visibleCount, setVisibleCount] = useState(40);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [releaseQuery, setReleaseQuery] = useState("");
  const [addedAllFeedback, setAddedAllFeedback] = useState(false);
  const [addedSongId, setAddedSongId] = useState<string | null>(null);

  // Reset UI filters whenever artist changes
  useEffect(() => {
    setActiveTab("songs");
    setSongQuery("");
    setAlbumFilter("all");
    setSortMode("popular");
    setVisibleCount(40);
    setBioExpanded(false);
    setReleaseQuery("");
    setAddedAllFeedback(false);
  }, [profile?.id]);

  const albums = useMemo(() => profile?.albums ?? [], [profile?.albums]);
  const singles = useMemo(() => profile?.singles ?? [], [profile?.singles]);
  const videos = profile?.videos ?? [];
  const playlists = profile?.playlists ?? [];
  const relatedArtists = profile?.relatedArtists ?? [];

  const allSongs = useMemo<ArtistSong[]>(() => {
    if (!profile) return [];
    return profile.topSongs.map((s) => ({
      ...s,
      artist: s.artist || profile.name,
      artistId: s.artistId || profile.id,
    }));
  }, [profile]);

  const albumFilterOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const song of allSongs) {
      const albumName = song.album?.trim();
      if (!albumName) continue;
      counts.set(albumName, (counts.get(albumName) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "tr"))
      .slice(0, 14);
  }, [allSongs]);

  const filteredSongs = useMemo(() => {
    const q = normalizeFilterText(songQuery.trim());
    let list = allSongs;

    if (albumFilter !== "all") {
      list = list.filter((s) => (s.album?.trim() ?? "") === albumFilter);
    }

    if (q) {
      list = list.filter((s) => {
        const hay = normalizeFilterText(
          `${s.title} ${s.album ?? ""} ${s.artist}`
        );
        return hay.includes(q);
      });
    }

    const out = [...list];
    if (sortMode === "title") {
      out.sort((a, b) => a.title.localeCompare(b.title, "tr"));
    } else if (sortMode === "album") {
      out.sort((a, b) => {
        const albA = a.album?.trim() || "zzz";
        const albB = b.album?.trim() || "zzz";
        const cmp = albA.localeCompare(albB, "tr");
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title, "tr");
      });
    } else if (sortMode === "durationAsc") {
      out.sort((a, b) => (a.duration || 999999) - (b.duration || 999999));
    } else if (sortMode === "durationDesc") {
      out.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    }

    return out;
  }, [allSongs, albumFilter, songQuery, sortMode]);

  const isFiltering = Boolean(songQuery.trim()) || albumFilter !== "all";
  const displayedSongs = isFiltering
    ? filteredSongs
    : filteredSongs.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredSongs.length - displayedSongs.length);

  const filteredAlbums = useMemo(() => {
    const q = normalizeFilterText(releaseQuery.trim());
    if (!q) return albums;
    return albums.filter((a) =>
      normalizeFilterText(`${a.title} ${a.author} ${a.year ?? ""}`).includes(q)
    );
  }, [albums, releaseQuery]);

  const filteredSingles = useMemo(() => {
    const q = normalizeFilterText(releaseQuery.trim());
    if (!q) return singles;
    return singles.filter((a) =>
      normalizeFilterText(`${a.title} ${a.author} ${a.year ?? ""}`).includes(q)
    );
  }, [singles, releaseQuery]);

  if (isLoading) {
    return (
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-10 flex flex-col items-center justify-center min-h-[380px] gap-3 text-neutral-400">
        <Loader2 className="w-7 h-7 animate-spin text-rose-500" />
        <span className="text-sm font-medium text-neutral-300">
          {resolvingLabel
            ? `"${resolvingLabel}" sanatçı sayfası aranıyor...`
            : "Sanatçı diskografisi yükleniyor..."}
        </span>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-10 flex flex-col items-center justify-center min-h-[320px] gap-4 text-neutral-400">
        <User className="w-10 h-10 text-neutral-600" />
        <p className="text-sm text-center max-w-sm">
          {resolvingLabel
            ? `"${resolvingLabel}" için YouTube Music sanatçı sayfası bulunamadı.`
            : "Sanatçı profili yüklenemedi."}
        </p>
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer btn-tactile"
        >
          <ArrowLeft className="w-4 h-4" />
          Geri Dön
        </button>
      </div>
    );
  }

  const tabs: Array<{
    id: ArtistTab;
    label: string;
    count: number;
    icon: typeof Music2;
  }> = [
    { id: "songs", label: "Şarkılar", count: allSongs.length, icon: Music2 },
    ...(albums.length > 0
      ? [{ id: "albums" as const, label: "Albümler", count: albums.length, icon: Disc }]
      : []),
    ...(singles.length > 0
      ? [
          {
            id: "singles" as const,
            label: "Tekliler & EP",
            count: singles.length,
            icon: Disc3,
          },
        ]
      : []),
    ...(videos.length > 0
      ? [{ id: "videos" as const, label: "Videolar", count: videos.length, icon: Video }]
      : []),
    ...(playlists.length > 0
      ? [
          {
            id: "playlists" as const,
            label: "Listeler",
            count: playlists.length,
            icon: ListMusic,
          },
        ]
      : []),
    ...(relatedArtists.length > 0
      ? [
          {
            id: "related" as const,
            label: "Benzer Sanatçılar",
            count: relatedArtists.length,
            icon: Users,
          },
        ]
      : []),
  ];

  const handleAddFiltered = (btnEl: HTMLElement | null) => {
    const uris = filteredSongs.slice(0, 100).map((s) => s.uri);
    if (uris.length === 0) return;
    triggerQueueFly(btnEl, "queue", profile.thumbnail);
    onAddAll(uris);
    setAddedAllFeedback(true);
    window.setTimeout(() => setAddedAllFeedback(false), 1800);
  };

  const handleShufflePlay = (btnEl: HTMLElement | null) => {
    const shuffled = shuffleArray(filteredSongs).slice(0, 50);
    if (shuffled.length === 0) return;
    triggerQueueFly(btnEl, "queue", profile.thumbnail);
    onAddAll(shuffled.map((s) => s.uri));
    setAddedAllFeedback(true);
    window.setTimeout(() => setAddedAllFeedback(false), 1800);
  };

  const handleQuickAddSong = (song: ArtistSong, btnEl: HTMLElement | null) => {
    triggerQueueFly(btnEl, "queue", song.thumbnail);
    onAddTrack(song.uri);
    setAddedSongId(song.id);
    window.setTimeout(() => {
      setAddedSongId((prev) => (prev === song.id ? null : prev));
    }, 1500);
  };

  const descriptionLong = profile.description.length > 170;

  return (
    <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl overflow-hidden flex flex-col shadow-2xl">
      {/* Hero Banner Header */}
      <div className="relative overflow-hidden border-b border-white/[0.07]">
        {profile.thumbnail && (
          <img
            src={profile.thumbnail}
            alt=""
            aria-hidden
            className="absolute inset-0 w-full h-full object-cover object-center opacity-40 scale-105"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0E0E12]/55 via-[#0E0E12]/80 to-[#0E0E12]" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0E0E12]/85 via-[#0E0E12]/35 to-transparent" />

        <div className="relative p-5 sm:p-7">
          <div className="flex items-center justify-between gap-2 mb-5">
            <button
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/10 text-neutral-200 hover:text-white text-xs font-medium transition-colors cursor-pointer btn-tactile"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Geri Dön
            </button>

            {isLoadingMoreSongs && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/50 backdrop-blur-md border border-white/10 text-[11px] text-neutral-300">
                <Loader2 className="w-3 h-3 animate-spin text-rose-400" />
                Tüm diskografi yükleniyor... ({allSongs.length})
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-5">
            <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-2xl sm:rounded-full overflow-hidden bg-[#16161C] shrink-0 shadow-2xl border border-white/15">
              {profile.thumbnail ? (
                <img
                  src={profile.thumbnail}
                  alt={profile.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-neutral-600">
                  <User className="w-12 h-12" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider font-semibold text-rose-400">
                  Sanatçı
                </span>
                {profile.subscribers && (
                  <span className="text-[11px] text-neutral-300 px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/10">
                    {profile.subscribers}
                  </span>
                )}
              </div>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F4F0] truncate mt-0.5 leading-tight">
                {profile.name}
              </h2>

              <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-neutral-300 font-mono">
                <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                  {allSongs.length}
                  {isLoadingMoreSongs ? "+" : ""} şarkı
                </span>
                {albums.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                    {albums.length} albüm
                  </span>
                )}
                {singles.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                    {singles.length} tekli & EP
                  </span>
                )}
                {videos.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08]">
                    {videos.length} video
                  </span>
                )}
              </div>

              {profile.description && (
                <div className="mt-2.5 max-w-2xl">
                  <p
                    className={`text-xs text-neutral-300/90 leading-relaxed ${
                      bioExpanded ? "" : "line-clamp-2"
                    }`}
                  >
                    {profile.description}
                  </p>
                  {descriptionLong && (
                    <button
                      onClick={() => setBioExpanded((prev) => !prev)}
                      className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 mt-1 cursor-pointer"
                    >
                      {bioExpanded ? "Daha az göster" : "Devamını gör"}
                    </button>
                  )}
                </div>
              )}

              {allSongs.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    onClick={(e) => {
                      const target = filteredSongs[0] ?? allSongs[0];
                      if (!target) return;
                      triggerQueueFly(e.currentTarget, "playNow", target.thumbnail);
                      onPlayNow(target.uri);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-all cursor-pointer shadow-lg shadow-rose-600/25 btn-tactile"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isFiltering ? "Filtreyi Çal" : "Popülerleri Çal"}
                  </button>
                  <button
                    onClick={(e) => handleShufflePlay(e.currentTarget)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-all cursor-pointer border border-white/10 btn-tactile"
                    title="Karıştırıp kuyruğa ekle"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Karışık Ekle
                  </button>
                  <button
                    onClick={(e) => handleAddFiltered(e.currentTarget)}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer btn-tactile ${
                      addedAllFeedback
                        ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/35"
                        : "bg-[#F5F4F0] text-[#060608] hover:bg-neutral-200"
                    }`}
                  >
                    {addedAllFeedback ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Kuyruğa Eklendi
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        {filteredSongs.length > 100
                          ? "İlk 100'ü Ekle"
                          : `Tümünü Ekle (${filteredSongs.length})`}
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-white/[0.06] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id);
                setReleaseQuery("");
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold shrink-0 cursor-pointer btn-tactile ${
                active
                  ? "bg-[#F5F4F0] text-[#060608] shadow-md"
                  : "bg-white/[0.04] hover:bg-white/[0.09] text-neutral-300 border border-white/[0.07]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded-full ${
                  active
                    ? "bg-[#060608]/12 text-[#060608]"
                    : "bg-white/[0.08] text-neutral-400"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="p-5 sm:p-6 space-y-6">
        {activeTab === "songs" && (
          <section className="space-y-4">
            {/* Search & Sort Controls */}
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={songQuery}
                  onChange={(e) => setSongQuery(e.target.value)}
                  placeholder={`${profile.name} şarkılarında veya albümlerinde ara...`}
                  className="w-full bg-[#16161C] text-[#F5F4F0] placeholder:text-neutral-500 text-xs sm:text-sm pl-10 pr-9 py-2.5 rounded-2xl border border-white/[0.08] focus:border-rose-500/70 focus:outline-none transition-colors"
                />
                {songQuery && (
                  <button
                    onClick={() => setSongQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
                    title="Temizle"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-neutral-500 shrink-0 mr-0.5" />
                {(
                  [
                    { id: "popular", label: "Popüler" },
                    { id: "title", label: "A–Z" },
                    { id: "album", label: "Albüm" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setSortMode(opt.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer shrink-0 btn-tactile ${
                      sortMode === opt.id
                        ? "bg-rose-500/20 text-rose-200 border border-rose-500/40"
                        : "bg-white/[0.04] hover:bg-white/[0.08] text-neutral-400 hover:text-white border border-white/[0.07]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  onClick={() =>
                    setSortMode((prev) =>
                      prev === "durationDesc" ? "durationAsc" : "durationDesc"
                    )
                  }
                  className={`px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer shrink-0 btn-tactile ${
                    sortMode === "durationAsc" || sortMode === "durationDesc"
                      ? "bg-rose-500/20 text-rose-200 border border-rose-500/40"
                      : "bg-white/[0.04] hover:bg-white/[0.08] text-neutral-400 hover:text-white border border-white/[0.07]"
                  }`}
                >
                  Süre {sortMode === "durationAsc" ? "↑" : sortMode === "durationDesc" ? "↓" : ""}
                </button>
              </div>
            </div>

            {/* Album Filter Chips */}
            {albumFilterOptions.length >= 2 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                <button
                  onClick={() => setAlbumFilter("all")}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium shrink-0 cursor-pointer btn-tactile ${
                    albumFilter === "all"
                      ? "bg-white/15 text-white border border-white/25"
                      : "bg-white/[0.03] hover:bg-white/[0.08] text-neutral-400 border border-white/[0.06]"
                  }`}
                >
                  Tüm Albümler ({allSongs.length})
                </button>
                {albumFilterOptions.map(([albumName, count]) => (
                  <button
                    key={albumName}
                    onClick={() =>
                      setAlbumFilter((prev) =>
                        prev === albumName ? "all" : albumName
                      )
                    }
                    className={`px-3 py-1 rounded-full text-[11px] font-medium shrink-0 cursor-pointer max-w-[200px] truncate btn-tactile ${
                      albumFilter === albumName
                        ? "bg-rose-500/20 text-rose-200 border border-rose-500/40"
                        : "bg-white/[0.03] hover:bg-white/[0.08] text-neutral-400 hover:text-neutral-200 border border-white/[0.06]"
                    }`}
                    title={albumName}
                  >
                    {albumName} ({count})
                  </button>
                ))}
              </div>
            )}

            {/* Results summary */}
            {(isFiltering || sortMode !== "popular") && (
              <div className="flex items-center justify-between text-xs text-neutral-400 px-1">
                <span>
                  {filteredSongs.length} şarkı listeleniyor
                  {albumFilter !== "all" ? ` · "${albumFilter}"` : ""}
                  {songQuery.trim() ? ` · "${songQuery.trim()}"` : ""}
                </span>
                {isFiltering && (
                  <button
                    onClick={() => {
                      setSongQuery("");
                      setAlbumFilter("all");
                    }}
                    className="text-rose-300 hover:text-rose-200 underline cursor-pointer"
                  >
                    Filtreyi temizle
                  </button>
                )}
              </div>
            )}

            {/* Songs Table */}
            {filteredSongs.length === 0 ? (
              <div className="py-12 text-center rounded-2xl bg-white/[0.02] border border-white/[0.06] text-neutral-400 space-y-2">
                <Music2 className="w-8 h-8 mx-auto text-neutral-600" />
                <p className="text-sm">Aramanızla eşleşen şarkı bulunamadı.</p>
                {isFiltering && (
                  <button
                    onClick={() => {
                      setSongQuery("");
                      setAlbumFilter("all");
                    }}
                    className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
                  >
                    Filtreyi sıfırla
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-white/[0.02] border border-white/[0.06] overflow-hidden">
                {/* Desktop Column Header */}
                <div className="hidden md:grid grid-cols-[2.25rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.7fr)_3.75rem_6.5rem] items-center gap-3 px-3.5 py-2 border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-neutral-500 font-medium">
                  <span className="text-center">#</span>
                  <span>Şarkı</span>
                  <span>Albüm</span>
                  <span className="text-right">Dinlenme</span>
                  <span className="text-right">Süre</span>
                  <span />
                </div>

                <div className="divide-y divide-white/[0.04]">
                  {displayedSongs.map((song, idx) => {
                    const isCurrent = isTrackCurrent(song);
                    const playsLabel = formatPlaysLabel(song.plays);
                    const isAdded = addedSongId === song.id;

                    return (
                      <div
                        key={`${song.id}-${idx}`}
                        onContextMenu={(e) => openTrackMenu(e, song)}
                        className={`flex md:grid md:grid-cols-[2.25rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.7fr)_3.75rem_6.5rem] items-center gap-3 px-3.5 py-2.5 transition-colors group track-row-live ${
                          isCurrent
                            ? "bg-rose-500/[0.11]"
                            : "hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="w-6 md:w-auto text-center text-xs text-neutral-500 font-mono tabular-nums shrink-0">
                          {isCurrent && isPlaying ? (
                            <span className="inline-flex items-end justify-center gap-[2px] h-3.5">
                              <span className="w-[2px] h-2.5 bg-rose-400 rounded-full eq-bar" />
                              <span
                                className="w-[2px] h-3.5 bg-white rounded-full eq-bar"
                                style={{ animationDelay: "-0.2s" }}
                              />
                              <span
                                className="w-[2px] h-2 bg-rose-400 rounded-full eq-bar"
                                style={{ animationDelay: "-0.4s" }}
                              />
                            </span>
                          ) : (
                            idx + 1
                          )}
                        </span>

                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            onClick={(e) => {
                              triggerQueueFly(
                                e.currentTarget,
                                "playNow",
                                song.thumbnail
                              );
                              onPlayNow(song.uri);
                            }}
                            className="relative w-10 h-10 rounded-lg overflow-hidden bg-[#16161C] shrink-0 cursor-pointer group/thumb btn-tactile"
                            title="Şimdi Çal"
                          >
                            {song.thumbnail && (
                              <img
                                src={song.thumbnail}
                                alt={song.title}
                                className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300"
                                loading="lazy"
                              />
                            )}
                            <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 group-hover/thumb:opacity-100 flex items-center justify-center transition-opacity">
                              <Play className="w-4 h-4 text-white fill-current" />
                            </div>
                          </button>

                          <button
                            onClick={(e) => {
                              triggerQueueFly(
                                e.currentTarget,
                                "playNow",
                                song.thumbnail
                              );
                              onPlayNow(song.uri);
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <p
                              className={`text-sm font-medium truncate ${
                                isCurrent
                                  ? "text-rose-300"
                                  : "text-[#F5F4F0] group-hover:text-white"
                              }`}
                            >
                              {song.title}
                            </p>
                            <p className="text-xs text-neutral-400 truncate md:hidden">
                              {[
                                song.album || song.artist,
                                playsLabel,
                                song.duration > 0
                                  ? formatDuration(song.duration)
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                            <p className="hidden md:block text-[11px] text-neutral-500 truncate">
                              {song.artist}
                            </p>
                          </button>
                        </div>

                        <div className="hidden md:block min-w-0">
                          {song.album ? (
                            <button
                              onClick={() =>
                                setAlbumFilter((prev) =>
                                  prev === song.album ? "all" : (song.album ?? "all")
                                )
                              }
                              className="text-xs text-neutral-400 hover:text-rose-300 hover:underline truncate max-w-full block text-left cursor-pointer"
                              title={`"${song.album}" albümüne göre filtrele`}
                            >
                              {song.album}
                            </button>
                          ) : (
                            <span className="text-xs text-neutral-600">—</span>
                          )}
                        </div>

                        <span className="hidden md:block text-right text-xs text-neutral-400 truncate tabular-nums">
                          {playsLabel || "—"}
                        </span>

                        <span className="hidden md:block text-right text-xs text-neutral-400 font-mono tabular-nums">
                          {song.duration > 0 ? formatDuration(song.duration) : "—"}
                        </span>

                        <div className="flex items-center justify-end gap-1 shrink-0">
                          <button
                            onClick={(e) => {
                              triggerQueueFly(
                                e.currentTarget,
                                "playNext",
                                song.thumbnail
                              );
                              onPlayNext(song.uri);
                            }}
                            className="p-1.5 rounded-full bg-white/[0.04] hover:bg-white/20 text-neutral-400 hover:text-white cursor-pointer btn-tactile"
                            title="Sıradaki Olarak Çal"
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              triggerQueueFly(
                                e.currentTarget,
                                "playNow",
                                song.thumbnail
                              );
                              onPlayNow(song.uri);
                            }}
                            className="p-1.5 rounded-full bg-rose-600/20 hover:bg-rose-600 text-rose-400 hover:text-white cursor-pointer btn-tactile"
                            title="Şimdi Çal"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>
                          <button
                            onClick={(e) => handleQuickAddSong(song, e.currentTarget)}
                            className={`p-1.5 rounded-full cursor-pointer btn-tactile ${
                              isAdded
                                ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/35"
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
              </div>
            )}

            {/* Show More Controls */}
            {!isFiltering && remainingCount > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  onClick={() => setVisibleCount((prev) => prev + 50)}
                  className="px-4 py-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer btn-tactile"
                >
                  Daha Fazla Göster ({remainingCount} şarkı kaldı)
                </button>
                <button
                  onClick={() => setVisibleCount(filteredSongs.length)}
                  className="px-4 py-2 rounded-full bg-transparent hover:bg-white/[0.06] text-xs font-medium text-neutral-400 hover:text-white cursor-pointer btn-tactile"
                >
                  Tümünü Göster ({filteredSongs.length})
                </button>
              </div>
            )}

            {/* Quick peek of albums & related artists at bottom of songs tab */}
            {albums.length > 0 && !isFiltering && (
              <div className="pt-4 border-t border-white/[0.06]">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Disc className="w-4 h-4 text-rose-400" />
                    <h3 className="text-sm font-semibold text-white">
                      Öne Çıkan Albümler
                    </h3>
                  </div>
                  <button
                    onClick={() => setActiveTab("albums")}
                    className="text-xs text-rose-300 hover:text-rose-200 cursor-pointer"
                  >
                    Tümünü gör ({albums.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {albums.slice(0, 5).map((album) => (
                    <ReleaseCard
                      key={album.id}
                      item={album}
                      fallbackSubtitle="Albüm"
                      onClick={() => onOpenPlaylist(album.id, true)}
                    />
                  ))}
                </div>
              </div>
            )}

            {relatedArtists.length > 0 && !isFiltering && (
              <div className="pt-4 border-t border-white/[0.06]">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-rose-400" />
                    <h3 className="text-sm font-semibold text-white">
                      Benzer Sanatçılar
                    </h3>
                  </div>
                  <button
                    onClick={() => setActiveTab("related")}
                    className="text-xs text-rose-300 hover:text-rose-200 cursor-pointer"
                  >
                    Tümünü gör ({relatedArtists.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                  {relatedArtists.slice(0, 6).map((rel) => (
                    <button
                      key={rel.id}
                      onClick={() => onOpenArtist(rel.id)}
                      className="text-center p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.15] cursor-pointer group card-lift btn-tactile"
                    >
                      <div className="w-16 h-16 mx-auto rounded-full overflow-hidden bg-[#16161C] mb-2 border border-white/10">
                        {rel.thumbnail ? (
                          <img
                            src={rel.thumbnail}
                            alt={rel.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-neutral-600">
                            <User className="w-6 h-6" />
                          </div>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                        {rel.name}
                      </p>
                      {rel.subscribers && (
                        <p className="text-[10px] text-neutral-500 truncate mt-0.5">
                          {rel.subscribers}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === "albums" && (
          <section className="space-y-4">
            {albums.length > 8 && (
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={releaseQuery}
                  onChange={(e) => setReleaseQuery(e.target.value)}
                  placeholder="Albümlerde ara..."
                  className="w-full bg-[#16161C] text-[#F5F4F0] placeholder:text-neutral-500 text-xs pl-10 pr-8 py-2 rounded-2xl border border-white/[0.08] focus:border-rose-500/70 focus:outline-none"
                />
                {releaseQuery && (
                  <button
                    onClick={() => setReleaseQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {filteredAlbums.map((album) => (
                <ReleaseCard
                  key={album.id}
                  item={album}
                  fallbackSubtitle="Albüm"
                  onClick={() => onOpenPlaylist(album.id, true)}
                />
              ))}
            </div>
          </section>
        )}

        {activeTab === "singles" && (
          <section className="space-y-4">
            {singles.length > 8 && (
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={releaseQuery}
                  onChange={(e) => setReleaseQuery(e.target.value)}
                  placeholder="Tekliler ve EP'lerde ara..."
                  className="w-full bg-[#16161C] text-[#F5F4F0] placeholder:text-neutral-500 text-xs pl-10 pr-8 py-2 rounded-2xl border border-white/[0.08] focus:border-rose-500/70 focus:outline-none"
                />
                {releaseQuery && (
                  <button
                    onClick={() => setReleaseQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {filteredSingles.map((single) => (
                <ReleaseCard
                  key={single.id}
                  item={single}
                  fallbackSubtitle="Tekli"
                  onClick={() => onOpenPlaylist(single.id, true)}
                />
              ))}
            </div>
          </section>
        )}

        {activeTab === "videos" && (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {videos.map((vid, idx) => {
              const videoTrack: ArtistSong = {
                ...vid,
                artist: vid.artist || profile.name,
                artistId: vid.artistId || profile.id,
              };
              const isCurrent = isTrackCurrent(videoTrack);
              return (
                <div
                  key={`${vid.id}-${idx}`}
                  onContextMenu={(e) => openTrackMenu(e, videoTrack)}
                  className={`p-2.5 rounded-2xl border transition-all group card-lift ${
                    isCurrent
                      ? "bg-rose-500/[0.12] border-rose-500/40"
                      : "bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.06] hover:border-white/[0.14]"
                  }`}
                >
                  <button
                    onClick={(e) => {
                      triggerQueueFly(
                        e.currentTarget,
                        "playNow",
                        videoTrack.thumbnail
                      );
                      onPlayNow(videoTrack.uri);
                    }}
                    className="relative aspect-video w-full rounded-xl overflow-hidden bg-[#16161C] mb-2.5 cursor-pointer block"
                  >
                    {videoTrack.thumbnail && (
                      <img
                        src={videoTrack.thumbnail}
                        alt={videoTrack.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    )}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </div>
                    {videoTrack.duration > 0 && (
                      <span className="absolute right-2 bottom-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                        {formatDuration(videoTrack.duration)}
                      </span>
                    )}
                  </button>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-semibold truncate ${
                          isCurrent ? "text-rose-300" : "text-[#F5F4F0]"
                        }`}
                      >
                        {videoTrack.title}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                        {formatPlaysLabel(videoTrack.plays) || videoTrack.artist}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          triggerQueueFly(
                            e.currentTarget,
                            "playNext",
                            videoTrack.thumbnail
                          );
                          onPlayNext(videoTrack.uri);
                        }}
                        className="p-1.5 rounded-full bg-white/[0.06] hover:bg-white/20 text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                        title="Sıradaki Olarak Çal"
                      >
                        <ListPlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) =>
                          handleQuickAddSong(videoTrack, e.currentTarget)
                        }
                        className="p-1.5 rounded-full bg-white/10 hover:bg-[#F5F4F0] text-white hover:text-[#060608] cursor-pointer btn-tactile"
                        title="Kuyruğa Ekle"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {activeTab === "playlists" && (
          <section className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
            {playlists.map((pl) => (
              <ReleaseCard
                key={pl.id}
                item={pl}
                fallbackSubtitle="Çalma Listesi"
                onClick={() => onOpenPlaylist(pl.id, pl.isAlbum)}
              />
            ))}
          </section>
        )}

        {activeTab === "related" && (
          <section className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3.5">
            {relatedArtists.map((rel) => (
              <button
                key={rel.id}
                onClick={() => onOpenArtist(rel.id)}
                className="text-center p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.15] cursor-pointer group card-lift btn-tactile"
              >
                <div className="w-20 h-20 mx-auto rounded-full overflow-hidden bg-[#16161C] mb-2.5 border border-white/10">
                  {rel.thumbnail ? (
                    <img
                      src={rel.thumbnail}
                      alt={rel.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-neutral-600">
                      <User className="w-7 h-7" />
                    </div>
                  )}
                </div>
                <p className="text-xs font-semibold text-[#F5F4F0] truncate group-hover:text-rose-400 transition-colors">
                  {rel.name}
                </p>
                {rel.subscribers && (
                  <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                    {rel.subscribers}
                  </p>
                )}
              </button>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
