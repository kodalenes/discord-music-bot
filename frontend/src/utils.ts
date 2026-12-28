import type { DislikedTrack, LikedTrack } from "./types";

export function formatDuration(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return "0:00";
  const floored = Math.floor(seconds);
  const hrs = Math.floor(floored / 3600);
  const mins = Math.floor((floored % 3600) / 60);
  const secs = floored % 60;

  const paddedSecs = secs.toString().padStart(2, "0");
  if (hrs > 0) {
    const paddedMins = mins.toString().padStart(2, "0");
    return `${hrs}:${paddedMins}:${paddedSecs}`;
  }
  return `${mins}:${paddedSecs}`;
}

export function extractYouTubeVideoId(uri?: string | null): string | null {
  if (!uri) return null;
  const trimmed = uri.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const v = parsed.searchParams.get("v");
    if (v && /^[\w-]{11}$/.test(v)) return v;
    if (parsed.hostname.includes("youtu.be")) {
      const seg = parsed.pathname.replace(/^\/+/, "").split("/")[0]?.trim();
      if (seg && /^[\w-]{11}$/.test(seg)) return seg;
    }
    const pathMatch = parsed.pathname.match(
      /^\/(?:shorts|embed|live)\/([\w-]{11})/
    );
    if (pathMatch?.[1]) return pathMatch[1];
  } catch {
    // Ignore malformed URI
  }
  return null;
}

export function normalizeTrackMatchKey(track: {
  uri?: string;
  title: string;
  artist: string;
}): string {
  const uri = track.uri?.trim() ?? "";
  if (uri) {
    const videoId = extractYouTubeVideoId(uri);
    if (videoId) return `yt:${videoId}`;
    return `uri:${uri}`;
  }
  return `meta:${track.title.trim().toLowerCase()}::${track.artist.trim().toLowerCase()}`;
}

export function isTrackLiked(
  likedTracks: LikedTrack[],
  track: { uri?: string; title: string; artist: string } | null
): boolean {
  if (!track) return false;
  const key = normalizeTrackMatchKey(track);
  return likedTracks.some(
    (item) => item.id === key || normalizeTrackMatchKey(item) === key
  );
}

export function isTrackDisliked(
  dislikedTracks: DislikedTrack[],
  track: { uri?: string; title: string; artist: string } | null
): boolean {
  if (!track) return false;
  const key = normalizeTrackMatchKey(track);
  return dislikedTracks.some(
    (item) => item.id === key || normalizeTrackMatchKey(item) === key
  );
}
