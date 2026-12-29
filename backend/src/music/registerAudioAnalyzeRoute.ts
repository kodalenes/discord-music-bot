import type { Express, Request, Response } from "express";
import { ClientType, Innertube } from "youtubei.js";

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const MAX_AUDIO_BYTES = 14 * 1024 * 1024; // 14 MB
const CHUNK_SIZE = 512 * 1024; // 512 KB chunks for fast streaming
const VISIONOS_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

interface CachedAudioUrl {
  url: string;
  mimeType: string;
  contentLength: number;
  expiresAt: number;
}

const urlCache = new Map<string, CachedAudioUrl>();
let visionOsYtPromise: Promise<Innertube> | null = null;

function getAudioClient(): Promise<Innertube> {
  if (!visionOsYtPromise) {
    visionOsYtPromise = Innertube.create({
      client_type: ClientType.VISIONOS,
      retrieve_player: false,
    }).catch((err) => {
      visionOsYtPromise = null;
      throw err;
    });
  }
  return visionOsYtPromise;
}

async function resolveAudioStreamUrl(
  videoId: string,
  preferLc: boolean
): Promise<{ url: string; mimeType: string; contentLength: number } | null> {
  const cacheKey = `${videoId}:${preferLc ? "lc" : "fast"}`;
  const cached = urlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      url: cached.url,
      mimeType: cached.mimeType,
      contentLength: cached.contentLength,
    };
  }

  try {
    const yt = await getAudioClient();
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
      return { url: best.url, mimeType, contentLength };
    }
  } catch (err) {
    console.warn(
      `[AudioAnalyze] IOS lookup failed for ${videoId}:`,
      err instanceof Error ? err.message : err
    );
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
      const resolved = await resolveAudioStreamUrl(videoId, preferLc);
      if (!resolved) {
        res.status(404).json({ error: "Audio stream unavailable" });
        return;
      }

      console.log(
        `[AudioAnalyze] Streaming ${videoId} (${resolved.mimeType}, ${preferLc ? "lc" : "fast"}, ${resolved.contentLength}B)`
      );

      // Fetch first 256 KB chunk before committing HTTP 200 headers
      const firstEnd =
        resolved.contentLength > 0
          ? Math.min(CHUNK_SIZE - 1, resolved.contentLength - 1)
          : CHUNK_SIZE - 1;

      const firstResp = await fetch(resolved.url, {
        signal: abortController.signal,
        headers: {
          "User-Agent": VISIONOS_USER_AGENT,
          Range: `bytes=0-${firstEnd}`,
        },
      });

      if (!firstResp.ok && firstResp.status !== 206) {
        urlCache.delete(cacheKey);
        res.status(502).json({ error: `Upstream status ${firstResp.status}` });
        return;
      }

      // Parse exact total length from Content-Range if available (e.g. "bytes 0-262143/972327")
      let totalBytes = resolved.contentLength;
      const contentRange = firstResp.headers.get("content-range");
      if (contentRange) {
        const match = contentRange.match(/\/(\d+)$/);
        if (match) {
          totalBytes = Math.min(MAX_AUDIO_BYTES, Number(match[1]));
        }
      }

      const firstBuf = Buffer.from(await firstResp.arrayBuffer());

      res.setHeader("Content-Type", resolved.mimeType);
      res.setHeader("Cache-Control", "private, max-age=1800");
      if (totalBytes > 0) {
        res.setHeader("Content-Length", String(totalBytes));
      }

      res.write(firstBuf);

      let offset = firstBuf.byteLength;
      while (
        !abortController.signal.aborted &&
        (totalBytes === 0 || offset < totalBytes) &&
        offset < MAX_AUDIO_BYTES
      ) {
        const chunkEnd =
          totalBytes > 0
            ? Math.min(offset + CHUNK_SIZE - 1, totalBytes - 1)
            : offset + CHUNK_SIZE - 1;

        const chunkResp = await fetch(resolved.url, {
          signal: abortController.signal,
          headers: {
            "User-Agent": VISIONOS_USER_AGENT,
            Range: `bytes=${offset}-${chunkEnd}`,
          },
        });

        if (!chunkResp.ok && chunkResp.status !== 206) {
          break;
        }

        const chunkBuf = Buffer.from(await chunkResp.arrayBuffer());
        if (chunkBuf.byteLength === 0) break;

        if (!res.write(chunkBuf)) {
          await new Promise<void>((resolve) => res.once("drain", resolve));
        }

        offset += chunkBuf.byteLength;
        if (chunkBuf.byteLength < CHUNK_SIZE) {
          break;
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
