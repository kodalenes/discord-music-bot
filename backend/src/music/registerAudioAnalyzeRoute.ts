import type { Express, Request, Response } from "express";
import { ClientType, Innertube } from "youtubei.js";

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const MAX_AUDIO_BYTES = 14 * 1024 * 1024; // 14 MB
const IOS_USER_AGENT =
  "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)";

interface CachedAudioUrl {
  url: string;
  mimeType: string;
  expiresAt: number;
}

const urlCache = new Map<string, CachedAudioUrl>();
let iosYtPromise: Promise<Innertube> | null = null;
let androidYtPromise: Promise<Innertube> | null = null;

function getClient(type: "IOS" | "ANDROID"): Promise<Innertube> {
  if (type === "IOS") {
    if (!iosYtPromise) {
      iosYtPromise = Innertube.create({ client_type: ClientType.IOS }).catch(
        (err) => {
          iosYtPromise = null;
          throw err;
        }
      );
    }
    return iosYtPromise;
  }
  if (!androidYtPromise) {
    androidYtPromise = Innertube.create({
      client_type: ClientType.ANDROID,
    }).catch((err) => {
      androidYtPromise = null;
      throw err;
    });
  }
  return androidYtPromise;
}

async function resolveAudioStreamUrl(
  videoId: string,
  preferLc: boolean
): Promise<{ url: string; mimeType: string } | null> {
  const cacheKey = `${videoId}:${preferLc ? "lc" : "fast"}`;
  const cached = urlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: cached.url, mimeType: cached.mimeType };
  }

  for (const clientName of ["IOS", "ANDROID"] as const) {
    try {
      const yt = await getClient(clientName);
      const info = await yt.getBasicInfo(videoId);
      const formats = info.streaming_data?.adaptive_formats ?? [];
      const audioFormats = formats
        .filter((f) => f.mime_type?.startsWith("audio/") && Boolean(f.url))
        .sort((a, b) => (a.bitrate ?? 999_999) - (b.bitrate ?? 999_999));

      const best = preferLc
        ? audioFormats.find((f) => f.mime_type?.includes("mp4a.40.2")) ??
          audioFormats.find((f) => f.mime_type?.startsWith("audio/mp4")) ??
          audioFormats[0]
        : audioFormats.find((f) => f.mime_type?.startsWith("audio/mp4")) ??
          audioFormats[0];

      if (best?.url) {
        const mimeType =
          best.mime_type?.split(";")[0]?.trim() || "audio/mp4";
        urlCache.set(cacheKey, {
          url: best.url,
          mimeType,
          expiresAt: Date.now() + 20 * 60 * 1000,
        });
        if (urlCache.size > 60) {
          const oldest = urlCache.keys().next().value;
          if (oldest) urlCache.delete(oldest);
        }
        return { url: best.url, mimeType };
      }
    } catch (err) {
      console.warn(
        `[AudioAnalyze] ${clientName} lookup failed for ${videoId}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return null;
}

export function registerAudioAnalyzeRoute(
  app: Express,
  appAccessPin: string
): void {
  app.get("/api/track-audio/:videoId", async (req: Request, res: Response) => {
    const headerPin =
      typeof req.headers["x-access-pin"] === "string"
        ? req.headers["x-access-pin"].trim()
        : "";
    const queryPin =
      typeof req.query.pin === "string" ? req.query.pin.trim() : "";
    const providedPin = headerPin || queryPin;

    if (!providedPin || providedPin !== appAccessPin) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const rawId = req.params.videoId;
    const videoId = typeof rawId === "string" ? rawId.trim() : "";
    if (!VIDEO_ID_REGEX.test(videoId)) {
      res.status(400).json({ error: "Invalid videoId" });
      return;
    }

    const preferLc = req.query.codec === "lc";

    const abortController = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const resolved = await resolveAudioStreamUrl(videoId, preferLc);
      if (!resolved) {
        res.status(404).json({ error: "Audio stream unavailable" });
        return;
      }

      console.log(
        `[AudioAnalyze] Streaming ${videoId} (${resolved.mimeType}, ${preferLc ? "lc" : "fast"})`
      );

      const upstream = await fetch(resolved.url, {
        signal: abortController.signal,
        headers: {
          "User-Agent": IOS_USER_AGENT,
          Range: `bytes=0-${MAX_AUDIO_BYTES - 1}`,
        },
      });

      if (!upstream.ok && upstream.status !== 206) {
        urlCache.delete(`${videoId}:${preferLc ? "lc" : "fast"}`);
        res.status(502).json({ error: `Upstream status ${upstream.status}` });
        return;
      }

      if (!upstream.body) {
        res.status(502).json({ error: "Empty upstream body" });
        return;
      }

      res.setHeader("Content-Type", resolved.mimeType);
      res.setHeader("Cache-Control", "private, max-age=1800");
      const contentLen = upstream.headers.get("content-length");
      if (contentLen) {
        res.setHeader("Content-Length", contentLen);
      }

      const reader = upstream.body.getReader();
      let sentBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        sentBytes += value.byteLength;
        if (sentBytes > MAX_AUDIO_BYTES) {
          await reader.cancel();
          break;
        }
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => res.once("drain", resolve));
        }
      }
      res.end();
    } catch (err) {
      if (abortController.signal.aborted) return;
      console.error(
        `[AudioAnalyze] Failed streaming ${videoId}:`,
        err instanceof Error ? err.message : err
      );
      if (!res.headersSent) {
        res.status(500).json({ error: "Audio fetch failed" });
      } else {
        res.end();
      }
    }
  });
}
