import { API_URL } from "../socket";

export interface TrackBeatMap {
  videoId: string;
  durationSec: number;
  hopSec: number; // 0.02s (50 Hz / 20ms precision)
  frameCount: number;
  subBass: Float32Array;
  bass: Float32Array;
  mid: Float32Array;
  treble: Float32Array;
  energy: Float32Array;
  beatFlux: Float32Array;
  snareFlux: Float32Array;
  /** Peak-picked exact kick/beat onset strength (0 or 0.4..1.0) on the exact 20ms peak frame */
  beatHit: Float32Array;
  /** Peak-picked exact drop impact strength (0 or 0.7..1.0) on major drops */
  dropHit: Float32Array;
  /** 0 = ambient, 1 = groove, 2 = buildup, 3 = drop */
  phase: Uint8Array;
  /** Flattened frameCount * 26 Uint8 values (0..255) */
  bars: Uint8Array;
}

const BAR_COUNT = 26;
const FFT_N = 512;
const HALF_N = FFT_N >> 1; // 256 bins
const HOP_SEC = 0.02; // 50 frames per second (20ms precision!)
const MAX_CACHE_ENTRIES = 8;

const beatMapCache = new Map<string, TrackBeatMap>();
const inflightRequests = new Map<string, Promise<TrackBeatMap | null>>();

// Pre-computed bit-reversal table and Hann window for 512-point FFT
const BIT_REV = new Uint16Array(FFT_N);
const HANN = new Float32Array(FFT_N);
const COS_TABLE = new Float32Array(HALF_N);
const SIN_TABLE = new Float32Array(HALF_N);

{
  const bits = 9; // log2(512)
  for (let i = 0; i < FFT_N; i++) {
    let rev = 0;
    let x = i;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | (x & 1);
      x >>= 1;
    }
    BIT_REV[i] = rev;
    HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_N - 1)));
  }
  for (let i = 0; i < HALF_N; i++) {
    const angle = (-2 * Math.PI * i) / FFT_N;
    COS_TABLE[i] = Math.cos(angle);
    SIN_TABLE[i] = Math.sin(angle);
  }
}

// Pre-computed 26 logarithmic bar ranges across 256 bins
const BAR_START = new Int16Array(BAR_COUNT);
const BAR_END = new Int16Array(BAR_COUNT);
for (let i = 0; i < BAR_COUNT; i++) {
  const t0 = i / BAR_COUNT;
  const t1 = (i + 1) / BAR_COUNT;
  const b0 = Math.max(1, Math.floor(Math.pow(t0, 2.0) * 230));
  const b1 = Math.max(b0 + 1, Math.floor(Math.pow(t1, 2.0) * 230));
  BAR_START[i] = b0;
  BAR_END[i] = Math.min(HALF_N - 1, b1);
}

/** In-place Radix-2 Cooley-Tukey FFT (512 points) */
function fft512(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_N; i++) {
    const j = BIT_REV[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= FFT_N; size <<= 1) {
    const half = size >> 1;
    const step = FFT_N / size;
    for (let i = 0; i < FFT_N; i += size) {
      let tableIdx = 0;
      for (let j = i; j < i + half; j++) {
        const k = j + half;
        const cos = COS_TABLE[tableIdx];
        const sin = SIN_TABLE[tableIdx];
        const tRe = re[k] * cos - im[k] * sin;
        const tIm = re[k] * sin + im[k] * cos;
        re[k] = re[j] - tRe;
        im[k] = im[j] - tIm;
        re[j] += tRe;
        im[j] += tIm;
        tableIdx += step;
      }
    }
  }
}

function percentile96(arr: Float32Array): number {
  if (arr.length === 0) return 1;
  // Subsample max 2000 points for instant sorting
  const stride = Math.max(1, Math.floor(arr.length / 2000));
  const sample: number[] = [];
  for (let i = 0; i < arr.length; i += stride) {
    sample.push(arr[i]);
  }
  sample.sort((a, b) => a - b);
  const idx = Math.min(sample.length - 1, Math.floor(sample.length * 0.96));
  return Math.max(0.0001, sample[idx]);
}

function analyzeAudioBuffer(videoId: string, audioBuf: AudioBuffer): TrackBeatMap {
  const sampleRate = audioBuf.sampleRate;
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const totalSamples = audioBuf.length;

  // Decimate by 2 if sampleRate >= 40kHz so effective rate is ~22-24kHz (~45 Hz/bin with 512 FFT)
  const decim = sampleRate >= 40000 ? 2 : 1;
  const hopSamples = Math.max(1, Math.round(sampleRate * HOP_SEC));
  const frameCount = Math.max(1, Math.floor(totalSamples / hopSamples));

  const subBass = new Float32Array(frameCount);
  const bass = new Float32Array(frameCount);
  const mid = new Float32Array(frameCount);
  const treble = new Float32Array(frameCount);
  const energy = new Float32Array(frameCount);
  const beatFlux = new Float32Array(frameCount);
  const snareFlux = new Float32Array(frameCount);
  const beatHit = new Float32Array(frameCount);
  const dropHit = new Float32Array(frameCount);
  const phase = new Uint8Array(frameCount);
  const bars = new Uint8Array(frameCount * BAR_COUNT);

  const re = new Float32Array(FFT_N);
  const im = new Float32Array(FFT_N);
  const mag = new Float32Array(HALF_N);
  const prevMag = new Float32Array(HALF_N);

  const halfWindowSamples = (FFT_N * decim) >> 1;

  for (let f = 0; f < frameCount; f++) {
    // Center the FFT window on f * hopSamples to eliminate +21ms half-window timing skew
    const startSample = f * hopSamples - halfWindowSamples;
    for (let i = 0; i < FFT_N; i++) {
      const sIdx = startSample + i * decim;
      if (sIdx >= 0 && sIdx < totalSamples) {
        const sample = ch1 ? (ch0[sIdx] + ch1[sIdx]) * 0.5 : ch0[sIdx];
        re[i] = sample * HANN[i];
      } else {
        re[i] = 0;
      }
      im[i] = 0;
    }

    fft512(re, im);

    for (let b = 0; b < HALF_N; b++) {
      // Log-compressed magnitude feels much closer to human ear & Web Audio dB scale
      const raw = Math.hypot(re[b], im[b]) / FFT_N;
      mag[b] = Math.log1p(raw * 38);
    }

    // At ~24kHz / 512 FFT -> ~46.8 Hz/bin:
    // Sub-bass: bins 1..2 (~45-95 Hz)
    // Bass/Kick: bins 1..4 (~45-190 Hz)
    // Mid/Vocals: bins 6..47 (~280-2200 Hz)
    // Treble/Hi-hat: bins 48..210 (~2200-10000 Hz)
    subBass[f] = mag[1] * 0.62 + mag[2] * 0.38;
    bass[f] = mag[1] * 0.34 + mag[2] * 0.34 + mag[3] * 0.2 + mag[4] * 0.12;

    let mSum = 0;
    for (let b = 6; b <= 47; b++) mSum += mag[b];
    mid[f] = mSum / 42;

    let tSum = 0;
    for (let b = 48; b <= 210; b++) tSum += mag[b];
    treble[f] = tSum / 163;

    // Spectral flux on kick & snare bands
    let bFlux = 0;
    for (let b = 1; b <= 6; b++) {
      const d = mag[b] - prevMag[b];
      if (d > 0) bFlux += d;
    }
    beatFlux[f] = bFlux / 6;

    let sFlux = 0;
    for (let b = 18; b <= 88; b++) {
      const d = mag[b] - prevMag[b];
      if (d > 0) sFlux += d;
    }
    snareFlux[f] = sFlux / 71;

    // 26-band spectrum
    const rowOff = f * BAR_COUNT;
    for (let bi = 0; bi < BAR_COUNT; bi++) {
      let mx = 0;
      const start = BAR_START[bi];
      const end = BAR_END[bi];
      for (let b = start; b <= end; b++) {
        if (mag[b] > mx) mx = mag[b];
      }
      const boost = 1 + (bi / BAR_COUNT) * 0.45;
      bars[rowOff + bi] = Math.min(255, Math.round(Math.min(1, mx * 0.52 * boost) * 255));
    }

    prevMag.set(mag);
  }

  // Normalize bands to track's own 96th-percentile peak so EVERY song has full punchy dynamics
  const subNorm = percentile96(subBass);
  const bassNorm = percentile96(bass);
  const midNorm = percentile96(mid);
  const trebleNorm = percentile96(treble);
  const fluxNorm = percentile96(beatFlux);
  const snareNorm = percentile96(snareFlux);

  for (let f = 0; f < frameCount; f++) {
    subBass[f] = Math.min(1, subBass[f] / subNorm);
    bass[f] = Math.min(1, bass[f] / bassNorm);
    mid[f] = Math.min(1, mid[f] / midNorm);
    treble[f] = Math.min(1, treble[f] / trebleNorm);
    beatFlux[f] = Math.min(1, beatFlux[f] / fluxNorm);
    snareFlux[f] = Math.min(1, snareFlux[f] / snareNorm);
    energy[f] =
      bass[f] * 0.44 + subBass[f] * 0.22 + mid[f] * 0.2 + treble[f] * 0.14;
  }

  // Classify musical phases using a 1.6s centered rolling window + 1.5s lookahead!
  // At 50 Hz (20ms/frame): win = 40 (±0.8s), lookAhead = 75 (+1.5s)
  const win = 40;
  const lookAhead = 75;
  const smoothEnergy = new Float32Array(frameCount);
  const smoothBass = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const a = Math.max(0, f - win);
    const b = Math.min(frameCount - 1, f + win);
    let eSum = 0;
    let bSum = 0;
    const cnt = b - a + 1;
    for (let k = a; k <= b; k++) {
      eSum += energy[k];
      bSum += bass[k];
    }
    smoothEnergy[f] = eSum / cnt;
    smoothBass[f] = bSum / cnt;
  }

  for (let f = 0; f < frameCount; f++) {
    const e = smoothEnergy[f];
    const b = smoothBass[f];
    const futureE = smoothEnergy[Math.min(frameCount - 1, f + lookAhead)];

    if (e < 0.3 && b < 0.32) {
      phase[f] = 0; // ambient (calm intro / breakdown / outro)
    } else if (b > 0.62 && e > 0.56) {
      phase[f] = 3; // drop (chorus / heavy bass explosion!)
    } else if (futureE - e > 0.15 && e >= 0.28) {
      phase[f] = 2; // buildup (tension rising into a drop!)
    } else {
      phase[f] = 1; // groove (steady verse / rhythm)
    }
  }

  // Offline Local-Maximum Peak Picking for razor-sharp Beat & Drop alignment!
  // Pinpoints the EXACT 20ms frame of every kick drum hit with zero jitter or double-firing.
  const localWin = 25; // ±0.5s adaptive baseline
  const minBeatGapFrames = 8; // 160ms minimum gap (~375 BPM ceiling)
  const minDropGapFrames = 55; // 1.1s minimum gap between major drops
  let lastBeatF = -minBeatGapFrames;
  let lastDropF = -minDropGapFrames;

  for (let f = 2; f < frameCount - 2; f++) {
    const fl = beatFlux[f];
    if (fl < 0.22 || bass[f] < 0.24) continue;

    // Must be a strict local maximum within ±2 frames (±40ms)
    if (
      fl < beatFlux[f - 1] ||
      fl < beatFlux[f - 2] ||
      fl <= beatFlux[f + 1] ||
      fl < beatFlux[f + 2]
    ) {
      continue;
    }

    if (f - lastBeatF < minBeatGapFrames) continue;

    // Adaptive local flux baseline
    const a = Math.max(0, f - localWin);
    const b = Math.min(frameCount - 1, f + localWin);
    let flSum = 0;
    for (let k = a; k <= b; k++) flSum += beatFlux[k];
    const localAvg = flSum / (b - a + 1);

    if (fl > Math.max(0.24, localAvg * 1.48)) {
      lastBeatF = f;
      const strength = Math.min(1, 0.45 + bass[f] * 0.4 + fl * 0.3);
      beatHit[f] = strength;

      // Major Drop check: heavy bass slam or transition into drop phase
      const enteredDrop = phase[f] === 3 && (f < 25 || phase[f - 25] !== 3);
      const bigSlam =
        (phase[f] === 3 || bass[f] > 0.74) &&
        fl > Math.max(0.5, localAvg * 1.85) &&
        bass[f] > smoothBass[f] + 0.08;

      if ((enteredDrop || bigSlam) && f - lastDropF >= minDropGapFrames) {
        lastDropF = f;
        dropHit[f] = Math.min(1, 0.75 + bass[f] * 0.25);
      }
    }
  }

  return {
    videoId,
    durationSec: audioBuf.duration,
    hopSec: HOP_SEC,
    frameCount,
    subBass,
    bass,
    mid,
    treble,
    energy,
    beatFlux,
    snareFlux,
    beatHit,
    dropHit,
    phase,
    bars,
  };
}

export function getCachedBeatMap(videoId: string): TrackBeatMap | null {
  return beatMapCache.get(videoId) ?? null;
}

/**
 * Given the current playback position when the user taps on an audible kick drum,
 * finds the nearest peak-picked beat within ±400ms and returns the delta in ms
 * needed to align visuals dead-on with the user's ears.
 */
export function findNearestBeatDeltaMs(
  map: TrackBeatMap,
  currentSec: number
): number | null {
  const centerIdx = Math.round(currentSec / map.hopSec);
  const searchRadius = Math.round(0.4 / map.hopSec); // ±400ms
  let bestDeltaFrames: number | null = null;
  let bestScore = -1;

  for (let d = -searchRadius; d <= searchRadius; d++) {
    const idx = centerIdx + d;
    if (idx < 0 || idx >= map.frameCount) continue;
    const hit = map.beatHit[idx];
    if (hit <= 0) continue;
    // Prefer closest strong beat
    const distPenalty = 1 - Math.abs(d) / (searchRadius + 1);
    const score = hit * 0.55 + distPenalty * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestDeltaFrames = d;
    }
  }

  if (bestDeltaFrames === null) return null;
  return Math.round(bestDeltaFrames * map.hopSec * 1000);
}

async function fetchAndDecode(
  videoId: string,
  pin: string,
  preferLc: boolean
): Promise<AudioBuffer | null> {
  const qs = preferLc ? "?codec=lc" : "";
  const res = await fetch(
    `${API_URL}/api/track-audio/${encodeURIComponent(videoId)}${qs}`,
    {
      headers: { "x-access-pin": pin },
    }
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength < 1024) {
    throw new Error("Empty audio payload");
  }

  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtxCtor();
  try {
    return await ctx.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    void ctx.close().catch(() => {});
  }
}

export async function loadTrackBeatMap(
  videoId: string,
  pin: string
): Promise<TrackBeatMap | null> {
  if (!videoId || !pin) return null;

  const existing = beatMapCache.get(videoId);
  if (existing) return existing;

  // Never tie caller-scoped AbortSignals to the shared inflight promise
  // (avoids React StrictMode mount/unmount aborting a shared request!)
  const inflight = inflightRequests.get(videoId);
  if (inflight) return inflight;

  const promise = (async (): Promise<TrackBeatMap | null> => {
    try {
      let audioBuffer: AudioBuffer | null = null;
      try {
        audioBuffer = await fetchAndDecode(videoId, pin, false);
      } catch (fastErr) {
        console.warn(
          "[BeatAnalyzer] Fast stream decode failed, retrying AAC-LC:",
          fastErr
        );
        audioBuffer = await fetchAndDecode(videoId, pin, true);
      }

      if (!audioBuffer) return null;

      const map = analyzeAudioBuffer(videoId, audioBuffer);
      beatMapCache.set(videoId, map);
      if (beatMapCache.size > MAX_CACHE_ENTRIES) {
        const oldest = beatMapCache.keys().next().value;
        if (oldest) beatMapCache.delete(oldest);
      }
      return map;
    } catch (err) {
      console.warn("[BeatAnalyzer] Failed to analyze track:", videoId, err);
      return null;
    } finally {
      inflightRequests.delete(videoId);
    }
  })();

  inflightRequests.set(videoId, promise);
  return promise;
}
