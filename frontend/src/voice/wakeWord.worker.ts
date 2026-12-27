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

interface KeywordBufferItem {
  label: string;
  buffer: ArrayBuffer;
}

type InboundWorkerMessage =
  | {
      type: "init";
      melBuffer: ArrayBuffer;
      embBuffer: ArrayBuffer;
      keywordBuffer?: ArrayBuffer;
      keywordBuffers?: KeywordBufferItem[];
      threshold: number;
    }
  | { type: "chunk"; buffer: ArrayBuffer }
  | { type: "setThreshold"; threshold: number }
  | { type: "reset" }
  | { type: "dispose" };

type OutboundWorkerMessage =
  | { type: "ready" }
  | { type: "detected"; score: number; label?: string }
  | { type: "error"; message: string };

interface MinimalWorkerScope {
  onmessage: ((ev: MessageEvent<InboundWorkerMessage>) => void) | null;
  postMessage: (msg: OutboundWorkerMessage) => void;
}

interface KeywordRunner {
  label: string;
  session: ort.InferenceSession;
  consecutiveHits: number;
}

const workerScope = globalThis as unknown as MinimalWorkerScope;

let melSession: ort.InferenceSession | null = null;
let embSession: ort.InferenceSession | null = null;
let kwRunners: KeywordRunner[] = [];
let threshold = 0.65;
let disposed = false;

const featureBuffer = new OpenWakeWordFeatureBuffer();

// Queue incoming chunks sequentially so ONNX sessions never overlap
let processingChain: Promise<void> = Promise.resolve();

function resetAllCounters(): void {
  featureBuffer.reset();
  for (const r of kwRunners) {
    r.consecutiveHits = 0;
  }
}

async function releaseSessions(): Promise<void> {
  const sessions: Array<ort.InferenceSession | null> = [
    melSession,
    embSession,
    ...kwRunners.map((r) => r.session),
  ];
  melSession = null;
  embSession = null;
  kwRunners = [];
  featureBuffer.reset();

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
  keywordItems: KeywordBufferItem[],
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

  const [mel, emb, ...kwSessions] = await Promise.all([
    ort.InferenceSession.create(new Uint8Array(melBuffer), sessionOptions),
    ort.InferenceSession.create(new Uint8Array(embBuffer), sessionOptions),
    ...keywordItems.map((item) =>
      ort.InferenceSession.create(new Uint8Array(item.buffer), sessionOptions)
    ),
  ]);

  if (disposed) {
    await Promise.allSettled([
      mel.release(),
      emb.release(),
      ...kwSessions.map((s) => s.release()),
    ]);
    return;
  }

  melSession = mel;
  embSession = emb;
  kwRunners = kwSessions.map((session, i) => ({
    label: keywordItems[i]?.label ?? `wake-${i}`,
    session,
    consecutiveHits: 0,
  }));
  workerScope.postMessage({ type: "ready" });
}

async function handleChunk(buffer: ArrayBuffer): Promise<void> {
  if (disposed || !melSession || !embSession || kwRunners.length === 0) {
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

  // Shared mel/embedding computed ONCE; evaluate every lightweight keyword classifier head
  const kwTensor = new ort.Tensor("float32", embWindow, [
    1,
    OWW_EMBEDDING_WINDOW,
    OWW_EMBEDDING_DIM,
  ]);

  for (const runner of kwRunners) {
    const kwInputName = runner.session.inputNames[0];
    const kwOutputName = runner.session.outputNames[0];
    if (!kwInputName || !kwOutputName) continue;

    const kwOut = await runner.session.run({ [kwInputName]: kwTensor });
    const scoreData = kwOut[kwOutputName]?.data;
    const score =
      scoreData instanceof Float32Array && scoreData.length > 0
        ? (scoreData[0] ?? 0)
        : 0;

    if (score >= threshold) {
      runner.consecutiveHits++;
      // Always require >= 2 consecutive frames (160ms+) to eliminate single-frame ambient spikes
      if (runner.consecutiveHits >= 2) {
        const label = runner.label;
        resetAllCounters();
        workerScope.postMessage({ type: "detected", score, label });
        return;
      }
    } else {
      runner.consecutiveHits = 0;
    }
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
    resetAllCounters();
    return;
  }

  if (msg.type === "dispose") {
    disposed = true;
    processingChain = processingChain.then(() => releaseSessions());
    return;
  }

  if (msg.type === "init") {
    const items: KeywordBufferItem[] =
      msg.keywordBuffers && msg.keywordBuffers.length > 0
        ? msg.keywordBuffers
        : msg.keywordBuffer
          ? [{ label: "default", buffer: msg.keywordBuffer }]
          : [];
    processingChain = processingChain.then(async () => {
      try {
        await handleInit(msg.melBuffer, msg.embBuffer, items, msg.threshold);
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
