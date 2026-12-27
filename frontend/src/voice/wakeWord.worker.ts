import * as ort from "onnxruntime-web/wasm";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import {
  OWW_EMBEDDING_DIM,
  OWW_EMBEDDING_WINDOW,
  OWW_MEL_BINS,
  OWW_MEL_WINDOW_FRAMES,
  OpenWakeWordFeatureBuffer,
  transformMelOutput,
} from "./audioMath";

type InboundWorkerMessage =
  | {
      type: "init";
      melBuffer: ArrayBuffer;
      embBuffer: ArrayBuffer;
      keywordBuffer: ArrayBuffer;
      threshold: number;
    }
  | { type: "chunk"; buffer: ArrayBuffer }
  | { type: "setThreshold"; threshold: number }
  | { type: "reset" }
  | { type: "dispose" };

type OutboundWorkerMessage =
  | { type: "ready" }
  | { type: "detected"; score: number }
  | { type: "error"; message: string };

interface MinimalWorkerScope {
  onmessage: ((ev: MessageEvent<InboundWorkerMessage>) => void) | null;
  postMessage: (msg: OutboundWorkerMessage) => void;
}

const workerScope = globalThis as unknown as MinimalWorkerScope;

let melSession: ort.InferenceSession | null = null;
let embSession: ort.InferenceSession | null = null;
let kwSession: ort.InferenceSession | null = null;
let threshold = 0.5;
let consecutiveHits = 0;
let disposed = false;

const featureBuffer = new OpenWakeWordFeatureBuffer();

// Queue incoming chunks sequentially so ONNX sessions never overlap
let processingChain: Promise<void> = Promise.resolve();

async function releaseSessions(): Promise<void> {
  const sessions = [melSession, embSession, kwSession];
  melSession = null;
  embSession = null;
  kwSession = null;
  featureBuffer.reset();
  consecutiveHits = 0;

  for (const session of sessions) {
    if (session) {
      try {
        await session.release();
      } catch {
        // Ignore release errors during teardown
      }
    }
  }
}

async function handleInit(
  melBuffer: ArrayBuffer,
  embBuffer: ArrayBuffer,
  keywordBuffer: ArrayBuffer,
  initialThreshold: number
): Promise<void> {
  await releaseSessions();
  disposed = false;
  threshold = initialThreshold;

  // Single-threaded WASM SIMD: zero COOP/COEP required, keeps YouTube thumbnails intact
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };

  const sessionOptions: ort.InferenceSession.SessionOptions = {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  };

  const [mel, emb, kw] = await Promise.all([
    ort.InferenceSession.create(new Uint8Array(melBuffer), sessionOptions),
    ort.InferenceSession.create(new Uint8Array(embBuffer), sessionOptions),
    ort.InferenceSession.create(new Uint8Array(keywordBuffer), sessionOptions),
  ]);

  if (disposed) {
    await Promise.allSettled([mel.release(), emb.release(), kw.release()]);
    return;
  }

  melSession = mel;
  embSession = emb;
  kwSession = kw;
  workerScope.postMessage({ type: "ready" });
}

async function handleChunk(buffer: ArrayBuffer): Promise<void> {
  if (disposed || !melSession || !embSession || !kwSession) {
    return;
  }

  const pcmChunk = new Float32Array(buffer);
  const melInput = featureBuffer.prepareMelInput(pcmChunk);

  const melInputName = melSession.inputNames[0];
  const melOutputName = melSession.outputNames[0];
  if (!melInputName || !melOutputName) return;

  const melTensor = new ort.Tensor("float32", melInput, [1, melInput.length]);
  const melOut = await melSession.run({ [melInputName]: melTensor });
  const rawMelData = melOut[melOutputName]?.data;
  if (!(rawMelData instanceof Float32Array)) return;

  const scaledMel = transformMelOutput(rawMelData);
  const melWindow = featureBuffer.pushMelFrames(scaledMel);
  if (!melWindow) return;

  const embInputName = embSession.inputNames[0];
  const embOutputName = embSession.outputNames[0];
  if (!embInputName || !embOutputName) return;

  const embTensor = new ort.Tensor("float32", melWindow, [
    1,
    OWW_MEL_WINDOW_FRAMES,
    OWW_MEL_BINS,
    1,
  ]);
  const embOut = await embSession.run({ [embInputName]: embTensor });
  const embData = embOut[embOutputName]?.data;
  if (!(embData instanceof Float32Array)) return;

  const embWindow = featureBuffer.pushEmbedding(embData);
  if (!embWindow) return;

  const kwInputName = kwSession.inputNames[0];
  const kwOutputName = kwSession.outputNames[0];
  if (!kwInputName || !kwOutputName) return;

  const kwTensor = new ort.Tensor("float32", embWindow, [
    1,
    OWW_EMBEDDING_WINDOW,
    OWW_EMBEDDING_DIM,
  ]);
  const kwOut = await kwSession.run({ [kwInputName]: kwTensor });
  const scoreData = kwOut[kwOutputName]?.data;
  const score =
    scoreData instanceof Float32Array && scoreData.length > 0
      ? (scoreData[0] ?? 0)
      : 0;

  if (score >= threshold) {
    consecutiveHits++;
    // Always require >= 2 consecutive frames (160ms+) to eliminate single-frame ambient spikes
    if (consecutiveHits >= 2) {
      consecutiveHits = 0;
      featureBuffer.reset();
      workerScope.postMessage({ type: "detected", score });
    }
  } else {
    consecutiveHits = 0;
  }
}

workerScope.onmessage = (event: MessageEvent<InboundWorkerMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "setThreshold") {
    threshold = msg.threshold;
    return;
  }

  if (msg.type === "reset") {
    featureBuffer.reset();
    consecutiveHits = 0;
    return;
  }

  if (msg.type === "dispose") {
    disposed = true;
    processingChain = processingChain.then(() => releaseSessions());
    return;
  }

  if (msg.type === "init") {
    processingChain = processingChain.then(async () => {
      try {
        await handleInit(
          msg.melBuffer,
          msg.embBuffer,
          msg.keywordBuffer,
          msg.threshold
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "ONNX wake-word init failed";
        workerScope.postMessage({ type: "error", message });
      }
    });
    return;
  }

  if (msg.type === "chunk") {
    processingChain = processingChain.then(async () => {
      try {
        await handleChunk(msg.buffer);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "ONNX inference failed";
        workerScope.postMessage({ type: "error", message });
      }
    });
  }
};
