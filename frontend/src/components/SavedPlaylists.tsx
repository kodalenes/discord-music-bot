import { useState, type FormEvent } from "react";
import {
  ChevronRight,
  CopyPlus,
  ExternalLink,
  FolderPlus,
  ListMusic,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AutoPlaylist, CustomPlaylist, SavedPlaylist } from "../types";

interface SavedPlaylistsProps {
  playlists: SavedPlaylist[];
  customPlaylists: CustomPlaylist[];
  autoPlaylistPreview: AutoPlaylist | null;
  onOpenAutoPlaylist: () => void;
  onPlayAutoPlaylistRandom: () => Promise<void>;
  onSavePlaylist: (
    urlOrId: string
  ) => Promise<{ ok: boolean; playlist?: SavedPlaylist; error?: string }>;
  onDeletePlaylist: (id: string) => void;
  onOpenPlaylist: (id: string) => void;
  onCreateCustomPlaylist: (payload: {
    name: string;
    description?: string;
  }) => Promise<{ ok: boolean; playlist?: CustomPlaylist; error?: string }>;
  onDeleteCustomPlaylist: (id: string) => void;
  onOpenCustomPlaylist: (id: string) => void;
  onCloneSavedPlaylist: (pl: SavedPlaylist) => Promise<void>;
}

export function SavedPlaylists({
  playlists,
  customPlaylists,
  autoPlaylistPreview,
  onOpenAutoPlaylist,
  onPlayAutoPlaylistRandom,
  onSavePlaylist,
  onDeletePlaylist,
  onOpenPlaylist,
  onCreateCustomPlaylist,
  onDeleteCustomPlaylist,
  onOpenCustomPlaylist,
  onCloneSavedPlaylist,
}: SavedPlaylistsProps) {
  const [input, setInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [isStartingAuto, setIsStartingAuto] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSaving) return;

    setIsSaving(true);
    setErrorMsg(null);
    const res = await onSavePlaylist(trimmed);
    setIsSaving(false);

    if (res.ok) {
      setInput("");
    } else {
      setErrorMsg(res.error || "Liste kaydedilemedi.");
    }
  };

  const handleCreateCustom = async (e: FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || isCreating) return;

    setIsCreating(true);
    setCreateError(null);
    const res = await onCreateCustomPlaylist({
      name: clean,
      description: newDesc.trim(),
    });
    setIsCreating(false);

    if (res.ok && res.playlist) {
      setNewName("");
      setNewDesc("");
      onOpenCustomPlaylist(res.playlist.id);
    } else {
      setCreateError(res.error || "Liste oluşturulamadı.");
    }
  };

  const autoTracks = autoPlaylistPreview?.tracks ?? [];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
      {/* Featured Auto-Generated Playlist Card */}
      <div className="xl:col-span-2 relative overflow-hidden bg-gradient-to-r from-rose-950/45 via-[#13121a] to-amber-950/35 border border-amber-400/25 rounded-3xl p-4 sm:p-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <button
            onClick={onOpenAutoPlaylist}
            className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-[#16161C] shrink-0 border border-amber-400/25 shadow-2xl cursor-pointer group"
            title="Otomatik Listeyi Aç"
          >
            {autoTracks.length >= 4 ? (
              <div className="grid grid-cols-2 grid-rows-2 w-full h-full group-hover:scale-105 transition-transform duration-300">
                {autoTracks.slice(0, 4).map((t, i) => (
                  <img
                    key={`${t.id}-${i}`}
                    src={t.thumbnail}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ))}
              </div>
            ) : autoTracks[0]?.thumbnail ? (
              <img
                src={autoTracks[0].thumbnail}
                alt="Otomatik Favori Karışımı"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-rose-500/20 to-amber-500/20 text-amber-300">
                <Shuffle className="w-8 h-8" />
              </div>
            )}
          </button>

          <button
            onClick={onOpenAutoPlaylist}
            className="min-w-0 flex-1 text-left cursor-pointer group"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              <Sparkles className="w-3.5 h-3.5" />
              Otomatik Liste · Rastgele Sıralama
            </span>
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#F5F4F0] group-hover:text-amber-200 transition-colors mt-0.5 truncate">
              Otomatik Favori Karışımı
            </h2>
            <p className="text-xs text-neutral-300 mt-1">
              3&apos;ten fazla kez açılan{" "}
              <span className="font-semibold text-white">
                {autoPlaylistPreview ? `${autoTracks.length} şarkı` : "şarkılar"}
              </span>{" "}
              otomatik toplanır, her seferinde rastgele sıralanır.
            </p>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={async () => {
                if (isStartingAuto) return;
                setIsStartingAuto(true);
                try {
                  await onPlayAutoPlaylistRandom();
                } finally {
                  setIsStartingAuto(false);
                }
              }}
              disabled={isStartingAuto || (autoPlaylistPreview !== null && autoTracks.length === 0)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer shadow-lg shadow-rose-600/25 btn-tactile"
            >
              {isStartingAuto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>Rastgele Çal</span>
            </button>
            <button
              onClick={onOpenAutoPlaylist}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer btn-tactile"
            >
              <span>Aç</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Custom Editable Playlists */}
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold text-[#F5F4F0] flex items-center gap-2">
            <FolderPlus className="w-5 h-5 text-rose-500" />
            Site İçi Özel Çalma Listelerim
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            Sıfırdan liste oluştur, şarkıya sağ tıklayıp ekle veya YouTube
            listelerini kopyalayıp düzenle.
          </p>
        </div>

        <form onSubmit={handleCreateCustom} className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={80}
              placeholder="Yeni liste adı (örn. Gece Sürüşü)"
              className="flex-1 bg-[#16161C] text-[#F5F4F0] text-sm px-4 py-2.5 rounded-xl border border-white/10 focus:border-rose-500 focus:outline-none placeholder:text-neutral-500"
            />
            <button
              type="submit"
              disabled={isCreating || !newName.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F5F4F0] text-[#060608] hover:bg-neutral-200 disabled:opacity-40 text-xs font-semibold cursor-pointer shrink-0 btn-tactile"
            >
              {isCreating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Liste Oluştur</span>
            </button>
          </div>
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            maxLength={200}
            placeholder="Açıklama (isteğe bağlı)"
            className="w-full bg-[#16161C] text-[#F5F4F0] text-xs px-4 py-2 rounded-xl border border-white/[0.07] focus:border-rose-500 focus:outline-none placeholder:text-neutral-500"
          />
        </form>

        {createError && (
          <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
            {createError}
          </p>
        )}

        {customPlaylists.length === 0 ? (
          <div className="py-8 text-center text-sm text-neutral-500 border border-dashed border-white/10 rounded-2xl px-4">
            Henüz özel çalma listen yok. Yukarıdan oluşturabilir veya sağdaki
            YouTube listelerinden birini düzenlenebilir olarak kopyalayabilirsin.
          </div>
        ) : (
          <div className="space-y-2.5">
            {customPlaylists.map((pl) => (
              <div
                key={pl.id}
                className="flex items-center gap-3.5 p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] hover:border-white/[0.14] card-lift group"
              >
                <button
                  onClick={() => onOpenCustomPlaylist(pl.id)}
                  className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#16161C] shrink-0 border border-white/10">
                    {pl.tracks.length >= 4 ? (
                      <div className="grid grid-cols-2 grid-rows-2 w-full h-full group-hover:scale-105 transition-transform duration-300">
                        {pl.tracks.slice(0, 4).map((t, i) => (
                          <img
                            key={`${t.id}-${i}`}
                            src={t.thumbnail}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ))}
                      </div>
                    ) : pl.thumbnail ? (
                      <img
                        src={pl.thumbnail}
                        alt={pl.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-neutral-600">
                        <ListMusic className="w-5 h-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm sm:text-[15px] font-semibold text-[#F5F4F0] leading-snug line-clamp-2 group-hover:text-rose-400 transition-colors">
                      {pl.name}
                    </p>
                    <p className="text-xs text-neutral-400 truncate mt-0.5">
                      {pl.tracks.length} şarkı
                      {pl.description ? ` · ${pl.description}` : ""}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => onOpenCustomPlaylist(pl.id)}
                    className="p-2 rounded-xl text-neutral-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    title="Listeyi Aç"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDeleteCustomPlaylist(pl.id)}
                    className="p-2 rounded-xl text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer btn-tactile"
                    title="Listeyi Sil"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Saved External YouTube Playlists */}
      <div className="bg-[#0E0E12] border border-white/[0.08] rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold text-[#F5F4F0] flex items-center gap-2">
            <ListMusic className="w-5 h-5 text-rose-500" />
            YouTube Linkinden Kaydedilen Listeler
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            YouTube veya YouTube Music çalma listesi linkini yapıştırıp kaydet.
            Kopyala butonuyla şarkıları kendi özel listene aktarabilirsin.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://music.youtube.com/playlist?list=PL..."
            className="flex-1 bg-[#16161C] text-[#F5F4F0] text-sm px-4 py-2.5 rounded-xl border border-white/10 focus:border-rose-500 focus:outline-none placeholder:text-neutral-500"
          />
          <button
            type="submit"
            disabled={isSaving || !input.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer shrink-0 btn-tactile"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            <span>Listeyi Kaydet</span>
          </button>
        </form>

        {errorMsg && (
          <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
            {errorMsg}
          </p>
        )}

        {playlists.length === 0 ? (
          <div className="py-10 text-center text-sm text-neutral-500 border border-dashed border-white/10 rounded-2xl">
            Henüz linkten kaydedilmiş çalma listesi yok.
          </div>
        ) : (
          <div className="space-y-2.5">
            {playlists.map((pl) => (
              <div
                key={pl.id}
                className="flex items-center gap-3.5 p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] hover:border-white/[0.14] card-lift group"
              >
                <button
                  onClick={() => onOpenPlaylist(pl.id)}
                  className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#16161C] shrink-0 border border-white/10">
                    {pl.thumbnail ? (
                      <img
                        src={pl.thumbnail}
                        alt={pl.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-neutral-600">
                        <ListMusic className="w-5 h-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm sm:text-[15px] font-semibold text-[#F5F4F0] leading-snug line-clamp-2 group-hover:text-rose-400 transition-colors">
                      {pl.title}
                    </p>
                    <p className="text-xs text-neutral-400 truncate mt-0.5">
                      {[pl.author, `${pl.trackCount} şarkı`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={async () => {
                      setCloningId(pl.id);
                      await onCloneSavedPlaylist(pl);
                      setCloningId(null);
                    }}
                    disabled={cloningId === pl.id}
                    className="p-2 rounded-xl text-neutral-400 hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer btn-tactile"
                    title="Düzenlenebilir Özel Listeye Kopyala"
                  >
                    {cloningId === pl.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CopyPlus className="w-4 h-4" />
                    )}
                  </button>

                  {pl.url && (
                    <a
                      href={pl.url}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2 rounded-xl text-neutral-500 hover:text-white hover:bg-white/10 transition-colors"
                      title="YouTube'da Aç"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}

                  <button
                    onClick={() => onDeletePlaylist(pl.id)}
                    className="p-2 rounded-xl text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer btn-tactile"
                    title="Listeyi Sil"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
