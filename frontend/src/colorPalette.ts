export type RgbTuple = [number, number, number];

export interface CoverPalette {
  primary: RgbTuple;
  secondary: RgbTuple;
  highlight: RgbTuple;
}

export const DEFAULT_PALETTE: CoverPalette = {
  primary: [225, 29, 72],
  secondary: [124, 58, 237],
  highlight: [251, 146, 60],
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return [h * 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): RgbTuple {
  const hn = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, hn) * 255),
    Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  ];
}

function enhanceVivid(rgb: RgbTuple, minSat = 0.58, targetLight = 0.56): RgbTuple {
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const boostedS = Math.min(0.95, Math.max(minSat, s * 1.18));
  const clampedL = Math.min(0.72, Math.max(0.42, l * 0.65 + targetLight * 0.35));
  return hslToRgb(h, boostedS, clampedL);
}

function makeHighlight(rgb: RgbTuple): RgbTuple {
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  return hslToRgb(h + 14, Math.min(1, Math.max(0.65, s)), Math.min(0.8, Math.max(0.66, l + 0.16)));
}

function colorDistance(a: RgbTuple, b: RgbTuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function fallbackPaletteFromSeed(seed: string): CoverPalette {
  if (!seed) return DEFAULT_PALETTE;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const baseHue = Math.abs(hash) % 360;
  const primary = hslToRgb(baseHue, 0.78, 0.56);
  const secondary = hslToRgb(baseHue + 42, 0.72, 0.52);
  const highlight = hslToRgb(baseHue - 24, 0.88, 0.7);
  return { primary, secondary, highlight };
}

const paletteCache = new Map<string, CoverPalette>();

export function extractCoverPalette(
  url: string,
  fallbackSeed = ""
): Promise<CoverPalette> {
  if (!url) {
    return Promise.resolve(fallbackPaletteFromSeed(fallbackSeed));
  }

  const cached = paletteCache.get(url);
  if (cached) {
    return Promise.resolve(cached);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(fallbackPaletteFromSeed(fallbackSeed));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        interface Bucket {
          rSum: number;
          gSum: number;
          bSum: number;
          weight: number;
        }

        // 12 hue buckets + 1 neutral bucket
        const buckets = new Map<number, Bucket>();

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 128) continue;

          const brightness = (r + g + b) / 3;
          if (brightness < 22 || brightness > 238) continue;

          const [h, s, l] = rgbToHsl(r, g, b);
          // Favor saturated midtones for vibrant cover harmony
          const satWeight = 0.25 + s * 2.4;
          const lumWeight = 1 - Math.abs(l - 0.5) * 0.9;
          const weight = Math.max(0.05, satWeight * lumWeight);

          const bucketId = s < 0.14 ? -1 : Math.floor(h / 30) % 12;
          const existing = buckets.get(bucketId) ?? {
            rSum: 0,
            gSum: 0,
            bSum: 0,
            weight: 0,
          };
          existing.rSum += r * weight;
          existing.gSum += g * weight;
          existing.bSum += b * weight;
          existing.weight += weight;
          buckets.set(bucketId, existing);
        }

        const ranked = Array.from(buckets.entries())
          .filter(([id]) => id !== -1)
          .sort((a, b) => b[1].weight - a[1].weight)
          .map(([, b]) => [
            Math.round(b.rSum / b.weight),
            Math.round(b.gSum / b.weight),
            Math.round(b.bSum / b.weight),
          ] as RgbTuple);

        if (ranked.length === 0) {
          const fallback = fallbackPaletteFromSeed(fallbackSeed);
          paletteCache.set(url, fallback);
          resolve(fallback);
          return;
        }

        const primary = enhanceVivid(ranked[0], 0.62, 0.56);

        let secondaryRaw: RgbTuple | null = null;
        for (let i = 1; i < ranked.length; i++) {
          if (colorDistance(ranked[i], primary) > 65) {
            secondaryRaw = ranked[i];
            break;
          }
        }

        let secondary: RgbTuple;
        if (secondaryRaw) {
          secondary = enhanceVivid(secondaryRaw, 0.58, 0.52);
        } else {
          const [h, s, l] = rgbToHsl(primary[0], primary[1], primary[2]);
          secondary = hslToRgb(h + 44, Math.max(0.6, s * 0.92), Math.max(0.46, l - 0.05));
        }

        const highlight = makeHighlight(ranked[2] ?? primary);
        const palette: CoverPalette = { primary, secondary, highlight };
        paletteCache.set(url, palette);
        resolve(palette);
      } catch {
        resolve(fallbackPaletteFromSeed(fallbackSeed));
      }
    };

    img.onerror = () => resolve(fallbackPaletteFromSeed(fallbackSeed));
    img.src = url;
  });
}

export function rgbCss(rgb: RgbTuple, alpha = 1): string {
  return alpha >= 1
    ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
    : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}
