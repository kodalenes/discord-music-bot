import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioFilterPreset } from "../types";

export type AudioSourceMode = "sim" | "system" | "mic";
export type ReactorIntensity = "normal" | "extreme" | "chaos";
export type MusicalPhase = "ambient" | "groove" | "buildup" | "drop";

export interface AudioReactorFrame {
  /** 0..1 sub-bass (20-95 Hz) */
  subBass: number;
  /** 0..1 punchy bass / kick (45-190 Hz) */
  bass: number;
  /** 0..1 mids / vocals (250-2200 Hz) */
  mid: number;
  /** 0..1 highs / hi-hats / snare air (2200-12000 Hz) */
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
  /** Current musical section/mood detected from audio (or song structure) */
  phase: MusicalPhase;
  /** Increments on major drops/section shifts so visuals can morph scenes */
  sceneEpoch: number;
  /** 26-band normalized spectrum (0..1) — mutated in place */
  bars: Float32Array;
  /** True when fed by real Web Audio AnalyserNode */
  isLive: boolean;
  /** True when a new beat triggered on this exact frame */
  beatTriggered: boolean;
  /** True when a heavy drop triggered on this exact frame */
  dropTriggered: boolean;
}

const BAR_COUNT = 26;
const FFT_SIZE = 1024; // 512 frequency bins (~46.8 Hz per bin at 48kHz) — razor-sharp bass separation, <0.1ms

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
  position: number;
  duration: number;
}

export type FrameSubscriber = (frame: AudioReactorFrame, dt: number) => void;

export function useAudioReactor({
  active,
  isPlaying,
  audioFilter,
  intensity,
  trackId,
  position,
  duration,
}: UseAudioReactorOptions) {
  const [sourceMode, setSourceMode] = useState<AudioSourceMode>("sim");
  const [statusError, setStatusError] = useState<string | null>(null);

  const frameRef = useRef<AudioReactorFrame>(createEmptyReactorFrame());
  const subscribersRef = useRef<Set<FrameSubscriber>>(new Set());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(FFT_SIZE / 2))
  );
  const prevFreqDataRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(new ArrayBuffer(FFT_SIZE / 2))
  );

  const configRef = useRef({
    active,
    isPlaying,
    audioFilter,
    intensity,
    sourceMode,
    trackId,
    trackSeed: hashTrackId(trackId || "none"),
    position,
    duration,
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
      duration,
    };
    // Shift scene epoch when switching to a new track so each song has a fresh visual identity
    if (trackId && trackId !== prevTrackId) {
      frameRef.current.sceneEpoch = nextSeed % 5;
    }
  }, [active, isPlaying, audioFilter, intensity, sourceMode, trackId, position, duration]);

  const subscribe = useCallback((fn: FrameSubscriber) => {
    subscribersRef.current.add(fn);
    return () => {
      subscribersRef.current.delete(fn);
    };
  }, []);

  const stopLiveAudio = useCallback(() => {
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
        // ignore disconnect errors
      }
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setSourceMode("sim");
  }, []);

  const attachStream = useCallback(
    async (stream: MediaStream, mode: "system" | "mic") => {
      stopLiveAudio();

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        for (const t of stream.getTracks()) t.stop();
        setStatusError(
          mode === "system"
            ? 'Ses paylaşımı bulunamadı. Pencere seçerken "Sesi paylaş" kutucuğunu işaretle.'
            : "Mikrofon sesi alınamadı."
        );
        return false;
      }

      // Immediately stop video tracks from getDisplayMedia so zero screen-capture overhead runs
      for (const videoTrack of stream.getVideoTracks()) {
        videoTrack.stop();
        stream.removeTrack(videoTrack);
      }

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

      // Connect source -> analyser ONLY (never to ctx.destination to avoid echo/feedback)
      source.connect(analyser);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      streamRef.current = stream;

      audioTracks[0].addEventListener(
        "ended",
        () => {
          stopLiveAudio();
        },
        { once: true }
      );

      setStatusError(null);
      setSourceMode(mode);
      return true;
    },
    [stopLiveAudio]
  );

  const startSystemAudio = useCallback(async () => {
    setStatusError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatusError(
        "Bu tarayıcı sistem/sekme sesi yakalamayı desteklemiyor. Mikrofon modunu dene."
      );
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });
      return await attachStream(stream, "system");
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setStatusError(null);
      } else {
        setStatusError("Sistem sesi bağlanamadı. Mikrofon modunu deneyebilirsin.");
      }
      return false;
    }
  }, [attachStream]);

  const startMicAudio = useCallback(async () => {
    setStatusError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusError("Tarayıcı mikrofon erişimini desteklemiyor.");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
      return await attachStream(stream, "mic");
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setStatusError("Mikrofon izni reddedildi.");
      } else {
        setStatusError("Mikrofon başlatılamadı.");
      }
      return false;
    }
  }, [attachStream]);

  useEffect(() => {
    return () => {
      stopLiveAudio();
    };
  }, [stopLiveAudio]);

  // Single shared 60fps requestAnimationFrame loop — completely stopped when !active
  useEffect(() => {
    if (!active) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let animId = 0;
    let lastNow = performance.now();

    // Rolling adaptive averages for real-time onset & musical phase detection
    let fluxAvg = 0.05;
    let bassAvg = 0.18;
    let energyAvg = 0.18;
    let energySlope = 0;
    let prevEnergyAvg = 0.18;
    let lastBeatMs = 0;
    let lastDropMs = 0;
    let lastSceneSwitchMs = 0;
    let simBeatPhase = 0;
    let simBeatCount = 0;

    // Pre-computed logarithmic bin ranges for 26 spectrum bars over 512 bins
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
        trackSeed,
        position: trackPos,
        duration: trackDur,
      } = configRef.current;

      const gain = prefersReducedMotion ? 0.18 : INTENSITY_GAIN[mode];
      const frame = frameRef.current;
      frame.time += dt;
      frame.beatTriggered = false;
      frame.dropTriggered = false;

      const analyser = analyserRef.current;
      const isLive = Boolean(analyser);
      frame.isLive = isLive;

      let rawSub = 0;
      let rawBass = 0;
      let rawMid = 0;
      let rawTreble = 0;
      let bassFlux = 0;
      let snareFlux = 0;

      if (isLive && analyser) {
        const data = freqDataRef.current;
        const prev = prevFreqDataRef.current;
        analyser.getByteFrequencyData(data);

        // At 48kHz / 1024 FFT, each bin ≈ 46.875 Hz:
        // Sub-bass (45-95 Hz): bins 1..2
        // Kick / Punch (45-190 Hz): bins 1..4
        // Mid / Vocals (280-2200 Hz): bins 6..47
        // Treble / Hi-hat (2200-11500 Hz): bins 48..245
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

        // Half-wave rectified spectral flux for razor-sharp kick & snare onset detection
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

        // Copy current spectrum into prev buffer (zero allocation)
        prev.set(data);

        // Update 26 spectrum bars directly in-place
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
      } else if (playing) {
        // Track-aware dynamic song-structure simulation (intro -> verse -> buildup -> drop -> breakdown)
        const isBassPreset =
          filter === "bassboost" || filter === "subbass" || filter === "club";
        const isFastPreset =
          filter === "nightcore" || filter === "rock" || filter === "pop";
        const isSlowPreset =
          filter === "vaporwave" || filter === "lofi" || filter === "soft";

        // Per-song unique BPM (92..148) derived from trackSeed + filter
        const seedBpm = 96 + (trackSeed % 44);
        const bpm = isFastPreset
          ? Math.max(134, seedBpm + 16)
          : isSlowPreset
            ? Math.min(96, seedBpm - 18)
            : isBassPreset
              ? Math.max(122, seedBpm)
              : seedBpm;

        const progress = trackDur > 10 ? (trackPos % trackDur) / trackDur : (frame.time % 90) / 90;
        // Song structural energy curve: quiet intro, groove verse, buildup, big drop, breakdown, final drop
        let sectionEnergy = 0.65;
        let simPhase: MusicalPhase = "groove";
        if (progress < 0.08 || (progress > 0.52 && progress < 0.62) || progress > 0.94) {
          sectionEnergy = 0.25;
          simPhase = "ambient";
        } else if ((progress >= 0.2 && progress < 0.27) || (progress >= 0.62 && progress < 0.69)) {
          sectionEnergy = 0.62 + ((progress % 0.07) / 0.07) * 0.35;
          simPhase = "buildup";
        } else if ((progress >= 0.27 && progress < 0.46) || (progress >= 0.69 && progress < 0.88)) {
          sectionEnergy = 1.0;
          simPhase = "drop";
        }
        frame.phase = simPhase;

        const beatsPerSec = bpm / 60;
        const prevPhase = simBeatPhase;
        simBeatPhase = (simBeatPhase + dt * beatsPerSec) % 1;
        if (simBeatPhase < prevPhase) {
          simBeatCount = (simBeatCount + 1) % 32;
        }

        const kickEnv = Math.exp(-simBeatPhase * 7.2);
        const isKickBeat =
          simPhase === "ambient"
            ? simBeatCount % 4 === 0
            : simPhase === "buildup"
              ? true
              : simBeatCount % 2 === 0 || simPhase === "drop";

        const bassMult = (isBassPreset ? 1.2 : isSlowPreset ? 0.75 : 1.0) * sectionEnergy;
        rawSub = Math.min(1, (isKickBeat ? kickEnv * 0.92 : 0.15) * bassMult);
        rawBass = Math.min(
          1,
          ((isKickBeat ? kickEnv * 0.95 : 0.18) + Math.sin(frame.time * 3.8) * 0.08) *
            bassMult
        );
        rawMid =
          (0.22 + Math.abs(Math.sin(frame.time * 2.7 + (trackSeed % 7))) * 0.45) *
          (0.45 + sectionEnergy * 0.55);
        rawTreble =
          (0.14 + Math.exp(-((simBeatPhase * 2) % 1) * 11) * 0.55) *
          (simPhase === "buildup" ? 1.25 : sectionEnergy);

        bassFlux = simBeatPhase < 0.08 && isKickBeat ? 0.22 * sectionEnergy : 0;
        snareFlux =
          Math.abs(simBeatPhase - 0.5) < 0.06 && simPhase !== "ambient"
            ? 0.2 * sectionEnergy
            : 0;

        for (let i = 0; i < BAR_COUNT; i++) {
          const frac = i / (BAR_COUNT - 1);
          const bandEnergy =
            frac < 0.28 ? rawBass : frac < 0.65 ? rawMid : rawTreble;
          const wave =
            0.55 + 0.45 * Math.sin(frame.time * (4.5 + i * 0.5) + i * 0.8 + (trackSeed % 11));
          const target = Math.min(1, bandEnergy * wave);
          frame.bars[i] = frame.bars[i] * 0.45 + target * 0.55;
        }
      } else {
        frame.phase = "ambient";
        for (let i = 0; i < BAR_COUNT; i++) {
          frame.bars[i] *= 0.84;
        }
      }

      // Smooth bands (snappy attack, clean release)
      frame.subBass += (rawSub - frame.subBass) * (rawSub > frame.subBass ? 0.68 : 0.18);
      frame.bass += (rawBass - frame.bass) * (rawBass > frame.bass ? 0.68 : 0.18);
      frame.mid += (rawMid - frame.mid) * (rawMid > frame.mid ? 0.52 : 0.16);
      frame.treble += (rawTreble - frame.treble) * (rawTreble > frame.treble ? 0.58 : 0.22);

      const rawEnergy =
        rawBass * 0.44 + rawSub * 0.22 + rawMid * 0.2 + rawTreble * 0.14;
      frame.energy += (rawEnergy - frame.energy) * 0.3;

      // Rolling baselines
      fluxAvg = fluxAvg * 0.92 + bassFlux * 0.08;
      bassAvg = bassAvg * 0.94 + rawBass * 0.06;
      prevEnergyAvg = energyAvg;
      energyAvg = energyAvg * 0.96 + rawEnergy * 0.04;
      energySlope = energySlope * 0.9 + (energyAvg - prevEnergyAvg) * 60 * 0.1;

      // Live Musical Phase Classification (so quiet verses stay calm & drops explode!)
      if (isLive) {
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
      if (snareFlux > 0.095) {
        frame.snare = Math.min(1, snareFlux * 4.5);
      }

      // Beat & Drop Trigger (Spectral Flux + Bass Threshold)
      const minBeatInterval = isLive ? 170 : 210;
      const fluxTrigger = isLive
        ? bassFlux > Math.max(0.045, fluxAvg * 1.55) && rawBass > 0.26
        : bassFlux > 0.09 && rawBass > 0.24;

      if ((isLive || playing) && fluxTrigger && now - lastBeatMs > minBeatInterval) {
        lastBeatMs = now;
        const beatStrength = Math.min(1, 0.55 + rawBass * 0.55 + bassFlux * 1.5);
        frame.beat = beatStrength;
        frame.beatTriggered = true;

        // Heavy Drop Detection
        const isDrop =
          rawBass > (isLive ? 0.58 : 0.68) &&
          (rawBass - bassAvg > 0.11 || bassFlux > fluxAvg * 2.1) &&
          now - lastDropMs > 1100;

        if (isDrop) {
          lastDropMs = now;
          frame.drop = 1.0;
          frame.dropTriggered = true;
          frame.phase = "drop";
          frame.flash = Math.min(1, 0.72 * gain);
          frame.chroma = Math.min(1, 0.95 * gain);

          // Automatically morph visual scene on major drops (at most once every 9s)
          if (now - lastSceneSwitchMs > 9000) {
            lastSceneSwitchMs = now;
            frame.sceneEpoch = (frame.sceneEpoch + 1) % 5;
          }
        } else if (frame.phase !== "ambient") {
          frame.flash = Math.max(frame.flash, Math.min(0.36, 0.18 * gain));
          frame.chroma = Math.max(frame.chroma, Math.min(0.45, 0.22 * gain));
        }

        // Only shake camera on strong kicks/drops — never during calm ambient sections!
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
    clearError: useCallback(() => setStatusError(null), []),
    startSystemAudio,
    startMicAudio,
    stopLiveAudio,
  };
}
