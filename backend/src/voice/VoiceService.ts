import fs from "node:fs";
import path from "node:path";
import type { PlayerState, SearchTrackResult } from "../types.js";
import { parseVoiceCommand } from "./VoiceCommandParser.js";
import type {
  VoiceCommandResponse,
  VoiceConfigResponse,
  VoiceModelAsset,
} from "./types.js";

export const BASE_MODEL_FILES = [
  "melspectrogram.onnx",
  "embedding_model.onnx",
] as const;

export const DEFAULT_KEYWORD_FILE = "hey_jarvis_v0.1.onnx";
export const DEFAULT_KEYWORD_LABEL = "Hey Jarvis";

const SAFE_MODEL_FILENAME_RE = /^[a-zA-Z0-9._-]+\.onnx$/;
const GROQ_TRANSCRIPTIONS_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_WHISPER_PROMPT =
  "Hey Batman, şarkı aç, sıraya ekle, sıradaki çal, geç, önceki, dur, devam et, sesi kıs, sesi aç, karıştır.";

export interface VoiceMusicController {
  getState: () => PlayerState;
  search: (query: string) => Promise<SearchTrackResult[]>;
  playNow: (payload: {
    trackId?: string;
    uri?: string;
    requester?: string;
  }) => Promise<void>;
  addTrack: (
    uriOrQuery: string,
    requester?: string,
    insertAtFront?: boolean
  ) => Promise<void>;
  skip: () => Promise<void>;
  previous: () => Promise<void>;
  shuffle: () => void;
  setVolume: (volume: number) => Promise<void>;
  togglePause: () => Promise<void>;
}

export interface VoiceRuntimeConfig {
  groqApiKey: string;
  wakeWordLabel: string;
  keywordFile: string;
  modelsDir: string;
  dedupCooldownMs: number;
}

export interface VoiceServiceDeps {
  getMusicManager: () => VoiceMusicController;
  emitActivity: (message: string) => void;
  voiceConfig: VoiceRuntimeConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class VoiceService {
  private readonly getMusicManager: () => VoiceMusicController;
  private readonly emitActivity: (message: string) => void;
  private readonly voiceConfig: VoiceRuntimeConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  private commandInFlight = false;
  private lastCommandAcceptedAt = 0;

  constructor(deps: VoiceServiceDeps) {
    this.getMusicManager = deps.getMusicManager;
    this.emitActivity = deps.emitActivity;
    this.voiceConfig = deps.voiceConfig;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch;
    this.now = deps.now ?? (() => Date.now());
  }

  public isValidModelFilename(filename: string): boolean {
    return SAFE_MODEL_FILENAME_RE.test(filename);
  }

  public resolveModelFile(
    filename: string
  ): { filePath: string; etag: string } | null {
    if (!this.isValidModelFilename(filename)) {
      return null;
    }

    const baseDir = path.resolve(this.voiceConfig.modelsDir);
    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep)) {
      return null;
    }

    if (!fs.existsSync(resolved)) {
      return null;
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size === 0) {
      return null;
    }

    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
    return { filePath: resolved, etag };
  }

  private toModelAsset(filename: string): VoiceModelAsset | null {
    const resolved = this.resolveModelFile(filename);
    if (!resolved) return null;
    return {
      filename,
      url: `/api/voice/models/${encodeURIComponent(filename)}`,
      etag: resolved.etag,
    };
  }

  public getConfig(): VoiceConfigResponse {
    const mel = this.toModelAsset(BASE_MODEL_FILES[0]);
    const emb = this.toModelAsset(BASE_MODEL_FILES[1]);

    const configuredFile = this.voiceConfig.keywordFile || DEFAULT_KEYWORD_FILE;
    const configuredLabel = this.voiceConfig.wakeWordLabel || DEFAULT_KEYWORD_LABEL;

    const customAsset = this.toModelAsset(configuredFile);
    const defaultAsset = this.toModelAsset(DEFAULT_KEYWORD_FILE);

    const activeKeyword = customAsset ?? defaultAsset;
    const missingCustomModel =
      configuredFile !== DEFAULT_KEYWORD_FILE && customAsset === null;

    const activeLabel =
      customAsset !== null ? configuredLabel : DEFAULT_KEYWORD_LABEL;

    // Activate BOTH custom wake word (e.g. Hey Batman) and built-in Hey Jarvis simultaneously
    const keywords: VoiceModelAsset[] = [];
    const wakeWordLabels: string[] = [];
    if (customAsset) {
      keywords.push(customAsset);
      wakeWordLabels.push(configuredLabel);
    }
    if (defaultAsset && defaultAsset.filename !== customAsset?.filename) {
      keywords.push(defaultAsset);
      wakeWordLabels.push(DEFAULT_KEYWORD_LABEL);
    }

    return {
      enabled: Boolean(this.voiceConfig.groqApiKey),
      wakeWordReady: Boolean(mel && emb && activeKeyword),
      wakeWordLabel: activeLabel,
      wakeWordLabels,
      configuredWakeWordLabel: configuredLabel,
      keywordModelFile: activeKeyword?.filename ?? configuredFile,
      missingCustomModel,
      configuredKeywordFile: configuredFile,
      cooldownMs: 1500,
      models: {
        melspectrogram: mel,
        embedding: emb,
        keyword: activeKeyword,
        keywords,
      },
    };
  }

  private tryAcquireDedupSlot(): boolean {
    const nowMs = this.now();
    if (
      this.commandInFlight ||
      (this.lastCommandAcceptedAt > 0 &&
        nowMs - this.lastCommandAcceptedAt < this.voiceConfig.dedupCooldownMs)
    ) {
      return false;
    }
    this.commandInFlight = true;
    this.lastCommandAcceptedAt = nowMs;
    return true;
  }

  public async processAudioCommand(
    wavBuffer: Buffer,
    requester = "Sesli Komut"
  ): Promise<{ statusCode: number; body: VoiceCommandResponse }> {
    if (!this.voiceConfig.groqApiKey) {
      return {
        statusCode: 503,
        body: {
          ok: false,
          transcript: "",
          action: "none",
          message: "GROQ_API_KEY tanımlı değil.",
        },
      };
    }

    if (!wavBuffer || wavBuffer.length < 44) {
      return {
        statusCode: 400,
        body: {
          ok: false,
          transcript: "",
          action: "none",
          message: "Geçersiz veya boş ses verisi.",
        },
      };
    }

    if (!this.tryAcquireDedupSlot()) {
      return {
        statusCode: 200,
        body: {
          ok: false,
          duplicate: true,
          transcript: "",
          action: "none",
          message: "Başka bir sesli komut işleniyor.",
        },
      };
    }

    try {
      const form = new FormData();
      const audioBlob = new Blob([new Uint8Array(wavBuffer)], {
        type: "audio/wav",
      });
      form.append("file", audioBlob, "command.wav");
      form.append("model", "whisper-large-v3-turbo");
      form.append("language", "tr");
      form.append("temperature", "0");
      form.append("response_format", "verbose_json");
      form.append("prompt", GROQ_WHISPER_PROMPT);

      const response = await this.fetchImpl(GROQ_TRANSCRIPTIONS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.voiceConfig.groqApiKey}`,
        },
        body: form,
        signal: AbortSignal.timeout(15_000),
      });

      if (response.status === 429) {
        return {
          statusCode: 429,
          body: {
            ok: false,
            transcript: "",
            action: "none",
            message: "Sesli komut limiti doldu, biraz sonra tekrar dene.",
          },
        };
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        return {
          statusCode: 502,
          body: {
            ok: false,
            transcript: "",
            action: "none",
            message: `Ses çözümleme servisi hata verdi (${response.status})${errText ? `: ${errText.slice(0, 120)}` : ""}`,
          },
        };
      }

      const data = (await response.json()) as {
        text?: string;
        segments?: Array<{
          no_speech_prob?: number;
          avg_logprob?: number;
          text?: string;
        }>;
      };
      const transcript = (data.text ?? "").trim();

      // Reject low-confidence / high no_speech_prob silence hallucinations BEFORE parsing or playing anything
      const segs = Array.isArray(data.segments) ? data.segments : [];
      if (segs.length > 0) {
        const maxNoSpeech = Math.max(
          ...segs.map((s) => (typeof s.no_speech_prob === "number" ? s.no_speech_prob : 0))
        );
        const avgLogProb =
          segs.reduce((acc, s) => acc + (typeof s.avg_logprob === "number" ? s.avg_logprob : 0), 0) /
          segs.length;

        if (maxNoSpeech >= 0.55 || avgLogProb <= -1.0) {
          console.log(
            `[VoiceCmd] REJECTED (${requester}) | "${transcript}" | noSpeech=${maxNoSpeech.toFixed(2)} logProb=${avgLogProb.toFixed(2)}`
          );
          return {
            statusCode: 200,
            body: {
              ok: false,
              transcript,
              action: "none",
              message: "Konuşma net algılanamadı.",
            },
          };
        }
      }

      const execResult = await this.executeParsedTranscript(transcript, requester);
      console.log(
        `[VoiceCmd] ${requester} | "${transcript}" -> ${execResult.body.action} (ok=${execResult.body.ok})`
      );
      return execResult;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Ses komutu işlenemedi.";
      return {
        statusCode: 500,
        body: {
          ok: false,
          transcript: "",
          action: "none",
          message,
        },
      };
    } finally {
      this.commandInFlight = false;
    }
  }

  public async processTextCommand(
    text: string,
    requester = "Sesli Komut"
  ): Promise<{ statusCode: number; body: VoiceCommandResponse }> {
    if (!this.tryAcquireDedupSlot()) {
      return {
        statusCode: 200,
        body: {
          ok: false,
          duplicate: true,
          transcript: text,
          action: "none",
          message: "Başka bir sesli komut işleniyor.",
        },
      };
    }

    try {
      return await this.executeParsedTranscript(text, requester);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Ses komutu işlenemedi.";
      return {
        statusCode: 500,
        body: {
          ok: false,
          transcript: text,
          action: "none",
          message,
        },
      };
    } finally {
      this.commandInFlight = false;
    }
  }

  private async executeParsedTranscript(
    transcript: string,
    requester: string
  ): Promise<{ statusCode: number; body: VoiceCommandResponse }> {
    const cleanRequester = requester.trim().slice(0, 24) || "Sesli Komut";
    const parsed = parseVoiceCommand(transcript, this.voiceConfig.wakeWordLabel);

    if (parsed.action === "none") {
      return {
        statusCode: 200,
        body: {
          ok: false,
          transcript,
          action: "none",
          message:
            parsed.reason === "hallucination"
              ? "Komut anlaşılamadı."
              : "Sesli komut algılanamadı.",
        },
      };
    }

    const manager = this.getMusicManager();

    switch (parsed.action) {
      case "skip": {
        await manager.skip();
        this.emitActivity(`🎙️ ${cleanRequester} sesli komutla şarkıyı geçti`);
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "skip",
            message: "Şarkı geçildi",
          },
        };
      }

      case "previous": {
        await manager.previous();
        this.emitActivity(
          `🎙️ ${cleanRequester} sesli komutla önceki şarkıya döndü`
        );
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "previous",
            message: "Önceki şarkıya dönüldü",
          },
        };
      }

      case "pause": {
        const state = manager.getState();
        if (state.isPlaying && !state.paused) {
          await manager.togglePause();
          this.emitActivity(`🎙️ ${cleanRequester} sesli komutla duraklattı`);
        }
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "pause",
            message: "Duraklatıldı",
          },
        };
      }

      case "resume": {
        const state = manager.getState();
        if (state.paused && state.currentTrack) {
          await manager.togglePause();
          this.emitActivity(`🎙️ ${cleanRequester} sesli komutla devam ettirdi`);
        }
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "resume",
            message: "Devam ediyor",
          },
        };
      }

      case "shuffle": {
        manager.shuffle();
        this.emitActivity(
          `🎙️ ${cleanRequester} sesli komutla kuyruğu karıştırdı`
        );
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "shuffle",
            message: "Kuyruk karıştırıldı",
          },
        };
      }

      case "volume": {
        const state = manager.getState();
        const nextVol =
          parsed.mode === "set"
            ? Math.max(0, Math.min(100, parsed.value))
            : Math.max(0, Math.min(100, state.volume + parsed.value));
        await manager.setVolume(nextVol);
        this.emitActivity(
          `🎙️ ${cleanRequester} sesi %${nextVol} yaptı`
        );
        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: "volume",
            volume: nextVol,
            message: `Ses %${nextVol}`,
          },
        };
      }

      case "play_now":
      case "queue":
      case "play_next": {
        const results = await manager.search(parsed.query);
        const top = results[0];
        if (!top || !top.uri) {
          return {
            statusCode: 200,
            body: {
              ok: false,
              transcript,
              action: parsed.action,
              message: `"${parsed.query}" bulunamadı.`,
            },
          };
        }

        if (parsed.action === "play_now") {
          await manager.playNow({ uri: top.uri, requester: cleanRequester });
          this.emitActivity(
            `🎙️ ${cleanRequester} sesli açtı: ${top.artist} - ${top.title}`
          );
        } else if (parsed.action === "play_next") {
          await manager.addTrack(top.uri, cleanRequester, true);
          this.emitActivity(
            `🎙️ ${cleanRequester} sıradaki ekledi: ${top.artist} - ${top.title}`
          );
        } else {
          await manager.addTrack(top.uri, cleanRequester, false);
          this.emitActivity(
            `🎙️ ${cleanRequester} kuyruğa ekledi: ${top.artist} - ${top.title}`
          );
        }

        return {
          statusCode: 200,
          body: {
            ok: true,
            transcript,
            action: parsed.action,
            track: {
              title: top.title,
              artist: top.artist,
              thumbnail: top.thumbnail,
              uri: top.uri,
            },
            message:
              parsed.action === "play_now"
                ? `${top.artist} - ${top.title}`
                : parsed.action === "play_next"
                  ? `Sıradaki: ${top.artist} - ${top.title}`
                  : `Eklendi: ${top.artist} - ${top.title}`,
          },
        };
      }
    }
  }
}
