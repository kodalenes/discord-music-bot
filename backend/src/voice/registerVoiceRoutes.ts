import fs from "node:fs";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import type { VoiceService } from "./VoiceService.js";

export function registerVoiceRoutes(
  app: Express,
  voiceService: VoiceService,
  accessPin: string
): void {
  const router = express.Router();

  const requirePin = (req: Request, res: Response, next: NextFunction): void => {
    const provided = (req.header("x-access-pin") ?? "").trim();
    if (!provided || provided !== accessPin) {
      res.status(401).json({ ok: false, message: "Unauthorized: Invalid access PIN" });
      return;
    }
    next();
  };

  router.use(requirePin);

  router.get("/config", (_req, res) => {
    res.json(voiceService.getConfig());
  });

  router.get("/models/:filename", (req, res) => {
    const filename = req.params.filename ?? "";
    if (!voiceService.isValidModelFilename(filename)) {
      res.status(400).json({ ok: false, message: "Invalid model filename." });
      return;
    }

    const resolved = voiceService.resolveModelFile(filename);
    if (!resolved) {
      res.status(404).json({ ok: false, message: "Model file not found." });
      return;
    }

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("ETag", resolved.etag);

    if (req.header("if-none-match") === resolved.etag) {
      res.status(304).end();
      return;
    }

    fs.createReadStream(resolved.filePath).pipe(res);
  });

  router.post(
    "/command",
    express.raw({ type: "audio/wav", limit: "1mb" }),
    async (req, res) => {
      try {
        const wavBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const rawNick = req.header("x-user-nickname") ?? "Sesli Komut";
        let requester = rawNick;
        try {
          requester = decodeURIComponent(rawNick);
        } catch {
          // Keep raw header value if not URI-encoded
        }

        const result = await voiceService.processAudioCommand(wavBuffer, requester);
        res.status(result.statusCode).json(result.body);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Ses komutu işlenemedi.";
        res.status(500).json({
          ok: false,
          transcript: "",
          action: "none",
          message,
        });
      }
    }
  );

  router.post("/text", express.json({ limit: "32kb" }), async (req, res) => {
    try {
      const text = typeof req.body?.text === "string" ? req.body.text : "";
      const rawNick = req.header("x-user-nickname") ?? "Sesli Komut";
      let requester = rawNick;
      try {
        requester = decodeURIComponent(rawNick);
      } catch {
        // Keep raw value
      }

      const result = await voiceService.processTextCommand(text, requester);
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Ses komutu işlenemedi.";
      res.status(500).json({
        ok: false,
        transcript: "",
        action: "none",
        message,
      });
    }
  });

  app.use("/api/voice", router);
}
