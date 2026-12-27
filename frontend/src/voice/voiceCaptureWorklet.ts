import {
  AdaptiveVadGate,
  CommandBuffer,
  OWW_CHUNK_SAMPLES,
  ResamplerChunker,
  computeRms,
} from "./audioMath";

// Minimal AudioWorkletGlobalScope declarations (kept local so tsconfig DOM lib stays clean)
declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}
declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor
): void;

type WorkletMode = "wake" | "command" | "idle";

type InboundWorkletMessage =
  | { type: "mode"; mode: WorkletMode }
  | { type: "forceFinishCommand" }
  | { type: "reset" };

class VoiceCaptureProcessor extends AudioWorkletProcessor {
  private mode: WorkletMode = "wake";
  private readonly resampler: ResamplerChunker;
  private readonly vad: AdaptiveVadGate;
  private readonly commandBuffer: CommandBuffer;
  private lastVadActive = false;

  constructor() {
    super();
    this.resampler = new ResamplerChunker(sampleRate, OWW_CHUNK_SAMPLES);
    this.vad = new AdaptiveVadGate();
    this.commandBuffer = new CommandBuffer();

    this.port.onmessage = (event: MessageEvent<InboundWorkletMessage>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === "mode") {
        this.mode = msg.mode;
        if (msg.mode === "command") {
          this.commandBuffer.start(this.vad.getNoiseFloor());
        } else if (msg.mode === "wake") {
          this.commandBuffer.reset();
        }
      } else if (msg.type === "forceFinishCommand") {
        const pcm = this.commandBuffer.forceFinish();
        this.mode = "idle";
        if (pcm) {
          this.port.postMessage({ type: "commandComplete", buffer: pcm.buffer }, [
            pcm.buffer,
          ]);
        } else {
          this.port.postMessage({ type: "commandCancelled" });
        }
      } else if (msg.type === "reset") {
        this.resampler.reset();
        this.vad.reset();
        this.commandBuffer.reset();
        this.lastVadActive = false;
      }
    };
  }

  public process(inputs: Float32Array[][]): boolean {
    if (this.mode === "idle") {
      return true;
    }

    const input = inputs[0];
    const channel = input?.[0];
    if (!channel || channel.length === 0) {
      return true;
    }

    const chunks = this.resampler.push(channel);
    if (chunks.length === 0) {
      return true;
    }

    if (this.mode === "wake") {
      for (const chunk of chunks) {
        const vadRes = this.vad.processChunk(chunk);
        this.port.postMessage({ type: "level", rms: vadRes.rms });
        if (vadRes.active !== this.lastVadActive) {
          this.lastVadActive = vadRes.active;
          this.port.postMessage({ type: "vadState", active: vadRes.active });
        }
        // Zero ONNX wakeChunk messages transferred during silence -> 0% ONNX CPU
        for (const toSend of vadRes.chunksToEmit) {
          const transferable = toSend.slice();
          this.port.postMessage(
            { type: "wakeChunk", buffer: transferable.buffer },
            [transferable.buffer]
          );
        }
      }
    } else if (this.mode === "command") {
      for (const chunk of chunks) {
        this.port.postMessage({ type: "level", rms: computeRms(chunk) });
        const cmdRes = this.commandBuffer.push(chunk);
        if (cmdRes.status === "complete" && cmdRes.pcm) {
          this.mode = "idle";
          this.port.postMessage(
            { type: "commandComplete", buffer: cmdRes.pcm.buffer },
            [cmdRes.pcm.buffer]
          );
          break;
        }
        if (cmdRes.status === "cancelled_no_speech") {
          this.mode = "idle";
          this.port.postMessage({ type: "commandCancelled" });
          break;
        }
      }
    }

    return true;
  }
}

registerProcessor("tarmusic-voice-capture", VoiceCaptureProcessor);
