import type { Express, Request, Response } from "express";

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const MAX_AUDIO_BYTES = 14 * 1024 * 1024; // 14 MB
export const IOS_CLIENT_VERSION = "21.32.4";
export const IOS_USER_AGENT = `com.google.ios.youtube/${IOS_CLIENT_VERSION} (iPhone16,2; U; CPU iOS 18_5 like Mac OS X;)`;

interface CachedAudioUrl {
  url: string;
  mimeType: string;
  contentLength: number;
  expiresAt: number;
}

interface RawAdaptiveFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  contentLength?: string;
}

const urlCache = new Map<string, CachedAudioUrl>();

export async function resolveAudioStreamUrl(
  videoId: string,
  preferLc: boolean,
  skipCache = false
): Promise<{ url: string; mimeType: string; contentLength: number } | null> {
  const cacheKey = `${videoId}:${preferLc ? "lc" : "fast"}`;
  if (!skipCache) {
    const cached = urlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        url: cached.url,
        mimeType: cached.mimeType,
        contentLength: cached.contentLength,
      };
    }
  }

  try {
    const playerRes = await fetch(
      "https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": IOS_USER_AGENT,
          "X-Goog-Api-Format-Version": "2",
        },
        body: JSON.stringify({
          context: {
            thirdParty: { embedUrl: "https://google.com" },
            client: {
              clientName: "IOS",
              clientScreen: "EMBED",
              clientVersion: IOS_CLIENT_VERSION,
            },
            user: { lockedSafetyMode: false },
          },
          racyCheckOk: true,
          contentCheckOk: true,
          videoId,
          params: "2AMB",
        }),
      }
    );

    if (!playerRes.ok) {
      console.warn(
        `[AudioAnalyze] Player API status ${playerRes.status} for ${videoId}`
      );
      return null;
    }

    const data = (await playerRes.json()) as {
      streamingData?: { adaptiveFormats?: RawAdaptiveFormat[] };
    };
    const formats = (data.streamingData?.adaptiveFormats ?? [])
      .filter((f) => f.mimeType?.startsWith("audio/") && Boolean(f.url))
      .sort((a, b) => (a.bitrate ?? 999_999) - (b.bitrate ?? 999_999));

    // Default to itag 140 (AAC-LC 128kbps) — the EXACT same stream Lavalink plays,
    // eliminating HE-AAC (itag 139) priming-delay offset (~45-95ms) for tight sync!
    const best = preferLc
      ? formats.find((f) => f.itag === 140) ??
        formats.find((f) => f.mimeType?.startsWith("audio/mp4")) ??
        formats[0]
      : formats.find((f) => f.itag === 140) ??
        formats.find((f) => f.itag === 139) ??
        formats.find((f) => f.mimeType?.startsWith("audio/mp4")) ??
        formats[0];

    if (best?.url) {
      const mimeType = best.mimeType?.split(";")[0]?.trim() || "audio/mp4";
      const contentLength = Math.min(
        MAX_AUDIO_BYTES,
        Number(best.contentLength) || 0
      );
      const downloadUrl =
        contentLength > 0
          ? `${best.url}&range=0-${contentLength}`
          : best.url;

      urlCache.set(cacheKey, {
        url: downloadUrl,
        mimeType,
        contentLength,
        expiresAt: Date.now() + 20 * 60 * 1000,
      });
      if (urlCache.size > 60) {
        const oldest = urlCache.keys().next().value;
        if (oldest) urlCache.delete(oldest);
      }

      return { url: downloadUrl, mimeType, contentLength };
    }
  } catch (err) {
    console.warn(
      `[AudioAnalyze] Resolve failed for ${videoId}:`,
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
      let resolved = await resolveAudioStreamUrl(videoId, preferLc, false);
      if (!resolved) {
        res.status(404).json({ error: "Audio stream unavailable" });
        return;
      }

      let upstream = await fetch(resolved.url, {
        signal: abortController.signal,
        headers: { "User-Agent": IOS_USER_AGENT },
      });

      if (!upstream.ok && upstream.status !== 206) {
        urlCache.delete(cacheKey);
        resolved = await resolveAudioStreamUrl(videoId, preferLc, true);
        if (!resolved) {
          res.status(404).json({ error: "Audio stream unavailable" });
          return;
        }
        upstream = await fetch(resolved.url, {
          signal: abortController.signal,
          headers: { "User-Agent": IOS_USER_AGENT },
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
        `[AudioAnalyze] Streaming ${videoId} (IOS_EMBED, ${resolved.mimeType}, ${preferLc ? "lc" : "fast"}, ${contentLen || "?"}B)`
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
