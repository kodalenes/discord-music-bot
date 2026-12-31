import { randomUUID } from "node:crypto";
import type { Response as ExpressResponse } from "express";
import {
  Client,
  GatewayIntentBits,
  type VoiceBasedChannel,
  type VoiceState,
} from "discord.js";
import {
  Connectors,
  LoadType,
  Shoukaku,
  type FilterOptions,
  type Node,
  type NodeOption,
  type Player,
  type Track as LavalinkTrack,
} from "shoukaku";
import { config } from "../config.js";
import type {
  AudioFilterPreset,
  AutoPlaylist,
  CustomAudioSettings,
  DislikedTrack,
  LikedTrack,
  ListeningStats,
  LoopMode,
  PlayerState,
  QueueTrack,
  ReorderPayload,
  SearchTrackResult,
  SyncTickPayload,
  VoiceChannelInfo,
} from "../types.js";
import {
  extractVideoId,
  normalizeMetaKey,
  StatsStore,
  type ListeningAnalysisProfile,
} from "./StatsStore.js";
import { YoutubeBrowseService } from "./YoutubeBrowseService.js";
import { AutoDjMixer, type DjLiveState } from "./dj/AutoDjMixer.js";
import {
  analyzeTrackForDj,
  computeDjCompatibility,
  type TrackDjAnalysis,
} from "./dj/TrackAnalyzer.js";

const URL_REGEX = /^https?:\/\//i;
const EMPTY_CHANNEL_LEAVE_MS = 5 * 60 * 1000;

const DEFAULT_AUDIO_SETTINGS: CustomAudioSettings = {
  preset: "off",
  eqBands: [0, 0, 0, 0, 0, 0],
  speed: 1.0,
  pitch: 1.0,
  rotationHz: 0,
  lowPass: 0,
  tremolo: false,
  karaoke: false,
};

const PRESET_AUDIO_SETTINGS: Record<
  Exclude<AudioFilterPreset, "custom">,
  CustomAudioSettings
> = {
  off: { ...DEFAULT_AUDIO_SETTINGS },
  studio: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "studio",
    // Tight sub warmth, 250Hz mud dip, crisp presence & air
    eqBands: [0.12, 0.08, -0.05, 0.04, 0.11, 0.14],
  },
  vocal: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "vocal",
    eqBands: [-0.08, -0.04, 0.04, 0.16, 0.14, 0.06],
  },
  bassboost: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "bassboost",
    eqBands: [0.24, 0.2, -0.04, 0.02, 0.06, 0.08],
  },
  subbass: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "subbass",
    eqBands: [0.34, 0.24, -0.06, 0, 0.04, 0.04],
  },
  nightcore: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "nightcore",
    eqBands: [0.06, 0.04, -0.02, 0.04, 0.08, 0.1],
    speed: 1.16,
    pitch: 1.16,
  },
  vaporwave: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "vaporwave",
    eqBands: [0.12, 0.09, 0.03, 0, -0.05, -0.09],
    speed: 0.86,
    pitch: 0.84,
    lowPass: 6,
  },
  "8d": {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "8d",
    eqBands: [0.08, 0.06, -0.03, 0.03, 0.08, 0.1],
    rotationHz: 0.14,
  },
  lofi: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "lofi",
    eqBands: [0.12, 0.09, 0.04, -0.03, -0.1, -0.18],
    lowPass: 10,
  },
  rock: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "rock",
    eqBands: [0.16, 0.11, -0.07, 0.06, 0.15, 0.18],
  },
  pop: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "pop",
    eqBands: [0.08, 0.1, -0.02, 0.11, 0.14, 0.12],
  },
  club: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "club",
    eqBands: [0.22, 0.18, -0.05, 0.03, 0.12, 0.16],
  },
  soft: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "soft",
    eqBands: [0.08, 0.04, 0, -0.02, -0.08, -0.14],
    lowPass: 5,
  },
  karaoke: {
    ...DEFAULT_AUDIO_SETTINGS,
    preset: "karaoke",
    karaoke: true,
  },
};

/**
 * Smoothly interpolates the 6 studio sliders onto Lavalink's 15 logarithmic
 * equalizer bands (0..14) with automatic anti-clipping headroom protection.
 */
function buildSmoothLavalinkEqualizer(
  sliders: [number, number, number, number, number, number]
): { band: number; gain: number }[] {
  // Studio anchor positions across Lavalink's 0..14 band scale:
  // 0:25Hz 1:40Hz 2:63Hz 3:100Hz 4:160Hz 5:250Hz 6:400Hz 7:630Hz 8:1kHz 9:1.6kHz 10:2.5kHz 11:4kHz 12:6.3kHz 13:10kHz 14:16kHz
  const anchors = [1, 3, 5, 8, 11, 13.5];

  const sampleAt = (pos: number): number => {
    if (pos <= anchors[0]) return sliders[0];
    if (pos >= anchors[anchors.length - 1]) return sliders[sliders.length - 1];
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (pos >= a && pos <= b) {
        const t = (pos - a) / (b - a);
        // Cosine interpolation avoids sharp frequency-band steps
        const mu = (1 - Math.cos(t * Math.PI)) * 0.5;
        return sliders[i] * (1 - mu) + sliders[i + 1] * mu;
      }
    }
    return 0;
  };

  const rawBands = Array.from({ length: 15 }, (_, band) => sampleAt(band));

  // Anti-clipping headroom protection: keep positive peaks clean below distortion
  const maxGain = Math.max(...rawBands);
  const headroomOffset = maxGain > 0.24 ? Math.min(0.16, (maxGain - 0.24) * 0.65) : 0;

  return rawBands.map((g, band) => {
    const balanced = Math.max(-0.25, Math.min(0.5, g - headroomOffset));
    return {
      band,
      gain: Math.round(balanced * 1000) / 1000,
    };
  });
}

export class MusicManager {
  private readonly client: Client;
  private readonly shoukaku: Shoukaku;
  private player: Player | null = null;

  private currentTrack: QueueTrack | null = null;
  private queue: QueueTrack[] = [];
  private history: QueueTrack[] = [];
  private loopMode: LoopMode = "off";
  private autoplay = false;
  private audioFilter: AudioFilterPreset = "off";
  private audioSettings: CustomAudioSettings = {
    ...DEFAULT_AUDIO_SETTINGS,
    eqBands: [...DEFAULT_AUDIO_SETTINGS.eqBands],
  };
  private sessionPlayCount = 0;
  private paused = false;
  private volume = 80;
  private readonly browseService = new YoutubeBrowseService();
  private readonly statsStore = new StatsStore();
  private dislikedVideoIds = new Set<string>();
  private trackStartTimestamp = 0;
  private pausedPositionMs = 0;
  private lastLavalinkPositionMs: number | null = null;
  private lastLavalinkUpdateAt = 0;
  private voicePingMs = 0;

  private discordReady = false;
  private nodeReady = false;
  private isJoining = false;
  private rejoinTimer: NodeJS.Timeout | null = null;
  private emptyChannelTimer: NodeJS.Timeout | null = null;

  // Level-3 Auto-DJ 2-Deck Mixer state
  private djMixEnabled = true;
  private djStreamActive = false;
  private djStreamId = randomUUID();
  private djState: DjLiveState = {
    phase: "idle",
    progress: 0,
    activeBpm: null,
    activeKey: null,
    nextBpm: null,
    nextKey: null,
    nextTitle: null,
    nextArtist: null,
    nextThumbnail: null,
    tempoMatched: false,
    bassSwapped: false,
  };
  private readonly djMixer: AutoDjMixer;

  private readonly onStateChange: (state: PlayerState) => void;
  private readonly onStatsChange?: (stats: ListeningStats) => void;
  private readonly onSyncTick?: (payload: SyncTickPayload) => void;

  constructor(
    onStateChange: (state: PlayerState) => void,
    onStatsChange?: (stats: ListeningStats) => void,
    onSyncTick?: (payload: SyncTickPayload) => void
  ) {
    this.onStateChange = onStateChange;
    this.onStatsChange = onStatsChange;
    this.onSyncTick = onSyncTick;

    this.djMixer = new AutoDjMixer({
      getNextTrackForMix: (current) => this.resolveNextTrackForDjMix(current),
      onTrackPromoted: (nextTrack, prevTrack) => {
        if (prevTrack) {
          this.statsStore.recordComplete(prevTrack);
          if (this.loopMode !== "track") {
            this.pushHistory(prevTrack);
            if (this.loopMode === "queue") {
              this.queue.push({ ...prevTrack, id: randomUUID() });
            }
          }
        }
        this.currentTrack = nextTrack;
        this.paused = false;
        this.pausedPositionMs = 0;
        this.trackStartTimestamp = Date.now();
        this.lastLavalinkPositionMs = this.djMixer.getPositionMs();
        this.lastLavalinkUpdateAt = Date.now();
        this.sessionPlayCount += 1;
        const updatedStats = this.statsStore.recordPlay(nextTrack);
        this.onStatsChange?.(updatedStats);
        this.emitState();
        this.emitSyncTick();
      },
      onTrackEndedWithoutNext: (finished) => {
        this.statsStore.recordComplete(finished);
        this.pushHistory(finished);
        this.currentTrack = null;
        this.paused = false;
        this.pausedPositionMs = 0;
        this.djStreamActive = false;
        this.djMixer.stopEngine();
        if (this.player) {
          void this.player.stopTrack().catch(() => {});
        }
        this.emitState();
      },
      onDjStateChange: (state) => {
        this.djState = state;
        this.emitState();
      },
      onPositionTick: (positionMs) => {
        this.lastLavalinkPositionMs = positionMs;
        this.lastLavalinkUpdateAt = Date.now();
        this.emitSyncTick();
      },
    });

    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
      ],
    });

    const nodes: NodeOption[] = [
      {
        name: "main",
        url: `${config.lavalink.host}:${config.lavalink.port}`,
        auth: config.lavalink.password,
        secure: false,
      },
    ];

    this.shoukaku = new Shoukaku(new Connectors.DiscordJS(this.client), nodes, {
      moveOnDisconnect: false,
      resume: false,
      voiceConnectionTimeout: 15,
      reconnectTries: 10,
      reconnectInterval: 5,
    });

    this.registerListeners();
  }

  private registerListeners(): void {
    this.client.once("ready", () => {
      console.log(`[Discord] Logged in as ${this.client.user?.tag}`);
      this.discordReady = true;
      void this.ensureVoiceConnection();
    });

    this.client.on("voiceStateUpdate", (oldState, newState) => {
      this.handleVoiceStateUpdate(oldState, newState);
    });

    this.shoukaku.on("ready", (name) => {
      console.log(`[Lavalink] Node "${name}" is ready.`);
      this.nodeReady = true;
      void this.ensureVoiceConnection();
    });

    this.shoukaku.on("error", (name, error) => {
      console.error(`[Lavalink] Node "${name}" error:`, error);
    });

    this.shoukaku.on("close", (name, code, reason) => {
      console.warn(
        `[Lavalink] Node "${name}" closed (code=${code}, reason=${reason}).`
      );
      this.nodeReady = false;
    });

    this.shoukaku.on("disconnect", (name, count) => {
      console.warn(
        `[Lavalink] Node "${name}" disconnected (${count} players affected).`
      );
      this.nodeReady = false;
      this.player = null;
      this.clearEmptyChannelTimer();
    });
  }

  public async start(): Promise<void> {
    await this.client.login(config.discord.botToken);
  }

  public async destroy(): Promise<void> {
    if (this.rejoinTimer) {
      clearTimeout(this.rejoinTimer);
      this.rejoinTimer = null;
    }
    this.clearEmptyChannelTimer();

    if (this.player) {
      try {
        await this.shoukaku.leaveVoiceChannel(config.discord.guildId);
      } catch {
        // Ignore leave errors during shutdown
      }
      this.player = null;
    }

    this.client.destroy();
  }

  private handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void {
    const botId = this.client.user?.id;
    if (!botId) return;

    const targetGuildId = config.discord.guildId;
    const targetChannelId = config.discord.voiceChannelId;

    if (newState.guild.id !== targetGuildId && oldState.guild.id !== targetGuildId) {
      return;
    }

    // Bot itself was disconnected or moved out of the target voice channel
    if (newState.id === botId && newState.channelId !== targetChannelId) {
      console.warn("[Voice] Bot disconnected from target voice channel.");
      this.player = null;
      this.clearEmptyChannelTimer();
      if (this.hasHumanUsersInTargetChannel()) {
        this.scheduleRejoin();
      }
      return;
    }

    // A human user joined the target voice channel while bot is not connected
    if (
      newState.id !== botId &&
      !newState.member?.user.bot &&
      newState.channelId === targetChannelId &&
      !this.player
    ) {
      this.clearEmptyChannelTimer();
      this.scheduleRejoin();
    }

    if (
      oldState.channelId === targetChannelId ||
      newState.channelId === targetChannelId
    ) {
      this.syncEmptyChannelLeaveTimer();
      this.emitState();
    }
  }

  private clearEmptyChannelTimer(): void {
    if (this.emptyChannelTimer) {
      clearTimeout(this.emptyChannelTimer);
      this.emptyChannelTimer = null;
    }
  }

  private syncEmptyChannelLeaveTimer(): void {
    if (!this.discordReady || !this.player) {
      this.clearEmptyChannelTimer();
      return;
    }

    if (this.hasHumanUsersInTargetChannel()) {
      if (this.emptyChannelTimer) {
        console.log("[Voice] Listener joined channel; cancelled auto-leave timer.");
      }
      this.clearEmptyChannelTimer();
      return;
    }

    if (this.emptyChannelTimer) return;

    console.log(
      "[Voice] Channel has no listeners. Will leave in 5 minutes if nobody joins."
    );
    this.emptyChannelTimer = setTimeout(() => {
      this.emptyChannelTimer = null;
      void this.leaveIfChannelEmpty();
    }, EMPTY_CHANNEL_LEAVE_MS);
  }

  private async leaveIfChannelEmpty(): Promise<void> {
    if (!this.player || this.hasHumanUsersInTargetChannel()) return;

    console.log(
      "[Voice] No listeners left in channel for 5 minutes. Leaving voice channel."
    );

    const activePlayer = this.player;
    this.player = null;

    if (this.currentTrack) {
      this.pushHistory(this.currentTrack);
      this.currentTrack = null;
      this.paused = false;
      this.pausedPositionMs = 0;
      this.trackStartTimestamp = 0;
    }

    try {
      await activePlayer.stopTrack();
    } catch {
      // Ignore stop error before leaving
    }

    try {
      await this.shoukaku.leaveVoiceChannel(config.discord.guildId);
    } catch (error) {
      console.warn("[Voice] Error while leaving empty channel:", error);
    }

    this.emitState();
  }

  private hasHumanUsersInTargetChannel(): boolean {
    const guild = this.client.guilds.cache.get(config.discord.guildId);
    const channel = guild?.channels.cache.get(
      config.discord.voiceChannelId
    ) as VoiceBasedChannel | undefined;

    if (!channel || !channel.isVoiceBased()) return false;
    return channel.members.some((member) => !member.user.bot);
  }

  private scheduleRejoin(delayMs = 2000): void {
    if (this.rejoinTimer) return;
    this.rejoinTimer = setTimeout(() => {
      this.rejoinTimer = null;
      void this.ensureVoiceConnection();
    }, delayMs);
  }

  public async ensureVoiceConnection(): Promise<Player | null> {
    if (!this.discordReady || !this.nodeReady) return null;
    if (this.player) return this.player;
    if (this.isJoining) return null;

    this.isJoining = true;
    try {
      const guild = this.client.guilds.cache.get(config.discord.guildId);
      if (!guild) {
        console.error(
          `[Voice] Target guild ${config.discord.guildId} not found in cache.`
        );
        return null;
      }

      const channel = guild.channels.cache.get(config.discord.voiceChannelId);
      if (!channel || !channel.isVoiceBased()) {
        console.error(
          `[Voice] Target voice channel ${config.discord.voiceChannelId} not found or not voice-based.`
        );
        return null;
      }

      const me = guild.members.me ?? (await guild.members.fetchMe());
      const perms = channel.permissionsFor(me);
      if (!perms.has(["ViewChannel", "Connect", "Speak"])) {
        console.error(
          `[Voice] Missing permissions in "${channel.name}" (${channel.id}). Required: ViewChannel, Connect, Speak.`
        );
        return null;
      }

      console.log(
        `[Voice] Connecting to "${channel.name}" (${channel.id}) in "${guild.name}"...`
      );

      const player = await this.shoukaku.joinVoiceChannel({
        guildId: guild.id,
        channelId: channel.id,
        shardId: guild.shardId,
        deaf: true,
      });

      this.attachPlayerEvents(player);
      await player.setGlobalVolume(this.volume);
      this.player = player;

      console.log(
        `[Voice] Joined "${channel.name}" (${channel.id}) in "${guild.name}".`
      );

      this.syncEmptyChannelLeaveTimer();

      // Resume playback if a track was queued while disconnected
      if (!this.currentTrack && this.queue.length > 0) {
        await this.playNext();
      }

      return player;
    } catch (error) {
      console.error("[Voice] Failed to join voice channel:", error);
      if (this.hasHumanUsersInTargetChannel()) {
        this.scheduleRejoin(5000);
      }
      return null;
    } finally {
      this.isJoining = false;
    }
  }

  private attachPlayerEvents(player: Player): void {
    player.on("start", () => {
      if (this.djStreamActive) {
        this.emitState();
        this.emitSyncTick();
        return;
      }
      this.paused = false;
      this.trackStartTimestamp = Date.now();
      this.pausedPositionMs = 0;
      this.lastLavalinkPositionMs = 0;
      this.lastLavalinkUpdateAt = Date.now();
      this.sessionPlayCount += 1;
      if (this.currentTrack) {
        const updatedStats = this.statsStore.recordPlay(this.currentTrack);
        this.onStatsChange?.(updatedStats);
      }
      this.emitState();
      this.emitSyncTick();
    });

    player.on("update", (data) => {
      if (typeof data.state?.ping === "number" && data.state.ping >= 0) {
        this.voicePingMs = Math.round(data.state.ping);
      }
      if (!this.currentTrack) return;
      // In Auto-DJ mode, exact track position comes from AutoDjMixer's PCM sample counter
      if (this.djStreamActive) return;
      if (typeof data.state?.position === "number" && Number.isFinite(data.state.position)) {
        const now = Date.now();
        const pos = Math.max(0, data.state.position);
        const maxMs =
          this.currentTrack.duration > 0
            ? this.currentTrack.duration * 1000
            : Number.POSITIVE_INFINITY;
        this.lastLavalinkPositionMs = Math.min(pos, maxMs);
        // Use Lavalink's exact sample timestamp when clocks match within ±2s
        const stateTime =
          typeof data.state.time === "number" &&
          Math.abs(now - data.state.time) < 2000
            ? data.state.time
            : now;
        this.lastLavalinkUpdateAt = stateTime;
        if (this.paused) {
          this.pausedPositionMs = this.lastLavalinkPositionMs;
        }
        this.emitSyncTick();
      }
    });

    player.on("end", (reason) => {
      if (reason.reason === "replaced") return;
      if (this.djStreamActive) {
        this.djStreamActive = false;
        return;
      }
      if (reason.reason === "finished" && this.currentTrack) {
        this.statsStore.recordComplete(this.currentTrack);
      }
      void this.playNext();
    });

    player.on("exception", (error) => {
      console.error("[Player] Track exception:", error);
      void this.playNext();
    });

    player.on("stuck", (data) => {
      console.warn(`[Player] Track stuck (${data.thresholdMs}ms), skipping.`);
      void this.playNext();
    });

    player.on("closed", (data) => {
      console.warn(
        `[Player] Voice WebSocket closed (code=${data.code}, reason=${data.reason}).`
      );
      this.player = null;
      this.clearEmptyChannelTimer();
      if (this.hasHumanUsersInTargetChannel()) {
        this.scheduleRejoin();
      }
    });
  }

  private getNode(): Node {
    const node = this.shoukaku.options.nodeResolver(this.shoukaku.nodes);
    if (!node) {
      throw new Error("No available Lavalink nodes.");
    }
    return node;
  }

  private toSearchResult(track: LavalinkTrack): SearchTrackResult {
    return {
      id: track.info.identifier,
      title: track.info.title,
      artist: track.info.author,
      duration: Math.floor(track.info.length / 1000),
      thumbnail:
        track.info.artworkUrl ||
        (track.info.sourceName === "youtube"
          ? `https://i.ytimg.com/vi/${track.info.identifier}/hqdefault.jpg`
          : ""),
      uri: track.info.uri || "",
    };
  }

  private toQueueTrack(
    track: LavalinkTrack,
    requester = "Web"
  ): QueueTrack {
    return {
      id: randomUUID(),
      encoded: track.encoded,
      title: track.info.title,
      artist: track.info.author,
      duration: Math.floor(track.info.length / 1000),
      thumbnail:
        track.info.artworkUrl ||
        (track.info.sourceName === "youtube"
          ? `https://i.ytimg.com/vi/${track.info.identifier}/hqdefault.jpg`
          : ""),
      uri: track.info.uri || "",
      requester,
    };
  }

  public async search(query: string): Promise<SearchTrackResult[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const node = this.getNode();

    if (URL_REGEX.test(trimmed)) {
      const res = await node.rest.resolve(trimmed);
      if (!res) return [];
      if (res.loadType === LoadType.TRACK) {
        return [this.toSearchResult(res.data)];
      }
      if (res.loadType === LoadType.PLAYLIST) {
        return res.data.tracks.slice(0, 15).map((t) => this.toSearchResult(t));
      }
      if (res.loadType === LoadType.SEARCH) {
        return res.data.slice(0, 15).map((t) => this.toSearchResult(t));
      }
      return [];
    }

    // Prioritize YouTube Music (ytmsearch:) with fallback to YouTube (ytsearch:)
    const ytmRes = await node.rest.resolve(`ytmsearch:${trimmed}`);
    if (ytmRes && ytmRes.loadType === LoadType.SEARCH && ytmRes.data.length > 0) {
      return ytmRes.data.slice(0, 10).map((t) => this.toSearchResult(t));
    }

    const ytRes = await node.rest.resolve(`ytsearch:${trimmed}`);
    if (ytRes && ytRes.loadType === LoadType.SEARCH && ytRes.data.length > 0) {
      return ytRes.data.slice(0, 10).map((t) => this.toSearchResult(t));
    }

    return [];
  }

  public async addTrack(
    uriOrQuery: string,
    requester = "Web",
    insertAtFront = false
  ): Promise<void> {
    const trimmed = uriOrQuery.trim();
    if (!trimmed) {
      throw new Error("Track URI or query is required.");
    }

    const node = this.getNode();
    let res = URL_REGEX.test(trimmed)
      ? await node.rest.resolve(trimmed)
      : await node.rest.resolve(`ytmsearch:${trimmed}`);

    if (
      !URL_REGEX.test(trimmed) &&
      (!res || res.loadType === LoadType.EMPTY || res.loadType === LoadType.ERROR)
    ) {
      res = await node.rest.resolve(`ytsearch:${trimmed}`);
    }

    if (!res || res.loadType === LoadType.EMPTY) {
      throw new Error("No tracks found.");
    }

    if (res.loadType === LoadType.ERROR) {
      throw new Error(res.data.message || "Failed to load track.");
    }

    const newTracks: QueueTrack[] = [];
    if (res.loadType === LoadType.TRACK) {
      newTracks.push(this.toQueueTrack(res.data, requester));
    } else if (res.loadType === LoadType.PLAYLIST) {
      for (const track of res.data.tracks) {
        newTracks.push(this.toQueueTrack(track, requester));
      }
    } else if (res.loadType === LoadType.SEARCH) {
      const first = res.data[0];
      if (!first) throw new Error("No tracks found.");
      newTracks.push(this.toQueueTrack(first, requester));
    }

    if (insertAtFront && this.currentTrack) {
      this.queue.unshift(...newTracks);
    } else {
      this.queue.push(...newTracks);
    }

    if (!this.currentTrack) {
      await this.playNext();
    } else {
      this.emitState();
    }
  }

  public async addTracks(uris: string[], requester = "Web"): Promise<void> {
    const cleanUris = uris.map((u) => u.trim()).filter(Boolean);
    if (cleanUris.length === 0) return;

    const first = cleanUris[0];
    if (first) {
      await this.addTrack(first, requester);
    }

    // Resolve remaining tracks sequentially without blocking initial playback
    for (const uri of cleanUris.slice(1)) {
      try {
        await this.addTrack(uri, requester);
      } catch (err) {
        console.warn("[Queue] Skipped track during batch add:", uri, err);
      }
    }
  }

  public async playNow(payload: {
    trackId?: string;
    uri?: string;
    requester?: string;
  }): Promise<void> {
    let target: QueueTrack | null = null;
    const requesterName = payload.requester?.trim() || "Web";

    if (payload.trackId) {
      const idx = this.queue.findIndex((t) => t.id === payload.trackId);
      if (idx === -1) {
        const histIdx = this.history.findIndex((t) => t.id === payload.trackId);
        if (histIdx === -1) return;
        const histTrack = this.history[histIdx];
        if (!histTrack) return;
        target = { ...histTrack, id: randomUUID(), requester: requesterName };
      } else {
        const [removed] = this.queue.splice(idx, 1);
        target = removed ?? null;
      }
    } else if (payload.uri) {
      const node = this.getNode();
      const res = await node.rest.resolve(payload.uri.trim());
      if (res && res.loadType === LoadType.TRACK) {
        target = this.toQueueTrack(res.data, requesterName);
      } else if (
        res &&
        res.loadType === LoadType.SEARCH &&
        res.data[0]
      ) {
        target = this.toQueueTrack(res.data[0], requesterName);
      }
    }

    if (!target) return;

    if (this.currentTrack) {
      this.pushHistory(this.currentTrack);
    }

    const player = await this.ensureVoiceConnection();
    if (!player) {
      this.queue.unshift(target);
      this.emitState();
      return;
    }

    this.currentTrack = target;
    this.paused = false;
    this.pausedPositionMs = 0;
    this.trackStartTimestamp = Date.now();
    this.lastLavalinkPositionMs = 0;
    this.lastLavalinkUpdateAt = Date.now();
    await this.startTrackPlayback(player, target, {
      quickMix: this.djStreamActive,
    });
    this.emitState();
  }

  public attachDjHttpClient(res: ExpressResponse): void {
    this.djMixer.attachHttpClient(res);
  }

  public async setDjMix(payload: {
    enabled?: boolean;
    crossfadeSec?: number;
  }): Promise<void> {
    if (typeof payload.crossfadeSec === "number" && Number.isFinite(payload.crossfadeSec)) {
      this.djMixer.crossfadeSec = Math.max(3, Math.min(14, Math.round(payload.crossfadeSec)));
    }

    const prevEnabled = this.djMixEnabled;
    if (typeof payload.enabled === "boolean") {
      this.djMixEnabled = payload.enabled;
    }

    if (
      prevEnabled !== this.djMixEnabled &&
      this.currentTrack &&
      this.player
    ) {
      const resumeSec = Math.max(0, this.getCurrentPositionMs() / 1000);
      await this.startTrackPlayback(this.player, this.currentTrack, {
        quickMix: false,
        startSec: resumeSec,
      });
    } else if (!this.djMixEnabled && this.djStreamActive) {
      this.djStreamActive = false;
      this.djMixer.stopEngine();
    }

    this.emitState();
  }

  public async smartSortQueue(): Promise<number> {
    if (this.queue.length < 2) return this.queue.length;

    const limit = Math.min(12, this.queue.length);
    const head = this.queue.slice(0, limit);
    const tail = this.queue.slice(limit);

    const anchorVid = this.currentTrack
      ? extractVideoId(this.currentTrack.uri)
      : null;

    const [anchorAnalysis, ...headAnalyses] = await Promise.all([
      anchorVid ? analyzeTrackForDj(anchorVid) : Promise.resolve(null),
      ...head.map((t) => {
        const vid = extractVideoId(t.uri);
        return vid ? analyzeTrackForDj(vid) : Promise.resolve(null);
      }),
    ]);

    const pool = head.map((track, idx) => ({
      track,
      analysis: headAnalyses[idx] as TrackDjAnalysis | null,
    }));

    const ordered: QueueTrack[] = [];
    let currentRef: TrackDjAnalysis | null = anchorAnalysis;

    while (pool.length > 0) {
      if (!currentRef) {
        const first = pool.shift()!;
        ordered.push(first.track);
        currentRef = first.analysis;
        continue;
      }

      let bestIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        const score = cand.analysis
          ? computeDjCompatibility(currentRef, cand.analysis)
          : 0.35;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      const [picked] = pool.splice(bestIdx, 1);
      ordered.push(picked.track);
      if (picked.analysis) {
        currentRef = picked.analysis;
      }
    }

    this.queue = [...ordered, ...tail];
    this.emitState();
    return ordered.length;
  }

  private async resolveNextTrackForDjMix(
    current: QueueTrack
  ): Promise<QueueTrack | null> {
    if (this.loopMode === "track") {
      return current;
    }

    const fromQueue = this.queue.shift() ?? null;
    if (fromQueue) {
      this.emitState();
      return fromQueue;
    }

    if (this.autoplay) {
      try {
        const excludeIds = [
          extractVideoId(current.uri) || "",
          ...this.history.map((t) => extractVideoId(t.uri) || ""),
          ...this.dislikedVideoIds,
        ].filter(Boolean);

        const similar = await this.browseService.getSimilarTracks({
          uri: current.uri,
          title: current.title,
          artist: current.artist,
          excludeIds,
        });

        const node = this.getNode();
        for (const candidate of similar) {
          const res = await node.rest.resolve(candidate.uri);
          if (res && res.loadType === LoadType.TRACK) {
            return this.toQueueTrack(res.data, "Autoplay (DJ)");
          }
        }
      } catch (err) {
        console.warn("[AutoDJ Autoplay] Failed to load similar track:", err);
      }
    }

    return null;
  }

  private async startTrackPlayback(
    player: Player,
    track: QueueTrack,
    options?: { quickMix?: boolean; startSec?: number }
  ): Promise<void> {
    const videoId = extractVideoId(track.uri);
    const startSec = options?.startSec ?? 0;

    if (this.djMixEnabled && videoId) {
      try {
        if (!this.djMixer.isRunning()) {
          this.djMixer.startEngine();
        }

        const loaded =
          options?.quickMix && this.djStreamActive
            ? await this.djMixer.quickMixToTrack(track)
            : await this.djMixer.loadTrackImmediate(track, startSec);

        if (loaded) {
          if (!this.djStreamActive) {
            this.djStreamId = randomUUID();
            const streamUrl = `http://127.0.0.1:${config.port}/internal/dj-stream/${this.djStreamId}.ogg`;
            const node = this.getNode();
            const resolved = await node.rest.resolve(streamUrl);
            if (resolved && resolved.loadType === LoadType.TRACK) {
              this.djStreamActive = true;
              await player.playTrack({
                track: { encoded: resolved.data.encoded },
              });
            } else {
              throw new Error("Lavalink failed to resolve internal DJ stream");
            }
          }
          this.sessionPlayCount += 1;
          const updatedStats = this.statsStore.recordPlay(track);
          this.onStatsChange?.(updatedStats);
          this.lastLavalinkPositionMs = Math.round(startSec * 1000);
          this.lastLavalinkUpdateAt = Date.now();
          this.emitSyncTick();
          return;
        }
      } catch (err) {
        console.warn(
          "[AutoDJ] Falling back to direct Lavalink playback:",
          err instanceof Error ? err.message : err
        );
      }
    }

    if (this.djStreamActive) {
      this.djStreamActive = false;
      this.djMixer.stopEngine();
    }
    await player.playTrack({
      track: { encoded: track.encoded },
      position: startSec > 0 ? Math.floor(startSec * 1000) : undefined,
    });
  }

  private pushHistory(track: QueueTrack): void {
    this.history.unshift(track);
    if (this.history.length > 25) {
      this.history.length = 25;
    }
  }

  private async playNext(quickMix = false): Promise<void> {
    const finished = this.currentTrack;

    if (finished && this.loopMode === "track") {
      const player = await this.ensureVoiceConnection();
      if (player) {
        this.paused = false;
        this.pausedPositionMs = 0;
        this.trackStartTimestamp = Date.now();
        this.lastLavalinkPositionMs = 0;
        this.lastLavalinkUpdateAt = Date.now();
        await this.startTrackPlayback(player, finished, { quickMix });
        this.emitState();
        return;
      }
    }

    if (finished) {
      this.pushHistory(finished);
      if (this.loopMode === "queue") {
        this.queue.push({ ...finished, id: randomUUID() });
      }
    }

    let next = this.queue.shift() ?? null;

    // Autoplay: when queue is empty and autoplay is enabled, find a genuinely similar track
    if (!next && this.autoplay && finished) {
      try {
        const excludeIds = [
          ...this.history
            .map((t) => extractVideoId(t.uri) || "")
            .filter(Boolean),
          ...this.dislikedVideoIds,
        ];

        const similar = await this.browseService.getSimilarTracks({
          uri: finished.uri,
          title: finished.title,
          artist: finished.artist,
          excludeIds,
        });

        const node = this.getNode();
        for (const candidate of similar) {
          const res = await node.rest.resolve(candidate.uri);
          if (res && res.loadType === LoadType.TRACK) {
            next = this.toQueueTrack(res.data, "Autoplay (Benzer)");
            break;
          }
        }
      } catch (err) {
        console.warn("[Autoplay] Failed to load similar track:", err);
      }
    }

    this.currentTrack = next;
    this.paused = false;
    this.pausedPositionMs = 0;

    if (!next) {
      this.trackStartTimestamp = 0;
      this.lastLavalinkPositionMs = null;
      this.lastLavalinkUpdateAt = 0;
      this.emitState();
      return;
    }

    const player = await this.ensureVoiceConnection();
    if (!player) {
      // Put track back at the front if voice connection is not ready yet
      this.queue.unshift(next);
      this.currentTrack = null;
      this.lastLavalinkPositionMs = null;
      this.lastLavalinkUpdateAt = 0;
      this.emitState();
      return;
    }

    this.trackStartTimestamp = Date.now();
    this.lastLavalinkPositionMs = 0;
    this.lastLavalinkUpdateAt = Date.now();
    await this.startTrackPlayback(player, next, {
      quickMix: quickMix && this.djStreamActive,
    });
    this.emitState();
  }

  public async previous(): Promise<void> {
    const prevTrack = this.history.shift();
    if (!prevTrack) return;

    if (this.currentTrack) {
      this.queue.unshift(this.currentTrack);
    }

    const player = await this.ensureVoiceConnection();
    if (!player) {
      this.queue.unshift(prevTrack);
      this.emitState();
      return;
    }

    this.currentTrack = prevTrack;
    this.paused = false;
    this.pausedPositionMs = 0;
    this.trackStartTimestamp = Date.now();
    this.lastLavalinkPositionMs = 0;
    this.lastLavalinkUpdateAt = Date.now();
    await this.startTrackPlayback(player, prevTrack, {
      quickMix: this.djStreamActive,
    });
    this.emitState();
  }

  public shuffle(): void {
    if (this.queue.length < 2) return;
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = this.queue[i];
      const swap = this.queue[j];
      if (temp && swap) {
        this.queue[i] = swap;
        this.queue[j] = temp;
      }
    }
    this.emitState();
  }

  public setLoop(mode?: LoopMode): LoopMode {
    if (mode) {
      this.loopMode = mode;
    } else {
      const order: LoopMode[] = ["off", "queue", "track"];
      const nextIdx = (order.indexOf(this.loopMode) + 1) % order.length;
      this.loopMode = order[nextIdx] ?? "off";
    }
    this.emitState();
    return this.loopMode;
  }

  public setAutoplay(enabled?: boolean): boolean {
    this.autoplay = enabled !== undefined ? enabled : !this.autoplay;
    this.emitState();
    return this.autoplay;
  }

  public async setAudioFilter(preset: AudioFilterPreset): Promise<void> {
    if (preset === "custom") {
      await this.setAudioSettings(this.audioSettings);
      return;
    }
    const presetConfig = PRESET_AUDIO_SETTINGS[preset] ?? DEFAULT_AUDIO_SETTINGS;
    await this.setAudioSettings({
      ...presetConfig,
      eqBands: [...presetConfig.eqBands],
    });
  }

  public async setAudioSettings(settings: CustomAudioSettings): Promise<void> {
    const clamp = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));

    const eqBands: [number, number, number, number, number, number] = [
      clamp(settings.eqBands[0] ?? 0, -0.25, 0.5),
      clamp(settings.eqBands[1] ?? 0, -0.25, 0.5),
      clamp(settings.eqBands[2] ?? 0, -0.25, 0.5),
      clamp(settings.eqBands[3] ?? 0, -0.25, 0.5),
      clamp(settings.eqBands[4] ?? 0, -0.25, 0.5),
      clamp(settings.eqBands[5] ?? 0, -0.25, 0.5),
    ];

    this.audioSettings = {
      preset: settings.preset || "custom",
      eqBands,
      speed: clamp(settings.speed ?? 1, 0.5, 1.5),
      pitch: clamp(settings.pitch ?? 1, 0.5, 1.5),
      rotationHz: clamp(settings.rotationHz ?? 0, 0, 0.5),
      lowPass: clamp(settings.lowPass ?? 0, 0, 30),
      tremolo: Boolean(settings.tremolo),
      karaoke: Boolean(settings.karaoke),
    };
    this.audioFilter = this.audioSettings.preset;

    await this.applyAudioSettingsToPlayer();
    this.emitState();
  }

  private async applyAudioSettingsToPlayer(): Promise<void> {
    if (!this.player) return;
    const s = this.audioSettings;

    const hasEq = s.eqBands.some((g) => Math.abs(g) > 0.005);
    const hasTimescale =
      Math.abs(s.speed - 1.0) > 0.01 || Math.abs(s.pitch - 1.0) > 0.01;
    const hasRotation = s.rotationHz > 0.01;
    const hasLowPass = s.lowPass > 0.5;

    if (
      !hasEq &&
      !hasTimescale &&
      !hasRotation &&
      !hasLowPass &&
      !s.tremolo &&
      !s.karaoke
    ) {
      await this.player.setFilters({});
      return;
    }

    const filters: FilterOptions = {};

    if (hasEq) {
      filters.equalizer = buildSmoothLavalinkEqualizer(s.eqBands);
    }

    if (hasTimescale) {
      filters.timescale = {
        speed: s.speed,
        pitch: s.pitch,
        rate: 1.0,
      };
    }

    if (hasRotation) {
      filters.rotation = { rotationHz: s.rotationHz };
    }

    if (hasLowPass) {
      filters.lowPass = { smoothing: s.lowPass };
    }

    if (s.tremolo) {
      filters.tremolo = { frequency: 4.0, depth: 0.35 };
    }

    if (s.karaoke) {
      filters.karaoke = {
        level: 1.0,
        monoLevel: 1.0,
        filterBand: 220.0,
        filterWidth: 100.0,
      };
    }

    await this.player.setFilters(filters);
  }

  public removeTrack(trackId: string): void {
    const index = this.queue.findIndex((t) => t.id === trackId);
    if (index === -1) return;
    this.queue.splice(index, 1);
    this.emitState();
  }

  public reorderTrack(payload: ReorderPayload): void {
    let from = payload.fromIndex;
    let to = payload.toIndex;

    if (
      (from === undefined || to === undefined) &&
      payload.trackId &&
      payload.direction
    ) {
      const idx = this.queue.findIndex((t) => t.id === payload.trackId);
      if (idx === -1) return;
      from = idx;
      to = payload.direction === "up" ? idx - 1 : idx + 1;
    }

    if (
      from === undefined ||
      to === undefined ||
      from < 0 ||
      to < 0 ||
      from >= this.queue.length ||
      to >= this.queue.length ||
      from === to
    ) {
      return;
    }

    const [moved] = this.queue.splice(from, 1);
    if (!moved) return;
    this.queue.splice(to, 0, moved);
    this.emitState();
  }

  public async togglePause(): Promise<void> {
    if (!this.player || !this.currentTrack) return;

    const nextPaused = !this.paused;
    if (nextPaused) {
      this.pausedPositionMs = this.getCurrentPositionMs();
      this.lastLavalinkPositionMs = this.pausedPositionMs;
      this.lastLavalinkUpdateAt = Date.now();
    } else {
      this.trackStartTimestamp = Date.now() - this.pausedPositionMs;
      this.lastLavalinkPositionMs = this.pausedPositionMs;
      this.lastLavalinkUpdateAt = Date.now();
    }

    if (this.djStreamActive) {
      this.djMixer.setPaused(nextPaused);
    } else {
      await this.player.setPaused(nextPaused);
    }
    this.paused = nextPaused;
    this.emitState();
    this.emitSyncTick();
  }

  public async skip(): Promise<void> {
    if (!this.player || !this.currentTrack) return;
    const playedSeconds = Math.floor(this.getCurrentPositionMs() / 1000);
    this.statsStore.recordSkip(this.currentTrack, playedSeconds);
    if (this.djStreamActive) {
      await this.playNext(true);
      return;
    }
    await this.player.stopTrack();
  }

  public async seek(positionSeconds: number): Promise<void> {
    if (!this.player || !this.currentTrack) return;

    const clampedSec = Math.max(
      0,
      Math.min(positionSeconds, this.currentTrack.duration)
    );
    const positionMs = Math.floor(clampedSec * 1000);

    if (this.djStreamActive) {
      await this.djMixer.seek(clampedSec);
    } else {
      await this.player.seekTo(positionMs);
    }
    if (this.paused) {
      this.pausedPositionMs = positionMs;
    } else {
      this.trackStartTimestamp = Date.now() - positionMs;
    }
    this.lastLavalinkPositionMs = positionMs;
    this.lastLavalinkUpdateAt = Date.now();
    this.emitState();
    this.emitSyncTick();
  }

  public async setVolume(volume: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    this.volume = clamped;
    if (this.player) {
      await this.player.setGlobalVolume(clamped);
    }
    this.emitState();
  }

  public clearQueue(): void {
    if (this.queue.length === 0) return;
    this.queue = [];
    this.emitState();
  }

  public deduplicateQueue(): number {
    if (this.queue.length <= 1) return 0;
    const seen = new Set<string>();
    const unique: QueueTrack[] = [];
    let removedCount = 0;

    for (const track of this.queue) {
      const key = track.uri?.trim()
        ? track.uri.trim().toLowerCase()
        : `${track.title.trim().toLowerCase()}::${track.artist.trim().toLowerCase()}`;
      if (seen.has(key)) {
        removedCount += 1;
      } else {
        seen.add(key);
        unique.push(track);
      }
    }

    if (removedCount > 0) {
      this.queue = unique;
      this.emitState();
    }
    return removedCount;
  }

  private getVoiceChannelInfo(): VoiceChannelInfo | null {
    if (!this.discordReady) return null;
    const guild = this.client.guilds.cache.get(config.discord.guildId);
    const channel = guild?.channels.cache.get(
      config.discord.voiceChannelId
    ) as VoiceBasedChannel | undefined;
    if (!channel || !channel.isVoiceBased()) return null;

    const listenerCount = channel.members.filter((m) => !m.user.bot).size;
    return {
      channelName: channel.name,
      listenerCount,
    };
  }

  private getCurrentPositionMs(): number {
    if (!this.currentTrack) return 0;
    if (this.paused) return this.pausedPositionMs;
    if (this.djStreamActive) {
      return this.djMixer.getPositionMs();
    }
    const speed = this.audioSettings.speed || 1.0;
    const maxMs =
      this.currentTrack.duration > 0
        ? this.currentTrack.duration * 1000
        : Number.POSITIVE_INFINITY;

    if (this.lastLavalinkPositionMs !== null && this.lastLavalinkUpdateAt > 0) {
      const elapsed = Math.max(0, Date.now() - this.lastLavalinkUpdateAt) * speed;
      return Math.max(0, Math.min(this.lastLavalinkPositionMs + elapsed, maxMs));
    }

    if (this.trackStartTimestamp === 0) return 0;
    const elapsed = Math.max(0, Date.now() - this.trackStartTimestamp) * speed;
    return Math.max(0, Math.min(elapsed, maxMs));
  }

  public getSyncTick(): SyncTickPayload | null {
    if (!this.currentTrack) return null;
    return {
      trackId: this.currentTrack.id,
      positionMs: Math.round(this.getCurrentPositionMs()),
      speed: this.audioSettings.speed || 1.0,
      isPlaying: Boolean(this.currentTrack && !this.paused),
      voicePingMs: this.voicePingMs,
      serverTimestamp: Date.now(),
    };
  }

  private emitSyncTick(): void {
    const tick = this.getSyncTick();
    if (tick) {
      this.onSyncTick?.(tick);
    }
  }

  public getState(): PlayerState {
    const positionMs = Math.round(this.getCurrentPositionMs());
    return {
      currentTrack: this.currentTrack,
      queue: [...this.queue],
      history: [...this.history],
      paused: this.paused,
      isPlaying: Boolean(this.currentTrack && !this.paused),
      position: Math.floor(positionMs / 1000),
      positionMs,
      serverTimestamp: Date.now(),
      voicePingMs: this.voicePingMs,
      volume: this.volume,
      loopMode: this.loopMode,
      autoplay: this.autoplay,
      audioFilter: this.audioFilter,
      audioSettings: this.audioSettings,
      djMixEnabled: this.djMixEnabled,
      djCrossfadeSec: this.djMixer.crossfadeSec,
      djState: this.djState,
      sessionPlayCount: this.sessionPlayCount,
      voiceChannel: this.getVoiceChannelInfo(),
    };
  }

  public getStats(): ListeningStats {
    return this.statsStore.getSummary();
  }

  public getAutoPlaylist(
    minPlays?: number,
    dislikedTracks?: DislikedTrack[]
  ): AutoPlaylist {
    return this.statsStore.getAutoPlaylist({ minPlays, dislikedTracks });
  }

  public setDislikedTracks(items: DislikedTrack[]): void {
    const ids = new Set<string>();
    for (const dt of items) {
      const vid = extractVideoId(dt.uri);
      if (vid) ids.add(vid);
    }
    this.dislikedVideoIds = ids;
  }

  public dismissRecommendation(track: {
    id?: string;
    title: string;
    artist: string;
    uri?: string;
  }): void {
    this.statsStore.dismissTrack(track);
  }

  public undismissRecommendation(track: {
    id?: string;
    title: string;
    artist: string;
    uri?: string;
  }): void {
    this.statsStore.undismissTrack(track);
  }

  public getAnalysisProfile(
    likedTracks?: LikedTrack[],
    dislikedTracks?: DislikedTrack[]
  ): ListeningAnalysisProfile {
    const videoIds = new Set<string>();
    const metaKeys = new Set<string>();
    const sessionTracks = [
      ...(this.currentTrack ? [this.currentTrack] : []),
      ...this.queue,
      ...this.history,
    ];
    for (const track of sessionTracks) {
      const vid = extractVideoId(track.uri);
      if (vid) videoIds.add(vid);
      metaKeys.add(normalizeMetaKey(track.title, track.artist));
    }
    return this.statsStore.getAnalysisProfile({
      sessionExcluded: { videoIds, metaKeys },
      likedTracks,
      dislikedTracks,
    });
  }

  private emitState(): void {
    this.onStateChange(this.getState());
  }
}
