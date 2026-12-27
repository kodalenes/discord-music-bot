import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AdaptiveVadGate,
  CommandBuffer,
  OWW_CHUNK_SAMPLES,
  OpenWakeWordFeatureBuffer,
  ResamplerChunker,
  TARGET_SAMPLE_RATE,
  computeRms,
  encodeWav16kMono,
  scalePcmForMel,
  transformMelOutput,
} from "./audioMath.ts";

function makeConstantChunk(value: number, len = OWW_CHUNK_SAMPLES): Float32Array {
  const arr = new Float32Array(len);
  arr.fill(value);
  return arr;
}

describe("audioMath", () => {
  it("resamples 48kHz, 44.1kHz, and 16kHz 128-sample blocks into exact 1280-sample chunks without drift (Review Focus #4)", () => {
    for (const rate of [48000, 44100, 16000]) {
      const chunker = new ResamplerChunker(rate, OWW_CHUNK_SAMPLES);
      const totalBlocks = 400; // 51,200 input samples
      const emitted: Float32Array[] = [];

      for (let b = 0; b < totalBlocks; b++) {
        const block = new Float32Array(128);
        for (let i = 0; i < 128; i++) {
          const sampleIndex = b * 128 + i;
          block[i] = Math.sin((2 * Math.PI * 440 * sampleIndex) / rate) * 0.5;
        }
        emitted.push(...chunker.push(block));
      }

      const expectedChunks = Math.floor(
        ((totalBlocks * 128) * TARGET_SAMPLE_RATE) / rate / OWW_CHUNK_SAMPLES
      );
      assert.ok(
        Math.abs(emitted.length - expectedChunks) <= 1,
        `Rate ${rate}: expected ~${expectedChunks} chunks, got ${emitted.length}`
      );
      for (const ch of emitted) {
        assert.equal(ch.length, OWW_CHUNK_SAMPLES);
      }
    }
  });

  it("gates ONNX frames during silence and flushes 1s pre-buffer on speech onset", () => {
    const vad = new AdaptiveVadGate({
      preBufferChunks: 12,
      hangoverChunks: 19,
      minThreshold: 0.015,
    });

    // 30 silent chunks -> 0 emitted
    for (let i = 0; i < 30; i++) {
      const res = vad.processChunk(makeConstantChunk(0.001));
      assert.equal(res.active, false);
      assert.equal(res.chunksToEmit.length, 0);
    }

    // Speech arrives -> flushes 12 pre-buffer chunks + current chunk = 13 chunks
    const onset = vad.processChunk(makeConstantChunk(0.12));
    assert.equal(onset.active, true);
    assert.equal(onset.chunksToEmit.length, 13);

    // Stays active for hangoverChunks silent frames, then deactivates
    for (let i = 0; i < 19; i++) {
      const hang = vad.processChunk(makeConstantChunk(0.001));
      assert.equal(hang.active, true);
      assert.equal(hang.chunksToEmit.length, 1);
    }

    const backToSilent = vad.processChunk(makeConstantChunk(0.001));
    assert.equal(backToSilent.active, false);
    assert.equal(backToSilent.chunksToEmit.length, 0);
  });

  it("endpoints CommandBuffer on silence timeout, trailing silence, and max cap", () => {
    // 1. No speech -> cancelled
    const cb1 = new CommandBuffer({
      speechStartTimeoutChunks: 5,
      trailingSilenceChunks: 3,
      minSpeechChunks: 2,
      maxChunks: 20,
    });
    cb1.start(0.002);
    let lastStatus = "recording";
    for (let i = 0; i < 6; i++) {
      lastStatus = cb1.push(makeConstantChunk(0.001)).status;
      if (lastStatus !== "recording") break;
    }
    assert.equal(lastStatus, "cancelled_no_speech");

    // 2. Speech + trailing silence -> complete with concatenated PCM
    const cb2 = new CommandBuffer({
      speechStartTimeoutChunks: 10,
      trailingSilenceChunks: 3,
      minSpeechChunks: 2,
      minConsecutiveSpeechChunks: 2,
      maxChunks: 20,
    });
    cb2.start(0.002);
    assert.equal(cb2.push(makeConstantChunk(0.1)).status, "recording");
    assert.equal(cb2.push(makeConstantChunk(0.1)).status, "recording");
    assert.equal(cb2.push(makeConstantChunk(0.001)).status, "recording");
    assert.equal(cb2.push(makeConstantChunk(0.001)).status, "recording");
    const done = cb2.push(makeConstantChunk(0.001));
    assert.equal(done.status, "complete");
    assert.ok(done.pcm && done.pcm.length === 5 * OWW_CHUNK_SAMPLES);

    // 3. Scattered isolated clicks must NOT complete as speech (requires contiguous speech burst)
    const cbClicks = new CommandBuffer({
      minSpeechChunks: 4,
      minConsecutiveSpeechChunks: 3,
      trailingSilenceChunks: 2,
      maxChunks: 12,
    });
    cbClicks.start(0.002);
    let clickRes = cbClicks.push(makeConstantChunk(0.15));
    for (let i = 0; i < 11; i++) {
      // alternating loud click / silence -> never reaches 3 consecutive speech chunks
      clickRes = cbClicks.push(makeConstantChunk(i % 2 === 0 ? 0.001 : 0.15));
    }
    assert.equal(clickRes.status, "cancelled_no_speech");

    // 4. Continuous speech hits max cap
    const cb3 = new CommandBuffer({ maxChunks: 4, minSpeechChunks: 1, minConsecutiveSpeechChunks: 1 });
    cb3.start(0.002);
    let res3 = cb3.push(makeConstantChunk(0.15));
    for (let i = 0; i < 3; i++) {
      res3 = cb3.push(makeConstantChunk(0.15));
    }
    assert.equal(res3.status, "complete");
    assert.ok(res3.pcm && res3.pcm.length === 4 * OWW_CHUNK_SAMPLES);
  });

  it("encodes valid 16kHz 16-bit mono RIFF WAV buffer with clamping", () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
    const wav = encodeWav16kMono(samples);
    assert.equal(wav.byteLength, 44 + samples.length * 2);

    const view = new DataView(wav);
    const str = (off: number, len: number) =>
      String.fromCharCode(...new Uint8Array(wav, off, len));
    assert.equal(str(0, 4), "RIFF");
    assert.equal(str(8, 4), "WAVE");
    assert.equal(str(12, 4), "fmt ");
    assert.equal(str(36, 4), "data");
    assert.equal(view.getUint16(22, true), 1); // mono
    assert.equal(view.getUint32(24, true), 16000); // sample rate
    assert.equal(view.getUint16(34, true), 16); // bits per sample
    assert.equal(view.getInt16(44 + 6, true), 32767); // clamped +1.5
    assert.equal(view.getInt16(44 + 8, true), -32768); // clamped -1.5
  });

  it("maintains openWakeWord mel/embedding sliding windows and PCM scaling", () => {
    assert.ok(Math.abs(computeRms(makeConstantChunk(0.5)) - 0.5) < 1e-6);

    const scaled = scalePcmForMel(new Float32Array([1.0, -1.0, 0.5]));
    assert.equal(scaled[0], 32767);
    assert.equal(scaled[1], -32767);
    assert.ok(Math.abs((scaled[2] ?? 0) - 16383.5) < 0.01);

    const transformed = transformMelOutput(new Float32Array([10, 0, -20]));
    assert.deepEqual(Array.from(transformed), [3, 2, 0]);

    // Pre-seeded feature buffers produce immediate windows on first chunk (no 2s cold-start lag, Finding #9)
    const fb = new OpenWakeWordFeatureBuffer();
    const melIn1 = fb.prepareMelInput(makeConstantChunk(0.5));
    assert.equal(melIn1.length, 1760);
    // First 480 overlap samples are zeros on first chunk; next 1280 are scaled 0.5 * 32767
    assert.equal(melIn1[0], 0);
    assert.ok(Math.abs((melIn1[480] ?? 0) - 0.5 * 32767) < 0.1);

    const immediateMelWindow = fb.pushMelFrames(new Float32Array(8 * 32));
    assert.ok(immediateMelWindow && immediateMelWindow.length === 76 * 32);

    const immediateEmbWindow = fb.pushEmbedding(new Float32Array(96));
    assert.ok(immediateEmbWindow && immediateEmbWindow.length === 16 * 96);
  });
});
