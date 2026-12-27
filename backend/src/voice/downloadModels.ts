import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MODELS_DIR = path.resolve(__dirname, "../../voice-models");

const BASE_URL =
  "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1";

const FILES = [
  "melspectrogram.onnx",
  "embedding_model.onnx",
  "hey_jarvis_v0.1.onnx",
] as const;

async function main(): Promise<void> {
  fs.mkdirSync(MODELS_DIR, { recursive: true });

  for (const filename of FILES) {
    const dest = path.join(MODELS_DIR, filename);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
      console.log(`[voice:models] Already exists: ${filename}`);
      continue;
    }

    const url = `${BASE_URL}/${filename}`;
    console.log(`[voice:models] Downloading ${url} ...`);
    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok) {
      throw new Error(`Failed to download ${filename}: HTTP ${res.status}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error(`Downloaded empty file for ${filename}`);
    }

    fs.writeFileSync(dest, buf);
    console.log(
      `[voice:models] Saved ${filename} (${(buf.length / 1024).toFixed(1)} KB)`
    );
  }

  console.log(`[voice:models] Ready in ${MODELS_DIR}`);
}

main().catch((err) => {
  console.error("[voice:models] Download failed:", err);
  process.exit(1);
});
