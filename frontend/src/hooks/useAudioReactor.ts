import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioFilterPreset, SyncTickPayload } from "../types";
import { socket } from "../socket";
import {
  findNearestBeatDeltaMs,
  getCachedBeatMap,
  loadTrackBeatMap,
  type TrackBeatMap,
} from "../audio/trackBeatAnalyzer";

export type AudioSourceMode = "auto" | "analyzing" | "sim" | "mic";
export type ReactorIntensity = "normal" | "extreme" | "chaos";
export type MusicalPhase = "ambient" | "groove" | "buildup" | "drop";

export interface AudioReactorFrame {
  /** 0..1 sub-bass (45-95 Hz) */
  subBass: number;
  /** 0..1 punchy bass / kick (45-190 Hz) */
  bass: number;
  /** 0..1 mids / vocals (280-2200 Hz) */
  mid: number;
  /** 0..1 highs / hi-hats / snare air (2200-10000 Hz) */
  treble: number;
  /** 0..1 weighted overall energy */
  energy: number;
  /** 0..1 sharp decaying kick/beat impulse */
  beat: number;
  /** 0..1 snare / high-mid transient impulse */
  snare: number;
  /** 0..1 massive drop impact impulse */
  drop: number;
  /** 0..1 decaying strobe/flash intensity */
  flash: number;
  /** 0..1 RGB chromatic split intensity */
  chroma: number;
  /** Screen shake offsets in px and deg */
  shakeX: number;
  shakeY: number;
  shakeRot: number;
  /** Elapsed time in seconds */
  time: number;
  /** Current musical section/mood detected from real track audio */
  phase: MusicalPhase;
  /** Increments on major drops/section shifts so visuals morph scenes */
  sceneEpoch: number;
  /** 26-band normalized spectrum (0..1) — mutated in place */
  bars: Float32Array;
  /** True when fed by real track BeatMap or live mic */
  isLive: boolean;
  /** True when a new beat triggered on this exact frame */
  beatTriggered: boolean;
  /** True when a heavy drop triggered on this exact frame */
  dropTriggered: boolean;
}

const BAR_COUNT = 26;
const FFT_SIZE = 1024;
const PHASE_LOOKUP: MusicalPhase[] = ["ambient", "groove", "buildup", "drop"];
// With itag 140 matching Lavalink + 1s playerUpdateInterval + half-RTT compensation:
// Discord client Opus jitter buffer & audio output (~85ms) + half voicePingMs
const BASE_DISCORD_PIPELINE_MS = 85;
const SYNC_OFFSET_STORAGE_KEY = "muzik_reactor_sync_offset_ms";

export function createEmptyReactorFrame(): AudioReactorFrame {
  return {
    subBass: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    beat: 0,
    snare: 0,
    drop: 0,
    flash: 0,
    chroma: 0,
    shakeX: 0,
    shakeY: 0,
    shakeRot: 0,
    time: 0,
    phase: "ambient",
    sceneEpoch: 0,
    bars: new Float32Array(BAR_COUNT),
    isLive: false,
    beatTriggered: false,
    dropTriggered: false,
  };
}

const INTENSITY_GAIN: Record<ReactorIntensity, number> = {
  normal: 0.55,
  extreme: 1.0,
  chaos: 1.48,
};

function hashTrackId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface UseAudioReactorOptions {
  active: boolean;
  isPlaying: boolean;
  audioFilter: AudioFilterPreset;
  intensity: ReactorIntensity;
  trackId: string;
  videoId: string | null;
  position: number;
  positionMs?: number;
  receivedAt?: number;
  voicePingMs?: number;
  playbackSpeed?: number;
  duration: number;
}

export type FrameSubscriber = (frame: AudioReactorFrame, dt: number) => void;

export function useAudioReactor({
  active,
  isPlaying,
  audioFilter,
  intensity,
  trackId,
  videoId,
  position,
  positionMs,
  receivedAt,
  voicePingMs = 0,
  playbackSpeed = 1.0,
  duration,
}: UseAudioReactorOptions) {
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>("sim");
  const [statusError, setStatusError] = useState<string | null>(null);
  const [syncOffsetMs, setSyncOffsetMsState] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SYNC_OFFSET_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= -800 && saved <= 800) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 0;
  });

  const setSyncOffsetMs = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setSyncOffsetMsState((prev) => {
        const next =
          typeof updater === "function" ? updater(prev) : updater;
        const clamped = Math.max(-800, Math.min(800, Math.round(next)));
        try {
          localStorage.setItem(SYNC_OFFSET_STORAGE_KEY, String(clamped));
        } catch {
          // ignore
        }
        return clamped;
      });
    },
    []
  );

  const frameRef = useRef<AudioReactorFrame>(createEmptyReactorFrame());
  const subscribersRef = useRef<Set<FrameSubscriber>>(new Set());
  const beatMapRef = useRef<TrackBeatMap | null>(null);

  // Optional manual mic capture refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(FFT_SIZE / 2))
  );
  const prevFreqDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(FFT_SIZE / 2))
  );

  // Zero-rerender live Lavalink sync:tick + RTT ref (monotonic performance.now() clock!)
  const rttMsRef = useRef(0);
  const pllSecRef = useRef(-1);
  const liveTickRef = useRef({
    trackId: trackId || "",
    positionMs: positionMs ?? Math.round(position * 1000),
    receivedAtPerf: performance.now(),
    receivedAtWall: receivedAt ?? Date.now(),
    speed: playbackSpeed,
    voicePingMs,
  });

  // Keep sync:tick + RTT listener always warm (0 React re-renders!) so opening FullPlayer
  // mid-song has a <1s-fresh Lavalink timestamp immediately with zero stale drift.
  useEffect(() => {
    const measureRtt = () => {
      if (!socket.connected) return;
      const t0 = performance.now();
      socket.emit("sync:ping", () => {
        const rtt = Math.max(0, performance.now() - t0);
        rttMsRef.current =
          rttMsRef.current > 0 ? rttMsRef.current * 0.65 + rtt * 0.35 : rtt;
      });
    };

    measureRtt();
    const rttTimer = window.setInterval(measureRtt, 8000);

    const onSyncTick = (tick: SyncTickPayload) => {
      liveTickRef.current = {
        trackId: tick.trackId,
        positionMs: tick.positionMs,
        receivedAtPerf: performance.now(),
        receivedAtWall: Date.now(),
        speed: tick.speed || 1.0,
        voicePingMs: tick.voicePingMs || 0,
      };
    };
    socket.on("sync:tick", onSyncTick);
    return () => {
      window.clearInterval(rttTimer);
      socket.off("sync:tick", onSyncTick);
    };
  }, []);

  // 1-tap auto-calibration: user taps on an audible kick drum, locks offset to nearest real beat!
  const tapSyncToBeat = useCallback((): number | null => {
    const map = beatMapRef.current;
    const curSec = pllSecRef.current;
    if (!map || curSec < 0) return null;
    const deltaMs = findNearestBeatDeltaMs(map, curSec);
    if (deltaMs === null) return null;
    setSyncOffsetMs((prev) => prev + deltaMs);
    return deltaMs;
  }, [setSyncOffsetMs]);

  const configRef = useRef({
    active,
    isPlaying,
    audioFilter,
    intensity,
    sourceMode,
    trackId,
    trackSeed: hashTrackId(trackId || "none"),
    position,
    playbackSpeed,
    duration,
    syncOffsetMs,
  });

  useEffect(() => {
    const prevTrackId = configRef.current.trackId;
    const nextSeed = hashTrackId(trackId || "none");
    configRef.current = {
      active,
      isPlaying,
      audioFilter,
      intensity,
      sourceMode,
      trackId,
      trackSeed: nextSeed,
      position,
      playbackSpeed,
      duration,
      syncOffsetMs,
    };
    // Also refresh liveTickRef when state:sync delivers a newer positionMs (e.g. seek / track switch)
    if (
      typeof positionMs === "number" &&
      typeof receivedAt === "number" &&
      receivedAt >= liveTickRef.current.receivedAtWall
    ) {
      const ageMs = Math.max(0, Date.now() - receivedAt);
      liveTickRef.current = {
        trackId: trackId || "",
        positionMs,
        receivedAtPerf: performance.now() - ageMs,
        receivedAtWall: receivedAt,
        speed: playbackSpeed,
        voicePingMs,
      };
    }
    if (trackId && trackId !== prevTrackId) {
      frameRef.current.sceneEpoch = nextSeed % 5;
    }
  }, [
    active,
    isPlaying,
    audioFilter,
    intensity,
    sourceMode,
    trackId,
    position,
    positionMs,
    receivedAt,
    voicePingMs,
    playbackSpeed,
    duration,
    syncOffsetMs,
  ]);

  const subscribe = useCallback((fn: FrameSubscriber) => {
    subscribersRef.current.add(fn);
    return () => {
      subscribersRef.current.delete(fn);
    };
  }, []);

  const stopMicAudio = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setSourceMode(beatMapRef.current ? "auto" : "sim");
  }, []);

  const [retryNonce, setRetryNonce] = useState(0);

  // AUTOMATIC REAL TRACK AUDIO ANALYSIS — runs with zero user clicks whenever videoId changes!
  useEffect(() => {
    if (!active || !videoId) {
      beatMapRef.current = null;
      return;
    }

    // If user explicitly turned on microphone, keep microphone active
    if (analyserRef.current) return;

    const cached = getCachedBeatMap(videoId);
    if (cached) {
      beatMapRef.current = cached;
      setSourceMode("auto");
      return;
    }

    const pin = localStorage.getItem("muzik_pin") || "";
    if (!pin) {
      beatMapRef.current = null;
      setSourceMode("sim");
      return;
    }

    let cancelled = false;
    beatMapRef.current = null;
    setSourceMode("analyzing");

    void loadTrackBeatMap(videoId, pin).then((map) => {
      if (cancelled) return;
      if (analyserRef.current) return; // mic took over
      if (map) {
        beatMapRef.current = map;
        setSourceMode("auto");
      } else {
        beatMapRef.current = null;
        setSourceMode("sim");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [active, videoId, retryNonce]);

  const retryAutoAnalyze = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  const startMicAudio = useCallback(async () => {
    setStatusError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusError("Tarayıcı mikrofon erişimini desteklemiyor.");
      return false;
    }
    try {
      stopMicAudio();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtxCtor();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.65;
      analyser.minDecibels = -88;
      analyser.maxDecibels = -16;
      source.connect(analyser);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      streamRef.current = stream;

      stream.getAudioTracks()[0]?.addEventListener(
        "ended",
        () => stopMicAudio(),
        { once: true }
      );

      setSourceMode("mic");
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setStatusError("Mikrofon izni reddedildi.");
      } else {
        setStatusError("Mikrofon başlatılamadı.");
      }
      return false;
    }
  }, [stopMicAudio]);

  useEffect(() => {
    return () => {
      stopMicAudio();
    };
  }, [stopMicAudio]);

  // Single shared 60fps requestAnimationFrame loop — completely halted when !active
  useEffect(() => {
    if (!active) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let animId = 0;
    let lastNow = performance.now();

    let fluxAvg = 0.1;
    let bassAvg = 0.2;
    let energyAvg = 0.2;
    let energySlope = 0;
    let prevEnergyAvg = 0.2;
    let lastBeatMs = 0;
    let lastDropMs = 0;
    let lastSceneSwitchMs = 0;
    let simBeatPhase = 0;
    let simBeatCount = 0;

    // Smooth PLL playback clock for zero-jitter BeatMap frame lookup
    let pllSec = -1;
    let pllTrackId = "";
    let pllLastOffsetMs = configRef.current.syncOffsetMs;
    let lastMapFrameIdx = -1;

    // Pre-computed logarithmic bin ranges for optional mic 512-bin FFT
    const barBinStart = new Int16Array(BAR_COUNT);
    const barBinEnd = new Int16Array(BAR_COUNT);
    for (let i = 0; i < BAR_COUNT; i++) {
      const t0 = i / BAR_COUNT;
      const t1 = (i + 1) / BAR_COUNT;
      const b0 = Math.max(1, Math.floor(Math.pow(t0, 2.05) * 260));
      const b1 = Math.max(b0 + 1, Math.floor(Math.pow(t1, 2.05) * 260));
      barBinStart[i] = b0;
      barBinEnd[i] = Math.min(511, b1);
    }

    const tick = (now: number) => {
      if (document.hidden) {
        lastNow = now;
        animId = requestAnimationFrame(tick);
        return;
      }

      const rawDt = (now - lastNow) * 0.001;
      lastNow = now;
      const dt = Math.min(0.05, Math.max(0.004, rawDt));

      const {
        isPlaying: playing,
        audioFilter: filter,
        intensity: mode,
        trackId: curTrackId,
        trackSeed,
        position: trackPos,
        playbackSpeed: fallbackSpeed,
        duration: trackDur,
        syncOffsetMs: userOffsetMs,
      } = configRef.current;

      const gain = prefersReducedMotion ? 0.18 : INTENSITY_GAIN[mode];
      const frame = frameRef.current;
      frame.time += dt;
      frame.beatTriggered = false;
      frame.dropTriggered = false;

      const analyser = analyserRef.current;
      const beatMap = beatMapRef.current;

      let rawSub = 0;
      let rawBass = 0;
      let rawMid = 0;
      let rawTreble = 0;
      let bassFlux = 0;
      let snareFlux = 0;
      let mapPhase: MusicalPhase | null = null;
      let prePickedBeat = 0;
      let prePickedDrop = 0;

      // =====================================================================
      // SOURCE 1: LIVE MICROPHONE (Optional manual override)
      // =====================================================================
      if (analyser) {
        frame.isLive = true;
        const data = freqDataRef.current;
        const prev = prevFreqDataRef.current;
        analyser.getByteFrequencyData(data);

        rawSub = (data[1] * 0.62 + data[2] * 0.38) / 255;
        rawBass =
          (data[1] * 0.32 + data[2] * 0.34 + data[3] * 0.22 + data[4] * 0.12) /
          255;

        let midSum = 0;
        for (let i = 6; i <= 47; i++) midSum += data[i];
        rawMid = midSum / (42 * 255);

        let trebleSum = 0;
        for (let i = 48; i <= 220; i++) trebleSum += data[i];
        rawTreble = trebleSum / (173 * 255);

        for (let i = 1; i <= 6; i++) {
          const diff = data[i] - prev[i];
          if (diff > 0) bassFlux += diff;
        }
        bassFlux /= 6 * 255;

        for (let i = 18; i <= 90; i++) {
          const diff = data[i] - prev[i];
          if (diff > 0) snareFlux += diff;
        }
        snareFlux /= 73 * 255;

        prev.set(data);

        for (let i = 0; i < BAR_COUNT; i++) {
          let maxVal = 0;
          const start = barBinStart[i];
          const end = barBinEnd[i];
          for (let b = start; b <= end; b++) {
            if (data[b] > maxVal) maxVal = data[b];
          }
          const norm = Math.min(1, (maxVal / 255) * (1 + (i / BAR_COUNT) * 0.42));
          frame.bars[i] = frame.bars[i] * 0.4 + norm * 0.6;
        }
      }

      // =====================================================================
      // SOURCE 2: AUTOMATIC REAL TRACK PCM BEATMAP (PLL + Peak-Picked Sync!)
      // =====================================================================
      else if (beatMap && playing) {
        frame.isLive = true;

        const tick = liveTickRef.current;
        const hasValidSnap =
          tick.receivedAtWall > 0 && (!curTrackId || tick.trackId === curTrackId);

        const speed = hasValidSnap ? tick.speed || 1.0 : fallbackSpeed;
        const vPingMs = hasValidSnap ? tick.voicePingMs || 0 : 0;
        const halfRttMs = rttMsRef.current * 0.5;

        // Monotonic sub-millisecond Lavalink position right now (compensating half WebSocket RTT)
        const lavalinkNowSec = hasValidSnap
          ? (tick.positionMs +
              Math.max(0, now - tick.receivedAtPerf) * speed +
              halfRttMs) *
            0.001
          : trackPos;

        // Exact moment user HEARS in Discord (client Opus pipeline + half Discord UDP ping)
        const discordLagSec =
          (BASE_DISCORD_PIPELINE_MS + vPingMs * 0.5) * 0.001;
        const targetSec = Math.max(
          0,
          lavalinkNowSec - discordLagSec + userOffsetMs * 0.001
        );

        // Smooth PLL clock: snap on track switch, offset change, or seek (>0.3s); gently slew small drift
        const offsetChanged = userOffsetMs !== pllLastOffsetMs;
        if (pllTrackId !== curTrackId || pllSec < 0 || offsetChanged) {
          pllTrackId = curTrackId;
          pllLastOffsetMs = userOffsetMs;
          pllSec = targetSec;
          lastMapFrameIdx = Math.floor(pllSec / beatMap.hopSec) - 1;
        } else {
          pllSec += dt * speed;
          const drift = targetSec - pllSec;
          if (Math.abs(drift) > 0.3) {
            pllSec = targetSec;
            lastMapFrameIdx = Math.floor(pllSec / beatMap.hopSec) - 1;
          } else if (Math.abs(drift) > 0.012) {
            pllSec += drift * Math.min(1, dt * 7.5);
          }
        }
        pllSecRef.current = pllSec;

        const exactFrame = pllSec / beatMap.hopSec;
        const f0 = Math.min(
          beatMap.frameCount - 1,
          Math.max(0, Math.floor(exactFrame))
        );
        const f1 = Math.min(beatMap.frameCount - 1, f0 + 1);
        const frac = exactFrame - f0;
        const invFrac = 1 - frac;

        rawSub = beatMap.subBass[f0] * invFrac + beatMap.subBass[f1] * frac;
        rawBass = beatMap.bass[f0] * invFrac + beatMap.bass[f1] * frac;
        rawMid = beatMap.mid[f0] * invFrac + beatMap.mid[f1] * frac;
        rawTreble = beatMap.treble[f0] * invFrac + beatMap.treble[f1] * frac;
        snareFlux = Math.max(beatMap.snareFlux[f0], beatMap.snareFlux[f1]);
        mapPhase = PHASE_LOOKUP[beatMap.phase[f0]] ?? "groove";
        frame.phase = mapPhase;

        // Scan every crossed 20ms peak-picked frame (with +1 frame / 20ms visual lead)
        // Guarantees ZERO missed drum hits and ZERO double-triggers!
        const leadIdx = Math.min(beatMap.frameCount - 1, f0 + 1);
        if (leadIdx > lastMapFrameIdx && leadIdx - lastMapFrameIdx <= 12) {
          for (let k = lastMapFrameIdx + 1; k <= leadIdx; k++) {
            if (k >= 0 && k < beatMap.frameCount) {
              if (beatMap.beatHit[k] > prePickedBeat) {
                prePickedBeat = beatMap.beatHit[k];
              }
              if (beatMap.dropHit[k] > prePickedDrop) {
                prePickedDrop = beatMap.dropHit[k];
              }
            }
          }
        }
        lastMapFrameIdx = leadIdx;

        const row0 = f0 * BAR_COUNT;
        const row1 = f1 * BAR_COUNT;
        for (let i = 0; i < BAR_COUNT; i++) {
          const v =
            (beatMap.bars[row0 + i] * invFrac + beatMap.bars[row1 + i] * frac) /
            255;
          frame.bars[i] = frame.bars[i] * 0.25 + v * 0.75;
        }
      }

      // =====================================================================
      // SOURCE 3: BRIEF FALLBACK WHILE TRACK IS ANALYZING (~1s) OR NON-YT
      // =====================================================================
      else if (playing) {
        frame.isLive = false;
        const isBassPreset =
          filter === "bassboost" || filter === "subbass" || filter === "club";
        const isFastPreset =
          filter === "nightcore" || filter === "rock" || filter === "pop";
        const isSlowPreset =
          filter === "vaporwave" || filter === "lofi" || filter === "soft";

        const seedBpm = 96 + (trackSeed % 44);
        const bpm = isFastPreset
          ? Math.max(134, seedBpm + 16)
          : isSlowPreset
            ? Math.min(96, seedBpm - 18)
            : isBassPreset
              ? Math.max(122, seedBpm)
              : seedBpm;

        const progress =
          trackDur > 10 ? (trackPos % trackDur) / trackDur : (frame.time % 90) / 90;
        let sectionEnergy = 0.62;
        let simPhase: MusicalPhase = "groove";
        if (progress < 0.08 || (progress > 0.52 && progress < 0.62) || progress > 0.94) {
          sectionEnergy = 0.25;
          simPhase = "ambient";
        } else if ((progress >= 0.2 && progress < 0.27) || (progress >= 0.62 && progress < 0.69)) {
          sectionEnergy = 0.65;
          simPhase = "buildup";
        } else if ((progress >= 0.27 && progress < 0.46) || (progress >= 0.69 && progress < 0.88)) {
          sectionEnergy = 0.95;
          simPhase = "drop";
        }
        frame.phase = simPhase;

        const beatsPerSec = bpm / 60;
        const prevPhase = simBeatPhase;
        simBeatPhase = (simBeatPhase + dt * beatsPerSec) % 1;
        if (simBeatPhase < prevPhase) simBeatCount = (simBeatCount + 1) % 32;

        const kickEnv = Math.exp(-simBeatPhase * 7.2);
        const isKickBeat = simPhase === "ambient" ? simBeatCount % 4 === 0 : true;
        const bassMult = (isBassPreset ? 1.15 : isSlowPreset ? 0.75 : 1.0) * sectionEnergy;

        rawSub = Math.min(1, (isKickBeat ? kickEnv * 0.88 : 0.14) * bassMult);
        rawBass = Math.min(1, (isKickBeat ? kickEnv * 0.9 : 0.16) * bassMult);
        rawMid = (0.24 + Math.abs(Math.sin(frame.time * 2.7)) * 0.4) * sectionEnergy;
        rawTreble = (0.14 + Math.exp(-((simBeatPhase * 2) % 1) * 11) * 0.5) * sectionEnergy;
        bassFlux = simBeatPhase < 0.08 && isKickBeat ? 0.35 * sectionEnergy : 0;
        snareFlux = Math.abs(simBeatPhase - 0.5) < 0.06 ? 0.25 * sectionEnergy : 0;

        for (let i = 0; i < BAR_COUNT; i++) {
          const frac = i / (BAR_COUNT - 1);
          const bandEnergy = frac < 0.28 ? rawBass : frac < 0.65 ? rawMid : rawTreble;
          const wave = 0.55 + 0.45 * Math.sin(frame.time * (4.5 + i * 0.5) + i * 0.8);
          frame.bars[i] = frame.bars[i] * 0.45 + Math.min(1, bandEnergy * wave) * 0.55;
        }
      } else {
        frame.isLive = false;
        frame.phase = "ambient";
        for (let i = 0; i < BAR_COUNT; i++) {
          frame.bars[i] *= 0.84;
        }
      }

      // Smooth bands (snappy attack, crisp release)
      frame.subBass += (rawSub - frame.subBass) * (rawSub > frame.subBass ? 0.72 : 0.2);
      frame.bass += (rawBass - frame.bass) * (rawBass > frame.bass ? 0.72 : 0.2);
      frame.mid += (rawMid - frame.mid) * (rawMid > frame.mid ? 0.55 : 0.18);
      frame.treble += (rawTreble - frame.treble) * (rawTreble > frame.treble ? 0.6 : 0.24);

      const rawEnergy =
        rawBass * 0.44 + rawSub * 0.22 + rawMid * 0.2 + rawTreble * 0.14;
      frame.energy += (rawEnergy - frame.energy) * 0.32;

      // Rolling baselines
      fluxAvg = fluxAvg * 0.92 + bassFlux * 0.08;
      bassAvg = bassAvg * 0.94 + rawBass * 0.06;
      prevEnergyAvg = energyAvg;
      energyAvg = energyAvg * 0.96 + rawEnergy * 0.04;
      energySlope = energySlope * 0.9 + (energyAvg - prevEnergyAvg) * 60 * 0.1;

      // If using live mic (no pre-computed mapPhase), classify phase online
      if (analyser && !mapPhase) {
        if (energyAvg < 0.22 && rawBass < 0.32) {
          frame.phase = "ambient";
        } else if (rawBass > 0.62 && energyAvg > 0.46) {
          frame.phase = "drop";
        } else if (energySlope > 0.015 && rawTreble > 0.26) {
          frame.phase = "buildup";
        } else {
          frame.phase = "groove";
        }
      }

      // Snare impulse
      if (snareFlux > (beatMap ? 0.48 : 0.1)) {
        frame.snare = Math.min(1, beatMap ? snareFlux : snareFlux * 4.5);
      }

      // Beat & Drop Onset Trigger
      const isBeatMapSource = Boolean(beatMap && !analyser && playing);
      const minBeatInterval = 155;
      const shouldTriggerBeat = isBeatMapSource
        ? prePickedBeat > 0
        : analyser
          ? bassFlux > Math.max(0.045, fluxAvg * 1.55) && rawBass > 0.26
          : bassFlux > 0.12 && rawBass > 0.24;

      if ((analyser || playing) && shouldTriggerBeat && now - lastBeatMs > minBeatInterval) {
        lastBeatMs = now;
        frame.beat = isBeatMapSource
          ? Math.max(frame.beat, prePickedBeat)
          : Math.min(1, 0.55 + rawBass * 0.45 + bassFlux * 1.5);
        frame.beatTriggered = true;

        // Heavy Drop Detection
        const isDrop = isBeatMapSource
          ? prePickedDrop > 0 && now - lastDropMs > 950
          : rawBass > 0.62 &&
            (rawBass - bassAvg > 0.12 || bassFlux > fluxAvg * 2.1) &&
            now - lastDropMs > 1100;

        if (isDrop) {
          lastDropMs = now;
          frame.drop = 1.0;
          frame.dropTriggered = true;
          frame.flash = Math.min(1, 0.74 * gain);
          frame.chroma = Math.min(1, 0.95 * gain);

          // Automatically morph visual scene on major drops (at most once every 10s)
          if (now - lastSceneSwitchMs > 10000) {
            lastSceneSwitchMs = now;
            frame.sceneEpoch = (frame.sceneEpoch + 1) % 5;
          }
        } else if (frame.phase !== "ambient") {
          frame.flash = Math.max(frame.flash, Math.min(0.36, 0.18 * gain));
          frame.chroma = Math.max(frame.chroma, Math.min(0.45, 0.22 * gain));
        }

        // Camera shake on strong kicks/drops — never during calm ambient sections!
        if (frame.phase !== "ambient") {
          const shakeMag =
            (isDrop ? 16 : frame.phase === "drop" ? 8.5 : 4.2) *
            gain *
            Math.min(1.25, rawBass + 0.25);
          frame.shakeX = (Math.random() * 2 - 1) * shakeMag;
          frame.shakeY = (Math.random() * 2 - 1) * shakeMag;
          frame.shakeRot =
            (Math.random() * 2 - 1) * (isDrop ? 1.8 : 0.55) * gain;
        }
      }

      // Frame-rate independent exponential decays
      frame.beat *= Math.exp(-dt * 9.0);
      frame.snare *= Math.exp(-dt * 12.0);
      frame.drop *= Math.exp(-dt * 3.5);
      frame.flash *= Math.exp(-dt * 9.5);
      frame.chroma *= Math.exp(-dt * 11.5);
      const shakeDecay = Math.exp(-dt * 16.0);
      frame.shakeX *= -shakeDecay;
      frame.shakeY *= -shakeDecay;
      frame.shakeRot *= -shakeDecay;

      if (Math.abs(frame.shakeX) < 0.08) frame.shakeX = 0;
      if (Math.abs(frame.shakeY) < 0.08) frame.shakeY = 0;
      if (Math.abs(frame.shakeRot) < 0.02) frame.shakeRot = 0;

      subscribersRef.current.forEach((fn) => fn(frame, dt));

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(animId);
    };
  }, [active]);

  return {
    frameRef,
    subscribe,
    sourceMode,
    statusError,
    syncOffsetMs,
    setSyncOffsetMs,
    clearError: useCallback(() => setStatusError(null), []),
    retryAutoAnalyze,
    tapSyncToBeat,
    startMicAudio,
    stopMicAudio,
  };
}
