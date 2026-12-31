import {
  spawn,
  type ChildProcessByStdio,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import type { Readable } from "node:stream";
import type { Response } from "express";
import ffmpegPath from "ffmpeg-static";
import type { QueueTrack } from "../../types.js";
import { extractVideoId } from "../StatsStore.js";
import {
  IOS_USER_AGENT,
  resolveAudioStreamUrl,
} from "../registerAudioAnalyzeRoute.js";
import {
  analyzeTrackForDj,
  type TrackDjAnalysis,
} from "./TrackAnalyzer.js";

const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const FRAME_MS = 20;
const FRAMES_PER_TICK = (SAMPLE_RATE * FRAME_MS) / 1000; // 960 stereo frames
const SAMPLES_PER_TICK = FRAMES_PER_TICK * CHANNELS; // 1920 int16 samples
const BYTES_PER_TICK = SAMPLES_PER_TICK * 2; // 3840 bytes
const SILENCE_FRAME = Buffer.alloc(BYTES_PER_TICK);

// 2-pole Butterworth-like low-pass crossover at 180 Hz for clean DJ Bass Swap
const CROSSOVER_HZ = 180;
const LP_ALPHA = 1 - Math.exp((-2 * Math.PI * CROSSOVER_HZ) / SAMPLE_RATE);

export type DjTransitionPhase = "idle" | "preparing" | "mixing";

export interface DjLiveState {
  phase: DjTransitionPhase;
  progress: number; // 0..1 during mixing
  activeBpm: number | null;
  activeKey: string | null;
  nextBpm: number | null;
  nextKey: string | null;
  nextTitle: string | null;
  nextArtist: string | null;
  nextThumbnail: string | null;
  tempoMatched: boolean;
  bassSwapped: boolean;
}

class CrossoverFilter {
  private lp1L = 0;
  private lp2L = 0;
  private lp1R = 0;
  private lp2R = 0;

  public reset(): void {
    this.lp1L = 0;
    this.lp2L = 0;
    this.lp1R = 0;
    this.lp2R = 0;
  }

  public process(
    inL: number,
    inR: number,
    lowGain: number,
    highGain: number,
    out: [number, number]
  ): void {
    // 2 cascaded 1-pole low-pass stages give crisp 12dB/oct bass separation
    this.lp1L += LP_ALPHA * (inL - this.lp1L);
    this.lp2L += LP_ALPHA * (this.lp1L - this.lp2L);
    const highL = inL - this.lp2L;

    this.lp1R += LP_ALPHA * (inR - this.lp1R);
    this.lp2R += LP_ALPHA * (this.lp1R - this.lp2R);
    const highR = inR - this.lp2R;

    out[0] = this.lp2L * lowGain + highL * highGain;
    out[1] = this.lp2R * lowGain + highR * highGain;
  }
}

class PcmDeck {
  public readonly track: QueueTrack;
  public analysis: TrackDjAnalysis | null = null;
  public tempoRatio = 1.0;
  public positionMs: number;
  public ended = false;
  public ready = false;

  private proc: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private chunks: Buffer[] = [];
  private bufferedBytes = 0;
  private chunkOffset = 0;
  private disposed = false;
  private fadeInFramesLeft = 2; // 40ms micro de-click on start/seek
  public readonly filter = new CrossoverFilter();

  constructor(track: QueueTrack, startSec: number, tempoRatio = 1.0) {
    this.track = track;
    this.positionMs = Math.max(0, startSec * 1000);
    this.tempoRatio = tempoRatio;
  }

  public async start(startSec: number): Promise<boolean> {
    if (this.disposed || !ffmpegPath) return false;

    const videoId = extractVideoId(this.track.uri);
    if (!videoId) return false;

    const resolved = await resolveAudioStreamUrl(videoId, true, false);
    if (!resolved || this.disposed) return false;

    const args: string[] = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-reconnect",
      "1",
      "-reconnect_streamed",
      "1",
      "-reconnect_delay_max",
      "2",
      "-user_agent",
      IOS_USER_AGENT,
    ];

    if (startSec > 0.05) {
      args.push("-ss", startSec.toFixed(3));
    }

    args.push("-i", resolved.url, "-vn");

    if (Math.abs(this.tempoRatio - 1.0) > 0.008) {
      const clamped = Math.max(0.85, Math.min(1.15, this.tempoRatio));
      args.push("-af", `atempo=${clamped.toFixed(4)}`);
    }

    args.push(
      "-ac",
      String(CHANNELS),
      "-ar",
      String(SAMPLE_RATE),
      "-f",
      "s16le",
      "pipe:1"
    );

    const ff = spawn(ffmpegPath as unknown as string, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.proc = ff;

    ff.stdout.on("data", (chunk: Buffer) => {
      if (this.disposed) return;
      this.chunks.push(chunk);
      this.bufferedBytes += chunk.byteLength;
      if (!this.ready && this.bufferedBytes >= BYTES_PER_TICK * 8) {
        this.ready = true;
      }
      // Pause upstream ffmpeg stdout if we already have > 5s buffered in RAM
      if (this.bufferedBytes > BYTES_PER_TICK * 250) {
        ff.stdout.pause();
      }
    });

    ff.stdout.on("end", () => {
      this.ended = true;
      this.ready = true;
    });

    ff.on("error", () => {
      this.ended = true;
      this.ready = true;
    });

    ff.on("close", () => {
      this.ended = true;
      this.ready = true;
    });

    // Wait briefly (up to 3.5s) for initial 160ms PCM pre-buffer
    const deadline = Date.now() + 3500;
    while (!this.ready && !this.ended && !this.disposed && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }

    return !this.disposed && this.bufferedBytes > 0;
  }

  public readFrame(out: Int16Array): boolean {
    if (this.bufferedBytes < BYTES_PER_TICK) {
      if (this.ended && this.bufferedBytes === 0) {
        out.fill(0);
        return false;
      }
      if (!this.ended) {
        out.fill(0);
        return true; // waiting briefly for network chunk
      }
    }

    let written = 0;
    const raw = Buffer.allocUnsafe(BYTES_PER_TICK);

    while (written < BYTES_PER_TICK && this.chunks.length > 0) {
      const head = this.chunks[0];
      const avail = head.byteLength - this.chunkOffset;
      const need = BYTES_PER_TICK - written;
      const take = Math.min(avail, need);

      head.copy(raw, written, this.chunkOffset, this.chunkOffset + take);
      written += take;
      this.chunkOffset += take;
      this.bufferedBytes -= take;

      if (this.chunkOffset >= head.byteLength) {
        this.chunks.shift();
        this.chunkOffset = 0;
      }
    }

    if (written < BYTES_PER_TICK) {
      raw.fill(0, written);
    }

    // Resume upstream decoding once buffer drops below 3s
    if (this.proc && this.bufferedBytes < BYTES_PER_TICK * 150) {
      this.proc.stdout.resume();
    }

    const fadeMultStart =
      this.fadeInFramesLeft > 0 ? 1 - this.fadeInFramesLeft / 2 : 1;
    for (let i = 0; i < SAMPLES_PER_TICK; i++) {
      let s = raw.readInt16LE(i * 2);
      if (this.fadeInFramesLeft > 0) {
        const ramp = fadeMultStart + (i / SAMPLES_PER_TICK) * 0.5;
        s = Math.round(s * Math.min(1, ramp));
      }
      out[i] = s;
    }
    if (this.fadeInFramesLeft > 0) {
      this.fadeInFramesLeft--;
    }

    this.positionMs += FRAME_MS * this.tempoRatio;
    return true;
  }

  public dispose(): void {
    this.disposed = true;
    this.ended = true;
    this.chunks = [];
    this.bufferedBytes = 0;
    if (this.proc) {
      try {
        this.proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }
}

export interface AutoDjMixerCallbacks {
  getNextTrackForMix: (current: QueueTrack) => Promise<QueueTrack | null>;
  onTrackPromoted: (nextTrack: QueueTrack, previousTrack: QueueTrack | null) => void;
  onTrackEndedWithoutNext: (finishedTrack: QueueTrack) => void;
  onDjStateChange: (state: DjLiveState) => void;
  onPositionTick: (positionMs: number, trackId: string) => void;
}

export class AutoDjMixer {
  private readonly callbacks: AutoDjMixerCallbacks;
  private encoder: ChildProcessWithoutNullStreams | null = null;
  private httpClients = new Set<Response>();
  private oggHeaderChunks: Buffer[] = [];
  private oggHeaderCaptured = false;

  private deckA: PcmDeck | null = null;
  private deckB: PcmDeck | null = null;
  private preparingNext = false;
  private mixActive = false;
  private mixElapsedMs = 0;
  private mixDurationMs = 8000;
  private mixStartAtMs = Number.POSITIVE_INFINITY;
  private mixTempoMatched = false;

  private paused = false;
  private running = false;
  private paceTimer: NodeJS.Timeout | null = null;
  private paceOriginMs = 0;
  private paceFrameCount = 0;
  private lastTickEmitAt = 0;
  private lastDjEmitAt = 0;

  // Reusable zero-GC frame buffers
  private readonly bufA = new Int16Array(SAMPLES_PER_TICK);
  private readonly bufB = new Int16Array(SAMPLES_PER_TICK);
  private readonly mixOutBuf = Buffer.alloc(BYTES_PER_TICK);
  private readonly tmpA: [number, number] = [0, 0];
  private readonly tmpB: [number, number] = [0, 0];

  public crossfadeSec = 8;

  constructor(callbacks: AutoDjMixerCallbacks) {
    this.callbacks = callbacks;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getPositionMs(): number {
    if (this.mixActive && this.deckB && this.mixElapsedMs > this.mixDurationMs * 0.55) {
      return Math.round(this.deckB.positionMs);
    }
    return Math.round(this.deckA?.positionMs ?? 0);
  }

  public getDjState(): DjLiveState {
    const progress = this.mixActive
      ? Math.min(1, Math.max(0, this.mixElapsedMs / Math.max(1, this.mixDurationMs)))
      : 0;
    return {
      phase: this.mixActive
        ? "mixing"
        : this.deckB || this.preparingNext
          ? "preparing"
          : "idle",
      progress,
      activeBpm: this.deckA?.analysis?.bpm ?? null,
      activeKey: this.deckA?.analysis?.keyLabel ?? null,
      nextBpm: this.deckB?.analysis?.bpm ?? null,
      nextKey: this.deckB?.analysis?.keyLabel ?? null,
      nextTitle: this.deckB?.track.title ?? null,
      nextArtist: this.deckB?.track.artist ?? null,
      nextThumbnail: this.deckB?.track.thumbnail ?? null,
      tempoMatched: this.mixTempoMatched,
      bassSwapped: this.mixActive && progress >= 0.5,
    };
  }

  public startEngine(): void {
    if (this.running) return;
    this.running = true;
    this.spawnEncoder();
    this.paceOriginMs = Date.now();
    this.paceFrameCount = 0;
    this.scheduleNextTick();
  }

  public stopEngine(): void {
    this.running = false;
    if (this.paceTimer) {
      clearTimeout(this.paceTimer);
      this.paceTimer = null;
    }
    this.deckA?.dispose();
    this.deckB?.dispose();
    this.deckA = null;
    this.deckB = null;
    this.mixActive = false;
    this.preparingNext = false;

    if (this.encoder) {
      try {
        this.encoder.kill("SIGKILL");
      } catch {
        // ignore
      }
      this.encoder = null;
    }

    for (const res of this.httpClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.httpClients.clear();
    this.oggHeaderChunks = [];
    this.oggHeaderCaptured = false;
  }

  private spawnEncoder(): void {
    if (!ffmpegPath) return;
    if (this.encoder) {
      try {
        this.encoder.kill("SIGKILL");
      } catch {
        // ignore
      }
    }

    this.oggHeaderChunks = [];
    this.oggHeaderCaptured = false;

    const enc = spawn(
      ffmpegPath as unknown as string,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        String(SAMPLE_RATE),
        "-ac",
        String(CHANNELS),
        "-i",
        "pipe:0",
        "-c:a",
        "libopus",
        "-b:a",
        "192k",
        "-application",
        "audio",
        "-frame_duration",
        "20",
        "-page_duration",
        "20000",
        "-flush_packets",
        "1",
        "-f",
        "ogg",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    this.encoder = enc;

    enc.stdout.on("data", (chunk: Buffer) => {
      // Capture initial Ogg/Opus ID + comment header pages (~200-500 bytes) for new HTTP clients
      if (!this.oggHeaderCaptured) {
        this.oggHeaderChunks.push(chunk);
        const total = this.oggHeaderChunks.reduce((s, c) => s + c.byteLength, 0);
        if (total >= 120) {
          this.oggHeaderCaptured = true;
        }
      }
      for (const res of this.httpClients) {
        if (!res.writableEnded) {
          res.write(chunk);
        }
      }
    });

    enc.on("close", () => {
      if (this.running && this.encoder === enc) {
        this.spawnEncoder();
      }
    });
  }

  public attachHttpClient(res: Response): void {
    if (!this.running) {
      this.startEngine();
    }
    res.setHeader("Content-Type", "audio/ogg");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Transfer-Encoding", "chunked");

    // Send Ogg/Opus header pages immediately so Lavalink's stream parser locks on instantly
    for (const hdr of this.oggHeaderChunks) {
      res.write(hdr);
    }

    this.httpClients.add(res);
    res.on("close", () => {
      this.httpClients.delete(res);
    });
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public async loadTrackImmediate(
    track: QueueTrack,
    startSec = 0
  ): Promise<boolean> {
    if (!this.running) this.startEngine();

    this.mixActive = false;
    this.preparingNext = false;
    this.mixStartAtMs = Number.POSITIVE_INFINITY;
    this.mixTempoMatched = false;

    this.deckB?.dispose();
    this.deckB = null;

    const videoId = extractVideoId(track.uri);
    const analysisPromise = videoId
      ? analyzeTrackForDj(videoId)
      : Promise.resolve(null);

    const newDeck = new PcmDeck(track, startSec, 1.0);
    const ok = await newDeck.start(startSec);
    if (!ok) {
      newDeck.dispose();
      return false;
    }

    this.deckA?.dispose();
    this.deckA = newDeck;
    this.paused = false;

    // Attach BPM/beat-grid analysis asynchronously (never blocks playback start!)
    void analysisPromise.then((analysis) => {
      if (this.deckA === newDeck && analysis) {
        newDeck.analysis = analysis;
        const mixSec = Math.min(this.crossfadeSec, Math.max(4, analysis.durationSec * 0.2));
        this.mixStartAtMs = Math.max(
          8000,
          Math.min(
            analysis.outroStartSec * 1000,
            (analysis.durationSec - mixSec - 1) * 1000
          )
        );
        this.emitDjState();
      }
    });

    this.emitDjState();
    return true;
  }

  /** Triggers an immediate crisp 2.8s beat-matched DJ quick-mix into the target track (used on Skip!) */
  public async quickMixToTrack(nextTrack: QueueTrack): Promise<boolean> {
    if (!this.deckA) {
      return this.loadTrackImmediate(nextTrack, 0);
    }

    this.deckB?.dispose();
    this.deckB = null;
    this.mixActive = false;
    this.preparingNext = true;

    const videoId = extractVideoId(nextTrack.uri);
    const analysisB = videoId ? await analyzeTrackForDj(videoId) : null;
    const startSec = analysisB ? analysisB.introEndSec : 0;
    const tempoRatio = this.computeTempoRatio(this.deckA.analysis, analysisB);

    const nextDeck = new PcmDeck(nextTrack, startSec, tempoRatio);
    nextDeck.analysis = analysisB;
    const ok = await nextDeck.start(startSec);
    this.preparingNext = false;

    if (!ok) {
      nextDeck.dispose();
      return false;
    }

    this.deckB = nextDeck;
    this.mixActive = true;
    this.mixElapsedMs = 0;
    this.mixDurationMs = 2800; // Crisp 2.8s DJ skip transition
    this.mixTempoMatched = Math.abs(tempoRatio - 1.0) > 0.008;
    this.emitDjState();
    return true;
  }

  public async seek(positionSeconds: number): Promise<boolean> {
    if (!this.deckA) return false;
    const track = this.deckA.track;
    const existingAnalysis = this.deckA.analysis;
    const ok = await this.loadTrackImmediate(track, Math.max(0, positionSeconds));
    if (ok && this.deckA && existingAnalysis) {
      this.deckA.analysis = existingAnalysis;
    }
    return ok;
  }

  private computeTempoRatio(
    a: TrackDjAnalysis | null,
    b: TrackDjAnalysis | null
  ): number {
    if (!a || !b || a.bpm <= 0 || b.bpm <= 0) return 1.0;
    if (a.bpmConfidence < 0.25 || b.bpmConfidence < 0.25) return 1.0;

    const candidates = [a.bpm / b.bpm, a.bpm / (b.bpm * 2), a.bpm / (b.bpm * 0.5)];
    let best = 1.0;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c - 1.0);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    // Only time-stretch if within natural DJ pitch range (±11%)
    if (bestDist <= 0.11) {
      return Math.round(best * 1000) / 1000;
    }
    return 1.0;
  }

  private async prepareNextDeck(): Promise<void> {
    if (this.preparingNext || this.deckB || !this.deckA) return;
    this.preparingNext = true;
    this.emitDjState();

    try {
      const currentTrack = this.deckA.track;
      const nextTrack = await this.callbacks.getNextTrackForMix(currentTrack);
      if (!nextTrack || !this.deckA || this.deckA.track.id !== currentTrack.id) {
        this.preparingNext = false;
        this.emitDjState();
        return;
      }

      const nextVid = extractVideoId(nextTrack.uri);
      const analysisB = nextVid ? await analyzeTrackForDj(nextVid) : null;

      // Pick beat-aligned cue-in point on Track B (first beat at or after introEndSec)
      let startSec = analysisB ? analysisB.introEndSec : 0;
      if (analysisB && analysisB.beatGridSec.length > 0) {
        const beatAfterIntro = analysisB.beatGridSec.find(
          (t) => t >= analysisB.introEndSec
        );
        if (beatAfterIntro !== undefined && beatAfterIntro - startSec < 2.0) {
          startSec = beatAfterIntro;
        }
      }

      const tempoRatio = this.computeTempoRatio(this.deckA.analysis, analysisB);
      const nextDeck = new PcmDeck(nextTrack, startSec, tempoRatio);
      nextDeck.analysis = analysisB;

      const ok = await nextDeck.start(startSec);
      if (!ok || !this.deckA || this.deckA.track.id !== currentTrack.id) {
        nextDeck.dispose();
        this.preparingNext = false;
        this.emitDjState();
        return;
      }

      this.deckB = nextDeck;
      this.mixTempoMatched = Math.abs(tempoRatio - 1.0) > 0.008;
      this.preparingNext = false;
      this.emitDjState();
      console.log(
        `[AutoDJ] Pre-cued "${nextTrack.title}" (start=${startSec.toFixed(2)}s, tempoRatio=${tempoRatio}, BPM ${this.deckA.analysis?.bpm ?? "?"} -> ${analysisB?.bpm ?? "?"})`
      );
    } catch (err) {
      console.warn("[AutoDJ] Pre-cue failed:", err);
      this.preparingNext = false;
      this.emitDjState();
    }
  }

  private scheduleNextTick(): void {
    if (!this.running) return;
    this.paceFrameCount++;
    const targetMs = this.paceOriginMs + this.paceFrameCount * FRAME_MS;
    const delay = Math.max(1, targetMs - Date.now());
    this.paceTimer = setTimeout(() => {
      this.processTick();
      this.scheduleNextTick();
    }, delay);
  }

  private processTick(): void {
    if (!this.running || !this.encoder || this.encoder.stdin.destroyed) return;

    if (this.paused || !this.deckA) {
      this.encoder.stdin.write(SILENCE_FRAME);
      return;
    }

    const deckA = this.deckA;
    const posMs = deckA.positionMs;
    const durMs =
      (deckA.analysis?.durationSec || deckA.track.duration || 0) * 1000;

    // 1. Pre-cue Deck B ~16 seconds before mix-out point
    const effectiveMixStart =
      Number.isFinite(this.mixStartAtMs)
        ? this.mixStartAtMs
        : durMs > 20000
          ? durMs - this.crossfadeSec * 1000 - 1500
          : Number.POSITIVE_INFINITY;

    if (
      !this.mixActive &&
      !this.deckB &&
      !this.preparingNext &&
      Number.isFinite(effectiveMixStart) &&
      posMs >= effectiveMixStart - 16000
    ) {
      void this.prepareNextDeck();
    }

    // 2. Start Beat-Aligned Crossfade when reaching mixStartAtMs (or if Deck A ended early)
    if (
      !this.mixActive &&
      this.deckB &&
      this.deckB.ready &&
      (posMs >= effectiveMixStart || deckA.ended)
    ) {
      this.mixActive = true;
      this.mixElapsedMs = 0;
      this.mixDurationMs = Math.max(3000, this.crossfadeSec * 1000);
      this.emitDjState();
      console.log(
        `[AutoDJ] Starting ${this.mixDurationMs}ms Bass-Swap crossfade -> "${this.deckB.track.title}"`
      );
    }

    // 3. Read PCM from Deck A (and Deck B if mixing)
    const aAlive = deckA.readFrame(this.bufA);

    if (this.mixActive && this.deckB) {
      const bAlive = this.deckB.readFrame(this.bufB);
      const t = Math.min(1, this.mixElapsedMs / Math.max(1, this.mixDurationMs));

      // 3-Stage Club DJ Bass-Swap Crossover Gains:
      // Stage 1 (0.00..0.45): Deck B highs/mids glide in over Deck A's bass
      // Stage 2 (0.45..0.58): Crisp Bass Swap (A bass cuts out, B bass slams in!)
      // Stage 3 (0.58..1.00): Deck A highs/mids fade smoothly out
      let aLow: number;
      let aHigh: number;
      let bLow: number;
      let bHigh: number;

      if (t < 0.45) {
        const u = t / 0.45;
        aLow = 1.0;
        aHigh = 1.0 - u * 0.22;
        bLow = 0.08;
        bHigh = Math.sin(u * Math.PI * 0.5);
      } else if (t < 0.58) {
        const u = (t - 0.45) / 0.13;
        aLow = Math.cos(u * Math.PI * 0.5);
        aHigh = 0.78 - u * 0.28;
        bLow = 0.08 + 0.92 * Math.sin(u * Math.PI * 0.5);
        bHigh = 1.0;
      } else {
        const u = (t - 0.58) / 0.42;
        aLow = 0.0;
        aHigh = 0.5 * Math.cos(u * Math.PI * 0.5);
        bLow = 1.0;
        bHigh = 1.0;
      }

      for (let f = 0; f < FRAMES_PER_TICK; f++) {
        const idx = f * 2;
        const aL = this.bufA[idx] / 32768;
        const aR = this.bufA[idx + 1] / 32768;
        const bL = this.bufB[idx] / 32768;
        const bR = this.bufB[idx + 1] / 32768;

        deckA.filter.process(aL, aR, aLow, aHigh, this.tmpA);
        this.deckB.filter.process(bL, bR, bLow, bHigh, this.tmpB);

        // Sum + transparent soft-clip limiter (zero distortion!)
        const sumL = softLimit(this.tmpA[0] + this.tmpB[0]);
        const sumR = softLimit(this.tmpA[1] + this.tmpB[1]);

        this.mixOutBuf.writeInt16LE(Math.round(sumL * 32767), idx * 2);
        this.mixOutBuf.writeInt16LE(Math.round(sumR * 32767), (idx + 1) * 2);
      }

      this.encoder.stdin.write(this.mixOutBuf);
      this.mixElapsedMs += FRAME_MS;

      // Throttle UI djState updates to ~5 Hz during active mix
      const now = Date.now();
      if (now - this.lastDjEmitAt > 200) {
        this.lastDjEmitAt = now;
        this.emitDjState();
      }

      // Crossfade complete -> Promote Deck B to Deck A!
      if (t >= 1 || !aAlive || !bAlive) {
        const prevTrack = deckA.track;
        const promoted = this.deckB;
        deckA.dispose();
        this.deckA = promoted;
        this.deckB = null;
        this.mixActive = false;
        this.mixElapsedMs = 0;
        this.mixTempoMatched = false;

        if (promoted.analysis) {
          const mixSec = Math.min(
            this.crossfadeSec,
            Math.max(4, promoted.analysis.durationSec * 0.2)
          );
          this.mixStartAtMs = Math.max(
            8000,
            Math.min(
              promoted.analysis.outroStartSec * 1000,
              (promoted.analysis.durationSec - mixSec - 1) * 1000
            )
          );
        } else {
          this.mixStartAtMs = Number.POSITIVE_INFINITY;
        }

        this.callbacks.onTrackPromoted(promoted.track, prevTrack);
        this.emitDjState();
      }
    } else if (aAlive) {
      for (let i = 0; i < SAMPLES_PER_TICK; i++) {
        this.mixOutBuf.writeInt16LE(this.bufA[i], i * 2);
      }
      this.encoder.stdin.write(this.mixOutBuf);
    } else {
      // Deck A finished with no pre-cued Deck B
      const finished = deckA.track;
      deckA.dispose();
      this.deckA = null;
      this.encoder.stdin.write(SILENCE_FRAME);
      this.callbacks.onTrackEndedWithoutNext(finished);
      this.emitDjState();
      return;
    }

    // Emit crisp 1 Hz position sync ticks to keep FullPlayer visualizer & lyrics locked!
    const now = Date.now();
    if (now - this.lastTickEmitAt >= 1000 && this.deckA) {
      this.lastTickEmitAt = now;
      this.callbacks.onPositionTick(this.getPositionMs(), this.deckA.track.id);
    }
  }

  private emitDjState(): void {
    this.callbacks.onDjStateChange(this.getDjState());
  }
}

function softLimit(x: number): number {
  if (x > 0.9) return 0.9 + Math.tanh((x - 0.9) * 5) * 0.095;
  if (x < -0.9) return -0.9 + Math.tanh((x + 0.9) * 5) * 0.095;
  return x;
}
