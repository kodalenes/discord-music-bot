import { encodeWav16kMono } from "./audioMath.ts";
import type {
  VoiceAssistantStatus,
  VoiceCommandResponse,
  VoiceConfigResponse,
  VoiceModelAsset,
} from "../types.ts";

const MODEL_CACHE_NAME = "tarmusic-voice-models-v1";

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface VoiceEngineCallbacks {
  onStatusChange: (status: VoiceAssistantStatus) => void;
  onResult: (result: VoiceCommandResponse) => void;
  onError: (message: string) => void;
  onConfigLoaded?: (config: VoiceConfigResponse) => void;
  onVadChange?: (active: boolean) => void;
  onLevelChange?: (rms: number) => void;
}

export interface VoiceEngineDeps {
  fetchImpl: typeof fetch;
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext: () => AudioContext;
  createWorker: () => Worker;
  createWorkletNode: (ctx: AudioContext) => AudioWorkletNode;
  getWorkletUrl: () => Promise<string>;
  cachesImpl: CacheStorage | null;
  getSpeechRecognitionCtor?: () => SpeechRecognitionCtor | null;
}

export interface VoiceEngineOptions {
  apiUrl: string;
  pin: string;
  nickname: string;
  deviceId?: string;
  threshold: number;
  callbacks: VoiceEngineCallbacks;
  deps?: Partial<VoiceEngineDeps>;
}

function getDefaultDeps(): VoiceEngineDeps {
  return {
    fetchImpl: globalThis.fetch.bind(globalThis),
    getUserMedia: (constraints) =>
      navigator.mediaDevices.getUserMedia(constraints),
    createAudioContext: () => new AudioContext(),
    createWorker: () =>
      new Worker(new URL("./wakeWord.worker.ts", import.meta.url), {
        type: "module",
      }),
    createWorkletNode: (ctx) =>
      new AudioWorkletNode(ctx, "tarmusic-voice-capture"),
    getWorkletUrl: async () => {
      const mod = await import("./voiceCaptureWorklet.ts?worker&url");
      return mod.default;
    },
    cachesImpl: typeof caches !== "undefined" ? caches : null,
    getSpeechRecognitionCtor: () => {
      const w = globalThis as unknown as {
        SpeechRecognition?: SpeechRecognitionCtor;
        webkitSpeechRecognition?: SpeechRecognitionCtor;
      };
      return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
    },
  };
}

function stripLeadingWakeFromSpeech(
  transcript: string,
  wakeLabel: string
): string | null {
  const lower = transcript.normalize("NFC").toLocaleLowerCase("tr-TR").trim();
  const labelLower = wakeLabel.normalize("NFC").toLocaleLowerCase("tr-TR").trim();
  const triggers = [
    labelLower,
    labelLower.replace(/^(hey|ey)\s+/, ""),
    "hey batman",
    "ey batman",
    "hey betmen",
    "hey jarvis",
  ].filter(Boolean);

  for (const t of triggers) {
    const idx = lower.indexOf(t);
    if (idx !== -1) {
      return transcript.slice(idx + t.length).trim();
    }
  }
  return null;
}

export class VoiceEngine {
  private readonly apiUrl: string;
  private pin: string;
  private nickname: string;
  private deviceId: string | undefined;
  private threshold: number;
  private readonly callbacks: VoiceEngineCallbacks;
  private readonly deps: VoiceEngineDeps;

  private generation = 0;
  private running = false;
  private status: VoiceAssistantStatus = "off";
  private config: VoiceConfigResponse | null = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;

  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private gainNode: GainNode | null = null;
  private worker: Worker | null = null;
  private speechFallback: SpeechRecognitionLike | null = null;
  private cancelPendingWorkerInit: (() => void) | null = null;
  private activeTempAbort: (() => Promise<void>) | null = null;

  constructor(options: VoiceEngineOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, "");
    this.pin = options.pin;
    this.nickname = options.nickname;
    this.deviceId = options.deviceId;
    this.threshold = options.threshold;
    this.callbacks = options.callbacks;
    this.deps = { ...getDefaultDeps(), ...options.deps };
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getStatus(): VoiceAssistantStatus {
    return this.status;
  }

  public updateIdentity(pin: string, nickname: string): void {
    this.pin = pin;
    this.nickname = nickname;
  }

  public setDeviceId(deviceId: string | undefined): void {
    this.deviceId = deviceId;
  }

  public setThreshold(threshold: number): void {
    this.threshold = threshold;
    this.worker?.postMessage({ type: "setThreshold", threshold });
  }

  private setStatus(next: VoiceAssistantStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatusChange(next);
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      "x-access-pin": this.pin,
      "x-user-nickname": encodeURIComponent(this.nickname || "Misafir"),
      ...extra,
    };
  }

  public async fetchConfig(): Promise<VoiceConfigResponse> {
    const res = await this.deps.fetchImpl(`${this.apiUrl}/api/voice/config`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Ses yapılandırması alınamadı (HTTP ${res.status}).`);
    }
    const cfg = (await res.json()) as VoiceConfigResponse;
    this.config = cfg;
    this.callbacks.onConfigLoaded?.(cfg);
    return cfg;
  }

  private async fetchModelBuffer(asset: VoiceModelAsset): Promise<ArrayBuffer> {
    const fullUrl = `${this.apiUrl}${asset.url}`;
    const cacheKey = `${fullUrl}?v=${encodeURIComponent(asset.etag)}`;

    if (this.deps.cachesImpl) {
      try {
        const cache = await this.deps.cachesImpl.open(MODEL_CACHE_NAME);
        const cached = await cache.match(cacheKey);
        if (cached) {
          return await cached.arrayBuffer();
        }
      } catch {
        // Ignore Cache API restriction (e.g. Firefox Private Browsing)
      }
    }

    const res = await this.deps.fetchImpl(fullUrl, {
      headers: this.authHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Model indirilemedi: ${asset.filename} (HTTP ${res.status})`);
    }

    const buf = await res.arrayBuffer();

    if (this.deps.cachesImpl) {
      try {
        const cache = await this.deps.cachesImpl.open(MODEL_CACHE_NAME);
        await cache.put(
          cacheKey,
          new Response(buf.slice(0), {
            headers: { "Content-Type": "application/octet-stream" },
          })
        );
      } catch {
        // Ignore cache write errors
      }
    }

    return buf;
  }

  public async start(): Promise<void> {
    const myGen = ++this.generation;
    this.setStatus("loading");
    await this.teardownResources();
    if (myGen !== this.generation) return;

    try {
      const cfg = await this.fetchConfig();
      if (myGen !== this.generation) return;

      // If Groq API key is missing, try optional Chromium Web Speech API fallback
      if (!cfg.enabled) {
        const SpeechCtor = this.deps.getSpeechRecognitionCtor?.() ?? null;
        if (SpeechCtor) {
          this.startSpeechFallback(SpeechCtor, cfg.configuredWakeWordLabel, myGen);
          return;
        }
        this.setStatus("error");
        this.callbacks.onError(
          "Backend .env dosyasında GROQ_API_KEY tanımlı değil."
        );
        return;
      }

      if (
        !cfg.wakeWordReady ||
        !cfg.models.melspectrogram ||
        !cfg.models.embedding ||
        !cfg.models.keyword
      ) {
        this.setStatus("error");
        this.callbacks.onError(
          "Uyanma modelleri bulunamadı. Backend klasöründe 'pnpm run voice:download-models' çalıştır."
        );
        return;
      }

      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(this.deviceId ? { deviceId: { ideal: this.deviceId } } : {}),
      };

      const keywordAssets =
        cfg.models.keywords && cfg.models.keywords.length > 0
          ? cfg.models.keywords
          : [cfg.models.keyword];
      const keywordLabels =
        cfg.wakeWordLabels && cfg.wakeWordLabels.length === keywordAssets.length
          ? cfg.wakeWordLabels
          : keywordAssets.map((a) => a.filename);

      // Fetch shared models, all active keyword models, and request microphone in parallel
      const [stream, melBuf, embBuf, ...kwBufs] = await Promise.all([
        this.deps.getUserMedia({ audio: audioConstraints, video: false }),
        this.fetchModelBuffer(cfg.models.melspectrogram),
        this.fetchModelBuffer(cfg.models.embedding),
        ...keywordAssets.map((asset) => this.fetchModelBuffer(asset)),
      ]);

      // Race check: user toggled OFF while awaiting mic/models -> stop late stream immediately!
      if (myGen !== this.generation) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }

      this.stream = stream;

      const worker = this.deps.createWorker();
      this.worker = worker;

      const keywordBuffers = kwBufs.map((buffer, i) => ({
        label: keywordLabels[i] ?? `wake-${i}`,
        buffer,
      }));

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(initTimer);
          this.cancelPendingWorkerInit = null;
          if (err) reject(err);
          else resolve();
        };

        const initTimer = setTimeout(() => {
          finish(new Error("ONNX uyanma motoru zaman aşımına uğradı."));
        }, 15_000);

        this.cancelPendingWorkerInit = () => finish();

        const onInitMsg = (ev: MessageEvent) => {
          const msg = ev.data as { type?: string; message?: string };
          if (msg?.type === "ready") {
            finish();
          } else if (msg?.type === "error") {
            finish(new Error(msg.message || "ONNX worker başlatılamadı."));
          }
        };
        worker.onmessage = onInitMsg;
        worker.onerror = (err) => {
          finish(new Error(err.message || "ONNX worker hatası."));
        };
        worker.postMessage(
          {
            type: "init",
            melBuffer: melBuf,
            embBuffer: embBuf,
            keywordBuffers,
            threshold: this.threshold,
          },
          [melBuf, embBuf, ...kwBufs]
        );
      });

      if (myGen !== this.generation) {
        await this.teardownResources();
        return;
      }

      const audioCtx = this.deps.createAudioContext();
      this.audioCtx = audioCtx;
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }

      const workletUrl = await this.deps.getWorkletUrl();
      await audioCtx.audioWorklet.addModule(workletUrl);

      if (myGen !== this.generation) {
        await this.teardownResources();
        return;
      }

      const sourceNode = audioCtx.createMediaStreamSource(stream);
      const workletNode = this.deps.createWorkletNode(audioCtx);
      const gainNode = audioCtx.createGain();
      gainNode.gain.value = 0;

      sourceNode.connect(workletNode);
      workletNode.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      this.sourceNode = sourceNode;
      this.workletNode = workletNode;
      this.gainNode = gainNode;

      this.bindRuntimeHandlers(myGen);

      this.running = true;
      this.setStatus("listening");
    } catch (err) {
      if (myGen !== this.generation) {
        await this.teardownResources();
        return;
      }
      await this.teardownResources();
      this.setStatus("error");
      const message =
        err instanceof Error ? err.message : "Sesli asistan başlatılamadı.";
      this.callbacks.onError(message);
    }
  }

  private playWakeBeep(ctx: AudioContext | null): void {
    if (!ctx || typeof ctx.createOscillator !== "function") return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // ignore cleanup errors
        }
      };
      osc.start(now);
      osc.stop(now + 0.12);
    } catch {
      // Never block command capture if audio feedback fails
    }
  }

  private bindRuntimeHandlers(myGen: number): void {
    if (!this.worker || !this.workletNode) return;

    this.worker.onmessage = (ev: MessageEvent) => {
      if (myGen !== this.generation || !this.running) return;
      const msg = ev.data as { type?: string; score?: number; message?: string };

      if (msg?.type === "detected" && this.status === "listening") {
        this.playWakeBeep(this.audioCtx);
        this.setStatus("capturing");
        this.workletNode?.port.postMessage({ type: "mode", mode: "command" });
      } else if (msg?.type === "error") {
        this.callbacks.onError(msg.message || "Ses tanıma motoru hatası.");
      }
    };

    this.workletNode.port.onmessage = (ev: MessageEvent) => {
      if (myGen !== this.generation || !this.running) return;
      const msg = ev.data as {
        type?: string;
        buffer?: ArrayBuffer;
        active?: boolean;
        rms?: number;
      };

      if (msg?.type === "level" && typeof msg.rms === "number") {
        this.callbacks.onLevelChange?.(msg.rms);
      } else if (msg?.type === "wakeChunk" && msg.buffer && this.status === "listening") {
        this.worker?.postMessage({ type: "chunk", buffer: msg.buffer }, [
          msg.buffer,
        ]);
      } else if (msg?.type === "vadState" && typeof msg.active === "boolean") {
        this.callbacks.onVadChange?.(msg.active);
        if (!msg.active && this.status === "listening") {
          // Reset ONNX sliding windows after silence so prior utterances never pollute the next wake phrase
          this.worker?.postMessage({ type: "reset" });
        }
      } else if (msg?.type === "commandComplete" && msg.buffer) {
        void this.sendCapturedCommand(new Float32Array(msg.buffer), myGen);
      } else if (msg?.type === "commandCancelled") {
        this.resumeWakeListening(myGen, 200);
      }
    };
  }

  private async sendCapturedCommand(
    pcm16k: Float32Array,
    myGen: number
  ): Promise<void> {
    if (myGen !== this.generation) return;
    this.setStatus("processing");

    try {
      const wavBuffer = encodeWav16kMono(pcm16k);
      const res = await this.deps.fetchImpl(`${this.apiUrl}/api/voice/command`, {
        method: "POST",
        headers: this.authHeaders({ "Content-Type": "audio/wav" }),
        body: wavBuffer,
      });

      if (myGen !== this.generation) return;

      const data = (await res.json()) as VoiceCommandResponse;
      if (data.duplicate) {
        // Another room member's browser already triggered -> stay silent
        this.resumeWakeListening(myGen, this.config?.cooldownMs ?? 1500);
        return;
      }

      if (res.status === 429 || (!res.ok && !data.ok)) {
        this.callbacks.onError(data.message || `Sunucu hatası (${res.status})`);
      } else {
        this.callbacks.onResult(data);
      }
    } catch (err) {
      if (myGen !== this.generation) return;
      this.callbacks.onError(
        err instanceof Error ? err.message : "Ses komutu gönderilemedi."
      );
    }

    this.resumeWakeListening(myGen, this.config?.cooldownMs ?? 1500);
  }

  private resumeWakeListening(myGen: number, delayMs: number): void {
    if (myGen !== this.generation || !this.running) return;
    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
    }
    this.cooldownTimer = setTimeout(() => {
      this.cooldownTimer = null;
      if (myGen !== this.generation || !this.running) return;
      this.worker?.postMessage({ type: "reset" });
      this.workletNode?.port.postMessage({ type: "mode", mode: "wake" });
      this.setStatus("listening");
    }, delayMs);
  }

  /**
   * Manual Push-to-Talk test trigger: captures one spoken command without needing
   * the wake word. If the engine is currently OFF, opens a one-shot mic capture
   * and tears it completely back down afterward.
   */
  public async triggerManualCommand(): Promise<void> {
    if (this.running && this.workletNode) {
      if (this.status !== "listening") return;
      this.playWakeBeep(this.audioCtx);
      this.setStatus("capturing");
      this.workletNode.port.postMessage({ type: "mode", mode: "command" });
      return;
    }

    // One-shot capture while engine is OFF -> tears down immediately after upload
    const myGen = ++this.generation;
    this.setStatus("capturing");

    let tempStream: MediaStream | null = null;
    let tempCtx: AudioContext | null = null;
    let tempSource: MediaStreamAudioSourceNode | null = null;
    let tempWorklet: AudioWorkletNode | null = null;
    let tempGain: GainNode | null = null;

    let resolveCapture: ((pcm: Float32Array | null) => void) | null = null;
    let tempCleaned = false;

    const cleanupTemp = async () => {
      if (tempCleaned) return;
      tempCleaned = true;
      this.activeTempAbort = null;
      if (resolveCapture) {
        const r = resolveCapture;
        resolveCapture = null;
        r(null);
      }
      try {
        tempSource?.disconnect();
      } catch {
        // ignore
      }
      try {
        tempWorklet?.disconnect();
        if (tempWorklet) {
          tempWorklet.port.onmessage = null;
          tempWorklet.port.close();
        }
      } catch {
        // ignore
      }
      try {
        tempGain?.disconnect();
      } catch {
        // ignore
      }
      if (tempStream) {
        for (const tr of tempStream.getTracks()) tr.stop();
        tempStream = null;
      }
      if (tempCtx) {
        const c = tempCtx;
        tempCtx = null;
        try {
          await c.close();
        } catch {
          // ignore
        }
      }
    };

    this.activeTempAbort = cleanupTemp;

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(this.deviceId ? { deviceId: { ideal: this.deviceId } } : {}),
      };

      tempStream = await this.deps.getUserMedia({
        audio: audioConstraints,
        video: false,
      });
      if (myGen !== this.generation) {
        await cleanupTemp();
        return;
      }

      tempCtx = this.deps.createAudioContext();
      if (tempCtx.state === "suspended") {
        await tempCtx.resume();
      }
      const workletUrl = await this.deps.getWorkletUrl();
      await tempCtx.audioWorklet.addModule(workletUrl);

      if (myGen !== this.generation) {
        await cleanupTemp();
        return;
      }

      tempSource = tempCtx.createMediaStreamSource(tempStream);
      tempWorklet = this.deps.createWorkletNode(tempCtx);
      tempGain = tempCtx.createGain();
      tempGain.gain.value = 0;

      tempSource.connect(tempWorklet);
      tempWorklet.connect(tempGain);
      tempGain.connect(tempCtx.destination);
      this.playWakeBeep(tempCtx);

      const capturedPcm = await new Promise<Float32Array | null>((resolve) => {
        resolveCapture = resolve;
        if (!tempWorklet) {
          resolveCapture = null;
          resolve(null);
          return;
        }
        tempWorklet.port.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as { type?: string; buffer?: ArrayBuffer; rms?: number };
          if (msg?.type === "level" && typeof msg.rms === "number") {
            this.callbacks.onLevelChange?.(msg.rms);
          } else if (msg?.type === "commandComplete" && msg.buffer) {
            resolveCapture = null;
            resolve(new Float32Array(msg.buffer));
          } else if (msg?.type === "commandCancelled") {
            resolveCapture = null;
            resolve(null);
          }
        };
        tempWorklet.port.postMessage({ type: "mode", mode: "command" });
      });

      await cleanupTemp();

      if (myGen !== this.generation) return;

      if (!capturedPcm) {
        this.setStatus("off");
        return;
      }

      this.setStatus("processing");
      const wavBuffer = encodeWav16kMono(capturedPcm);
      const res = await this.deps.fetchImpl(`${this.apiUrl}/api/voice/command`, {
        method: "POST",
        headers: this.authHeaders({ "Content-Type": "audio/wav" }),
        body: wavBuffer,
      });
      const data = (await res.json()) as VoiceCommandResponse;
      if (!res.ok && !data.ok) {
        this.callbacks.onError(data.message || `Sunucu hatası (${res.status})`);
      } else if (!data.duplicate) {
        this.callbacks.onResult(data);
      }
      this.setStatus("off");
    } catch (err) {
      await cleanupTemp();
      if (myGen !== this.generation) return;
      this.setStatus("off");
      this.callbacks.onError(
        err instanceof Error ? err.message : "Test kaydı başarısız oldu."
      );
    }
  }

  private startSpeechFallback(
    SpeechCtor: SpeechRecognitionCtor,
    wakeLabel: string,
    myGen: number
  ): void {
    const rec = new SpeechCtor();
    rec.lang = "tr-TR";
    rec.continuous = true;
    rec.interimResults = false;

    rec.onresult = (ev) => {
      if (myGen !== this.generation || !this.running) return;
      const last = ev.results[ev.results.length - 1];
      if (!last || !last.isFinal) return;
      const transcript = last[0]?.transcript?.trim() ?? "";
      const commandPart = stripLeadingWakeFromSpeech(transcript, wakeLabel);
      if (!commandPart) return;

      void this.sendTextCommand(commandPart, myGen);
    };

    rec.onerror = (ev) => {
      if (myGen !== this.generation) return;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        this.running = false;
        this.setStatus("error");
        this.callbacks.onError("Mikrofon izni reddedildi.");
      }
    };

    rec.onend = () => {
      if (myGen === this.generation && this.running && this.speechFallback === rec) {
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    this.speechFallback = rec;
    this.running = true;
    rec.start();
    this.setStatus("listening");
  }

  private async sendTextCommand(text: string, myGen: number): Promise<void> {
    if (myGen !== this.generation) return;
    this.setStatus("processing");
    try {
      const res = await this.deps.fetchImpl(`${this.apiUrl}/api/voice/text`, {
        method: "POST",
        headers: this.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ text }),
      });
      if (myGen !== this.generation) return;
      const data = (await res.json()) as VoiceCommandResponse;
      if (!data.duplicate) {
        this.callbacks.onResult(data);
      }
    } catch (err) {
      if (myGen !== this.generation) return;
      this.callbacks.onError(
        err instanceof Error ? err.message : "Sesli komut gönderilemedi."
      );
    }
    if (myGen === this.generation && this.running) {
      this.setStatus("listening");
    }
  }

  private async teardownResources(): Promise<void> {
    if (this.cancelPendingWorkerInit) {
      const cancel = this.cancelPendingWorkerInit;
      this.cancelPendingWorkerInit = null;
      cancel();
    }

    if (this.activeTempAbort) {
      const abortTemp = this.activeTempAbort;
      this.activeTempAbort = null;
      await abortTemp();
    }

    if (this.cooldownTimer) {
      clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }

    if (this.speechFallback) {
      const rec = this.speechFallback;
      this.speechFallback = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.port.close();
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // ignore
      }
      this.gainNode = null;
    }

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      try {
        await ctx.close();
      } catch {
        // ignore
      }
    }

    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      w.onmessage = null;
      w.onerror = null;
      try {
        w.postMessage({ type: "dispose" });
      } catch {
        // ignore
      }
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }

    this.running = false;
    this.callbacks.onLevelChange?.(0);
  }

  public async stop(): Promise<void> {
    this.generation++;
    await this.teardownResources();
    this.setStatus("off");
  }
}
