export const TARGET_SAMPLE_RATE = 16000;
export const OWW_CHUNK_SAMPLES = 1280; // 80ms @ 16kHz
export const OWW_RAW_OVERLAP_SAMPLES = 480; // 3 * 160 samples for 8 mel frames per 1280 chunk
export const OWW_MEL_BINS = 32;
export const OWW_MEL_WINDOW_FRAMES = 76;
export const OWW_MEL_SLIDE_FRAMES = 8;
export const OWW_EMBEDDING_DIM = 96;
export const OWW_EMBEDDING_WINDOW = 16;

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Linear resampler from arbitrary browser AudioContext sample rate (e.g. 44.1kHz, 48kHz, 16kHz)
 * into exact fixed-size 16kHz mono chunks without phase drift across 128-sample AudioWorklet quanta.
 */
export class ResamplerChunker {
  private readonly ratio: number;
  private readonly chunkSize: number;
  private phase = 0;
  private lastSample = 0;
  private hasLastSample = false;
  private accum: Float32Array;
  private accumLen = 0;

  constructor(inputSampleRate: number, chunkSize = OWW_CHUNK_SAMPLES) {
    this.ratio = inputSampleRate / TARGET_SAMPLE_RATE;
    this.chunkSize = chunkSize;
    this.accum = new Float32Array(chunkSize);
  }

  public push(input: Float32Array): Float32Array[] {
    if (input.length === 0) return [];
    const output: Float32Array[] = [];

    if (Math.abs(this.ratio - 1) < 1e-6) {
      let offset = 0;
      while (offset < input.length) {
        const take = Math.min(this.chunkSize - this.accumLen, input.length - offset);
        this.accum.set(input.subarray(offset, offset + take), this.accumLen);
        this.accumLen += take;
        offset += take;
        if (this.accumLen === this.chunkSize) {
          output.push(this.accum.slice());
          this.accumLen = 0;
        }
      }
      return output;
    }

    // Prepend previous tail sample so interpolation across block boundaries is continuous
    const prev = this.hasLastSample ? this.lastSample : (input[0] ?? 0);
    let pos = this.phase;
    const maxPos = input.length;

    while (pos < maxPos) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? prev : (input[idx - 1] ?? 0);
      const s1 = input[idx] ?? s0;
      this.accum[this.accumLen++] = s0 + (s1 - s0) * frac;

      if (this.accumLen === this.chunkSize) {
        output.push(this.accum.slice());
        this.accumLen = 0;
      }

      pos += this.ratio;
    }

    this.phase = pos - maxPos;
    this.lastSample = input[input.length - 1] ?? prev;
    this.hasLastSample = true;

    return output;
  }

  public reset(): void {
    this.phase = 0;
    this.lastSample = 0;
    this.hasLastSample = false;
    this.accumLen = 0;
  }
}

export interface AdaptiveVadGateOptions {
  preBufferChunks?: number;
  hangoverChunks?: number;
  minThreshold?: number;
  noiseMultiplier?: number;
}

export interface VadGateStepResult {
  active: boolean;
  chunksToEmit: Float32Array[];
  rms: number;
  noiseFloor: number;
}

/**
 * Lightweight RMS Voice Activity Gate with a rolling pre-buffer.
 * Keeps ONNX inference at 0% CPU during silence while guaranteeing the start of
 * the wake phrase is never clipped when speech begins.
 */
export class AdaptiveVadGate {
  private readonly preBufferChunks: number;
  private readonly hangoverChunks: number;
  private readonly minThreshold: number;
  private readonly noiseMultiplier: number;

  private preBuffer: Float32Array[] = [];
  private active = false;
  private hangoverRemaining = 0;
  private noiseFloor = 0.004;

  constructor(options?: AdaptiveVadGateOptions) {
    this.preBufferChunks = options?.preBufferChunks ?? 12; // ~0.96s
    this.hangoverChunks = options?.hangoverChunks ?? 19; // ~1.52s
    this.minThreshold = options?.minThreshold ?? 0.022;
    this.noiseMultiplier = options?.noiseMultiplier ?? 2.6;
  }

  public getNoiseFloor(): number {
    return this.noiseFloor;
  }

  public processChunk(chunk: Float32Array): VadGateStepResult {
    const rms = computeRms(chunk);
    const threshold = Math.max(this.minThreshold, this.noiseFloor * this.noiseMultiplier);
    const isSpeech = rms >= threshold;

    if (!this.active) {
      if (isSpeech) {
        this.active = true;
        this.hangoverRemaining = this.hangoverChunks;
        const flushed = [...this.preBuffer, chunk];
        this.preBuffer = [];
        return {
          active: true,
          chunksToEmit: flushed,
          rms,
          noiseFloor: this.noiseFloor,
        };
      }

      // Smoothly adapt ambient noise floor while silent (capped at 0.03 so loud fans don't brick detection)
      this.noiseFloor = Math.min(0.03, this.noiseFloor * 0.94 + rms * 0.06);
      this.preBuffer.push(chunk);
      if (this.preBuffer.length > this.preBufferChunks) {
        this.preBuffer.shift();
      }

      return {
        active: false,
        chunksToEmit: [],
        rms,
        noiseFloor: this.noiseFloor,
      };
    }

    if (isSpeech) {
      this.hangoverRemaining = this.hangoverChunks;
      return {
        active: true,
        chunksToEmit: [chunk],
        rms,
        noiseFloor: this.noiseFloor,
      };
    }

    if (this.hangoverRemaining > 0) {
      this.hangoverRemaining--;
      return {
        active: true,
        chunksToEmit: [chunk],
        rms,
        noiseFloor: this.noiseFloor,
      };
    }

    // Hangover elapsed -> return to zero-inference idle state
    this.active = false;
    this.preBuffer = [chunk];
    return {
      active: false,
      chunksToEmit: [],
      rms,
      noiseFloor: this.noiseFloor,
    };
  }

  public reset(): void {
    this.preBuffer = [];
    this.active = false;
    this.hangoverRemaining = 0;
    this.noiseFloor = 0.004;
  }
}

export interface CommandBufferOptions {
  maxChunks?: number;
  speechStartTimeoutChunks?: number;
  trailingSilenceChunks?: number;
  minSpeechChunks?: number;
  minConsecutiveSpeechChunks?: number;
  speechRmsThreshold?: number;
}

export interface CommandPushResult {
  status: "recording" | "complete" | "cancelled_no_speech";
  pcm?: Float32Array;
}

/**
 * Buffers spoken command audio immediately after wake-word detection and automatically
 * endpoints on trailing silence or hard cap.
 */
export class CommandBuffer {
  private readonly maxChunks: number;
  private readonly speechStartTimeoutChunks: number;
  private readonly trailingSilenceChunks: number;
  private readonly minSpeechChunks: number;
  private readonly minConsecutiveSpeechChunks: number;
  private readonly baseThreshold: number;

  private chunks: Float32Array[] = [];
  private speechStarted = false;
  private speechChunksCount = 0;
  private currentConsecutiveSpeech = 0;
  private maxConsecutiveSpeech = 0;
  private silentChunksCount = 0;
  private threshold = 0.024;

  constructor(options?: CommandBufferOptions) {
    this.maxChunks = options?.maxChunks ?? 81; // ~6.48s
    this.speechStartTimeoutChunks = options?.speechStartTimeoutChunks ?? 32; // ~2.56s
    this.trailingSilenceChunks = options?.trailingSilenceChunks ?? 11; // ~0.88s
    this.minSpeechChunks = options?.minSpeechChunks ?? 5; // ~0.40s total
    this.minConsecutiveSpeechChunks = options?.minConsecutiveSpeechChunks ?? 3; // ~0.24s contiguous
    this.baseThreshold = options?.speechRmsThreshold ?? 0.024;
  }

  public start(ambientNoiseFloor = 0.004): void {
    this.reset();
    this.threshold = Math.max(this.baseThreshold, ambientNoiseFloor * 2.5);
  }

  public push(chunk: Float32Array): CommandPushResult {
    const rms = computeRms(chunk);
    const isSpeech = rms >= this.threshold;
    this.chunks.push(chunk);

    if (isSpeech) {
      this.speechStarted = true;
      this.speechChunksCount++;
      this.currentConsecutiveSpeech++;
      if (this.currentConsecutiveSpeech > this.maxConsecutiveSpeech) {
        this.maxConsecutiveSpeech = this.currentConsecutiveSpeech;
      }
      this.silentChunksCount = 0;
    } else {
      this.currentConsecutiveSpeech = 0;
      this.silentChunksCount++;
    }

    const hasValidSpeech =
      this.speechChunksCount >= this.minSpeechChunks &&
      this.maxConsecutiveSpeech >= this.minConsecutiveSpeechChunks;

    if (!this.speechStarted && this.chunks.length >= this.speechStartTimeoutChunks) {
      this.reset();
      return { status: "cancelled_no_speech" };
    }

    if (
      this.speechStarted &&
      hasValidSpeech &&
      this.silentChunksCount >= this.trailingSilenceChunks
    ) {
      const pcm = this.concatChunks();
      this.reset();
      return { status: "complete", pcm };
    }

    if (this.chunks.length >= this.maxChunks) {
      if (!hasValidSpeech) {
        this.reset();
        return { status: "cancelled_no_speech" };
      }
      const pcm = this.concatChunks();
      this.reset();
      return { status: "complete", pcm };
    }

    return { status: "recording" };
  }

  public forceFinish(): Float32Array | null {
    if (this.chunks.length === 0 || this.speechChunksCount < 1) {
      this.reset();
      return null;
    }
    const pcm = this.concatChunks();
    this.reset();
    return pcm;
  }

  public reset(): void {
    this.chunks = [];
    this.speechStarted = false;
    this.speechChunksCount = 0;
    this.currentConsecutiveSpeech = 0;
    this.maxConsecutiveSpeech = 0;
    this.silentChunksCount = 0;
  }

  private concatChunks(): Float32Array {
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const out = new Float32Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

export function encodeWav16kMono(samples: Float32Array): ArrayBuffer {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
    offset += 2;
  }

  return buffer;
}

export function scalePcmForMel(samples: Float32Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    out[i] = s * 32767;
  }
  return out;
}

export function transformMelOutput(raw: Float32Array): Float32Array {
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = (raw[i] ?? 0) / 10 + 2;
  }
  return out;
}

/**
 * Maintains openWakeWord's 3-stage sliding feature windows:
 * 1. 480-sample raw overlap + 1280-sample chunk -> 1760 float32 PCM ([-32768, 32767])
 * 2. Rolling mel-frame queue -> [1, 76, 32, 1] window, sliding by 8 frames
 * 3. Rolling 16-vector embedding queue -> [1, 16, 96] classifier input
 */
export class OpenWakeWordFeatureBuffer {
  private rawOverlap = new Float32Array(OWW_RAW_OVERLAP_SAMPLES);
  private melFrames: Float32Array[] = [];
  private embeddings: Float32Array[] = [];

  constructor() {
    this.seedBaseline();
  }

  private seedBaseline(): void {
    // Pre-seed rolling mel & embedding buffers with neutral silent baselines
    // (matches upstream openWakeWord so wake detection has 0s cold-start lag)
    this.melFrames = Array.from(
      { length: OWW_MEL_WINDOW_FRAMES - OWW_MEL_SLIDE_FRAMES },
      () => new Float32Array(OWW_MEL_BINS).fill(2)
    );
    this.embeddings = Array.from(
      { length: OWW_EMBEDDING_WINDOW - 1 },
      () => new Float32Array(OWW_EMBEDDING_DIM)
    );
  }

  public prepareMelInput(chunk1280: Float32Array): Float32Array {
    const scaled = scalePcmForMel(chunk1280);
    const out = new Float32Array(OWW_RAW_OVERLAP_SAMPLES + scaled.length);
    out.set(this.rawOverlap, 0);
    out.set(scaled, OWW_RAW_OVERLAP_SAMPLES);

    if (scaled.length >= OWW_RAW_OVERLAP_SAMPLES) {
      this.rawOverlap.set(
        scaled.subarray(scaled.length - OWW_RAW_OVERLAP_SAMPLES)
      );
    }
    return out;
  }

  public pushMelFrames(transformedMel: Float32Array): Float32Array | null {
    const frameCount = Math.floor(transformedMel.length / OWW_MEL_BINS);
    for (let f = 0; f < frameCount; f++) {
      this.melFrames.push(
        transformedMel.slice(f * OWW_MEL_BINS, (f + 1) * OWW_MEL_BINS)
      );
    }

    if (this.melFrames.length < OWW_MEL_WINDOW_FRAMES) {
      return null;
    }

    const window = new Float32Array(OWW_MEL_WINDOW_FRAMES * OWW_MEL_BINS);
    for (let f = 0; f < OWW_MEL_WINDOW_FRAMES; f++) {
      const frame = this.melFrames[f];
      if (frame) {
        window.set(frame, f * OWW_MEL_BINS);
      }
    }

    // Slide mel buffer forward by 8 frames
    this.melFrames.splice(0, OWW_MEL_SLIDE_FRAMES);
    return window;
  }

  public pushEmbedding(embedding96: Float32Array): Float32Array | null {
    this.embeddings.push(embedding96.slice(0, OWW_EMBEDDING_DIM));
    if (this.embeddings.length > OWW_EMBEDDING_WINDOW) {
      this.embeddings.shift();
    }

    if (this.embeddings.length < OWW_EMBEDDING_WINDOW) {
      return null;
    }

    const flat = new Float32Array(OWW_EMBEDDING_WINDOW * OWW_EMBEDDING_DIM);
    for (let i = 0; i < OWW_EMBEDDING_WINDOW; i++) {
      const vec = this.embeddings[i];
      if (vec) {
        flat.set(vec, i * OWW_EMBEDDING_DIM);
      }
    }
    return flat;
  }

  public reset(): void {
    this.rawOverlap.fill(0);
    this.seedBaseline();
  }
}
