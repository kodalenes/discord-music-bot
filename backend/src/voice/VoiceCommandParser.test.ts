import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanSearchQuery, parseVoiceCommand } from "./VoiceCommandParser.js";

describe("VoiceCommandParser", () => {
  it("parses play_now with Turkish artist ablative and wake prefix", () => {
    assert.deepEqual(
      parseVoiceCommand("Hey Batman, Ege'den Bici Bici aç", "Hey Batman"),
      { action: "play_now", query: "ege bici bici" }
    );
  });

  it("handles uppercase Turkish dotted I/İ, mixed English/Turkish wake words, and ASCII controls (Review Focus #1 & Finding #3)", () => {
    assert.deepEqual(
      parseVoiceCommand("İBRAHİM TATLISES'TEN HAYDİ SÖYLE AÇ", "Hey Batman"),
      { action: "play_now", query: "ibrahim tatlıses haydi söyle" }
    );
    assert.deepEqual(
      parseVoiceCommand("EGE'DEN BİCİ BİCİ AÇ", "Hey Batman"),
      { action: "play_now", query: "ege bici bici" }
    );
    assert.deepEqual(
      parseVoiceCommand("HEY JARVIS TRAVIS SCOTT FEIN ÇAL", "Hey Jarvis"),
      { action: "play_now", query: "travis scott fein" }
    );
    assert.deepEqual(parseVoiceCommand("SESI KIS"), {
      action: "volume",
      mode: "delta",
      value: -15,
    });
  });

  it("parses queue and play_next intents", () => {
    assert.deepEqual(
      parseVoiceCommand("Şebnem Ferah'tan Sil Baştan sıraya ekle"),
      { action: "queue", query: "şebnem ferah sil baştan" }
    );
    assert.deepEqual(
      parseVoiceCommand("Tarkan'dan Kuzu Kuzu sıradaki çal"),
      { action: "play_next", query: "tarkan kuzu kuzu" }
    );
    assert.deepEqual(
      parseVoiceCommand("Madrigal Seni Dert Etmeler bundan sonra çal"),
      { action: "play_next", query: "madrigal seni dert etmeler" }
    );
  });

  it("defaults bare song query after wake word to play_now", () => {
    assert.deepEqual(
      parseVoiceCommand("Hey Jarvis Travis Scott FEIN", "Hey Jarvis"),
      { action: "play_now", query: "travis scott fein" }
    );
  });

  it("parses playback control commands", () => {
    assert.deepEqual(parseVoiceCommand("geç"), { action: "skip" });
    assert.deepEqual(parseVoiceCommand("şarkıyı geç"), { action: "skip" });
    assert.deepEqual(parseVoiceCommand("önceki şarkı"), { action: "previous" });
    assert.deepEqual(parseVoiceCommand("dur"), { action: "pause" });
    assert.deepEqual(parseVoiceCommand("durdur"), { action: "pause" });
    assert.deepEqual(parseVoiceCommand("devam et"), { action: "resume" });
    assert.deepEqual(parseVoiceCommand("karıştır"), { action: "shuffle" });
  });

  it("parses relative and explicit volume commands with 0-100 clamping", () => {
    assert.deepEqual(parseVoiceCommand("sesi kıs"), {
      action: "volume",
      mode: "delta",
      value: -15,
    });
    assert.deepEqual(parseVoiceCommand("sesi aç"), {
      action: "volume",
      mode: "delta",
      value: 15,
    });
    assert.deepEqual(parseVoiceCommand("sesi kapat"), {
      action: "volume",
      mode: "set",
      value: 0,
    });
    assert.deepEqual(parseVoiceCommand("sesi yüzde 40 yap"), {
      action: "volume",
      mode: "set",
      value: 40,
    });
    assert.deepEqual(parseVoiceCommand("sesi 150 yap"), {
      action: "volume",
      mode: "set",
      value: 100,
    });
  });

  it("rejects empty transcripts, wake-only phrases, Whisper silence hallucinations, and bare single filler words", () => {
    for (const sample of [
      "",
      "   ",
      "...",
      "Hey Batman",
      "Altyazı M.K.",
      "İzlediğiniz için teşekkürler.",
      "Abone olmayı unutmayın!",
      "Thank you.",
      "Thanks for watching!",
      "Evet.",
      "evet",
      "Tamam",
      "Hayır",
      "[Müzik]",
      "[Alkış]",
      "(müzik)",
      "♪",
      "Görüşürüz",
      "kanka",
      "ne",
      "oyun",
    ]) {
      const parsed = parseVoiceCommand(sample, "Hey Batman");
      assert.equal(parsed.action, "none", `Expected none for "${sample}"`);
    }

    // Single-word song WITH explicit verb must still work
    assert.deepEqual(parseVoiceCommand("Duman aç"), {
      action: "play_now",
      query: "duman",
    });
  });

  it("preserves English/Turkish words ending in -den/-dan/-ten/-tan without apostrophe (Finding #4)", () => {
    assert.equal(cleanSearchQuery("duman"), "duman");
    assert.equal(cleanSearchQuery("duman senden daha güzel"), "duman senden daha güzel");
    assert.equal(cleanSearchQuery("iron maiden trooper"), "iron maiden trooper");
    assert.equal(cleanSearchQuery("golden hour"), "golden hour");
    assert.equal(cleanSearchQuery("kaptan amerika"), "kaptan amerika");
    assert.equal(cleanSearchQuery("sultan süleyman"), "sultan süleyman");
    assert.equal(cleanSearchQuery("ege'den bici bici"), "ege bici bici");
  });
});
