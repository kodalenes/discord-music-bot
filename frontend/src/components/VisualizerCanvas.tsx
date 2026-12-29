import { useEffect, useRef } from "react";
import type { AudioFilterPreset } from "../types";
import type { CoverPalette } from "../colorPalette";
import type {
  AudioReactorFrame,
  FrameSubscriber,
  ReactorIntensity,
} from "../hooks/useAudioReactor";

export type VisualScenePreset =
  | "auto"
  | "nebula"
  | "stagefog"
  | "ink"
  | "thundercloud"
  | "aurora";

export const VISUAL_SCENE_LIST: { id: VisualScenePreset; label: string }[] = [
  { id: "auto", label: "Oto (Şarkıya Göre)" },
  { id: "nebula", label: "Yoğun Bulutsu & Duman" },
  { id: "stagefog", label: "Konser Sisi & Spot" },
  { id: "ink", label: "Akışkan Mürekkep" },
  { id: "thundercloud", label: "Fırtına Bulutu" },
  { id: "aurora", label: "Dumanlı Aurora" },
];

const CONCRETE_SCENES: Exclude<VisualScenePreset, "auto">[] = [
  "nebula",
  "stagefog",
  "ink",
  "thundercloud",
  "aurora",
];

interface VisualizerCanvasProps {
  palette: CoverPalette;
  isPlaying: boolean;
  audioFilter: AudioFilterPreset;
  stageMode: "stage" | "cinema" | "vj";
  reactorIntensity: ReactorIntensity;
  scenePreset: VisualScenePreset;
  subscribe: (fn: FrameSubscriber) => () => void;
}

interface SmokeCloud {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseSize: number;
  rotation: number;
  vRot: number;
  alpha: number;
  colorSlot: 0 | 1 | 2 | 3;
  variant: 0 | 1;
  phase: number;
  layer: 0 | 1 | 2; // 0 = deep dark volume, 1 = mid colored cloud, 2 = bright inner lit puff
}

interface BurstPuff {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  growSpeed: number;
  rotation: number;
  vRot: number;
  life: number;
  maxLife: number;
  colorSlot: 0 | 1 | 2 | 3;
  alpha: number;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  colorSlot: 0 | 1 | 2;
  phase: number;
}

interface CloudFlash {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  colorSlot: 0 | 1 | 2 | 3;
}

type RGB = [number, number, number];

const SPRITE_SIZE = 224;
const MAX_BURSTS = 22;
const MAX_FLASHES = 6;

/**
 * Derive a 4th rich harmonic color (warm/cool shifted accent) from the track's cover palette
 * so every song has a lush 4-tone atmospheric color harmony.
 */
function deriveAccentColor(pal: CoverPalette): RGB {
  const [r1, , b1] = pal.primary;
  const [, g2, b2] = pal.secondary;
  // Cross-channel harmonic shift for rich depth
  return [
    Math.min(255, Math.round(r1 * 0.35 + b2 * 0.55 + 28)),
    Math.min(255, Math.round(g2 * 0.45 + r1 * 0.35 + 20)),
    Math.min(255, Math.round(b1 * 0.45 + g2 * 0.45 + 36)),
  ];
}

/**
 * Pre-bakes an organic, turbulent, multi-lobe textured smoke/cloud sprite onto an offscreen canvas.
 * Runs ONLY when the track's color palette changes (~3ms once per song), allowing 60fps GPU blitting!
 */
function createSmokeSprite(
  rgb: RGB,
  seed: number,
  dense: boolean
): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = SPRITE_SIZE;
  off.height = SPRITE_SIZE;
  const octx = off.getContext("2d");
  if (!octx) return off;

  const half = SPRITE_SIZE * 0.5;
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Base volumetric cloud body made of 16 overlapping organic lobes (creates real billowy smoke texture)
  const lobes = dense ? 18 : 13;
  for (let i = 0; i < lobes; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.72) * half * 0.46;
    const lx = half + Math.cos(angle) * dist;
    const ly = half + Math.sin(angle) * dist;
    const lr = half * (0.28 + rand() * 0.36);

    // Slight tonal variation per lobe so clouds look textured & 3D, not flat gradients
    const shade = 0.72 + rand() * 0.42;
    const r = Math.min(255, Math.round(rgb[0] * shade));
    const g = Math.min(255, Math.round(rgb[1] * shade));
    const b = Math.min(255, Math.round(rgb[2] * shade));
    const peakA = dense ? 0.16 + rand() * 0.12 : 0.12 + rand() * 0.1;

    const grad = octx.createRadialGradient(lx, ly, lr * 0.06, lx, ly, lr);
    grad.addColorStop(0, `rgba(${r},${g},${b},${peakA.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},${(peakA * 0.52).toFixed(3)})`);
    grad.addColorStop(0.8, `rgba(${r},${g},${b},${(peakA * 0.14).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);

    octx.fillStyle = grad;
    octx.beginPath();
    octx.arc(lx, ly, lr, 0, Math.PI * 2);
    octx.fill();
  }

  // Subtle darker inner wisps for cloudy depth/texture
  octx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 6; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = (0.18 + rand() * 0.42) * half;
    const wx = half + Math.cos(angle) * dist;
    const wy = half + Math.sin(angle) * dist;
    const wr = half * (0.12 + rand() * 0.16);
    const carve = octx.createRadialGradient(wx, wy, 0, wx, wy, wr);
    carve.addColorStop(0, "rgba(0,0,0,0.22)");
    carve.addColorStop(1, "rgba(0,0,0,0)");
    octx.fillStyle = carve;
    octx.beginPath();
    octx.arc(wx, wy, wr, 0, Math.PI * 2);
    octx.fill();
  }

  // Soft outer radial vignette mask so sprite edges NEVER show a square seam
  octx.globalCompositeOperation = "destination-in";
  const mask = octx.createRadialGradient(half, half, half * 0.25, half, half, half);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.75, "rgba(0,0,0,0.75)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = mask;
  octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);

  return off;
}

interface PaletteSpriteBank {
  key: string;
  /** [colorSlot 0..3][variant 0=dense, 1=wispy] */
  sprites: [HTMLCanvasElement, HTMLCanvasElement][];
  colors: [RGB, RGB, RGB, RGB];
}

function buildSpriteBank(pal: CoverPalette): PaletteSpriteBank {
  const accent = deriveAccentColor(pal);
  const colors: [RGB, RGB, RGB, RGB] = [
    pal.primary,
    pal.secondary,
    pal.highlight,
    accent,
  ];
  const key = colors.map((c) => c.join(",")).join("|");
  const sprites: [HTMLCanvasElement, HTMLCanvasElement][] = colors.map(
    (rgb, idx) => [
      createSmokeSprite(rgb, 1337 + idx * 7919, true),
      createSmokeSprite(rgb, 9973 + idx * 3571, false),
    ]
  );
  return { key, sprites, colors };
}

export function VisualizerCanvas({
  palette,
  isPlaying,
  audioFilter,
  stageMode,
  reactorIntensity,
  scenePreset,
  subscribe,
}: VisualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    palette,
    isPlaying,
    audioFilter,
    stageMode,
    reactorIntensity,
    scenePreset,
  });

  useEffect(() => {
    propsRef.current = {
      palette,
      isPlaying,
      audioFilter,
      stageMode,
      reactorIntensity,
      scenePreset,
    };
  }, [palette, isPlaying, audioFilter, stageMode, reactorIntensity, scenePreset]);

  const pointerRef = useRef({ x: -9999, y: -9999, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let width = 1;
    let height = 1;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      // 1.25x DPR max for lush soft smoke/clouds — visually identical to 2x on soft textures at 2.5x the speed!
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current.x = e.clientX - rect.left;
      pointerRef.current.y = e.clientY - rect.top;
      pointerRef.current.active = true;
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    // Build initial offscreen smoke texture bank for the current track palette
    let bank = buildSpriteBank(propsRef.current.palette);

    // Pre-allocated dense atmospheric smoke clouds (zero GC in render loop)
    const cloudCount = width < 768 ? 18 : 28;
    const clouds: SmokeCloud[] = Array.from({ length: cloudCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 24,
      vy: (Math.random() - 0.5) * 18 - 6,
      baseSize: 260 + Math.random() * 340,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.24,
      alpha: 0.32 + Math.random() * 0.36,
      colorSlot: (i % 4) as 0 | 1 | 2 | 3,
      variant: (i % 2) as 0 | 1,
      phase: Math.random() * Math.PI * 2,
      layer: (i % 3) as 0 | 1 | 2,
    }));

    // Pre-allocated bass-triggered smoke burst puffs
    const bursts: BurstPuff[] = Array.from({ length: MAX_BURSTS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 160,
      growSpeed: 220,
      rotation: 0,
      vRot: 0,
      life: 0,
      maxLife: 1.2,
      colorSlot: 0,
      alpha: 0.6,
    }));

    const spawnBurstPuff = (
      x: number,
      y: number,
      vx: number,
      vy: number,
      size: number,
      growSpeed: number,
      colorSlot: 0 | 1 | 2 | 3,
      alpha: number,
      maxLife: number
    ) => {
      for (let i = 0; i < MAX_BURSTS; i++) {
        const b = bursts[i];
        if (!b.active) {
          b.active = true;
          b.x = x;
          b.y = y;
          b.vx = vx;
          b.vy = vy;
          b.size = size;
          b.growSpeed = growSpeed;
          b.rotation = Math.random() * Math.PI * 2;
          b.vRot = (Math.random() - 0.5) * 1.4;
          b.life = 0;
          b.maxLife = maxLife;
          b.colorSlot = colorSlot;
          b.alpha = alpha;
          return;
        }
      }
    };

    // Pre-allocated internal cloud illumination flashes (like thunder inside dense smoke)
    const flashes: CloudFlash[] = Array.from({ length: MAX_FLASHES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 260,
      life: 0,
      maxLife: 0.35,
      colorSlot: 2,
    }));

    const spawnCloudFlash = (
      x: number,
      y: number,
      radius: number,
      colorSlot: 0 | 1 | 2 | 3,
      maxLife = 0.34
    ) => {
      for (let i = 0; i < MAX_FLASHES; i++) {
        const f = flashes[i];
        if (!f.active) {
          f.active = true;
          f.x = x;
          f.y = y;
          f.radius = radius;
          f.life = 0;
          f.maxLife = maxLife;
          f.colorSlot = colorSlot;
          return;
        }
      }
    };

    // Pre-allocated glowing ember / ash bokeh particles floating inside the smoke
    const emberCount = width < 768 ? 36 : 64;
    const embers: Ember[] = Array.from({ length: emberCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 18,
      vy: -14 - Math.random() * 28,
      size: 2.2 + Math.random() * 5.2,
      alpha: 0.25 + Math.random() * 0.55,
      colorSlot: (i % 3) as 0 | 1 | 2,
      phase: Math.random() * Math.PI * 2,
    }));

    const rgbaStr = (rgb: RGB, a: number) =>
      `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;

    const drawSprite = (
      sprite: HTMLCanvasElement,
      x: number,
      y: number,
      size: number,
      rotation: number,
      alpha: number
    ) => {
      if (alpha <= 0.008) return;
      ctx.save();
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.translate(x, y);
      ctx.rotate(rotation);
      const half = size * 0.5;
      ctx.drawImage(sprite, -half, -half, size, size);
      ctx.restore();
    };

    let spotSweep = 0;

    const draw = (frame: AudioReactorFrame, dt: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        stageMode: mode,
        reactorIntensity: level,
        scenePreset: preset,
      } = propsRef.current;

      // Rebuild offscreen colorized smoke textures ONLY when track palette changes
      const palKey = `${pal.primary.join(",")}|${pal.secondary.join(",")}|${pal.highlight.join(",")}`;
      if (!bank.key.startsWith(palKey)) {
        bank = buildSpriteBank(pal);
      }

      const isFullVj = mode === "vj";
      const levelMult = prefersReducedMotion
        ? 0.25
        : level === "chaos"
          ? 1.4
          : level === "extreme"
            ? 1.05
            : 0.65;

      const bass = frame.bass;
      const sub = frame.subBass;
      const mid = frame.mid;
      const treble = frame.treble;
      const energy = frame.energy;
      const beat = frame.beat;
      const snare = frame.snare;
      const drop = frame.drop;
      const time = frame.time;
      const isAmbient = frame.phase === "ambient";
      const isDropPhase = frame.phase === "drop";

      // Resolve active textured atmosphere scene
      let activeScene: Exclude<VisualScenePreset, "auto">;
      if (preset !== "auto") {
        activeScene = preset;
      } else if (filter === "vaporwave" || filter === "lofi") {
        activeScene = "stagefog";
      } else if (filter === "8d") {
        activeScene = "ink";
      } else {
        activeScene = CONCRETE_SCENES[frame.sceneEpoch % CONCRETE_SCENES.length];
      }

      ctx.clearRect(0, 0, width, height);

      const cx = isFullVj || width < 1024 ? width * 0.5 : width * 0.31;
      const cy = isFullVj ? height * 0.48 : height * 0.46;
      const maxDim = Math.max(width, height);

      // =====================================================================
      // BEAT & DROP SMOKE EXPLOSIONS + INTERNAL CLOUD LIGHTNING FLASHES
      // =====================================================================
      if (frame.beatTriggered && !prefersReducedMotion && !isAmbient) {
        const puffCount = frame.dropTriggered
          ? level === "chaos"
            ? 6
            : 4
          : 2;

        for (let p = 0; p < puffCount; p++) {
          const ang =
            activeScene === "stagefog"
              ? -Math.PI * (0.2 + Math.random() * 0.6) // blast upward from floor fog
              : Math.random() * Math.PI * 2;
          const spd = (frame.dropTriggered ? 210 : 120) * levelMult * (0.75 + Math.random() * 0.55);
          const ox =
            activeScene === "stagefog"
              ? Math.random() * width
              : cx + Math.cos(ang) * 40;
          const oy =
            activeScene === "stagefog"
              ? height * 0.92
              : cy + Math.sin(ang) * 40;
          const slot = (
            frame.dropTriggered ? (p % 4) : Math.random() > 0.4 ? 0 : 2
          ) as 0 | 1 | 2 | 3;

          spawnBurstPuff(
            ox,
            oy,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            (frame.dropTriggered ? 240 : 170) * levelMult,
            (frame.dropTriggered ? 340 : 220) * levelMult,
            slot,
            Math.min(0.85, (0.42 + bass * 0.42) * levelMult),
            frame.dropTriggered ? 1.35 : 0.95
          );
        }

        // Internal cloud-lighting glow pocket (illuminates dense smoke from within!)
        if (frame.dropTriggered || activeScene === "thundercloud" || (isDropPhase && bass > 0.6)) {
          const flashCount = frame.dropTriggered ? 3 : 1;
          for (let f = 0; f < flashCount; f++) {
            const fx =
              f === 0
                ? cx + (Math.random() - 0.5) * 180
                : Math.random() * width;
            const fy =
              f === 0
                ? cy + (Math.random() - 0.5) * 180
                : Math.random() * height * 0.85;
            spawnCloudFlash(
              fx,
              fy,
              (280 + bass * 240) * levelMult,
              (f % 2 === 0 ? 2 : 3) as 0 | 1 | 2 | 3,
              frame.dropTriggered ? 0.42 : 0.24
            );
          }
        }

        // Radial push on ambient clouds & embers so the whole atmosphere physically recoils on bass!
        const push = (frame.dropTriggered ? 140 : 52) * levelMult;
        for (let i = 0; i < cloudCount; i++) {
          const cl = clouds[i];
          const dx = cl.x - cx;
          const dy = cl.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const falloff = Math.max(0.2, 1 - dist / (maxDim * 0.9));
          cl.vx += (dx / dist) * push * falloff;
          cl.vy += (dy / dist) * push * falloff;
        }
        for (let i = 0; i < emberCount; i++) {
          const em = embers[i];
          const dx = em.x - cx;
          const dy = em.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          em.vx += (dx / dist) * push * 1.4;
          em.vy += (dy / dist) * push * 1.4 - 35;
        }
      }

      // =====================================================================
      // 1. DEEP VOLUMETRIC COLOR WASH & SOFT STAGE LIGHT SHAFTS (SCENE-SPECIFIC)
      // =====================================================================
      if (activeScene === "stagefog" || activeScene === "aurora") {
        spotSweep += dt * (isAmbient ? 0.2 : 0.45 + energy * 1.2 + beat * 0.8);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const shaftCount = activeScene === "stagefog" ? 4 : 3;
        for (let i = 0; i < shaftCount; i++) {
          const anchorX = width * ((i + 0.5) / shaftCount);
          const sway = Math.sin(spotSweep + i * 1.7) * width * 0.22;
          const topX = anchorX + sway * 0.35;
          const botX = anchorX + sway;
          const spreadTop = 45 + mid * 45;
          const spreadBot = 210 + bass * 180 + beat * 95;
          const shaftAlpha =
            (activeScene === "aurora" ? 0.14 : 0.11) +
            bass * 0.16 +
            beat * 0.12 +
            drop * 0.12;

          const grad = ctx.createLinearGradient(topX, 0, botX, height);
          const col = bank.colors[i % 4];
          grad.addColorStop(0, rgbaStr(col, shaftAlpha * 0.95));
          grad.addColorStop(0.55, rgbaStr(bank.colors[(i + 2) % 4], shaftAlpha * 0.45));
          grad.addColorStop(1, "rgba(0,0,0,0)");

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(topX - spreadTop, -20);
          ctx.lineTo(topX + spreadTop, -20);
          ctx.lineTo(botX + spreadBot, height + 20);
          ctx.lineTo(botX - spreadBot, height + 20);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else {
        // Deep breathing multi-color nebula core wash behind the smoke
        const coreR = maxDim * (0.42 + sub * 0.18 + beat * 0.12 + drop * 0.14);
        const coreAlpha = Math.min(
          0.62,
          (isAmbient ? 0.22 : 0.28 + bass * 0.28 + beat * 0.18) *
            Math.min(1.15, levelMult)
        );
        const grad = ctx.createRadialGradient(cx, cy, coreR * 0.05, cx, cy, coreR);
        grad.addColorStop(0, rgbaStr(bank.colors[2], coreAlpha * 0.72));
        grad.addColorStop(0.42, rgbaStr(bank.colors[0], coreAlpha * 0.52));
        grad.addColorStop(0.76, rgbaStr(bank.colors[3], coreAlpha * 0.25));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      // =====================================================================
      // 2. DENSE BILLOWING TEXTURED SMOKE CLOUDS (3 DEPTH LAYERS)
      // =====================================================================
      const ptr = pointerRef.current;
      const drag = Math.pow(0.93, dt * 60);
      const speedFactor = prefersReducedMotion
        ? 0.2
        : playing || frame.isLive
          ? isAmbient
            ? 0.55
            : 1.0 + energy * 1.9 + treble * 0.9
          : 0.3;

      for (let layer = 0; layer < 3; layer++) {
        // Layer 0: dense opaque-ish atmospheric volume; Layers 1-2: glowing lit-from-within colored smoke!
        ctx.globalCompositeOperation = layer === 0 ? "source-over" : "lighter";

        for (let i = 0; i < cloudCount; i++) {
          const cl = clouds[i];
          if (cl.layer !== layer) continue;

          // Dampen bass burst velocity back to organic atmospheric drift
          cl.vx *= drag;
          cl.vy *= drag;

          if (activeScene === "ink") {
            // Swirling organic liquid-ink vortex around cover center
            const dx = cl.x - cx;
            const dy = cl.y - cy;
            const angle = Math.atan2(dy, dx) + dt * (0.28 + energy * 0.95 + beat * 0.5);
            const dist = Math.hypot(dx, dy);
            const targetDist = Math.max(90, Math.min(maxDim * 0.58, dist));
            cl.x = cx + Math.cos(angle) * targetDist + cl.vx * dt;
            cl.y = cy + Math.sin(angle) * targetDist + cl.vy * dt;
          } else if (activeScene === "stagefog") {
            // Heavy dry-ice fog rolling horizontally across the lower stage
            cl.x += (28 + (i % 4) * 14) * speedFactor * dt + cl.vx * dt;
            const targetY =
              height * (0.68 + (i % 5) * 0.075) - bass * 95 * levelMult;
            cl.y += (targetY - cl.y) * Math.min(1, dt * 2.2) + cl.vy * dt;
          } else if (activeScene === "aurora") {
            // Soft undulating smoke curtains drifting horizontally across upper-mid sky
            cl.x += Math.sin(time * 0.5 + cl.phase) * 26 * speedFactor * dt + cl.vx * dt;
            const bandY =
              height * (0.25 + (i % 4) * 0.14) +
              Math.sin(time * 1.1 + cl.phase) * (45 + bass * 65);
            cl.y += (bandY - cl.y) * Math.min(1, dt * 1.8) + cl.vy * dt;
          } else {
            // Nebula & Thundercloud: dense billowing volumetric drift
            cl.x +=
              cl.vx * dt +
              Math.sin(time * 0.45 + cl.phase) * 24 * speedFactor * dt;
            cl.y +=
              cl.vy * dt +
              (Math.cos(time * 0.38 + cl.phase) * 18 - 8) * speedFactor * dt;
          }

          // Pointer gently parts the smoke!
          if (ptr.active) {
            const dx = cl.x - ptr.x;
            const dy = cl.y - ptr.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 210) {
              const f = (1 - dist / 210) * 85 * dt;
              cl.x += (dx / dist) * f;
              cl.y += (dy / dist) * f;
            }
          }

          // Wrap smoothly around screen edges
          const pad = cl.baseSize * 0.5;
          if (cl.x < -pad) cl.x = width + pad;
          if (cl.x > width + pad) cl.x = -pad;
          if (cl.y < -pad) cl.y = height + pad;
          if (cl.y > height + pad) cl.y = -pad;

          cl.rotation += cl.vRot * (0.7 + energy * 1.6) * dt;

          // Exaggerated bass breathing & expansion on every cloud!
          const bandVal = frame.bars[(i * 3) % 26] ?? bass;
          const dynSize =
            cl.baseSize *
            (0.9 +
              bass * 0.32 * levelMult +
              beat * 0.24 * levelMult +
              bandVal * 0.22);

          const baseAlpha =
            activeScene === "thundercloud" && layer === 0
              ? cl.alpha * 1.15
              : cl.alpha;
          const dynAlpha = Math.min(
            layer === 2 ? 0.85 : 0.78,
            baseAlpha *
              (layer === 0
                ? 0.72 + sub * 0.45
                : 0.45 + bass * 0.55 + beat * 0.42 + drop * 0.35) *
              (isFullVj ? 1.12 : 0.92)
          );

          const sprite = bank.sprites[cl.colorSlot][cl.variant];
          drawSprite(sprite, cl.x, cl.y, dynSize, cl.rotation, dynAlpha);
        }
      }

      // =====================================================================
      // 3. BASS-TRIGGERED EXPLODING SMOKE BURST PUFFS
      // =====================================================================
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < MAX_BURSTS; i++) {
        const b = bursts[i];
        if (!b.active) continue;
        b.life += dt;
        if (b.life >= b.maxLife) {
          b.active = false;
          continue;
        }
        const t = b.life / b.maxLife;
        b.vx *= Math.pow(0.94, dt * 60);
        b.vy *= Math.pow(0.94, dt * 60);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.size += b.growSpeed * (1 - t * 0.55) * dt;
        b.rotation += b.vRot * dt;

        // Smooth fade-in then long billowing fade-out
        const fade = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 1.5);
        const sprite = bank.sprites[b.colorSlot][0];
        drawSprite(sprite, b.x, b.y, b.size, b.rotation, b.alpha * fade);
      }

      // =====================================================================
      // 4. INTERNAL THUNDERCLOUD / NEBULA LIGHTNING GLOW POCKETS
      // =====================================================================
      for (let i = 0; i < MAX_FLASHES; i++) {
        const fl = flashes[i];
        if (!fl.active) continue;
        fl.life += dt;
        if (fl.life >= fl.maxLife) {
          fl.active = false;
          continue;
        }
        const t = fl.life / fl.maxLife;
        const a = Math.pow(1 - t, 1.8) * 0.72;
        const col = bank.colors[fl.colorSlot];
        const grad = ctx.createRadialGradient(
          fl.x,
          fl.y,
          fl.radius * 0.05,
          fl.x,
          fl.y,
          fl.radius * (0.85 + t * 0.45)
        );
        grad.addColorStop(0, `rgba(255,255,255,${(a * 0.55).toFixed(3)})`);
        grad.addColorStop(0.32, rgbaStr(col, a * 0.75));
        grad.addColorStop(0.7, rgbaStr(bank.colors[0], a * 0.28));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, fl.radius * (0.85 + t * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }

      // =====================================================================
      // 5. SOFT GLOWING EMBERS / BOKEH SPARKS FLOATING IN THE SMOKE
      // =====================================================================
      const emberDrag = Math.pow(0.92, dt * 60);
      for (let i = 0; i < emberCount; i++) {
        const em = embers[i];
        em.vx *= emberDrag;
        em.vy = em.vy * emberDrag - (14 + bass * 26) * (1 - emberDrag);
        em.x +=
          em.vx * dt +
          Math.sin(time * 1.4 + em.phase) * (18 + treble * 32) * dt;
        em.y += em.vy * dt;

        if (em.x < -16) em.x = width + 16;
        if (em.x > width + 16) em.x = -16;
        if (em.y < -16) {
          em.y = height + 16;
          em.x = Math.random() * width;
        }
        if (em.y > height + 24) em.y = -16;

        const r = em.size * (0.85 + bass * 0.8 + snare * 0.9);
        const a = Math.min(
          0.95,
          em.alpha * (0.45 + energy * 0.65 + beat * 0.4)
        );
        const col = bank.colors[em.colorSlot];

        // Soft glowing bokeh orb (2 concentric fills, zero shadowBlur!)
        ctx.fillStyle = rgbaStr(col, a * 0.28);
        ctx.beginPath();
        ctx.arc(em.x, em.y, r * 2.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = rgbaStr(col, a);
        ctx.beginPath();
        ctx.arc(em.x, em.y, r * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // =====================================================================
      // 6. SUBTLE COLORED DROP ATMOSPHERE SURGE (EDGES)
      // =====================================================================
      if (frame.flash > 0.02 && !isAmbient && !prefersReducedMotion) {
        const flashAlpha = Math.min(
          level === "chaos" ? 0.34 : 0.22,
          frame.flash * (level === "chaos" ? 0.4 : 0.26)
        );
        const grad = ctx.createRadialGradient(
          cx,
          cy,
          maxDim * 0.14,
          cx,
          cy,
          maxDim * 0.78
        );
        grad.addColorStop(0, rgbaStr(bank.colors[2], flashAlpha * 0.2));
        grad.addColorStop(0.55, rgbaStr(bank.colors[0], flashAlpha * 0.45));
        grad.addColorStop(1, rgbaStr(bank.colors[3], flashAlpha));
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      ctx.globalCompositeOperation = "source-over";
    };

    const unsub = subscribe(draw);

    return () => {
      unsub();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [subscribe]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 w-full h-full z-[1]"
      aria-hidden="true"
    />
  );
}
