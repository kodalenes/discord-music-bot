import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { VoiceService } from "./VoiceService.js";
import { registerVoiceRoutes } from "./registerVoiceRoutes.js";

describe("registerVoiceRoutes", () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tarmusic-routes-test-"));
    fs.writeFileSync(path.join(tmpDir, "melspectrogram.onnx"), Buffer.from("mel-bytes"));
    fs.writeFileSync(path.join(tmpDir, "embedding_model.onnx"), Buffer.from("emb-bytes"));
    fs.writeFileSync(path.join(tmpDir, "hey_jarvis_v0.1.onnx"), Buffer.from("jarvis-bytes"));

    const app = express();
    app.use(express.json());

    const voiceService = new VoiceService({
      getMusicManager: () => ({
        getState: () => ({
          currentTrack: null,
          queue: [],
          history: [],
          paused: false,
          isPlaying: false,
          position: 0,
          volume: 80,
          loopMode: "off",
          autoplay: false,
          audioFilter: "off",
          sessionPlayCount: 0,
        }),
        search: async () => [],
        playNow: async () => {},
        addTrack: async () => {},
        skip: async () => {},
        previous: async () => {},
        shuffle: () => {},
        setVolume: async () => {},
        togglePause: async () => {},
      }),
      emitActivity: () => {},
      voiceConfig: {
        groqApiKey: "gsk_test",
        wakeWordLabel: "Hey Batman",
        keywordFile: "hey_batman.onnx",
        modelsDir: tmpDir,
        dedupCooldownMs: 2500,
      },
    });

    registerVoiceRoutes(app, voiceService, "secret-1234");
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects unauthenticated requests with 401", async () => {
    const r1 = await fetch(`${baseUrl}/api/voice/config`);
    assert.equal(r1.status, 401);

    const r2 = await fetch(`${baseUrl}/api/voice/models/melspectrogram.onnx`, {
      headers: { "x-access-pin": "wrong" },
    });
    assert.equal(r2.status, 401);

    const r3 = await fetch(`${baseUrl}/api/voice/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "geç" }),
    });
    assert.equal(r3.status, 401);
  });

  it("serves config and ONNX models with ETag and blocks traversal/missing models (Review Focus #3)", async () => {
    const cfgRes = await fetch(`${baseUrl}/api/voice/config`, {
      headers: { "x-access-pin": "secret-1234" },
    });
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as { enabled: boolean; wakeWordReady: boolean };
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.wakeWordReady, true);

    const modelRes = await fetch(`${baseUrl}/api/voice/models/melspectrogram.onnx`, {
      headers: { "x-access-pin": "secret-1234" },
    });
    assert.equal(modelRes.status, 200);
    assert.ok(modelRes.headers.get("etag"));
    assert.equal(await modelRes.text(), "mel-bytes");

    const traversal = await fetch(`${baseUrl}/api/voice/models/..%2F.env`, {
      headers: { "x-access-pin": "secret-1234" },
    });
    assert.equal(traversal.status, 400);

    const missing = await fetch(`${baseUrl}/api/voice/models/nope.onnx`, {
      headers: { "x-access-pin": "secret-1234" },
    });
    assert.equal(missing.status, 404);
  });

  it("executes text commands via POST /api/voice/text", async () => {
    const res = await fetch(`${baseUrl}/api/voice/text`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-access-pin": "secret-1234",
        "x-user-nickname": "m0dY",
      },
      body: JSON.stringify({ text: "geç" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; action: string };
    assert.equal(body.ok, true);
    assert.equal(body.action, "skip");
  });
});
