import { useEffect, useState } from "react";
import {
  DEFAULT_PALETTE,
  extractCoverPalette,
  fallbackPaletteFromSeed,
  type CoverPalette,
} from "../colorPalette";
import type { Track } from "../types";

export function useCoverPalette(track: Track | null): CoverPalette {
  const trackKey = track ? `${track.id}|${track.thumbnail}|${track.title}|${track.artist}` : "";
  const thumbnail = track?.thumbnail ?? "";
  const seed = track ? `${track.title}-${track.artist}` : "";

  const [extracted, setExtracted] = useState<{
    key: string;
    palette: CoverPalette;
  } | null>(null);

  useEffect(() => {
    if (!trackKey || !thumbnail) {
      return;
    }

    let cancelled = false;
    void extractCoverPalette(thumbnail, seed).then((next) => {
      if (!cancelled) {
        setExtracted({ key: trackKey, palette: next });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [trackKey, thumbnail, seed]);

  if (!trackKey) {
    return DEFAULT_PALETTE;
  }

  if (extracted && extracted.key === trackKey) {
    return extracted.palette;
  }

  return fallbackPaletteFromSeed(seed);
}
