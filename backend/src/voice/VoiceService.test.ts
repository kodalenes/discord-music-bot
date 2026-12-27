import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VoiceService, type VoiceMusicController } from "./VoiceService.js";
import type { PlayerState, SearchTrackResult } from "../types.js";

function createFakeManager(overrides?: Partial<VoiceMusicController>): {
  manager: VoiceMusicController;
  calls: Array<{ method: string; args: unknown[] }>;
  state: PlayerState;
} {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const state: PlayerState = {
    currentTrack: {
      id: "t-0",
      encoded: "enc-0",
      title: "Current Song",
      artist: "Artist",
      duration: 200,
      thumbnail: "https://example.com/0.jpg",
      uri: "https://youtube.com/watch?v=0",
      requester: "Host",
    },
    queue: [],
    history: [],
    paused: false,
    isPlaying: true,
    position: 12,
    volume: 60,
    loopMode: "off",
    autoplay: false,
    audioFilter: "off",
    sessionPlayCount: 1,
  };

  const sampleResult: SearchTrackResult = {
    id: "vid123",
    title: "Bici Bici",
    artist: "Ege",
    duration: 210,
    thumbnail: "https://i.ytimg.com/vi/vid123/hqdefault.jpg",
    uri: "https://www.youtube.com/watch?v=vid123",
  };

  const manager: VoiceMusicController = {
    getState: () => ({ ...state }),
    search: async (query: string) => {
      calls.push({ method: "search", args: [query] });
      return [sampleResult];
    },
    playNow: async (payload) => {
      calls.push({ method: "playNow", args: [payload] });
    },
    addTrack: async (uriOrQuery, requester, insertAtFront) => {
      calls.push({ method: "addTrack", args: [uriOrQuery, requester, insertAtFront] });
    },
    skip: async () => {
      calls.push({ method: "skip", args: [] });
    },
    previous: async () => {
      calls.push({ method: "previous", args: [] });
    },
    shuffle: () => {
      calls.push({ method: "shuffle", args: [] });
    },
    setVolume: async (vol) => {
      state.volume = vol;
      calls.push({ method: "setVolume", args: [vol] });
    },
    togglePause: async () => {
      state.paused = !state.paused;
      state.isPlaying = !state.paused;
      calls.push({ method: "togglePause", args: [] });
    },
    ...overrides,
  };

  return { manager, calls, state };
}

describe("VoiceService", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tarmusic-voice-test-"));
    fs.writeFileSync(path.join(tmpDir, "melspectrogram.onnx"), Buffer.from("mel"));
    fs.writeFileSync(path.join(tmpDir, "embedding_model.onnx"), Buffer.from("emb"));
    fs.writeFileSync(path.join(tmpDir, "hey_jarvis_v0.1.onnx"), Buffer.from("jarvis"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("falls back to Hey Jarvis when custom hey_batman.onnx is absent and switches when present", () => {
    const { manager } = createFakeManager();
    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    const cfg1 = service.getConfig();
    assert.equal(cfg1.enabled, true);
    assert.equal(cfg1.wakeWordReady, true);
    assert.equal(cfg1.wakeWordLabel, "Hey Jarvis");
    assert.equal(cfg1.missingCustomModel, true);
    assert.equal(cfg1.keywordModelFile, "hey_jarvis_v0.1.onnx");

    fs.writeFileSync(path.join(tmpDir, "hey_batman.onnx"), Buffer.from("batman"));
    const cfg2 = service.getConfig();
    assert.equal(cfg2.wakeWordLabel, "Hey Batman");
    assert.equal(cfg2.missingCustomModel, false);
    assert.equal(cfg2.keywordModelFile, "hey_batman.onnx");
    assert.deepEqual(
      cfg2.wakeWordLabels,
      ["Hey Batman", "Hey Jarvis"],
      "Should activate both custom and default wake words when both .onnx files exist"
    );
    assert.equal(cfg2.models.keywords?.length, 2);
  });

  it("blocks path traversal in resolveModelFile (Review Focus #3)", () => {
    const { manager } = createFakeManager();
    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    assert.equal(service.resolveModelFile("../.env"), null);
    assert.equal(service.resolveModelFile("..\\config.ts"), null);
    assert.equal(service.resolveModelFile("missing.onnx"), null);
    const ok = service.resolveModelFile("melspectrogram.onnx");
    assert.ok(ok && ok.filePath.endsWith("melspectrogram.onnx"));
  });

  it("transcribes audio via Groq, plays top track, emits activity, and deduplicates within 2.5s", async () => {
    const { manager, calls } = createFakeManager();
    const notices: string[] = [];
    let fetchCalls = 0;
    let fakeNow = 10_000;

    const fakeFetch: typeof fetch = async (_url, init) => {
      fetchCalls++;
      assert.equal((init?.headers as Record<string, string>)?.Authorization, "Bearer gsk_test");
      return new Response(JSON.stringify({ text: "Ege'den Bici Bici aç" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: (msg) => notices.push(msg),
      fetchImpl: fakeFetch,
      now: () => fakeNow,
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    const wav = Buffer.alloc(64);
    const first = await service.processAudioCommand(wav, "m0dY");
    assert.equal(first.statusCode, 200);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.action, "play_now");
    assert.equal(first.body.track?.title, "Bici Bici");
    assert.equal(fetchCalls, 1);
    assert.equal(calls.some((c) => c.method === "playNow"), true);
    assert.equal(notices.length, 1);

    // Second client within 2.5s must be deduplicated BEFORE calling Groq
    fakeNow += 1200;
    const dup = await service.processAudioCommand(wav, "Friend");
    assert.equal(dup.statusCode, 200);
    assert.equal(dup.body.duplicate, true);
    assert.equal(dup.body.ok, false);
    assert.equal(fetchCalls, 1);

    // After cooldown expires, Groq is called again
    fakeNow += 2000;
    const after = await service.processAudioCommand(wav, "Friend");
    assert.equal(after.statusCode, 200);
    assert.equal(after.body.ok, true);
    assert.equal(fetchCalls, 2);
  });

  it("handles Groq HTTP 429 cleanly", async () => {
    const { manager } = createFakeManager();
    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      fetchImpl: async () => new Response("rate limited", { status: 429 }),
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    const res = await service.processAudioCommand(Buffer.alloc(64), "m0dY");
    assert.equal(res.statusCode, 429);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.action, "none");
  });

  it("executes pause/resume idempotently and adjusts relative volume", async () => {
    const { manager, calls, state } = createFakeManager();
    let fakeNow = 50_000;
    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      now: () => (fakeNow += 5000),
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    // Playing -> "devam et" should NOT togglePause
    await service.processTextCommand("devam et", "m0dY");
    assert.equal(calls.filter((c) => c.method === "togglePause").length, 0);

    // Playing -> "dur" should togglePause once
    await service.processTextCommand("dur", "m0dY");
    assert.equal(calls.filter((c) => c.method === "togglePause").length, 1);
    assert.equal(state.paused, true);

    // Paused -> "dur" again should NOT togglePause
    await service.processTextCommand("dur", "m0dY");
    assert.equal(calls.filter((c) => c.method === "togglePause").length, 1);

    // Paused -> "devam et" should togglePause back to playing
    await service.processTextCommand("devam et", "m0dY");
    assert.equal(calls.filter((c) => c.method === "togglePause").length, 2);
    assert.equal(state.paused, false);

    // Volume relative decrease 60 -> 45
    const volRes = await service.processTextCommand("sesi kıs", "m0dY");
    assert.equal(volRes.body.volume, 45);
    assert.equal(state.volume, 45);
  });

  it("passes AbortSignal timeout to Groq fetch and catches MusicManager errors in processTextCommand (Findings #1 & #2)", async () => {
    const { manager } = createFakeManager({
      skip: async () => {
        throw new Error("Lavalink disconnected");
      },
    });
    let sawAbortSignal = false;

    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      fetchImpl: async (_url, init) => {
        sawAbortSignal = Boolean(init?.signal);
        return new Response(JSON.stringify({ text: "geç" }), { status: 200 });
      },
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 0,
      },
    });

    const audioRes = await service.processAudioCommand(Buffer.alloc(64), "m0dY");
    assert.equal(sawAbortSignal, true, "Groq fetch must carry an AbortSignal timeout");
    assert.equal(audioRes.statusCode, 500);
    assert.equal(audioRes.body.ok, false);

    const textRes = await service.processTextCommand("geç", "m0dY");
    assert.equal(textRes.statusCode, 500);
    assert.equal(textRes.body.ok, false);
    assert.match(textRes.body.message, /Lavalink disconnected/);
  });

  it("rejects Groq verbose_json responses with high no_speech_prob or low avg_logprob", async () => {
    const { manager, calls } = createFakeManager();
    let fakeNow = 90_000;
    let mode: "no_speech" | "low_conf" | "good" = "no_speech";

    const service = new VoiceService({
      getMusicManager: () => manager,
      emitActivity: () => {},
      now: () => (fakeNow += 5000),
      fetchImpl: async () => {
        if (mode === "no_speech") {
          return new Response(
            JSON.stringify({
              text: "Ebru Gündeş Evet aç",
              segments: [{ no_speech_prob: 0.82, avg_logprob: -0.4 }],
            }),
            { status: 200 }
          );
        }
        if (mode === "low_conf") {
          return new Response(
            JSON.stringify({
              text: "Ebru Gündeş Evet aç",
              segments: [{ no_speech_prob: 0.2, avg_logprob: -1.35 }],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            text: "Ege'den Bici Bici aç",
            segments: [{ no_speech_prob: 0.08, avg_logprob: -0.25 }],
          }),
          { status: 200 }
        );
      },
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    const r1 = await service.processAudioCommand(Buffer.alloc(64), "m0dY");
    assert.equal(r1.body.ok, false);
    assert.equal(r1.body.action, "none");
    assert.equal(calls.length, 0);

    mode = "low_conf";
    const r2 = await service.processAudioCommand(Buffer.alloc(64), "m0dY");
    assert.equal(r2.body.ok, false);
    assert.equal(r2.body.action, "none");
    assert.equal(calls.length, 0);

    mode = "good";
    const r3 = await service.processAudioCommand(Buffer.alloc(64), "m0dY");
    assert.equal(r3.body.ok, true);
    assert.equal(r3.body.action, "play_now");
    assert.equal(calls.some((c) => c.method === "playNow"), true);
  });
});
