import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import {
  IOS_USER_AGENT,
  resolveAudioStreamUrl,
} from "../registerAudioAnalyzeRoute.js";

export interface TrackDjAnalysis {
  videoId: string;
  durationSec: number;
  bpm: number;
  bpmConfidence: number;
  introEndSec: number;
  outroStartSec: number;
  /** Exact beat timestamps in seconds */
  beatGridSec: number[];
  /** 0..1 average musical energy */
  energy: number;
  /** Dominant pitch class 0..11 (C=0, C#=1, ..., B=11) for harmonic mix ordering */
  keyIndex: number;
  keyLabel: string;
}

const KEY_LABELS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

const ANALYSIS_SAMPLE_RATE = 11025;
const HOP_SAMPLES = 256; // ~23.2ms per onset frame (~43.06 Hz)
const MAX_CACHE = 40;

const analysisCache = new Map<string, TrackDjAnalysis>();
const inflight = new Map<string, Promise<TrackDjAnalysis | null>>();

/**
 * Decodes the track's audio stream into 11025 Hz mono 16-bit PCM using ffmpeg-static.
 * Fast (~350-600ms for a full 3.5-minute song).
 */
async function decodeMonoPcm(
  streamUrl: string,
  maxSeconds = 480
): Promise<Int16Array | null> {
  if (!ffmpegPath) return null;

  return new Promise((resolve) => {
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-user_agent",
      IOS_USER_AGENT,
      "-t",
      String(maxSeconds),
      "-i",
      streamUrl,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(ANALYSIS_SAMPLE_RATE),
      "-f",
      "s16le",
      "pipe:1",
    ];

    const ff = spawn(ffmpegPath as unknown as string, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = maxSeconds * ANALYSIS_SAMPLE_RATE * 2;

    const timeout = setTimeout(() => {
      ff.kill("SIGKILL");
      resolve(null);
    }, 15000);

    ff.stdout.on("data", (chunk: Buffer) => {
      if (totalBytes < maxBytes) {
        chunks.push(chunk);
        totalBytes += chunk.byteLength;
      }
    });

    ff.on("error", () => {
      clearTimeout(timeout);
      resolve(null);
    });

    ff.on("close", () => {
      clearTimeout(timeout);
      if (totalBytes < ANALYSIS_SAMPLE_RATE * 2 * 4) {
        resolve(null);
        return;
      }
      const joined = Buffer.concat(chunks, totalBytes);
      const sampleCount = joined.byteLength >> 1;
      const samples = new Int16Array(
        joined.buffer,
        joined.byteOffset,
        sampleCount
      );
      resolve(samples);
    });
  });
}

/**
 * Computes BPM, beat grid, intro/outro cue points, energy, and dominant pitch class
 * directly from 11025 Hz mono PCM.
 */
function computeAnalysis(
  videoId: string,
  pcm: Int16Array
): TrackDjAnalysis {
  const durationSec = pcm.length / ANALYSIS_SAMPLE_RATE;
  const frameCount = Math.floor(pcm.length / HOP_SAMPLES);
  const hopSec = HOP_SAMPLES / ANALYSIS_SAMPLE_RATE;

  const rms = new Float32Array(frameCount);
  const lowEnergy = new Float32Array(frameCount);
  const onset = new Float32Array(frameCount);

  // Simple 1-pole low-pass at ~220 Hz to isolate kick/bass for rock-solid beat tracking
  const lpAlpha = 1 - Math.exp((-2 * Math.PI * 220) / ANALYSIS_SAMPLE_RATE);
  let lpState = 0;
  let prevLow = 0;
  let prevRms = 0;
  let rmsPeak = 0.0001;
  let rmsSum = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * HOP_SAMPLES;
    let sumSq = 0;
    let lowSq = 0;
    for (let i = 0; i < HOP_SAMPLES; i++) {
      const s = pcm[start + i] / 32768;
      lpState += lpAlpha * (s - lpState);
      sumSq += s * s;
      lowSq += lpState * lpState;
    }
    const r = Math.sqrt(sumSq / HOP_SAMPLES);
    const l = Math.sqrt(lowSq / HOP_SAMPLES);
    rms[f] = r;
    lowEnergy[f] = l;
    if (r > rmsPeak) rmsPeak = r;
    rmsSum += r;

    // Combined low-band + full-band half-wave rectified onset flux
    const dLow = Math.max(0, l - prevLow);
    const dFull = Math.max(0, r - prevRms);
    onset[f] = dLow * 0.72 + dFull * 0.28;
    prevLow = l;
    prevRms = r;
  }

  const avgRms = rmsSum / Math.max(1, frameCount);
  const energy = Math.min(1, avgRms / Math.max(0.08, rmsPeak * 0.45));

  // 1. Smart Intro & Outro Silence Trimming
  const silenceThresh = Math.max(0.012, rmsPeak * 0.075);
  let introEndSec = 0;
  for (let f = 0; f < Math.min(frameCount, Math.floor(30 / hopSec)); f++) {
    if (rms[f] > silenceThresh) {
      introEndSec = Math.max(0, f * hopSec - 0.04);
      break;
    }
  }

  // Find last audible moment (ignoring trailing silence)
  let lastAudibleSec = durationSec;
  for (let f = frameCount - 1; f >= Math.floor(frameCount * 0.5); f--) {
    if (rms[f] > silenceThresh) {
      lastAudibleSec = Math.min(durationSec, (f + 1) * hopSec);
      break;
    }
  }

  // 2. BPM Detection via Autocorrelation on Onset Envelope (74..164 BPM)
  const minBpm = 74;
  const maxBpm = 164;
  const minLag = Math.max(1, Math.floor(60 / (maxBpm * hopSec)));
  const maxLag = Math.min(
    Math.floor(frameCount / 3),
    Math.ceil(60 / (minBpm * hopSec))
  );

  // Use middle 70% of track for cleanest tempo lock (avoids quiet intros/outros)
  const startF = Math.floor(frameCount * 0.15);
  const endF = Math.floor(frameCount * 0.85);

  let bestLag = Math.round(60 / (120 * hopSec));
  let bestScore = -1;
  let scoreSum = 0;
  let scoreCnt = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const len = endF - startF - lag;
    if (len <= 10) continue;
    for (let i = startF; i < endF - lag; i++) {
      corr += onset[i] * onset[i + lag];
    }
    corr /= len;
    // Gentle Gaussian prior around 120 BPM to reduce half/double-time ambiguity
    const candBpm = 60 / (lag * hopSec);
    const prior = 1 + 0.14 * Math.exp(-Math.pow((candBpm - 122) / 36, 2));
    const weighted = corr * prior;
    scoreSum += weighted;
    scoreCnt++;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }

  let bpm = 60 / (bestLag * hopSec);
  if (bpm < 76) bpm *= 2;
  if (bpm > 164) bpm /= 2;
  bpm = Math.round(bpm * 10) / 10;

  const avgScore = scoreCnt > 0 ? scoreSum / scoreCnt : 0.0001;
  const bpmConfidence = Math.min(1, Math.max(0, (bestScore / Math.max(0.0001, avgScore) - 1) / 2.2));

  // 3. Phase-Aligned Beat Grid Construction
  const beatPeriodSec = 60 / bpm;
  const periodFrames = beatPeriodSec / hopSec;

  // Find best phase offset [0 .. periodFrames) maximizing onset alignment
  const steps = Math.max(8, Math.round(periodFrames));
  let bestPhaseFrames = 0;
  let bestPhaseScore = -1;
  for (let p = 0; p < steps; p++) {
    let sum = 0;
    for (let pos = startF + p; pos < endF; pos += periodFrames) {
      const idx = Math.round(pos);
      if (idx >= 0 && idx < frameCount) {
        sum += onset[idx];
      }
    }
    if (sum > bestPhaseScore) {
      bestPhaseScore = sum;
      bestPhaseFrames = p;
    }
  }

  const firstBeatSec = (bestPhaseFrames * hopSec) % beatPeriodSec;
  const beatGridSec: number[] = [];
  for (let t = firstBeatSec; t < durationSec; t += beatPeriodSec) {
    beatGridSec.push(Math.round(t * 1000) / 1000);
  }

  // Smart Outro Mix-Out Cue: ~10s before lastAudibleSec (snapped to nearest beat!)
  const desiredOutro = Math.max(
    introEndSec + 12,
    Math.min(lastAudibleSec - 9, durationSec - 10)
  );
  let outroStartSec = Math.max(0, Math.min(lastAudibleSec - 2, desiredOutro));
  if (beatGridSec.length > 0 && durationSec > 25) {
    let closest = beatGridSec[0];
    let minDiff = Math.abs(closest - desiredOutro);
    for (let i = 1; i < beatGridSec.length; i++) {
      const d = Math.abs(beatGridSec[i] - desiredOutro);
      if (d < minDiff) {
        minDiff = d;
        closest = beatGridSec[i];
      }
    }
    outroStartSec = closest;
  }

  // 4. Lightweight 12-pitch-class Goertzel Chroma Key Estimation (middle 30s sample)
  const keyIndex = estimateKeyIndex(pcm, startF * HOP_SAMPLES);

  return {
    videoId,
    durationSec,
    bpm,
    bpmConfidence,
    introEndSec,
    outroStartSec,
    beatGridSec,
    energy,
    keyIndex,
    keyLabel: KEY_LABELS[keyIndex] ?? "C",
  };
}

function estimateKeyIndex(pcm: Int16Array, offsetSample: number): number {
  const chroma = new Float64Array(12);
  const blockLen = 2048;
  const blocks = 12;
  const stride = Math.max(
    blockLen,
    Math.floor((pcm.length - offsetSample - blockLen) / Math.max(1, blocks))
  );

  // Check 3 octaves (C3..B5) using Goertzel power at each semitone frequency
  for (let pc = 0; pc < 12; pc++) {
    let totalPower = 0;
    for (let oct = 3; oct <= 5; oct++) {
      const midi = (oct + 1) * 12 + pc;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const omega = (2 * Math.PI * freq) / ANALYSIS_SAMPLE_RATE;
      const coeff = 2 * Math.cos(omega);

      for (let b = 0; b < blocks; b++) {
        const start = offsetSample + b * stride;
        if (start + blockLen >= pcm.length) break;
        let s1 = 0;
        let s2 = 0;
        for (let i = 0; i < blockLen; i++) {
          const s0 = pcm[start + i] / 32768 + coeff * s1 - s2;
          s2 = s1;
          s1 = s0;
        }
        totalPower += s1 * s1 + s2 * s2 - coeff * s1 * s2;
      }
    }
    chroma[pc] = totalPower;
  }

  let bestPc = 0;
  let bestVal = -1;
  for (let pc = 0; pc < 12; pc++) {
    if (chroma[pc] > bestVal) {
      bestVal = chroma[pc];
      bestPc = pc;
    }
  }
  return bestPc;
}

/**
 * Returns compatibility score (0..1) between two tracks based on BPM (including half/double-time)
 * and musical key circle-of-fifths proximity.
 */
export function computeDjCompatibility(
  a: TrackDjAnalysis,
  b: TrackDjAnalysis
): number {
  // BPM ratio considering natural, half-time, and double-time
  const ratios = [
    Math.abs(b.bpm - a.bpm) / a.bpm,
    Math.abs(b.bpm * 2 - a.bpm) / a.bpm,
    Math.abs(b.bpm * 0.5 - a.bpm) / a.bpm,
  ];
  const minDiff = Math.min(...ratios);
  const bpmScore = Math.max(0, 1 - minDiff / 0.25);

  // Circle of fifths distance (0 = same key, 1 = dominant/subdominant, etc.)
  const fifths = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const posA = fifths.indexOf(a.keyIndex);
  const posB = fifths.indexOf(b.keyIndex);
  const rawDist = Math.abs(posA - posB);
  const circleDist = Math.min(rawDist, 12 - rawDist);
  const keyScore = Math.max(0, 1 - circleDist / 6);

  const energyScore = 1 - Math.abs(a.energy - b.energy);

  return bpmScore * 0.55 + keyScore * 0.3 + energyScore * 0.15;
}

export function getCachedTrackAnalysis(
  videoId: string
): TrackDjAnalysis | null {
  return analysisCache.get(videoId) ?? null;
}

export async function analyzeTrackForDj(
  videoId: string
): Promise<TrackDjAnalysis | null> {
  if (!videoId) return null;

  const cached = analysisCache.get(videoId);
  if (cached) return cached;

  const running = inflight.get(videoId);
  if (running) return running;

  const task = (async (): Promise<TrackDjAnalysis | null> => {
    try {
      const resolved = await resolveAudioStreamUrl(videoId, true, false);
      if (!resolved) return null;

      const pcm = await decodeMonoPcm(resolved.url);
      if (!pcm) return null;

      const result = computeAnalysis(videoId, pcm);
      analysisCache.set(videoId, result);
      if (analysisCache.size > MAX_CACHE) {
        const oldest = analysisCache.keys().next().value;
        if (oldest) analysisCache.delete(oldest);
      }
      console.log(
        `[DJ Analyzer] ${videoId}: ${result.bpm} BPM (${Math.round(result.bpmConfidence * 100)}%), Key ${result.keyLabel}, intro=${result.introEndSec.toFixed(1)}s, outro=${result.outroStartSec.toFixed(1)}s`
      );
      return result;
    } catch (err) {
      console.warn(
        `[DJ Analyzer] Failed for ${videoId}:`,
        err instanceof Error ? err.message : err
      );
      return null;
    } finally {
      inflight.delete(videoId);
    }
  })();

  inflight.set(videoId, task);
  return task;
}
