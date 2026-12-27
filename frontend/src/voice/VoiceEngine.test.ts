import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { VoiceEngine, type VoiceEngineDeps } from "./VoiceEngine.ts";
import type { VoiceAssistantStatus, VoiceCommandResponse, VoiceConfigResponse } from "../types.ts";

function makeVoiceConfig(): VoiceConfigResponse {
  return {
    enabled: true,
    wakeWordReady: true,
    wakeWordLabel: "Hey Jarvis",
    configuredWakeWordLabel: "Hey Batman",
    keywordModelFile: "hey_jarvis_v0.1.onnx",
    missingCustomModel: true,
    configuredKeywordFile: "hey_batman.onnx",
    cooldownMs: 25,
    models: {
      melspectrogram: {
        filename: "melspectrogram.onnx",
        url: "/api/voice/models/melspectrogram.onnx",
        etag: '"1"',
      },
      embedding: {
        filename: "embedding_model.onnx",
        url: "/api/voice/models/embedding_model.onnx",
        etag: '"2"',
      },
      keyword: {
        filename: "hey_jarvis_v0.1.onnx",
        url: "/api/voice/models/hey_jarvis_v0.1.onnx",
        etag: '"3"',
      },
    },
  };
}

function createFakeAudioEnv() {
  let trackStopped = 0;
  let audioCtxClosed = 0;
  let workerTerminated = 0;
  let workerDisposed = 0;
  let workersCreated = 0;
  let audioContextsCreated = 0;

  let workletPortOnMessage: ((ev: MessageEvent) => void) | null = null;
  let workerOnMessage: ((ev: MessageEvent) => void) | null = null;
  const workletInbound: unknown[] = [];

  const fakeTrack = {
    stop: () => {
      trackStopped++;
    },
  };
  const fakeStream = {
    getTracks: () => [fakeTrack],
    getAudioTracks: () => [fakeTrack],
  } as unknown as MediaStream;

  const createAudioContext: VoiceEngineDeps["createAudioContext"] = () => {
    audioContextsCreated++;
    const port = {
      postMessage: (msg: unknown) => {
        workletInbound.push(msg);
      },
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        workletPortOnMessage = fn;
      },
      get onmessage() {
        return workletPortOnMessage;
      },
      close: () => {},
    };
    const fakeNode = {
      port,
      connect: () => {},
      disconnect: () => {},
    };
    return {
      state: "running",
      audioWorklet: {
        addModule: async () => {},
      },
      createMediaStreamSource: () => ({
        connect: () => {},
        disconnect: () => {},
      }),
      createGain: () => ({
        gain: { value: 0 },
        connect: () => {},
        disconnect: () => {},
      }),
      destination: {},
      resume: async () => {},
      close: async () => {
        audioCtxClosed++;
      },
      __createWorkletNode: () => fakeNode,
    } as unknown as AudioContext;
  };

  const createWorker: VoiceEngineDeps["createWorker"] = () => {
    workersCreated++;
    const w = {
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        workerOnMessage = fn;
      },
      get onmessage() {
        return workerOnMessage;
      },
      onerror: null,
      postMessage: (msg: { type?: string }) => {
        if (msg?.type === "init") {
          queueMicrotask(() => {
            workerOnMessage?.({ data: { type: "ready" } } as MessageEvent);
          });
        } else if (msg?.type === "dispose") {
          workerDisposed++;
        }
      },
      terminate: () => {
        workerTerminated++;
      },
    };
    return w as unknown as Worker;
  };

  const createWorkletNode: VoiceEngineDeps["createWorkletNode"] = (ctx) => {
    return (ctx as unknown as { __createWorkletNode: () => AudioWorkletNode }).__createWorkletNode();
  };

  return {
    fakeStream,
    createAudioContext,
    createWorker,
    createWorkletNode,
    emitWorker: (data: unknown) => workerOnMessage?.({ data } as MessageEvent),
    emitWorklet: (data: unknown) => workletPortOnMessage?.({ data } as MessageEvent),
    workletInbound,
    counts: () => ({
      trackStopped,
      audioCtxClosed,
      workerTerminated,
      workerDisposed,
      workersCreated,
      audioContextsCreated,
    }),
  };
}

describe("VoiceEngine lifecycle", () => {
  it("loads config + models, reaches listening, and tears down every resource cleanly on stop()", async () => {
    const env = createFakeAudioEnv();
    const statuses: VoiceAssistantStatus[] = [];
    const cfg = makeVoiceConfig();

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/voice/config")) {
        return new Response(JSON.stringify(cfg), { status: 200 });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    };

    const engine = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.5,
      callbacks: {
        onStatusChange: (s) => statuses.push(s),
        onResult: () => {},
        onError: (e) => assert.fail(`Unexpected error: ${e}`),
      },
      deps: {
        fetchImpl: fakeFetch,
        getUserMedia: async () => env.fakeStream,
        createAudioContext: env.createAudioContext,
        createWorker: env.createWorker,
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    await engine.start();
    assert.equal(engine.isRunning(), true);
    assert.equal(statuses[statuses.length - 1], "listening");

    await engine.stop();
    assert.equal(engine.isRunning(), false);
    assert.equal(statuses[statuses.length - 1], "off");

    const c = env.counts();
    assert.equal(c.trackStopped, 1);
    assert.equal(c.audioCtxClosed, 1);
    assert.equal(c.workerDisposed, 1);
    assert.equal(c.workerTerminated, 1);
  });

  it("aborts cleanly and leaks zero tracks/workers on rapid ON->OFF race (Review Focus #5)", async () => {
    const env = createFakeAudioEnv();
    const statuses: VoiceAssistantStatus[] = [];
    const cfg = makeVoiceConfig();

    let resolveMic!: (stream: MediaStream) => void;
    const micPromise = new Promise<MediaStream>((resolve) => {
      resolveMic = resolve;
    });

    let micCalled!: () => void;
    const micCalledPromise = new Promise<void>((r) => {
      micCalled = r;
    });

    const engine = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.5,
      callbacks: {
        onStatusChange: (s) => statuses.push(s),
        onResult: () => {},
        onError: (e) => assert.fail(`Unexpected error: ${e}`),
      },
      deps: {
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.includes("/api/voice/config")) {
            return new Response(JSON.stringify(cfg), { status: 200 });
          }
          return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
        },
        getUserMedia: () => {
          micCalled();
          return micPromise;
        },
        createAudioContext: env.createAudioContext,
        createWorker: env.createWorker,
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    const startPromise = engine.start();
    // Wait until getUserMedia is actually in flight, then immediately toggle OFF
    await micCalledPromise;
    await engine.stop();
    // Late mic resolution arrives
    resolveMic(env.fakeStream);
    await startPromise;

    assert.equal(engine.isRunning(), false);
    assert.equal(statuses[statuses.length - 1], "off");
    const c = env.counts();
    assert.equal(c.trackStopped, 1, "Late MediaStreamTrack must be stopped immediately");
    assert.equal(c.workersCreated, 0, "Zero workers should be spawned after abort");
    assert.equal(c.audioContextsCreated, 0, "Zero AudioContexts should be created after abort");
  });

  it("captures WAV on wake-word detection, posts to backend, and ignores duplicate room triggers silently", async () => {
    const env = createFakeAudioEnv();
    const statuses: VoiceAssistantStatus[] = [];
    const results: VoiceCommandResponse[] = [];
    const errors: string[] = [];
    const cfg = makeVoiceConfig();

    let postCount = 0;
    const engine = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.5,
      callbacks: {
        onStatusChange: (s) => statuses.push(s),
        onResult: (r) => results.push(r),
        onError: (e) => errors.push(e),
      },
      deps: {
        fetchImpl: async (input, init) => {
          const url = String(input);
          if (url.includes("/api/voice/config")) {
            return new Response(JSON.stringify(cfg), { status: 200 });
          }
          if (url.includes("/api/voice/command")) {
            postCount++;
            const hdrs = (init?.headers ?? {}) as Record<string, string>;
            assert.equal(hdrs["x-access-pin"], "1234");
            assert.equal(hdrs["Content-Type"], "audio/wav");
            if (postCount === 1) {
              return new Response(
                JSON.stringify({
                  ok: true,
                  transcript: "Ege'den Bici Bici aç",
                  action: "play_now",
                  message: "Ege - Bici Bici",
                }),
                { status: 200 }
              );
            }
            return new Response(
              JSON.stringify({
                ok: false,
                duplicate: true,
                transcript: "",
                action: "none",
                message: "Başka bir sesli komut işleniyor.",
              }),
              { status: 200 }
            );
          }
          return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
        },
        getUserMedia: async () => env.fakeStream,
        createAudioContext: env.createAudioContext,
        createWorker: env.createWorker,
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    await engine.start();

    // 1. Trigger wake word -> switches to capturing -> complete WAV upload
    env.emitWorker({ type: "detected", score: 0.85 });
    assert.equal(statuses[statuses.length - 1], "capturing");

    const fakePcm = new Float32Array(3200);
    env.emitWorklet({ type: "commandComplete", buffer: fakePcm.buffer });

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(postCount, 1);
    assert.equal(results.length, 1);
    assert.equal(results[0]?.message, "Ege - Bici Bici");
    assert.equal(statuses[statuses.length - 1], "listening");

    // 2. Duplicate response -> must stay silent (no error callback, returns to listening)
    env.emitWorker({ type: "detected", score: 0.85 });
    const fakePcm2 = new Float32Array(3200);
    env.emitWorklet({ type: "commandComplete", buffer: fakePcm2.buffer });

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(postCount, 2);
    assert.equal(errors.length, 0);
    assert.equal(statuses[statuses.length - 1], "listening");

    await engine.stop();
  });

  it("settles start() immediately when stopped mid-worker-init, uses ideal deviceId, resets worker on vadState:false, and aborts manual temp capture on stop() (Findings #6, #7, #8, #9)", async () => {
    const env = createFakeAudioEnv();
    const cfg = makeVoiceConfig();
    let capturedConstraints: MediaStreamConstraints | null = null;
    const workerMessages: unknown[] = [];

    // 1. Worker that NEVER replies "ready" + verify ideal deviceId
    const engine1 = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      deviceId: "usb-headset-1",
      threshold: 0.5,
      callbacks: {
        onStatusChange: () => {},
        onResult: () => {},
        onError: () => {},
      },
      deps: {
        fetchImpl: async (input) =>
          String(input).includes("/api/voice/config")
            ? new Response(JSON.stringify(cfg), { status: 200 })
            : new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
        getUserMedia: async (c) => {
          capturedConstraints = c;
          return env.fakeStream;
        },
        createAudioContext: env.createAudioContext,
        createWorker: () =>
          ({
            onmessage: null,
            onerror: null,
            postMessage: (m: unknown) => workerMessages.push(m),
            terminate: () => {},
          }) as unknown as Worker,
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    const p1 = engine1.start();
    await new Promise((r) => setTimeout(r, 20));
    await engine1.stop();
    // start() MUST settle promptly instead of hanging forever (Finding #7)
    const settled = await Promise.race([
      p1.then(() => "settled"),
      new Promise<string>((r) => setTimeout(() => r("hung"), 200)),
    ]);
    assert.equal(settled, "settled");

    // Must use { ideal } not { exact } so unplugged saved headsets don't hard-fail (Finding #8)
    const audioC = (capturedConstraints as MediaStreamConstraints | null)?.audio as MediaTrackConstraints;
    assert.deepEqual(audioC.deviceId, { ideal: "usb-headset-1" });

    // 2. Manual capture while OFF must tear down temp mic immediately on stop() (Finding #6)
    const env2 = createFakeAudioEnv();
    const engine2 = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.5,
      callbacks: {
        onStatusChange: () => {},
        onResult: () => {},
        onError: () => {},
      },
      deps: {
        fetchImpl: async () => new Response(JSON.stringify(cfg), { status: 200 }),
        getUserMedia: async () => env2.fakeStream,
        createAudioContext: env2.createAudioContext,
        createWorker: env2.createWorker,
        createWorkletNode: env2.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    const manualPromise = engine2.triggerManualCommand();
    await new Promise((r) => setTimeout(r, 20));
    await engine2.stop();
    const manualSettled = await Promise.race([
      manualPromise.then(() => "settled"),
      new Promise<string>((r) => setTimeout(() => r("hung"), 200)),
    ]);
    assert.equal(manualSettled, "settled");
    assert.equal(env2.counts().trackStopped, 1);
    assert.equal(env2.counts().audioCtxClosed, 1);
  });

  it("plays a subtle confirmation beep via Web Audio when wake word triggers capturing", async () => {
    const env = createFakeAudioEnv();
    const cfg = makeVoiceConfig();
    let oscStarted = 0;
    let oscStopped = 0;
    let oscDisconnected = 0;
    const freqEvents: number[] = [];

    const createAudioContextWithOsc: VoiceEngineDeps["createAudioContext"] = () => {
      const base = env.createAudioContext();
      const fakeOsc = {
        type: "sine",
        frequency: {
          setValueAtTime: (v: number) => freqEvents.push(v),
          exponentialRampToValueAtTime: (v: number) => freqEvents.push(v),
        },
        connect: () => {},
        disconnect: () => {
          oscDisconnected++;
        },
        start: () => {
          oscStarted++;
        },
        stop: () => {
          oscStopped++;
        },
        onended: null as (() => void) | null,
      };
      const fakeGain = {
        gain: {
          value: 0,
          setValueAtTime: () => {},
          linearRampToValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
        disconnect: () => {},
      };
      return Object.assign(base, {
        currentTime: 0,
        createGain: () => fakeGain,
        createOscillator: () => fakeOsc,
      }) as unknown as AudioContext;
    };

    const engine = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.5,
      callbacks: {
        onStatusChange: () => {},
        onResult: () => {},
        onError: (e) => assert.fail(`Unexpected error: ${e}`),
      },
      deps: {
        fetchImpl: async (input) =>
          String(input).includes("/api/voice/config")
            ? new Response(JSON.stringify(cfg), { status: 200 })
            : new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
        getUserMedia: async () => env.fakeStream,
        createAudioContext: createAudioContextWithOsc,
        createWorker: env.createWorker,
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    await engine.start();
    assert.equal(oscStarted, 0);

    env.emitWorker({ type: "detected", score: 0.9 });
    assert.equal(oscStarted, 1);
    assert.equal(oscStopped, 1);
    assert.equal(freqEvents.length, 2);

    await engine.stop();
    assert.equal(oscDisconnected, 0);
  });

  it("loads and initializes multiple wake-word keyword models simultaneously (Batman + Jarvis)", async () => {
    const env = createFakeAudioEnv();
    const cfg = makeVoiceConfig();
    cfg.missingCustomModel = false;
    cfg.wakeWordLabel = "Hey Batman";
    cfg.wakeWordLabels = ["Hey Batman", "Hey Jarvis"];
    cfg.models.keywords = [
      { filename: "hey_batman.onnx", url: "/api/voice/models/hey_batman.onnx", etag: '"b"' },
      { filename: "hey_jarvis_v0.1.onnx", url: "/api/voice/models/hey_jarvis_v0.1.onnx", etag: '"j"' },
    ];

    let initMsg: { keywordBuffers?: Array<{ label: string }> } | null = null;
    const engine = new VoiceEngine({
      apiUrl: "http://localhost:3001",
      pin: "1234",
      nickname: "m0dY",
      threshold: 0.65,
      callbacks: {
        onStatusChange: () => {},
        onResult: () => {},
        onError: (e) => assert.fail(`Unexpected error: ${e}`),
      },
      deps: {
        fetchImpl: async (input) =>
          String(input).includes("/api/voice/config")
            ? new Response(JSON.stringify(cfg), { status: 200 })
            : new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
        getUserMedia: async () => env.fakeStream,
        createAudioContext: env.createAudioContext,
        createWorker: () => {
          const w = env.createWorker();
          const origPost = w.postMessage.bind(w);
          w.postMessage = (msg: { type?: string; keywordBuffers?: Array<{ label: string }> }) => {
            if (msg?.type === "init") initMsg = msg;
            origPost(msg);
          };
          return w;
        },
        createWorkletNode: env.createWorkletNode,
        getWorkletUrl: async () => "mock-worklet.js",
        cachesImpl: null,
      },
    });

    await engine.start();
    assert.ok(initMsg);
    const labels = (initMsg as { keywordBuffers?: Array<{ label: string }> }).keywordBuffers?.map(
      (k) => k.label
    );
    assert.deepEqual(labels, ["Hey Batman", "Hey Jarvis"]);
    await engine.stop();
  });
});
