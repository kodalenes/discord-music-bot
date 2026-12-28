import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  RefreshCw,
  ExternalLink,
  VolumeOff,
  AlertTriangle,
  MonitorPlay,
  Search,
  Trash2,
  Headphones,
  Minus,
  Plus,
  RotateCcw,
  Captions,
  CaptionsOff,
  Settings2,
  Activity,
  Check,
  ChevronDown,
} from "lucide-react";
import type { PlayerState, VideoSyncSnapshot } from "../types";
import { extractYouTubeVideoId, formatDuration } from "../utils";
import { useActionFeedback } from "./ActionFeedback";

const SYNC_OFFSET_STORAGE_KEY = "muzik_video_sync_offset_ms";
const SYNC_MODE_STORAGE_KEY = "muzik_video_sync_mode";
const VIDEO_QUALITY_STORAGE_KEY = "muzik_video_quality";
const VIDEO_CC_STORAGE_KEY = "muzik_video_cc_enabled";

const SUPPORTED_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const DEADBAND_SECONDS = 0.14;
const NUDGE_RELEASE_SECONDS = 0.08;
const HARD_SEEK_SMART_SECONDS = 1.8;
const HARD_SEEK_HARD_SECONDS = 0.7;
const SEEK_COOLDOWN_MS = 2600;
const INITIAL_SEEK_LATENCY_SEC = 0.4;

type SyncMode = "smart" | "hard" | "manual";
type SyncPhase =
  | "idle"
  | "synced"
  | "speedup"
  | "slowdown"
  | "seeking"
  | "buffering"
  | "paused";

type QualityKey =
  | "auto"
  | "highres"
  | "hd1440"
  | "hd1080"
  | "hd720"
  | "large"
  | "medium";

const QUALITY_OPTIONS: { key: QualityKey; label: string; short: string }[] = [
  { key: "auto", label: "Otomatik", short: "Oto" },
  { key: "highres", label: "4K / En Yüksek", short: "4K" },
  { key: "hd1440", label: "1440p QHD", short: "1440p" },
  { key: "hd1080", label: "1080p Full HD", short: "1080p" },
  { key: "hd720", label: "720p HD", short: "720p" },
  { key: "large", label: "480p SD", short: "480p" },
  { key: "medium", label: "360p", short: "360p" },
];

const QUALITY_LABELS: Record<string, string> = {
  highres: "4K",
  hd2160: "4K",
  hd1440: "1440p",
  hd1080: "1080p",
  hd720: "720p",
  large: "480p",
  medium: "360p",
  small: "240p",
  tiny: "144p",
  auto: "Oto",
  unknown: "Oto",
};

interface YTPlayerInstance {
  destroy: () => void;
  mute: () => void;
  isMuted: () => boolean;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  getPlaybackRate?: () => number;
  getAvailablePlaybackRates?: () => number[];
  setPlaybackRate: (rate: number) => void;
  getPlaybackQuality?: () => string;
  getAvailableQualityLevels?: () => string[];
  setPlaybackQuality?: (quality: string) => void;
  setPlaybackQualityRange?: (min: string, max: string) => void;
  unloadModule?: (moduleName: string) => void;
  loadModule?: (moduleName: string) => void;
  setOption?: (
    moduleName: string,
    option: string,
    value: unknown
  ) => void;
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: {
          target: YTPlayerInstance;
          data: number;
        }) => void;
        onPlaybackQualityChange?: (event: {
          target: YTPlayerInstance;
          data: string;
        }) => void;
        onApiChange?: (event: { target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    const prevCallback = window.onYouTubeIframeAPIReady;

    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error("YouTube IFrame API yüklenemedi."));
      }
    };

    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error("YouTube IFrame API indirilemedi."));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function closestPlaybackRate(speed: number, available?: number[]): number {
  const pool =
    available && available.length > 0 ? available : SUPPORTED_PLAYBACK_RATES;
  let best = 1;
  let minDiff = Infinity;
  for (const rate of pool) {
    const diff = Math.abs(rate - speed);
    if (diff < minDiff) {
      minDiff = diff;
      best = rate;
    }
  }
  return best;
}

function adjacentRate(
  baseRate: number,
  direction: "up" | "down",
  available?: number[]
): number {
  const pool = [
    ...(available && available.length > 0
      ? available
      : SUPPORTED_PLAYBACK_RATES),
  ].sort((a, b) => a - b);

  if (direction === "up") {
    const higher = pool.find((r) => r > baseRate + 0.05);
    return higher ?? baseRate;
  }
  for (let i = pool.length - 1; i >= 0; i--) {
    const r = pool[i];
    if (r !== undefined && r < baseRate - 0.05) return r;
  }
  return baseRate;
}

function enforceCaptions(player: YTPlayerInstance, enabled: boolean): void {
  try {
    if (enabled) {
      player.loadModule?.("captions");
    } else {
      player.unloadModule?.("captions");
      player.unloadModule?.("cc");
      player.setOption?.("captions", "track", {});
      player.setOption?.("cc", "track", {});
      player.setOption?.("captions", "reload", true);
    }
  } catch {
    // YouTube throws when caption module is not loaded on this video
  }
}

function applyPreferredQuality(
  player: YTPlayerInstance,
  desired: QualityKey
): { active: string; available: string[] } {
  let available: string[] = [];
  try {
    available = player.getAvailableQualityLevels?.() ?? [];
  } catch {
    available = [];
  }

  try {
    if (desired === "auto") {
      player.setPlaybackQualityRange?.("small", "highres");
      player.setPlaybackQuality?.("default");
    } else {
      let target: string = desired;
      if (available.length > 0 && !available.includes(desired)) {
        const order = [
          "highres",
          "hd2160",
          "hd1440",
          "hd1080",
          "hd720",
          "large",
          "medium",
          "small",
          "tiny",
        ];
        const desiredIdx = order.indexOf(desired);
        const fallback = available.find((lvl) => {
          const idx = order.indexOf(lvl);
          return idx !== -1 && desiredIdx !== -1 && idx >= desiredIdx;
        });
        target = fallback ?? available[0] ?? desired;
      }
      player.setPlaybackQualityRange?.(target, target);
      player.setPlaybackQuality?.(target);
    }
  } catch {
    // Ignore unsupported quality calls
  }

  let active = "unknown";
  try {
    active = player.getPlaybackQuality?.() || "unknown";
  } catch {
    active = "unknown";
  }
  return { active, available };
}

function describeYtError(code: number): string {
  switch (code) {
    case 2:
      return "Geçersiz video kimliği.";
    case 5:
      return "Tarayıcı bu videoyu HTML5 oynatıcıda açamadı.";
    case 100:
      return "Video bulunamadı veya silinmiş/gizli.";
    case 101:
    case 150:
      return "Bu video gömülü oynatmaya kapalı. Ses Discord'dan çalmaya devam ediyor.";
    default:
      return "Video oynatılırken bir hata oluştu.";
  }
}

function describeSyncPhase(phase: SyncPhase): {
  label: string;
  tone: string;
} {
  switch (phase) {
    case "synced":
      return { label: "Senkron", tone: "text-emerald-300 border-emerald-500/30" };
    case "speedup":
      return { label: "Hızlanıyor", tone: "text-sky-300 border-sky-500/30" };
    case "slowdown":
      return { label: "Yavaşlıyor", tone: "text-amber-300 border-amber-500/30" };
    case "seeking":
      return { label: "Eşitleniyor", tone: "text-rose-300 border-rose-500/30" };
    case "buffering":
      return { label: "Tamponlanıyor", tone: "text-amber-300 border-amber-500/30" };
    case "paused":
      return { label: "Duraklatıldı", tone: "text-neutral-300 border-white/15" };
    default:
      return { label: "Hazır", tone: "text-neutral-300 border-white/15" };
  }
}

interface VideoPlayerViewProps {
  playerState: PlayerState;
  syncSnapshot: VideoSyncSnapshot;
  onPlay: () => void;
  onPause: () => void;
  onSkip: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onSetVolume: (volume: number) => void;
  onPlayNow: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onFocusSearch: () => void;
}

export function VideoPlayerView({
  playerState,
  syncSnapshot,
  onPlay,
  onPause,
  onSkip,
  onPrevious,
  onSeek,
  onSetVolume,
  onPlayNow,
  onRemoveTrack,
  onFocusSearch,
}: VideoPlayerViewProps) {
  const { triggerQueueFly } = useActionFeedback();
  const currentTrack = playerState.currentTrack;
  const videoId = useMemo(
    () => extractYouTubeVideoId(currentTrack?.uri),
    [currentTrack?.uri]
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const playerMountRef = useRef<HTMLDivElement>(null);
  const qualityMenuRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);

  const latestStateRef = useRef(playerState);
  latestStateRef.current = playerState;
  const latestSyncRef = useRef(syncSnapshot);
  latestSyncRef.current = syncSnapshot;

  // PLL & seek latency state refs (no rerenders inside the control loop)
  const lastSeekAtRef = useRef(0);
  const pendingSeekStartedAtRef = useRef<number | null>(null);
  const seekLatencySecRef = useRef(INITIAL_SEEK_LATENCY_SEC);
  const activeNudgeRef = useRef<"none" | "up" | "down">("none");
  const isBufferingRef = useRef(false);

  const [apiError, setApiError] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState<number | null>(null);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekPreview, setSeekPreview] = useState(0);
  const [showSyncPanel, setShowSyncPanel] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);

  // Sync telemetry
  const [lastDriftMs, setLastDriftMs] = useState<number | null>(null);
  const [syncPhase, setSyncPhase] = useState<SyncPhase>("idle");
  const [measuredSeekLatencyMs, setMeasuredSeekLatencyMs] = useState(
    Math.round(INITIAL_SEEK_LATENCY_SEC * 1000)
  );

  // Quality state
  const [preferredQuality, setPreferredQuality] = useState<QualityKey>(() => {
    const raw = localStorage.getItem(VIDEO_QUALITY_STORAGE_KEY);
    if (QUALITY_OPTIONS.some((q) => q.key === raw)) {
      return raw as QualityKey;
    }
    return "hd1080";
  });
  const preferredQualityRef = useRef(preferredQuality);
  preferredQualityRef.current = preferredQuality;
  const [activeQuality, setActiveQuality] = useState<string>("unknown");
  const [availableQualities, setAvailableQualities] = useState<string[]>([]);

  // Subtitles (OFF by default!)
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(() => {
    return localStorage.getItem(VIDEO_CC_STORAGE_KEY) === "true";
  });
  const captionsEnabledRef = useRef(captionsEnabled);
  captionsEnabledRef.current = captionsEnabled;

  // Sync mode & offset
  const [syncMode, setSyncMode] = useState<SyncMode>(() => {
    const raw = localStorage.getItem(SYNC_MODE_STORAGE_KEY);
    if (raw === "smart" || raw === "hard" || raw === "manual") return raw;
    return "smart";
  });
  const syncModeRef = useRef(syncMode);
  syncModeRef.current = syncMode;

  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(() => {
    const raw = localStorage.getItem(SYNC_OFFSET_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed)
      ? Math.max(-5000, Math.min(5000, parsed))
      : 0;
  });
  const syncOffsetRef = useRef(syncOffsetMs);
  syncOffsetRef.current = syncOffsetMs;

  useEffect(() => {
    localStorage.setItem(SYNC_OFFSET_STORAGE_KEY, String(syncOffsetMs));
  }, [syncOffsetMs]);

  useEffect(() => {
    localStorage.setItem(SYNC_MODE_STORAGE_KEY, syncMode);
  }, [syncMode]);

  useEffect(() => {
    localStorage.setItem(VIDEO_QUALITY_STORAGE_KEY, preferredQuality);
  }, [preferredQuality]);

  useEffect(() => {
    localStorage.setItem(VIDEO_CC_STORAGE_KEY, String(captionsEnabled));
  }, [captionsEnabled]);

  useEffect(() => {
    if (!showQualityMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (
        qualityMenuRef.current &&
        !qualityMenuRef.current.contains(e.target as Node)
      ) {
        setShowQualityMenu(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [showQualityMenu]);

  const computeAuthoritativeSeconds = useCallback((): number => {
    const state = latestStateRef.current;
    const snap = latestSyncRef.current;
    const useSnap =
      snap.trackId &&
      state.currentTrack?.id === snap.trackId &&
      snap.receivedAt > 0;

    const speed = useSnap ? snap.speed : state.audioSettings?.speed ?? 1.0;
    const playing = useSnap ? snap.isPlaying : state.isPlaying;
    const baseMs = useSnap
      ? snap.positionMs
      : typeof state.positionMs === "number"
        ? state.positionMs
        : Math.round((state.position ?? 0) * 1000);
    const receivedAt = useSnap ? snap.receivedAt : state.receivedAt ?? 0;

    // Compensate one-way network latency (RTT / 2)
    const oneWayNetMs = useSnap ? Math.min(400, snap.rttMs / 2) : 0;
    const elapsedMs =
      playing && receivedAt > 0
        ? Math.max(0, Date.now() - receivedAt + oneWayNetMs) * speed
        : 0;

    const targetMs = Math.max(0, baseMs + elapsedMs + syncOffsetRef.current);
    const duration = state.currentTrack?.duration ?? 0;
    if (duration > 0) {
      return Math.min(targetMs / 1000, duration);
    }
    return targetMs / 1000;
  }, []);

  const performHardSeek = useCallback(
    (player: YTPlayerInstance, targetSec: number, duration: number) => {
      const lead = latestStateRef.current.isPlaying
        ? seekLatencySecRef.current * (latestStateRef.current.audioSettings?.speed ?? 1)
        : 0;
      const aimSec =
        duration > 0
          ? Math.max(0, Math.min(targetSec + lead, duration - 0.1))
          : Math.max(0, targetSec + lead);
      lastSeekAtRef.current = Date.now();
      pendingSeekStartedAtRef.current = Date.now();
      activeNudgeRef.current = "none";
      setSyncPhase("seeking");
      player.seekTo(aimSec, true);
    },
    []
  );

  const runSyncStep = useCallback(
    (forceHardSeek = false) => {
      const player = ytPlayerRef.current;
      const state = latestStateRef.current;
      if (!player || !state.currentTrack) {
        setSyncPhase("idle");
        return;
      }

      try {
        if (!player.isMuted()) player.mute();
      } catch {
        // Ignore transient state errors
      }

      const isLive = state.currentTrack.duration <= 0;
      const duration = state.currentTrack.duration;
      const baseSpeed = state.audioSettings?.speed ?? 1.0;

      let availableRates: number[] | undefined;
      try {
        availableRates = player.getAvailablePlaybackRates?.();
      } catch {
        availableRates = undefined;
      }
      const baseRate = closestPlaybackRate(baseSpeed, availableRates);

      // Sync play/pause state first
      let ytState = -1;
      try {
        ytState = player.getPlayerState();
      } catch {
        return;
      }

      if (!state.isPlaying) {
        activeNudgeRef.current = "none";
        try {
          if (ytState === 1 || ytState === 3) {
            player.pauseVideo();
          }
          if (player.getPlaybackRate?.() !== baseRate) {
            player.setPlaybackRate(baseRate);
          }
          if (forceHardSeek && !isLive) {
            performHardSeek(player, computeAuthoritativeSeconds(), duration);
          } else {
            setSyncPhase("paused");
          }
        } catch {
          // Ignore
        }
        return;
      }

      // Track should be playing
      if (ytState !== 1 && ytState !== 3) {
        try {
          player.playVideo();
        } catch {
          // Ignore
        }
      }

      if (isLive) {
        setLastDriftMs(0);
        setSyncPhase(ytState === 3 ? "buffering" : "synced");
        return;
      }

      const targetSec = computeAuthoritativeSeconds();
      let currentSec = 0;
      try {
        currentSec = player.getCurrentTime();
      } catch {
        return;
      }

      const drift = targetSec - currentSec; // + => video behind audio, - => video ahead
      setLastDriftMs(Math.round(drift * 1000));

      if (forceHardSeek) {
        performHardSeek(player, targetSec, duration);
        return;
      }

      if (isBufferingRef.current || ytState === 3) {
        setSyncPhase("buffering");
        return;
      }

      const mode = syncModeRef.current;
      if (mode === "manual") {
        if (activeNudgeRef.current !== "none") {
          activeNudgeRef.current = "none";
          try {
            player.setPlaybackRate(baseRate);
          } catch {
            // Ignore
          }
        }
        setSyncPhase(Math.abs(drift) <= DEADBAND_SECONDS ? "synced" : "idle");
        return;
      }

      const sinceLastSeekMs = Date.now() - lastSeekAtRef.current;
      const canHardSeek = sinceLastSeekMs >= SEEK_COOLDOWN_MS;
      const hardThreshold =
        mode === "hard" ? HARD_SEEK_HARD_SECONDS : HARD_SEEK_SMART_SECONDS;

      if (Math.abs(drift) > hardThreshold && canHardSeek) {
        performHardSeek(player, targetSec, duration);
        return;
      }

      if (mode === "hard") {
        setSyncPhase(Math.abs(drift) <= DEADBAND_SECONDS ? "synced" : "idle");
        try {
          if (player.getPlaybackRate?.() !== baseRate) {
            player.setPlaybackRate(baseRate);
          }
        } catch {
          // Ignore
        }
        return;
      }

      // SMART PLL MODE: gentle speed nudge inside (DEADBAND, HARD_THRESHOLD]
      const absDrift = Math.abs(drift);
      if (activeNudgeRef.current !== "none") {
        const flipped =
          (activeNudgeRef.current === "up" && drift < -NUDGE_RELEASE_SECONDS) ||
          (activeNudgeRef.current === "down" && drift > NUDGE_RELEASE_SECONDS);
        if (absDrift <= NUDGE_RELEASE_SECONDS || flipped) {
          activeNudgeRef.current = "none";
          try {
            player.setPlaybackRate(baseRate);
          } catch {
            // Ignore
          }
          setSyncPhase("synced");
          return;
        }
        setSyncPhase(activeNudgeRef.current === "up" ? "speedup" : "slowdown");
        return;
      }

      if (absDrift > DEADBAND_SECONDS) {
        const dir: "up" | "down" = drift > 0 ? "up" : "down";
        const nudgeRate = adjacentRate(baseRate, dir, availableRates);
        if (nudgeRate !== baseRate) {
          activeNudgeRef.current = dir;
          try {
            player.setPlaybackRate(nudgeRate);
          } catch {
            // Ignore
          }
          setSyncPhase(dir === "up" ? "speedup" : "slowdown");
          return;
        }
        // Fallback when no adjacent rate exists
        if (canHardSeek) {
          performHardSeek(player, targetSec, duration);
        }
        return;
      }

      try {
        if (player.getPlaybackRate?.() !== baseRate) {
          player.setPlaybackRate(baseRate);
        }
      } catch {
        // Ignore
      }
      setSyncPhase("synced");
    },
    [computeAuthoritativeSeconds, performHardSeek]
  );

  // Create / reuse YouTube IFrame player
  useEffect(() => {
    if (!videoId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // Ignore
        }
        ytPlayerRef.current = null;
        loadedVideoIdRef.current = null;
      }
      return;
    }

    if (ytPlayerRef.current && isPlayerReady) {
      if (loadedVideoIdRef.current !== videoId) {
        loadedVideoIdRef.current = videoId;
        activeNudgeRef.current = "none";
        lastSeekAtRef.current = Date.now();
        pendingSeekStartedAtRef.current = Date.now();
        const startSec = computeAuthoritativeSeconds();
        try {
          ytPlayerRef.current.mute();
          enforceCaptions(ytPlayerRef.current, captionsEnabledRef.current);
          if (latestStateRef.current.isPlaying) {
            ytPlayerRef.current.loadVideoById({
              videoId,
              startSeconds: startSec,
            });
          } else {
            ytPlayerRef.current.cueVideoById({
              videoId,
              startSeconds: startSec,
            });
          }
          const q = applyPreferredQuality(
            ytPlayerRef.current,
            preferredQualityRef.current
          );
          setActiveQuality(q.active);
          setAvailableQualities(q.available);
        } catch {
          setEmbedError(5);
        }
      }
      return;
    }

    let cancelled = false;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !playerMountRef.current) return;

        if (ytPlayerRef.current) {
          try {
            ytPlayerRef.current.destroy();
          } catch {
            // Ignore
          }
          ytPlayerRef.current = null;
        }

        const innerDiv = document.createElement("div");
        innerDiv.className = "w-full h-full";
        playerMountRef.current.innerHTML = "";
        playerMountRef.current.appendChild(innerDiv);

        loadedVideoIdRef.current = videoId;
        const startSec = Math.floor(computeAuthoritativeSeconds());

        const player = new YT.Player(innerDiv, {
          videoId,
          playerVars: {
            autoplay: latestStateRef.current.isPlaying ? 1 : 0,
            mute: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            cc_load_policy: 0,
            iv_load_policy: 3,
            hl: "tr",
            start: startSec,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              event.target.mute();
              enforceCaptions(event.target, captionsEnabledRef.current);
              const q = applyPreferredQuality(
                event.target,
                preferredQualityRef.current
              );
              setActiveQuality(q.active);
              setAvailableQualities(q.available);
              setIsPlayerReady(true);
              setApiError(null);
              setEmbedError(null);
              runSyncStep(true);
            },
            onApiChange: (event) => {
              if (cancelled) return;
              enforceCaptions(event.target, captionsEnabledRef.current);
            },
            onPlaybackQualityChange: (event) => {
              if (cancelled) return;
              setActiveQuality(event.data || "unknown");
              try {
                const avail = event.target.getAvailableQualityLevels?.() ?? [];
                if (avail.length > 0) setAvailableQualities(avail);
              } catch {
                // Ignore
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              if (!event.target.isMuted()) {
                event.target.mute();
              }
              enforceCaptions(event.target, captionsEnabledRef.current);

              if (event.data === 3) {
                isBufferingRef.current = true;
                setSyncPhase("buffering");
              } else if (event.data === 1) {
                isBufferingRef.current = false;
                // Measure real seek/buffer latency dynamically
                if (pendingSeekStartedAtRef.current !== null) {
                  const elapsedSec =
                    (Date.now() - pendingSeekStartedAtRef.current) / 1000;
                  pendingSeekStartedAtRef.current = null;
                  if (elapsedSec > 0.08 && elapsedSec < 3.5) {
                    const clamped = Math.max(0.15, Math.min(1.8, elapsedSec));
                    seekLatencySecRef.current =
                      seekLatencySecRef.current * 0.55 + clamped * 0.45;
                    setMeasuredSeekLatencyMs(
                      Math.round(seekLatencySecRef.current * 1000)
                    );
                  }
                }
                const q = applyPreferredQuality(
                  event.target,
                  preferredQualityRef.current
                );
                setActiveQuality(q.active);
                if (q.available.length > 0) setAvailableQualities(q.available);
                runSyncStep(false);
              } else if (event.data === 2) {
                isBufferingRef.current = false;
              }
            },
            onError: (event) => {
              if (cancelled) return;
              setEmbedError(event.data);
            },
          },
        });

        ytPlayerRef.current = player;
      })
      .catch((err) => {
        if (cancelled) return;
        setApiError(
          err instanceof Error
            ? err.message
            : "YouTube oynatıcısı başlatılamadı."
        );
      });

    return () => {
      cancelled = true;
    };
    // Intentionally only re-run on videoId or manual retryTick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, retryTick]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // Ignore
        }
        ytPlayerRef.current = null;
        loadedVideoIdRef.current = null;
      }
    };
  }, []);

  // High-precision PLL control loop (400ms interval)
  useEffect(() => {
    if (!isPlayerReady || embedError !== null || !videoId) return;
    const id = window.setInterval(() => {
      runSyncStep(false);
    }, 400);
    return () => window.clearInterval(id);
  }, [isPlayerReady, embedError, videoId, runSyncStep]);

  // React immediately when authoritative sync snapshot changes (seek/pause/play/tick)
  useEffect(() => {
    if (!isPlayerReady || embedError !== null || !videoId) return;
    runSyncStep(false);
  }, [
    isPlayerReady,
    embedError,
    videoId,
    syncSnapshot.positionMs,
    syncSnapshot.isPlaying,
    syncSnapshot.speed,
    syncOffsetMs,
    syncMode,
    runSyncStep,
  ]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleToggleCaptions = () => {
    const next = !captionsEnabled;
    setCaptionsEnabled(next);
    if (ytPlayerRef.current) {
      enforceCaptions(ytPlayerRef.current, next);
    }
  };

  const handleSelectQuality = (quality: QualityKey) => {
    setPreferredQuality(quality);
    setShowQualityMenu(false);
    if (ytPlayerRef.current) {
      const q = applyPreferredQuality(ytPlayerRef.current, quality);
      setActiveQuality(q.active);
      if (q.available.length > 0) setAvailableQualities(q.available);
    }
  };

  const toggleFullscreen = async () => {
    if (!stageRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const duration = currentTrack?.duration ?? 0;
  const isLive = Boolean(currentTrack && duration <= 0);
  const displayPos = isSeeking
    ? seekPreview
    : Math.min(playerState.position, duration || 0);
  const progressPct =
    duration > 0 ? Math.min(100, (displayPos / duration) * 100) : 0;
  const speed = playerState.audioSettings?.speed ?? 1.0;
  const phaseInfo = describeSyncPhase(syncPhase);
  const activeQualityLabel =
    QUALITY_LABELS[activeQuality] ||
    QUALITY_OPTIONS.find((q) => q.key === preferredQuality)?.short ||
    "Oto";

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
            <MonitorPlay className="w-5 h-5 text-rose-400" />
          </div>
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#F5F4F0] leading-tight">
              Video Oynatıcı
            </h1>
            <p className="text-xs text-neutral-400 flex items-center gap-1.5 mt-0.5">
              <Headphones className="w-3.5 h-3.5 text-indigo-400" />
              <span>
                Görüntü burada sessiz oynar, ses Discord botundan gelir
              </span>
            </p>
          </div>
        </div>

        <button
          onClick={onFocusSearch}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-[#F5F4F0] cursor-pointer btn-tactile"
        >
          <Search className="w-3.5 h-3.5 text-rose-400" />
          <span>YouTube&apos;da Video Ara</span>
        </button>
      </div>

      {/* Main Video Stage Card */}
      <div className="rounded-2xl sm:rounded-3xl bg-[#0E0E12]/95 border border-white/[0.09] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        {/* 16:9 Stage Container */}
        <div
          ref={stageRef}
          className={`relative w-full bg-black ${
            isFullscreen ? "h-screen flex flex-col justify-center" : "aspect-video"
          }`}
        >
          {videoId ? (
            <>
              <div
                ref={playerMountRef}
                className="w-full h-full pointer-events-none select-none"
              />

              {/* Subtle Top Status Pills */}
              <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-[11px] font-medium text-neutral-200">
                  <VolumeOff className="w-3.5 h-3.5 text-rose-400" />
                  <span>Sessiz · Ses Discord&apos;da</span>
                </div>

                <div className="flex items-center gap-1.5">
                  {isLive && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600/90 text-[10px] font-bold text-white uppercase tracking-wider">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      Canlı
                    </span>
                  )}
                  {!isLive && (
                    <span
                      className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border text-[10px] font-mono tabular-nums ${phaseInfo.tone}`}
                    >
                      <Activity className="w-3 h-3" />
                      <span>{phaseInfo.label}</span>
                      {lastDriftMs !== null && (
                        <span className="opacity-80">
                          {lastDriftMs > 0 ? `+${lastDriftMs}` : lastDriftMs}ms
                        </span>
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* Embed / API Error Fallback Overlay */}
              {(apiError || embedError !== null) && (
                <div className="absolute inset-0 bg-[#0A0A0E]/92 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center z-20 gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6 text-amber-400" />
                  </div>
                  <div className="space-y-1 max-w-md">
                    <p className="font-display font-semibold text-base text-[#F5F4F0]">
                      Video Görüntüsü Açılamadı
                    </p>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      {apiError ||
                        (embedError !== null ? describeYtError(embedError) : "")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                    <button
                      onClick={() => {
                        setEmbedError(null);
                        setApiError(null);
                        setRetryTick((t) => t + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer btn-tactile"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tekrar Dene</span>
                    </button>
                    {currentTrack?.uri && (
                      <a
                        href={currentTrack.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer btn-tactile"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>YouTube&apos;da Aç</span>
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Fullscreen exit floating button */}
              {isFullscreen && (
                <button
                  onClick={() => void toggleFullscreen()}
                  className="absolute bottom-4 right-4 z-20 p-2.5 rounded-xl bg-black/70 hover:bg-black/90 border border-white/15 text-white cursor-pointer btn-tactile"
                  title="Tam Ekrandan Çık"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              )}
            </>
          ) : currentTrack ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#111116] to-[#08080B] gap-3">
              <MonitorPlay className="w-10 h-10 text-neutral-600" />
              <div className="space-y-1 max-w-md">
                <p className="font-display font-semibold text-base text-[#F5F4F0]">
                  Bu parça için YouTube videosu bulunamadı
                </p>
                <p className="text-xs text-neutral-400">
                  Şu an çalan:{" "}
                  <span className="text-neutral-200">{currentTrack.title}</span>
                </p>
              </div>
              <button
                onClick={onFocusSearch}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer btn-tactile mt-1"
              >
                <Search className="w-3.5 h-3.5" />
                <span>YouTube&apos;da Video Ara</span>
              </button>
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[radial-gradient(ellipse_at_center,rgba(225,29,72,0.14),transparent_65%),#09090D] gap-4">
              <div className="w-16 h-16 rounded-3xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center shadow-lg shadow-rose-500/10">
                <MonitorPlay className="w-8 h-8 text-rose-400" />
              </div>
              <div className="space-y-1.5 max-w-md">
                <p className="font-display font-bold text-lg sm:text-xl text-[#F5F4F0]">
                  Bir YouTube Videosu Seçin
                </p>
                <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
                  Yukarıdaki arama çubuğu artık YouTube videolarında arama yapar.
                  Video veya link seçtiğinizde görüntü burada sessiz oynar, ses
                  Discord botundan çalar.
                </p>
              </div>
              <button
                onClick={onFocusSearch}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F5F4F0] hover:bg-neutral-200 text-[#060608] text-xs font-bold cursor-pointer btn-tactile shadow-xl"
              >
                <Search className="w-4 h-4" />
                <span>Video Aramaya Başla</span>
              </button>
            </div>
          )}
        </div>

        {/* Synchronized Custom Controls Bar */}
        <div className="p-3.5 sm:p-5 space-y-3.5 sm:space-y-4 border-t border-white/[0.07] bg-[#0B0B10]">
          {/* Seek Bar */}
          {currentTrack && !isLive && (
            <div className="space-y-1">
              <div className="relative h-5 sm:h-3 flex items-center group">
                <div className="w-full h-1.5 sm:h-2 rounded-full bg-white/10 relative overflow-hidden">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-rose-500 to-rose-400"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={1}
                  value={displayPos}
                  onChange={(e) => {
                    setIsSeeking(true);
                    setSeekPreview(Number(e.target.value));
                  }}
                  onMouseUp={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setIsSeeking(false);
                    onSeek(val);
                  }}
                  onTouchEnd={(e) => {
                    const val = Number((e.target as HTMLInputElement).value);
                    setIsSeeking(false);
                    onSeek(val);
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  aria-label="Video konumu"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 tabular-nums">
                <span>{formatDuration(displayPos)}</span>
                <span>{formatDuration(duration)}</span>
              </div>
            </div>
          )}

          {/* Track Meta & Controls */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* Title & Channel */}
            <div className="min-w-0 flex-1">
              <p className="font-display font-semibold text-sm sm:text-base text-[#F5F4F0] truncate">
                {currentTrack?.title || "Şu an video oynatılmıyor"}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400 mt-0.5">
                <span className="truncate">
                  {currentTrack?.artist || "YouTube Video Modu"}
                </span>
                {speed !== 1 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-mono text-amber-300">
                    {speed.toFixed(2)}x
                  </span>
                )}
              </div>
            </div>

            {/* Playback Buttons */}
            <div className="flex items-center justify-center gap-2 shrink-0">
              <button
                onClick={onPrevious}
                disabled={playerState.history.length === 0}
                className="p-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-white cursor-pointer btn-tactile"
                title="Önceki"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                onClick={playerState.isPlaying ? onPause : onPlay}
                disabled={!currentTrack}
                className="w-11 h-11 rounded-full bg-[#F5F4F0] hover:bg-neutral-200 disabled:opacity-35 text-[#060608] flex items-center justify-center cursor-pointer btn-tactile shadow-lg"
                title={playerState.isPlaying ? "Duraklat" : "Oynat"}
              >
                {playerState.isPlaying ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                )}
              </button>

              <button
                onClick={onSkip}
                disabled={!currentTrack}
                className="p-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-white cursor-pointer btn-tactile"
                title="Sonraki"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>

            {/* Volume, CC, Quality, Sync, External & Fullscreen */}
            <div className="flex flex-wrap items-center justify-center xl:justify-end gap-2 shrink-0">
              {/* Discord Bot Volume */}
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07]">
                <button
                  onClick={() => onSetVolume(playerState.volume > 0 ? 0 : 80)}
                  className="text-neutral-300 hover:text-white cursor-pointer"
                  title="Discord Bot Sesi"
                >
                  {playerState.volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={playerState.volume}
                  onChange={(e) => onSetVolume(Number(e.target.value))}
                  className="w-16 sm:w-20 accent-rose-500 cursor-pointer"
                  aria-label="Discord bot ses seviyesi"
                />
                <span className="text-[10px] font-mono text-neutral-400 w-7 text-right tabular-nums">
                  %{playerState.volume}
                </span>
              </div>

              {/* CC (Subtitles) Toggle */}
              {videoId && (
                <button
                  onClick={handleToggleCaptions}
                  className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer btn-tactile ${
                    captionsEnabled
                      ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
                      : "bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.08] text-neutral-400 hover:text-white"
                  }`}
                  title={
                    captionsEnabled
                      ? "Altyazıları Kapat"
                      : "Altyazıları Aç (şu an kapalı)"
                  }
                >
                  {captionsEnabled ? (
                    <Captions className="w-4 h-4" />
                  ) : (
                    <CaptionsOff className="w-4 h-4" />
                  )}
                  <span className="text-[10px] font-mono">CC</span>
                </button>
              )}

              {/* Video Quality Selector */}
              {videoId && (
                <div ref={qualityMenuRef} className="relative">
                  <button
                    onClick={() => setShowQualityMenu((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-mono font-semibold text-neutral-200 cursor-pointer btn-tactile"
                    title="Görüntü Kalitesi"
                  >
                    <span>{activeQualityLabel}</span>
                    <ChevronDown className="w-3 h-3 opacity-70" />
                  </button>

                  {showQualityMenu && (
                    <div className="absolute right-0 bottom-full mb-2 w-44 rounded-2xl bg-[#12121A]/98 backdrop-blur-2xl border border-white/15 shadow-2xl p-1.5 z-40 animate-modal-pop">
                      <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                        Görüntü Kalitesi
                      </p>
                      {QUALITY_OPTIONS.map((opt) => {
                        const isSelected = preferredQuality === opt.key;
                        const unavailable =
                          opt.key !== "auto" &&
                          availableQualities.length > 0 &&
                          !availableQualities.includes(opt.key);
                        return (
                          <button
                            key={opt.key}
                            onClick={() => handleSelectQuality(opt.key)}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-rose-500/20 text-rose-200 font-semibold"
                                : unavailable
                                  ? "text-neutral-500 hover:bg-white/[0.04]"
                                  : "text-neutral-200 hover:bg-white/[0.08]"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </button>
                        );
                      })}
                      <p className="px-2.5 pt-1.5 pb-1 mt-1 border-t border-white/[0.07] text-[10px] text-neutral-500 font-mono">
                        Aktif: {QUALITY_LABELS[activeQuality] || activeQuality}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Sync Panel Toggle */}
              {videoId && (
                <button
                  onClick={() => setShowSyncPanel((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-medium cursor-pointer btn-tactile ${
                    showSyncPanel
                      ? "bg-indigo-500/20 border-indigo-500/40 text-indigo-200"
                      : "bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.08] text-neutral-300 hover:text-white"
                  }`}
                  title="Gelişmiş Senkron Ayarları"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Senkron</span>
                </button>
              )}

              {/* Instant Resync */}
              {videoId && (
                <button
                  onClick={() => runSyncStep(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-neutral-200 cursor-pointer btn-tactile"
                  title="Görüntüyü Discord sesiyle hemen eşitle"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Eşitle</span>
                </button>
              )}

              {/* External Link */}
              {currentTrack?.uri && (
                <a
                  href={currentTrack.uri}
                  target="_blank"
                  rel="noreferrer"
                  className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                  title="YouTube'da Aç"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}

              {/* Fullscreen */}
              {videoId && (
                <button
                  onClick={() => void toggleFullscreen()}
                  className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-neutral-300 hover:text-white cursor-pointer btn-tactile"
                  title={isFullscreen ? "Tam Ekrandan Çık" : "Tam Ekran"}
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Advanced Sync Drawer */}
          {showSyncPanel && videoId && (
            <div className="pt-4 border-t border-white/[0.07] space-y-4 animate-view-enter">
              {/* Telemetry Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <p className="text-[10px] text-neutral-500">Durum / Sapma</p>
                  <p className="text-xs font-mono text-[#F5F4F0] mt-0.5 tabular-nums">
                    {phaseInfo.label}{" "}
                    {lastDriftMs !== null && (
                      <span className="text-neutral-400">
                        ({lastDriftMs > 0 ? `+${lastDriftMs}` : lastDriftMs}ms)
                      </span>
                    )}
                  </p>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <p className="text-[10px] text-neutral-500">Sunucu RTT</p>
                  <p className="text-xs font-mono text-[#F5F4F0] mt-0.5 tabular-nums">
                    {syncSnapshot.rttMs} ms
                  </p>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <p className="text-[10px] text-neutral-500">Discord Ping</p>
                  <p className="text-xs font-mono text-[#F5F4F0] mt-0.5 tabular-nums">
                    {syncSnapshot.voicePingMs} ms
                  </p>
                </div>
                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                  <p className="text-[10px] text-neutral-500">Seek Gecikmesi</p>
                  <p className="text-xs font-mono text-[#F5F4F0] mt-0.5 tabular-nums">
                    {measuredSeekLatencyMs} ms
                  </p>
                </div>
              </div>

              {/* Sync Mode & Fine Offset */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-neutral-400">
                    Senkron Modu
                  </p>
                  <div className="inline-flex rounded-xl bg-white/[0.04] border border-white/[0.08] p-1 gap-1">
                    {(
                      [
                        { id: "smart", label: "Akıllı PLL" },
                        { id: "hard", label: "Sert Seek" },
                        { id: "manual", label: "Manuel" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        onClick={() => setSyncMode(m.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          syncMode === m.id
                            ? "bg-[#F5F4F0] text-[#060608]"
                            : "text-neutral-400 hover:text-white"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 max-w-lg space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-neutral-400">
                      Gecikme Ofseti (Görüntüyü ileri / geri kaydır)
                    </span>
                    <span className="font-mono text-[#F5F4F0] tabular-nums">
                      {syncOffsetMs > 0
                        ? `+${syncOffsetMs} ms`
                        : `${syncOffsetMs} ms`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <button
                      onClick={() =>
                        setSyncOffsetMs((v) => Math.max(-5000, v - 250))
                      }
                      className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-mono text-neutral-200 cursor-pointer"
                    >
                      -250
                    </button>
                    <button
                      onClick={() =>
                        setSyncOffsetMs((v) => Math.max(-5000, v - 50))
                      }
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-neutral-200 cursor-pointer"
                      title="-50ms"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="range"
                      min={-5000}
                      max={5000}
                      step={50}
                      value={syncOffsetMs}
                      onChange={(e) => setSyncOffsetMs(Number(e.target.value))}
                      className="flex-1 min-w-[110px] accent-indigo-500 cursor-pointer"
                      aria-label="Senkron gecikme ofseti"
                    />
                    <button
                      onClick={() =>
                        setSyncOffsetMs((v) => Math.min(5000, v + 50))
                      }
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-neutral-200 cursor-pointer"
                      title="+50ms"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() =>
                        setSyncOffsetMs((v) => Math.min(5000, v + 250))
                      }
                      className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-mono text-neutral-200 cursor-pointer"
                    >
                      +250
                    </button>
                    {syncOffsetMs !== 0 && (
                      <button
                        onClick={() => setSyncOffsetMs(0)}
                        className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 cursor-pointer"
                        title="Ofseti sıfırla"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-neutral-500">
                    Görüntü sesten <b>geride</b> kalıyorsa <b>+</b>, <b>ileride</b> gidiyorsa <b>-</b> yöne kaydır.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Upcoming Videos / Queue Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#F5F4F0]">
            Sıradakiler{" "}
            <span className="font-mono text-xs font-normal text-neutral-500 ml-1">
              ({playerState.queue.length})
            </span>
          </h2>
        </div>

        {playerState.queue.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0E0E12]/50 p-6 text-center text-xs text-neutral-400">
            Sırada başka video yok. Yukarıdaki aramadan yeni videolar ekleyebilirsin.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {playerState.queue.map((track) => {
              const tid = extractYouTubeVideoId(track.uri);
              const thumb =
                track.thumbnail ||
                (tid ? `https://i.ytimg.com/vi/${tid}/hqdefault.jpg` : "");
              return (
                <div
                  key={track.id}
                  className="group rounded-2xl bg-[#0E0E12]/90 border border-white/[0.07] hover:border-white/[0.18] overflow-hidden card-lift flex flex-col"
                >
                  <button
                    onClick={(e) => {
                      triggerQueueFly(e.currentTarget, "playNow", thumb);
                      onPlayNow(track.id);
                    }}
                    className="relative aspect-video w-full bg-[#16161C] overflow-hidden cursor-pointer text-left"
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={track.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-neutral-600">
                        <MonitorPlay className="w-7 h-7" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <span className="w-11 h-11 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 fill-current ml-0.5" />
                      </span>
                    </div>
                    {track.duration > 0 && (
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                        {formatDuration(track.duration)}
                      </span>
                    )}
                  </button>

                  <div className="p-3 flex items-start justify-between gap-2 flex-1">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#F5F4F0] line-clamp-2 leading-snug">
                        {track.title}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate mt-1">
                        {track.artist}
                      </p>
                    </div>
                    <button
                      onClick={() => onRemoveTrack(track.id)}
                      className="p-1.5 rounded-lg text-neutral-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                      title="Kuyruktan Kaldır"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
