import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioFilterPreset } from "../types";

export type AudioSourceMode = "sim" | "system" | "mic";
export type ReactorIntensity = "normal" | "extreme" | "chaos";

export interface AudioReactorFrame {
  /** 0..1 sub-bass (20-85 Hz) */
  subBass: number;
  /** 0..1 punchy bass / kick (20-160 Hz) */
  bass: number;
  /** 0..1 mids / vocals (160-2000 Hz) */
  mid: number;
  /** 0..1 highs / hi-hats (2000-12000 Hz) */
  treble: number;
  /** 0..1 weighted overall energy */
  energy: number;
  /** 0..1 sharp decaying beat impulse */
  beat: number;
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
  /** Elapsed simulation/render time in seconds */
  time: number;
  /** 26-band normalized spectrum (0..1) — mutated in place, never reallocated */
  bars: Float32Array;
  /** True when fed by real Web Audio AnalyserNode */
  isLive: boolean;
  /** True when a new beat triggered on this exact frame */
  beatTriggered: boolean;
  /** True when a heavy drop triggered on this exact frame */
  dropTriggered: boolean;
}

const BAR_COUNT = 26;
const FFT_SIZE = 256; // 128 frequency bins — ultra-fast FFT

export function createEmptyReactorFrame(): AudioReactorFrame {
  return {
    subBass: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    beat: 0,
    drop: 0,
    flash: 0,
    chroma: 0,
    shakeX: 0,
    shakeY: 0,
    shakeRot: 0,
    time: 0,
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

interface UseAudioReactorOptions {
  active: boolean;
  isPlaying: boolean;
  audioFilter: AudioFilterPreset;
  intensity: ReactorIntensity;
}

export type FrameSubscriber = (frame: AudioReactorFrame, dt: number) => void;

export function useAudioReactor({
  active,
  isPlaying,
  audioFilter,
  intensity,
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

  const configRef = useRef({ active, isPlaying, audioFilter, intensity, sourceMode });
  useEffect(() => {
    configRef.current = { active, isPlaying, audioFilter, intensity, sourceMode };
  }, [active, isPlaying, audioFilter, intensity, sourceMode]);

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

      // Immediately stop any video tracks from getDisplayMedia so zero screen-capture overhead runs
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
      analyser.smoothingTimeConstant = 0.72;
      analyser.minDecibels = -86;
      analyser.maxDecibels = -18;

      // Connect source -> analyser ONLY (never to ctx.destination to avoid echo/feedback!)
      source.connect(analyser);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      streamRef.current = stream;

      const onEnded = () => {
        stopLiveAudio();
      };
      audioTracks[0].addEventListener("ended", onEnded, { once: true });

      setStatusError(null);
      setSourceMode(mode);
      return true;
    },
    [stopLiveAudio]
  );

  const startSystemAudio = useCallback(async () => {
    setStatusError(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatusError("Bu tarayıcı sistem/sekme sesi yakalamayı desteklemiyor. Mikrofon modunu deneyebilirsin.");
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
        setStatusError(null); // user cancelled picker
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

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopLiveAudio();
    };
  }, [stopLiveAudio]);

  // Single shared requestAnimationFrame loop — completely halted when !active or tab hidden
  useEffect(() => {
    if (!active) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let animId = 0;
    let lastNow = performance.now();
    let bassAvg = 0.2;
    let energyAvg = 0.2;
    let lastBeatMs = 0;
    let lastDropMs = 0;
    let simBeatPhase = 0;
    let simBarCount = 0;

    // Pre-computed logarithmic bin ranges for 26 spectrum bars over 128 FFT bins
    const barBinStart = new Int16Array(BAR_COUNT);
    const barBinEnd = new Int16Array(BAR_COUNT);
    for (let i = 0; i < BAR_COUNT; i++) {
      const t0 = i / BAR_COUNT;
      const t1 = (i + 1) / BAR_COUNT;
      const b0 = Math.floor(Math.pow(t0, 1.85) * 96);
      const b1 = Math.max(b0 + 1, Math.floor(Math.pow(t1, 1.85) * 96));
      barBinStart[i] = b0;
      barBinEnd[i] = Math.min(127, b1);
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

      if (isLive && analyser) {
        const data = freqDataRef.current;
        analyser.getByteFrequencyData(data);

        // At 48kHz / 256 FFT, each bin ≈ 187.5 Hz.
        // Bin 0..1 = sub-bass (~0-280Hz), Bin 0..3 = bass/kick, Bin 4..18 = mids, Bin 19..64 = treble
        rawSub = (data[0] * 0.6 + data[1] * 0.4) / 255;
        rawBass =
          (data[0] * 0.35 + data[1] * 0.35 + data[2] * 0.2 + data[3] * 0.1) /
          255;

        let midSum = 0;
        for (let i = 4; i <= 18; i++) midSum += data[i];
        rawMid = midSum / (15 * 255);

        let trebleSum = 0;
        for (let i = 19; i <= 60; i++) trebleSum += data[i];
        rawTreble = trebleSum / (42 * 255);

        // Update 26 spectrum bars directly in-place
        for (let i = 0; i < BAR_COUNT; i++) {
          let maxVal = 0;
          const start = barBinStart[i];
          const end = barBinEnd[i];
          for (let b = start; b <= end; b++) {
            if (data[b] > maxVal) maxVal = data[b];
          }
          // Boost highs slightly so visual spectrum looks balanced
          const norm = Math.min(1, (maxVal / 255) * (1 + (i / BAR_COUNT) * 0.45));
          frame.bars[i] = frame.bars[i] * 0.45 + norm * 0.55;
        }
      } else if (playing) {
        // High-energy procedural rhythm & bass synthesizer fallback
        const isBassPreset =
          filter === "bassboost" || filter === "subbass" || filter === "club";
        const isFastPreset =
          filter === "nightcore" || filter === "rock" || filter === "pop";
        const isSlowPreset = filter === "vaporwave" || filter === "lofi" || filter === "soft";

        const bpm = isFastPreset ? 148 : isBassPreset ? 128 : isSlowPreset ? 88 : 118;
        const beatsPerSec = bpm / 60;
        const prevPhase = simBeatPhase;
        simBeatPhase = (simBeatPhase + dt * beatsPerSec) % 1;

        if (simBeatPhase < prevPhase) {
          simBarCount = (simBarCount + 1) % 16;
        }

        // Sharp kick envelope on every beat + extra punch on downbeats
        const kickEnv = Math.exp(-simBeatPhase * 6.8);
        const downbeatBoost = simBarCount % 4 === 0 ? 1.25 : 1.0;
        const dropBar = simBarCount === 0 || simBarCount === 8;

        const bassMult = isBassPreset ? 1.22 : isSlowPreset ? 0.78 : 1.0;
        rawSub = Math.min(1, kickEnv * 0.88 * bassMult * downbeatBoost);
        rawBass = Math.min(
          1,
          (kickEnv * 0.92 + Math.sin(frame.time * 4.2) * 0.08 + 0.08) *
            bassMult *
            (dropBar && simBeatPhase < 0.16 ? 1.3 : 1.0)
        );
        rawMid =
          0.28 +
          Math.abs(Math.sin(frame.time * 3.1 + 0.6)) * 0.36 +
          Math.exp(-((simBeatPhase + 0.5) % 1) * 7.5) * 0.25;
        rawTreble =
          0.18 +
          Math.exp(-((simBeatPhase * 2) % 1) * 10) * 0.48 +
          Math.abs(Math.sin(frame.time * 13.7)) * 0.18;

        for (let i = 0; i < BAR_COUNT; i++) {
          const frac = i / (BAR_COUNT - 1);
          const bandEnergy =
            frac < 0.28
              ? rawBass
              : frac < 0.65
                ? rawMid
                : rawTreble;
          const wave =
            0.65 + 0.35 * Math.sin(frame.time * (5 + i * 0.45) + i * 0.7);
          const target = Math.min(1, bandEnergy * wave * (0.9 + (1 - frac) * 0.25));
          frame.bars[i] = frame.bars[i] * 0.5 + target * 0.5;
        }
      } else {
        // Paused: smoothly decay to calm idle
        for (let i = 0; i < BAR_COUNT; i++) {
          frame.bars[i] *= 0.85;
        }
      }

      // Smooth bands (fast attack, crisp release)
      const attack = 0.62;
      const release = 0.18;
      frame.subBass +=
        (rawSub - frame.subBass) * (rawSub > frame.subBass ? attack : release);
      frame.bass +=
        (rawBass - frame.bass) * (rawBass > frame.bass ? attack : release);
      frame.mid +=
        (rawMid - frame.mid) * (rawMid > frame.mid ? 0.5 : 0.16);
      frame.treble +=
        (rawTreble - frame.treble) * (rawTreble > frame.treble ? 0.55 : 0.22);

      const rawEnergy =
        rawBass * 0.45 + rawSub * 0.2 + rawMid * 0.2 + rawTreble * 0.15;
      frame.energy += (rawEnergy - frame.energy) * 0.32;

      // Adaptive beat & drop detection
      bassAvg = bassAvg * 0.94 + rawBass * 0.06;
      energyAvg = energyAvg * 0.96 + rawEnergy * 0.04;

      const minBeatInterval = isLive ? 175 : 220;
      const bassSpike = rawBass - bassAvg;
      const beatThreshold = isLive ? 0.095 : 0.11;

      if (
        (isLive || playing) &&
        rawBass > 0.28 &&
        bassSpike > beatThreshold &&
        now - lastBeatMs > minBeatInterval
      ) {
        lastBeatMs = now;
        frame.beat = Math.min(1, 0.72 + bassSpike * 1.4);
        frame.beatTriggered = true;

        // Heavy Drop Detection (massive bass + overall energy surge)
        const energySpike = rawEnergy - energyAvg;
        const isDrop =
          rawBass > 0.62 &&
          (bassSpike > (isLive ? 0.16 : 0.21) || energySpike > 0.15) &&
          now - lastDropMs > 900;

        if (isDrop) {
          lastDropMs = now;
          frame.drop = 1.0;
          frame.dropTriggered = true;
          frame.flash = Math.min(1, 0.75 * gain);
          frame.chroma = Math.min(1, 0.95 * gain);
        } else {
          frame.flash = Math.max(frame.flash, Math.min(0.42, 0.24 * gain));
          frame.chroma = Math.max(frame.chroma, Math.min(0.6, 0.32 * gain));
        }

        // Trigger directional camera shake impulse
        const shakeMag = (isDrop ? 16 : 6.5) * gain * Math.min(1.3, rawBass + 0.35);
        frame.shakeX = (Math.random() * 2 - 1) * shakeMag;
        frame.shakeY = (Math.random() * 2 - 1) * shakeMag;
        frame.shakeRot = (Math.random() * 2 - 1) * (isDrop ? 1.85 : 0.65) * gain;
      }

      // Exponential decays (frame-rate independent)
      const beatDecay = Math.exp(-dt * 8.5);
      const dropDecay = Math.exp(-dt * 3.6);
      const flashDecay = Math.exp(-dt * 9.5);
      const chromaDecay = Math.exp(-dt * 11.0);
      const shakeDecay = Math.exp(-dt * 16.0);

      frame.beat *= beatDecay;
      frame.drop *= dropDecay;
      frame.flash *= flashDecay;
      frame.chroma *= chromaDecay;
      frame.shakeX *= -shakeDecay; // oscillating spring snap-back
      frame.shakeY *= -shakeDecay;
      frame.shakeRot *= -shakeDecay;

      if (Math.abs(frame.shakeX) < 0.08) frame.shakeX = 0;
      if (Math.abs(frame.shakeY) < 0.08) frame.shakeY = 0;
      if (Math.abs(frame.shakeRot) < 0.02) frame.shakeRot = 0;

      // Notify all subscribers (Canvas + DOM direct updaters) in this exact frame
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
