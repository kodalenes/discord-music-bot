import type { Express, Request, Response } from "express";
import { ClientType, Innertube } from "youtubei.js";

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const MAX_AUDIO_BYTES = 14 * 1024 * 1024; // 14 MB

interface CachedAudioUrl {
  url: string;
  mimeType: string;
  contentLength: number;
  expiresAt: number;
}

const urlCache = new Map<string, CachedAudioUrl>();
const clientPromises = new Map<string, Promise<Innertube>>();

const CLIENT_FALLBACK_ORDER: ("VISIONOS" | "ANDROID_VR" | "IOS")[] = [
  "VISIONOS",
  "ANDROID_VR",
  "IOS",
];

function getAudioClient(
  name: "VISIONOS" | "ANDROID_VR" | "IOS"
): Promise<Innertube> {
  const existing = clientPromises.get(name);
  if (existing) return existing;

  const promise = Innertube.create({
    client_type: ClientType[name],
    retrieve_player: false,
  }).catch((err) => {
    clientPromises.delete(name);
    throw err;
  });

  clientPromises.set(name, promise);
  return promise;
}

async function resolveAudioStreamUrl(
  videoId: string,
  preferLc: boolean,
  skipCache = false
): Promise<{
  url: string;
  mimeType: string;
  contentLength: number;
  client: string;
} | null> {
  const cacheKey = `${videoId}:${preferLc ? "lc" : "fast"}`;
  if (!skipCache) {
    const cached = urlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        url: cached.url,
        mimeType: cached.mimeType,
        contentLength: cached.contentLength,
        client: "cache",
      };
    }
  }

  for (const clientName of CLIENT_FALLBACK_ORDER) {
    try {
      const yt = await getAudioClient(clientName);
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
        const mimeType = best.mime_type?.split(";")[0]?.trim() || "audio/mp4";
        const contentLength = Math.min(
          MAX_AUDIO_BYTES,
          Number(best.content_length) || 0
        );
        urlCache.set(cacheKey, {
          url: best.url,
          mimeType,
          contentLength,
          expiresAt: Date.now() + 20 * 60 * 1000,
        });
        if (urlCache.size > 60) {
          const oldest = urlCache.keys().next().value;
          if (oldest) urlCache.delete(oldest);
        }
        return {
          url: best.url,
          mimeType,
          contentLength,
          client: clientName,
        };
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
    const cacheKey = `${videoId}:${preferLc ? "lc" : "fast"}`;

    const abortController = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      let resolved = await resolveAudioStreamUrl(videoId, preferLc, false);
      if (!resolved) {
        res.status(404).json({ error: "Audio stream unavailable" });
        return;
      }

      // Single clean GET (no mismatched User-Agent, no multi-Range throttling 403s)
      let upstream = await fetch(resolved.url, {
        signal: abortController.signal,
      });

      // If cached URL expired or returned 403, refresh once cleanly
      if (!upstream.ok && upstream.status !== 206) {
        urlCache.delete(cacheKey);
        resolved = await resolveAudioStreamUrl(videoId, preferLc, true);
        if (!resolved) {
          res.status(404).json({ error: "Audio stream unavailable" });
          return;
        }
        upstream = await fetch(resolved.url, {
          signal: abortController.signal,
        });
      }

      if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
        urlCache.delete(cacheKey);
        res.status(502).json({ error: `Upstream status ${upstream.status}` });
        return;
      }

      const contentLen =
        upstream.headers.get("content-length") ||
        (resolved.contentLength > 0 ? String(resolved.contentLength) : "");

      console.log(
        `[AudioAnalyze] Streaming ${videoId} (${resolved.client}, ${resolved.mimeType}, ${preferLc ? "lc" : "fast"}, ${contentLen || "?"}B)`
      );

      res.setHeader("Content-Type", resolved.mimeType);
      res.setHeader("Cache-Control", "private, max-age=1800");
      if (contentLen && Number(contentLen) <= MAX_AUDIO_BYTES) {
        res.setHeader("Content-Length", contentLen);
      }

      const reader = upstream.body.getReader();
      let sentBytes = 0;

      while (!abortController.signal.aborted) {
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
