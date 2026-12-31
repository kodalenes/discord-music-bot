import http from "node:http";
import cors from "cors";
import express from "express";
import { Server, type Socket } from "socket.io";
import { config } from "./config.js";
import type { MusicManager } from "./music/MusicManager.js";
import { CustomPlaylistsStore } from "./music/CustomPlaylistsStore.js";
import { DislikedTracksStore } from "./music/DislikedTracksStore.js";
import { LikedTracksStore } from "./music/LikedTracksStore.js";
import { SavedPlaylistsStore } from "./music/SavedPlaylistsStore.js";
import { YoutubeBrowseService } from "./music/YoutubeBrowseService.js";
import { VoiceService } from "./voice/VoiceService.js";
import { registerVoiceRoutes } from "./voice/registerVoiceRoutes.js";
import { registerAudioAnalyzeRoute } from "./music/registerAudioAnalyzeRoute.js";
import type {
  ClientToServerEvents,
  ListeningStats,
  PlayerState,
  ServerToClientEvents,
  SyncTickPayload,
} from "./types.js";

type TypedIO = Server<ClientToServerEvents, ServerToClientEvents>;
type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface AppServer {
  io: TypedIO;
  httpServer: http.Server;
  broadcastState: (state: PlayerState) => void;
  broadcastSyncTick: (payload: SyncTickPayload) => void;
  broadcastStats: (stats: ListeningStats) => void;
  start: () => Promise<void>;
  close: () => Promise<void>;
}

export function createServer(getMusicManager: () => MusicManager): AppServer {
  const app = express();
  const browseService = new YoutubeBrowseService();
  const playlistsStore = new SavedPlaylistsStore();
  const customPlaylistsStore = new CustomPlaylistsStore();
  const likesStore = new LikedTracksStore();
  const dislikesStore = new DislikedTracksStore();

  app.use(
    cors({
      origin: [...config.corsOrigins],
      credentials: true,
      allowedHeaders: ["Content-Type", "x-access-pin", "x-user-nickname"],
    })
  );
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      uptime: process.uptime(),
    });
  });

  const httpServer = http.createServer(app);

  const io: TypedIO = new Server(httpServer, {
    cors: {
      origin: [...config.corsOrigins],
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  // APP_ACCESS_PIN handshake authentication middleware
  io.use((socket, next) => {
    const authPin =
      typeof socket.handshake.auth?.pin === "string"
        ? socket.handshake.auth.pin
        : undefined;
    const queryPin =
      typeof socket.handshake.query?.pin === "string"
        ? socket.handshake.query.pin
        : undefined;

    const providedPin = (authPin ?? queryPin ?? "").trim();

    if (!providedPin || providedPin !== config.appAccessPin) {
      return next(new Error("Unauthorized: Invalid access PIN"));
    }

    return next();
  });

  const connectedUsers = new Map<string, string>();

  const broadcastUsers = (): void => {
    const users = Array.from(connectedUsers.entries()).map(
      ([id, nickname]) => ({ id, nickname })
    );
    io.emit("users:updated", users);
  };

  const emitActivity = (message: string): void => {
    io.emit("activity:notice", {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      message,
      timestamp: Date.now(),
    });
  };

  const voiceService = new VoiceService({
    getMusicManager,
    emitActivity,
    voiceConfig: config.voice,
  });
  registerVoiceRoutes(app, voiceService, config.appAccessPin);
  registerAudioAnalyzeRoute(app, config.appAccessPin);

  // Localhost-only continuous Ogg/Opus HTTP live stream for Lavalink Auto-DJ 2-Deck Mixer
  app.get("/internal/dj-stream/:sessionId", (req, res) => {
    const remote = req.socket.remoteAddress || "";
    const isLocal =
      remote === "127.0.0.1" ||
      remote === "::1" ||
      remote === "::ffff:127.0.0.1";
    if (!isLocal) {
      res.status(403).end("Forbidden");
      return;
    }
    const manager = getMusicManager();
    manager.attachDjHttpClient(res);
  });

  io.on("connection", (socket: TypedSocket) => {
    const rawNick =
      typeof socket.handshake.auth?.nickname === "string"
        ? socket.handshake.auth.nickname
        : typeof socket.handshake.query?.nickname === "string"
          ? socket.handshake.query.nickname
          : "";
    const initialNick = rawNick.trim().slice(0, 24) || "Misafir";
    connectedUsers.set(socket.id, initialNick);

    console.log(`[Socket.io] Client connected: ${socket.id} (${initialNick})`);
    const manager = getMusicManager();
    manager.setDislikedTracks(dislikesStore.list());

    // Send initial state immediately on connect
    socket.emit("state:sync", manager.getState());
    socket.emit("playlists:updated", playlistsStore.list());
    socket.emit("customPlaylists:updated", customPlaylistsStore.list());
    socket.emit("likes:updated", likesStore.list());
    socket.emit("dislikes:updated", dislikesStore.list());
    socket.emit("stats:updated", manager.getStats());
    broadcastUsers();

    socket.on("user:setNickname", (nickname) => {
      const clean = nickname.trim().slice(0, 24) || "Misafir";
      connectedUsers.set(socket.id, clean);
      broadcastUsers();
    });

    socket.on("track:search", async (query, callback) => {
      try {
        const results = await manager.search(query);
        callback(results);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Search failed.";
        console.error("[Socket.io] track:search error:", message);
        socket.emit("error", { message });
        callback([]);
      }
    });

    socket.on("track:add", async (payload, callback) => {
      try {
        const uri = typeof payload === "string" ? payload : payload.uri;
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        const requester =
          typeof payload === "string" ? nick : (payload.requester ?? nick);
        await manager.addTrack(uri, requester);
        emitActivity(`${requester} kuyruğa bir şarkı ekledi`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to add track.";
        console.error("[Socket.io] track:add error:", message);
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("track:remove", (trackId, callback) => {
      try {
        manager.removeTrack(trackId);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to remove track.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("track:reorder", (payload, callback) => {
      try {
        manager.reorderTrack(payload);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to reorder queue.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:togglePause", async (callback) => {
      try {
        await manager.togglePause();
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to toggle pause.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:skip", async (callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        await manager.skip();
        emitActivity(`${nick} şarkıyı geçti`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to skip track.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:previous", async (callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        await manager.previous();
        emitActivity(`${nick} önceki şarkıya döndü`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to play previous track.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:shuffle", (callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        manager.shuffle();
        emitActivity(`${nick} kuyruğu karıştırdı`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to shuffle queue.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:loop", (mode, callback) => {
      try {
        const nextMode = manager.setLoop(mode);
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        const label =
          nextMode === "track"
            ? "Tek Şarkı"
            : nextMode === "queue"
              ? "Tüm Kuyruk"
              : "Kapalı";
        emitActivity(`${nick} döngü modunu değiştirdi: ${label}`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to change loop mode.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:autoplay", (enabled, callback) => {
      try {
        const next = manager.setAutoplay(enabled);
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        emitActivity(
          `${nick} otomatik devam modunu ${next ? "açtı" : "kapattı"}`
        );
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to toggle autoplay.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:filter", async (preset, callback) => {
      try {
        await manager.setAudioFilter(preset);
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        emitActivity(`${nick} ses efektini değiştirdi: ${preset}`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to apply audio filter.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:audioSettings", async (settings, callback) => {
      try {
        await manager.setAudioSettings(settings);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to apply audio settings.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:seek", async (positionSeconds, callback) => {
      try {
        await manager.seek(positionSeconds);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to seek.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:volume", async (volume, callback) => {
      try {
        await manager.setVolume(volume);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to set volume.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("player:setDjMix", async (payload, callback) => {
      try {
        await manager.setDjMix(payload);
        const nick = connectedUsers.get(socket.id) ?? "Birisi";
        if (typeof payload.enabled === "boolean") {
          emitActivity(
            `${nick} Auto-DJ Mix modunu ${payload.enabled ? "açtı" : "kapattı"}`
          );
        }
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "DJ Mix ayarlanamadı.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("queue:smartSort", async (callback) => {
      try {
        const sorted = await manager.smartSortQueue();
        const nick = connectedUsers.get(socket.id) ?? "Birisi";
        if (sorted > 1) {
          emitActivity(
            `${nick} sırayı BPM & tona göre harmonik dizdi (${sorted} şarkı)`
          );
        }
        callback?.({ ok: true, sorted });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Sıra dizilemedi.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("track:addMany", async (uris, callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        await manager.addTracks(uris, nick);
        emitActivity(`${nick} kuyruğa ${uris.length} şarkı ekledi`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to add tracks.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("track:playNow", async (payload, callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        await manager.playNow({ ...payload, requester: payload.requester ?? nick });
        emitActivity(`${nick} yeni bir şarkı başlattı`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to play track.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("browse:search", async (query, callback) => {
      try {
        const result = await browseService.searchAll(query);
        callback(result);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Browse search failed.";
        console.error("[Socket.io] browse:search error:", message);
        socket.emit("error", { message });
        callback({ tracks: [], artists: [], playlists: [] });
      }
    });

    socket.on("browse:videos", async (query, callback) => {
      try {
        const results = await browseService.searchVideos(query);
        callback(results);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Video search failed.";
        console.error("[Socket.io] browse:videos error:", message);
        socket.emit("error", { message });
        callback([]);
      }
    });

    socket.on("browse:artist", async (artistId, callback) => {
      try {
        const profile = await browseService.getArtistProfile(artistId);
        callback(profile);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load artist.";
        console.error("[Socket.io] browse:artist error:", message);
        socket.emit("error", { message });
        callback(null);
      }
    });

    socket.on("browse:artistAllSongs", async (payload, callback) => {
      try {
        const songs = await browseService.getAllArtistSongs(payload.playlistId);
        callback(songs);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load artist songs.";
        console.error("[Socket.io] browse:artistAllSongs error:", message);
        callback([]);
      }
    });

    socket.on("browse:resolveArtist", async (payload, callback) => {
      try {
        const resolved = await browseService.resolveArtist(payload);
        callback(resolved);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to resolve artist.";
        console.error("[Socket.io] browse:resolveArtist error:", message);
        callback(null);
      }
    });

    socket.on("browse:playlist", async (payload, callback) => {
      try {
        const details = await browseService.getPlaylistDetails(
          payload.idOrUrl,
          payload.isAlbum
        );
        callback(details);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load playlist.";
        console.error("[Socket.io] browse:playlist error:", message);
        socket.emit("error", { message });
        callback(null);
      }
    });

    socket.on("playlists:list", (callback) => {
      callback(playlistsStore.list());
    });

    socket.on("playlists:auto", (optionsOrCallback, maybeCallback) => {
      const callback =
        typeof optionsOrCallback === "function"
          ? optionsOrCallback
          : maybeCallback;
      const minPlays =
        typeof optionsOrCallback === "object" && optionsOrCallback !== null
          ? optionsOrCallback.minPlays
          : undefined;

      const autoPlaylist = manager.getAutoPlaylist(
        minPlays,
        dislikesStore.list()
      );
      callback?.(autoPlaylist);
    });

    socket.on("playlists:save", async (urlOrId, callback) => {
      try {
        const trimmed = urlOrId.trim();
        if (!trimmed) {
          callback({ ok: false, error: "Geçersiz çalma listesi URL veya ID." });
          return;
        }
        const details = await browseService.getPlaylistDetails(trimmed);
        if (!details) {
          callback({ ok: false, error: "Çalma listesi bulunamadı." });
          return;
        }
        const playlist = {
          id: details.id,
          title: details.title,
          author: details.author,
          thumbnail: details.thumbnail,
          trackCount: details.tracks.length,
          url: `https://music.youtube.com/playlist?list=${details.id.replace(/^VL/, "")}`,
        };
        const updated = playlistsStore.add(playlist);
        io.emit("playlists:updated", updated);
        callback({ ok: true, playlist });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to save playlist.";
        socket.emit("error", { message });
        callback({ ok: false, error: message });
      }
    });

    socket.on("playlists:delete", (id, callback) => {
      const updated = playlistsStore.remove(id);
      io.emit("playlists:updated", updated);
      callback?.({ ok: true });
    });

    socket.on("track:lyrics", async (payload, callback) => {
      try {
        const result = await browseService.getLyrics(payload);
        callback(result);
      } catch (err) {
        console.error(
          "[Socket.io] track:lyrics error:",
          err instanceof Error ? err.message : err
        );
        callback(null);
      }
    });

    socket.on("browse:explore", async (optionsOrCallback, maybeCallback) => {
      const callback =
        typeof optionsOrCallback === "function"
          ? optionsOrCallback
          : maybeCallback;
      const force =
        typeof optionsOrCallback === "object" && optionsOrCallback !== null
          ? Boolean(optionsOrCallback.force)
          : false;

      try {
        const analysis = manager.getAnalysisProfile(
          likesStore.list(),
          dislikesStore.list()
        );
        const feed = await browseService.getExploreFeed(analysis, force);
        callback?.(feed);
      } catch (err) {
        console.error(
          "[Socket.io] browse:explore error:",
          err instanceof Error ? err.message : err
        );
        callback?.({
          personalizedTracks: [],
          rediscoverTracks: [],
          trendingTracks: [],
          playlists: [],
        });
      }
    });

    socket.on("browse:casePool", async (callback) => {
      try {
        const analysis = manager.getAnalysisProfile(
          likesStore.list(),
          dislikesStore.list()
        );
        const items = await browseService.getCasePool(analysis);
        callback(items);
      } catch (err) {
        console.error(
          "[Socket.io] browse:casePool error:",
          err instanceof Error ? err.message : err
        );
        callback([]);
      }
    });

    socket.on("explore:dismiss", (track, callback) => {
      try {
        manager.dismissRecommendation(track);
        const res = dislikesStore.add(track);
        manager.setDislikedTracks(res.items);
        io.emit("dislikes:updated", res.items);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to dismiss track.";
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("dislikes:list", (callback) => {
      callback(dislikesStore.list());
    });

    socket.on("dislikes:toggle", (track, callback) => {
      const result = dislikesStore.toggle(track);
      if (result.disliked) {
        manager.dismissRecommendation(track);
      } else {
        manager.undismissRecommendation(track);
      }
      manager.setDislikedTracks(result.items);
      io.emit("dislikes:updated", result.items);
      const nick = connectedUsers.get(socket.id) ?? "Misafir";
      if (result.disliked) {
        emitActivity(`${nick} "${track.title}" şarkısını beğenmedi (önerilmeyecek)`);
      }
      callback?.(result);
    });

    socket.on("customPlaylists:list", (callback) => {
      callback(customPlaylistsStore.list());
    });

    socket.on("customPlaylists:create", (payload, callback) => {
      try {
        const playlist = customPlaylistsStore.create(payload);
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        emitActivity(`${nick} "${playlist.name}" çalma listesini oluşturdu`);
        callback?.({ ok: true, playlist });
      } catch (err) {
        const error =
          err instanceof Error ? err.message : "Liste oluşturulamadı.";
        callback?.({ ok: false, error });
      }
    });

    socket.on("customPlaylists:update", (payload, callback) => {
      try {
        const updated = customPlaylistsStore.update(payload);
        if (!updated) {
          callback?.({ ok: false, error: "Liste bulunamadı." });
          return;
        }
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
        callback?.({ ok: true });
      } catch (err) {
        const error =
          err instanceof Error ? err.message : "Liste güncellenemedi.";
        callback?.({ ok: false, error });
      }
    });

    socket.on("customPlaylists:delete", (id, callback) => {
      const removed = customPlaylistsStore.delete(id);
      if (removed) {
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
      }
      callback?.({ ok: removed });
    });

    socket.on("customPlaylists:addTrack", (payload, callback) => {
      try {
        const { playlist, added } = customPlaylistsStore.addTrack(
          payload.playlistId,
          payload.track
        );
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
        if (added) {
          const nick = connectedUsers.get(socket.id) ?? "Misafir";
          emitActivity(
            `${nick} "${payload.track.title}" şarkısını "${playlist.name}" listesine ekledi`
          );
        }
        callback?.({ ok: true });
      } catch (err) {
        const error =
          err instanceof Error ? err.message : "Şarkı listeye eklenemedi.";
        callback?.({ ok: false, error });
      }
    });

    socket.on("customPlaylists:removeTrack", (payload, callback) => {
      const removed = customPlaylistsStore.removeTrack(
        payload.playlistId,
        payload.trackId
      );
      if (removed) {
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
      }
      callback?.({ ok: removed });
    });

    socket.on("customPlaylists:reorderTrack", (payload, callback) => {
      const ok = customPlaylistsStore.reorderTrack(
        payload.playlistId,
        payload.fromIndex,
        payload.toIndex
      );
      if (ok) {
        io.emit("customPlaylists:updated", customPlaylistsStore.list());
      }
      callback?.({ ok });
    });

    socket.on("track:playNext", async (payload, callback) => {
      try {
        const uri = typeof payload === "string" ? payload : payload.uri;
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        const requester =
          typeof payload === "string" ? nick : (payload.requester ?? nick);
        await manager.addTrack(uri, requester, true);
        emitActivity(`${nick} bir şarkıyı sıranın en başına ekledi`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to queue track next.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("queue:clear", (callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        manager.clearQueue();
        emitActivity(`${nick} kuyruğu temizledi`);
        callback?.({ ok: true });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to clear queue.";
        socket.emit("error", { message });
        callback?.({ ok: false, error: message });
      }
    });

    socket.on("queue:deduplicate", (callback) => {
      try {
        const nick = connectedUsers.get(socket.id) ?? "Misafir";
        const removedCount = manager.deduplicateQueue();
        if (removedCount > 0) {
          emitActivity(`${nick} kuyruktaki ${removedCount} tekrar şarkıyı kaldırdı`);
        }
        callback?.({ ok: true, removedCount });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to deduplicate queue.";
        socket.emit("error", { message });
        callback?.({ ok: false, removedCount: 0, error: message });
      }
    });

    socket.on("likes:list", (callback) => {
      callback(likesStore.list());
    });

    socket.on("likes:toggle", (track, callback) => {
      const result = likesStore.toggle(track);
      io.emit("likes:updated", result.items);
      const nick = connectedUsers.get(socket.id) ?? "Misafir";
      if (result.liked) {
        emitActivity(`${nick} "${track.title}" şarkısını beğendi ♥`);
      }
      callback?.(result);
    });

    socket.on("stats:get", (callback) => {
      callback(manager.getStats());
    });

    socket.on("sync:ping", (callback) => {
      callback(Date.now());
    });

    socket.on("disconnect", (reason) => {
      console.log(`[Socket.io] Client disconnected (${socket.id}): ${reason}`);
      connectedUsers.delete(socket.id);
      broadcastUsers();
    });
  });

  const broadcastState = (state: PlayerState): void => {
    io.emit("state:sync", state);
  };

  const broadcastSyncTick = (payload: SyncTickPayload): void => {
    io.emit("sync:tick", payload);
  };

  const broadcastStats = (stats: ListeningStats): void => {
    io.emit("stats:updated", stats);
  };

  const start = (): Promise<void> =>
    new Promise((resolve) => {
      httpServer.listen(config.port, () => {
        console.log(
          `[Server] Express & Socket.io listening on http://localhost:${config.port}`
        );
        resolve();
      });
    });

  const close = (): Promise<void> =>
    new Promise((resolve) => {
      io.close(() => {
        httpServer.close(() => resolve());
      });
    });

  return {
    io,
    httpServer,
    broadcastState,
    broadcastSyncTick,
    broadcastStats,
    start,
    close,
  };
}
