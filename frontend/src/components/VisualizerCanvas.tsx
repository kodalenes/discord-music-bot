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
  { id: "nebula", label: "Süpernova Duman" },
  { id: "stagefog", label: "Rave Sisi & Spot" },
  { id: "ink", label: "Plazma Girdap" },
  { id: "thundercloud", label: "Fırtına & Şimşek" },
  { id: "aurora", label: "Kor & Aurora Fırtınası" },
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
  djMixProgress?: number;
  djBassSwapped?: boolean;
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
  orbitAngle: number;
  orbitRadius: number;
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
  variant: 0 | 1;
  alpha: number;
}

interface VaporWave {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  alpha: number;
  colorSlot: 0 | 1 | 2 | 3;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  colorSlot: 0 | 1 | 2 | 3;
  phase: number;
}

interface CloudFlash {
  active: boolean;
  x: number;
  y: number;
  size: number;
  life: number;
  maxLife: number;
  colorSlot: 0 | 1 | 2 | 3;
}

type RGB = [number, number, number];

// Compact 128px pre-baked sprites + half-res internal canvas (max 860px wide)
// = ~10x less GPU fill-rate while looking silkier and locked at 60 FPS!
const SPRITE_SIZE = 128;
const MAX_CANVAS_W = 860;
const MAX_CANVAS_H = 500;
const MAX_BURSTS = 14;
const MAX_WAVES = 4;
const MAX_FLASHES = 4;

function deriveAccentColor(pal: CoverPalette): RGB {
  const [r1, , b1] = pal.primary;
  const [, g2, b2] = pal.secondary;
  return [
    Math.min(255, Math.round(r1 * 0.35 + b2 * 0.65 + 42)),
    Math.min(255, Math.round(g2 * 0.45 + r1 * 0.35 + 26)),
    Math.min(255, Math.round(b1 * 0.45 + g2 * 0.5 + 52)),
  ];
}

function createSmokeSprite(
  rgb: RGB,
  seed: number,
  isPlasma: boolean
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

  const lobes = isPlasma ? 12 : 16;
  for (let i = 0; i < lobes; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.68) * half * 0.48;
    const lx = half + Math.cos(angle) * dist;
    const ly = half + Math.sin(angle) * dist;
    const lr = half * (0.24 + rand() * 0.32);

    const shade = isPlasma ? 0.92 + rand() * 0.35 : 0.68 + rand() * 0.48;
    const r = Math.min(255, Math.round(rgb[0] * shade + (isPlasma ? 28 : 0)));
    const g = Math.min(255, Math.round(rgb[1] * shade + (isPlasma ? 24 : 0)));
    const b = Math.min(255, Math.round(rgb[2] * shade + (isPlasma ? 28 : 0)));
    const peakA = isPlasma ? 0.28 + rand() * 0.16 : 0.3 + rand() * 0.18;

    const grad = octx.createRadialGradient(lx, ly, lr * 0.05, lx, ly, lr);
    grad.addColorStop(0, `rgba(${r},${g},${b},${peakA.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(${r},${g},${b},${(peakA * 0.55).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);

    octx.fillStyle = grad;
    octx.beginPath();
    octx.arc(lx, ly, lr, 0, Math.PI * 2);
    octx.fill();
  }

  // Carve inner swirl pockets for dramatic visible rotation
  octx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 6; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = (0.14 + rand() * 0.42) * half;
    const wx = half + Math.cos(angle) * dist;
    const wy = half + Math.sin(angle) * dist;
    const wr = half * (0.14 + rand() * 0.18);
    const carve = octx.createRadialGradient(wx, wy, 0, wx, wy, wr);
    carve.addColorStop(0, "rgba(0,0,0,0.45)");
    carve.addColorStop(1, "rgba(0,0,0,0)");
    octx.fillStyle = carve;
    octx.beginPath();
    octx.arc(wx, wy, wr, 0, Math.PI * 2);
    octx.fill();
  }

  octx.globalCompositeOperation = "destination-in";
  const mask = octx.createRadialGradient(half, half, half * 0.22, half, half, half);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.74, "rgba(0,0,0,0.78)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = mask;
  octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);

  return off;
}

/** Pre-baked soft radial glow sprite (replaces expensive per-frame createRadialGradient!) */
function createGlowSprite(rgb: RGB): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = SPRITE_SIZE;
  off.height = SPRITE_SIZE;
  const octx = off.getContext("2d");
  if (!octx) return off;
  const half = SPRITE_SIZE * 0.5;
  const grad = octx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, "rgba(255,255,255,0.75)");
  grad.addColorStop(0.28, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.78)`);
  grad.addColorStop(0.68, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.22)`);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = grad;
  octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return off;
}

/** Pre-baked soft vapor shock-ring sprite (replaces per-frame radial ring gradients!) */
function createVaporRingSprite(rgb: RGB): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = SPRITE_SIZE;
  off.height = SPRITE_SIZE;
  const octx = off.getContext("2d");
  if (!octx) return off;
  const half = SPRITE_SIZE * 0.5;
  const grad = octx.createRadialGradient(half, half, half * 0.52, half, half, half);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(0.45, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.72)`);
  grad.addColorStop(0.68, `rgba(255,255,255,0.38)`);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = grad;
  octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return off;
}

interface PaletteSpriteBank {
  key: string;
  sprites: [HTMLCanvasElement, HTMLCanvasElement][];
  glows: HTMLCanvasElement[];
  rings: HTMLCanvasElement[];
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
      createSmokeSprite(rgb, 1337 + idx * 7919, false),
      createSmokeSprite(rgb, 9973 + idx * 3571, true),
    ]
  );
  const glows = colors.map((rgb) => createGlowSprite(rgb));
  const rings = colors.map((rgb) => createVaporRingSprite(rgb));
  return { key, sprites, glows, rings, colors };
}

export function VisualizerCanvas({
  palette,
  isPlaying,
  audioFilter,
  stageMode,
  reactorIntensity,
  scenePreset,
  djMixProgress = 0,
  djBassSwapped = false,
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
    djMixProgress,
    djBassSwapped,
  });

  useEffect(() => {
    propsRef.current = {
      palette,
      isPlaying,
      audioFilter,
      stageMode,
      reactorIntensity,
      scenePreset,
      djMixProgress,
      djBassSwapped,
    };
  }, [
    palette,
    isPlaying,
    audioFilter,
    stageMode,
    reactorIntensity,
    scenePreset,
    djMixProgress,
    djBassSwapped,
  ]);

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
    let scaleX = 1;
    let scaleY = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, rect.width);
      const cssH = Math.max(1, rect.height);
      // Render at half-resolution (capped at 860x500) — GPU stretches smoothly to full screen at 60 FPS!
      const ratio = Math.min(0.5, MAX_CANVAS_W / cssW, MAX_CANVAS_H / cssH);
      width = Math.max(160, Math.round(cssW * ratio));
      height = Math.max(100, Math.round(cssH * ratio));
      scaleX = width / cssW;
      scaleY = height / cssH;
      canvas.width = width;
      canvas.height = height;
    };

    resize();
    window.addEventListener("resize", resize);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current.x = (e.clientX - rect.left) * scaleX;
      pointerRef.current.y = (e.clientY - rect.top) * scaleY;
      pointerRef.current.active = true;
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerleave", onPointerLeave, { passive: true });

    let bank = buildSpriteBank(propsRef.current.palette);

    // Lean 14-cloud high-contrast churning pool (zero muddiness, ultra-fast!)
    const cloudCount = 14;
    const clouds: SmokeCloud[] = Array.from({ length: cloudCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 90,
      vy: (Math.random() - 0.5) * 80 - 15,
      baseSize: 120 + Math.random() * 130,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 1.6,
      alpha: 0.42 + Math.random() * 0.34,
      colorSlot: (i % 4) as 0 | 1 | 2 | 3,
      variant: (i % 2) as 0 | 1,
      phase: Math.random() * Math.PI * 2,
      orbitAngle: (i / cloudCount) * Math.PI * 2,
      orbitRadius: 55 + Math.random() * 170,
    }));

    const bursts: BurstPuff[] = Array.from({ length: MAX_BURSTS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 80,
      growSpeed: 180,
      rotation: 0,
      vRot: 0,
      life: 0,
      maxLife: 0.7,
      colorSlot: 0,
      variant: 1,
      alpha: 0.8,
    }));

    const spawnBurstPuff = (
      x: number,
      y: number,
      vx: number,
      vy: number,
      size: number,
      growSpeed: number,
      colorSlot: 0 | 1 | 2 | 3,
      variant: 0 | 1,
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
          b.vRot = (Math.random() - 0.5) * 4.5;
          b.life = 0;
          b.maxLife = maxLife;
          b.colorSlot = colorSlot;
          b.variant = variant;
          b.alpha = alpha;
          return;
        }
      }
    };

    const waves: VaporWave[] = Array.from({ length: MAX_WAVES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 40,
      maxRadius: 360,
      speed: 350,
      alpha: 0.6,
      colorSlot: 0,
    }));

    const spawnVaporWave = (
      x: number,
      y: number,
      startR: number,
      maxR: number,
      speed: number,
      alpha: number,
      colorSlot: 0 | 1 | 2 | 3
    ) => {
      for (let i = 0; i < MAX_WAVES; i++) {
        const w = waves[i];
        if (!w.active) {
          w.active = true;
          w.x = x;
          w.y = y;
          w.radius = startR;
          w.maxRadius = maxR;
          w.speed = speed;
          w.alpha = alpha;
          w.colorSlot = colorSlot;
          return;
        }
      }
    };

    const flashes: CloudFlash[] = Array.from({ length: MAX_FLASHES }, () => ({
      active: false,
      x: 0,
      y: 0,
      size: 220,
      life: 0,
      maxLife: 0.24,
      colorSlot: 2,
    }));

    const spawnCloudFlash = (
      x: number,
      y: number,
      size: number,
      colorSlot: 0 | 1 | 2 | 3,
      maxLife = 0.22
    ) => {
      for (let i = 0; i < MAX_FLASHES; i++) {
        const f = flashes[i];
        if (!f.active) {
          f.active = true;
          f.x = x;
          f.y = y;
          f.size = size;
          f.life = 0;
          f.maxLife = maxLife;
          f.colorSlot = colorSlot;
          return;
        }
      }
    };

    const emberCount = 36;
    const embers: Ember[] = Array.from({ length: emberCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 45,
      vy: -35 - Math.random() * 65,
      size: 1.5 + Math.random() * 2.5,
      alpha: 0.45 + Math.random() * 0.5,
      colorSlot: (i % 4) as 0 | 1 | 2 | 3,
      phase: Math.random() * Math.PI * 2,
    }));

    const rgbaStr = (rgb: RGB, a: number) =>
      `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;

    const drawRotatedSprite = (
      sprite: HTMLCanvasElement,
      x: number,
      y: number,
      size: number,
      rotation: number,
      alpha: number
    ) => {
      if (alpha <= 0.015) return;
      ctx.save();
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.translate(x, y);
      ctx.rotate(rotation);
      const half = size * 0.5;
      ctx.drawImage(sprite, -half, -half, size, size);
      ctx.restore();
    };

    const drawCenteredSprite = (
      sprite: HTMLCanvasElement,
      x: number,
      y: number,
      size: number,
      alpha: number
    ) => {
      if (alpha <= 0.015) return;
      ctx.globalAlpha = Math.min(1, alpha);
      const half = size * 0.5;
      ctx.drawImage(sprite, x - half, y - half, size, size);
    };

    let spotSweep = 0;
    let colorCycle = 0;
    let prevBassSwapped = false;

    const draw = (frame: AudioReactorFrame, dt: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        stageMode: mode,
        reactorIntensity: level,
        scenePreset: preset,
        djMixProgress: mixProg,
        djBassSwapped: bassSwapped,
      } = propsRef.current;

      const isMixing = mixProg > 0.01 && mixProg < 0.99;

      const palKey = `${pal.primary.join(",")}|${pal.secondary.join(",")}|${pal.highlight.join(",")}`;
      if (!bank.key.startsWith(palKey)) {
        bank = buildSpriteBank(pal);
      }

      const isFullVj = mode === "vj";
      const levelMult = prefersReducedMotion
        ? 0.25
        : level === "chaos"
          ? 1.45
          : level === "extreme"
            ? 1.12
            : 0.7;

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
      const isBuildup = frame.phase === "buildup";
      const isDropPhase = frame.phase === "drop";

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

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, width, height);

      const cx = isFullVj || width < 520 ? width * 0.5 : width * 0.31;
      const cy = isFullVj ? height * 0.48 : height * 0.46;
      const maxDim = Math.max(width, height);

      // Dramatic volumetric surge right when DJ Bass Swap fires!
      if (bassSwapped && !prevBassSwapped && !prefersReducedMotion) {
        colorCycle = (colorCycle + 2) % 4;
        spawnVaporWave(cx, cy, 35, maxDim * 1.0, 680 * levelMult, 0.9, 2);
        spawnVaporWave(cx, cy, 60, maxDim * 0.85, 520 * levelMult, 0.78, 3);
        spawnCloudFlash(cx, cy, 380 * levelMult, 2, 0.42);
        for (let p = 0; p < 6; p++) {
          const ang = (p / 6) * Math.PI * 2;
          spawnBurstPuff(
            cx + Math.cos(ang) * 24,
            cy + Math.sin(ang) * 24,
            Math.cos(ang) * 320 * levelMult,
            Math.sin(ang) * 320 * levelMult,
            125 * levelMult,
            260 * levelMult,
            (p % 4) as 0 | 1 | 2 | 3,
            1,
            0.9,
            0.85
          );
        }
      }
      prevBassSwapped = bassSwapped;

      // =====================================================================
      // EXPLOSIVE BEAT / DROP TRIGGERS (FAST & LEAN)
      // =====================================================================
      if (frame.beatTriggered && !prefersReducedMotion) {
        colorCycle = (colorCycle + 1) % 4;
        const puffCount = isAmbient
          ? 1
          : frame.dropTriggered
            ? 5
            : 3;

        for (let p = 0; p < puffCount; p++) {
          const isFogCanon = activeScene === "stagefog";
          const ang = isFogCanon
            ? -Math.PI * (0.28 + Math.random() * 0.44)
            : (p / puffCount) * Math.PI * 2 + Math.random() * 0.55;
          const spd =
            (frame.dropTriggered ? 280 : 175) *
            levelMult *
            (0.75 + Math.random() * 0.5);
          const ox = isFogCanon
            ? width * (0.12 + Math.random() * 0.76)
            : cx + Math.cos(ang) * 18;
          const oy = isFogCanon ? height * 0.96 : cy + Math.sin(ang) * 18;
          const slot = ((colorCycle + p) % 4) as 0 | 1 | 2 | 3;

          spawnBurstPuff(
            ox,
            oy,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            (frame.dropTriggered ? 115 : 80) * levelMult,
            (frame.dropTriggered ? 230 : 155) * levelMult,
            slot,
            p % 2 === 0 ? 1 : 0,
            Math.min(0.95, (0.58 + bass * 0.42) * levelMult),
            frame.dropTriggered ? 0.78 : 0.58
          );
        }

        if (!isAmbient) {
          spawnVaporWave(
            cx,
            cy,
            40,
            maxDim * (frame.dropTriggered ? 0.95 : 0.68),
            (frame.dropTriggered ? 560 : 380) * levelMult,
            Math.min(0.85, (0.42 + bass * 0.42) * levelMult),
            (colorCycle % 4) as 0 | 1 | 2 | 3
          );
        }

        const flashCount = frame.dropTriggered
          ? 3
          : activeScene === "thundercloud" || isDropPhase
            ? 2
            : isAmbient
              ? 0
              : 1;
        for (let f = 0; f < flashCount; f++) {
          spawnCloudFlash(
            f === 0 ? cx + (Math.random() - 0.5) * 110 : Math.random() * width,
            f === 0 ? cy + (Math.random() - 0.5) * 110 : Math.random() * height * 0.85,
            (220 + bass * 210) * levelMult,
            ((colorCycle + f) % 4) as 0 | 1 | 2 | 3,
            frame.dropTriggered ? 0.3 : 0.18
          );
        }

        const push = (frame.dropTriggered ? 240 : isAmbient ? 50 : 125) * levelMult;
        for (let i = 0; i < cloudCount; i++) {
          const cl = clouds[i];
          const dx = cl.x - cx;
          const dy = cl.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const falloff = Math.max(0.25, 1 - dist / (maxDim * 0.9));
          cl.vx += (dx / dist) * push * falloff;
          cl.vy += (dy / dist) * push * falloff;
          cl.vRot += (Math.random() - 0.5) * (frame.dropTriggered ? 3.2 : 1.4);
        }
        for (let i = 0; i < emberCount; i++) {
          const em = embers[i];
          const dx = em.x - cx;
          const dy = em.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          em.vx += (dx / dist) * push * 1.7 + (Math.random() - 0.5) * 80;
          em.vy += (dy / dist) * push * 1.7 - 65;
        }
      }

      // =====================================================================
      // 1. PULSING CORE GLOW OR SWEEPING STAGE SPOTLIGHTS (PRE-BAKED / FAST)
      // =====================================================================
      ctx.globalCompositeOperation = "lighter";
      if (activeScene === "stagefog" || activeScene === "aurora") {
        spotSweep += dt * (isAmbient ? 0.6 : 1.9 + energy * 3.8 + beat * 2.5);
        const shaftCount = activeScene === "stagefog" ? 5 : 4;
        for (let i = 0; i < shaftCount; i++) {
          const anchorX = width * ((i + 0.5) / shaftCount);
          const sway = Math.sin(spotSweep + i * 1.45) * width * 0.34;
          const topX = anchorX + sway * 0.25;
          const botX = anchorX + sway;
          const spreadTop = 18 + mid * 24;
          const spreadBot = 95 + bass * 120 + beat * 70;
          const shaftAlpha =
            (activeScene === "aurora" ? 0.17 : 0.14) +
            bass * 0.2 +
            beat * 0.16 +
            drop * 0.14;

          ctx.globalAlpha = Math.min(0.65, shaftAlpha);
          ctx.fillStyle = rgbaStr(bank.colors[(i + colorCycle) % 4], 1);
          ctx.beginPath();
          ctx.moveTo(topX - spreadTop, -10);
          ctx.lineTo(topX + spreadTop, -10);
          ctx.lineTo(botX + spreadBot, height + 10);
          ctx.lineTo(botX - spreadBot, height + 10);
          ctx.closePath();
          ctx.fill();
        }
      } else {
        const coreSize = maxDim * (0.68 + sub * 0.36 + beat * 0.28 + drop * 0.28);
        const coreAlpha = Math.min(
          0.75,
          (isAmbient ? 0.22 : 0.32 + bass * 0.34 + beat * 0.25) *
            Math.min(1.2, levelMult)
        );
        drawCenteredSprite(bank.glows[colorCycle % 4], cx, cy, coreSize, coreAlpha);
      }

      // =====================================================================
      // 2. FAST-CHURNING VOLUMETRIC SMOKE CLOUDS (14 HIGH-CONTRAST PLUMES)
      // =====================================================================
      const ptr = pointerRef.current;
      const drag = Math.pow(0.92, dt * 60);
      const turbStrength = prefersReducedMotion
        ? 20
        : (isAmbient ? 85 : 220 + energy * 380 + beat * 260) *
          levelMult *
          (isMixing ? 1.45 : 1);
      const speedFactor = prefersReducedMotion
        ? 0.25
        : playing || frame.isLive
          ? (isAmbient ? 0.9 : 1.8 + energy * 3.4 + treble * 1.8) *
            (isMixing ? 1.4 : 1)
          : 0.4;

      for (let i = 0; i < cloudCount; i++) {
        const cl = clouds[i];
        cl.vx *= drag;
        cl.vy *= drag;
        cl.vRot *= Math.pow(0.96, dt * 60);

        if (activeScene === "ink") {
          const spinSpd =
            (isAmbient ? 0.55 : 1.45 + energy * 2.9 + beat * 2.5 + drop * 2.2) *
            (i % 2 === 0 ? 1 : -0.78);
          cl.orbitAngle += dt * spinSpd;
          const targetR =
            cl.orbitRadius *
            (isBuildup ? 0.72 : 0.92 + bass * 0.42 + beat * 0.3);
          const tx = cx + Math.cos(cl.orbitAngle) * targetR;
          const ty = cy + Math.sin(cl.orbitAngle) * targetR * 0.78;
          cl.x += (tx - cl.x) * Math.min(1, dt * 5.5) + cl.vx * dt;
          cl.y += (ty - cl.y) * Math.min(1, dt * 5.5) + cl.vy * dt;
        } else if (activeScene === "stagefog") {
          cl.x += (65 + (i % 4) * 32) * speedFactor * dt + cl.vx * dt;
          const surgeY =
            height * (0.62 + (i % 5) * 0.085) -
            (bass * 110 + beat * 70) * levelMult;
          cl.y += (surgeY - cl.y) * Math.min(1, dt * 4.5) + cl.vy * dt;
        } else if (activeScene === "aurora") {
          cl.x += (50 + Math.cos(time * 2.1 + cl.phase) * 55) * speedFactor * dt + cl.vx * dt;
          const waveY =
            height * (0.24 + (i % 4) * 0.16) +
            Math.sin(time * 3.2 + cl.x * 0.01 + cl.phase) *
              (42 + bass * 78 * levelMult);
          cl.y += (waveY - cl.y) * Math.min(1, dt * 4.2) + cl.vy * dt;
        } else {
          const flowX = Math.cos(cl.y * 0.009 + time * 2.2 + cl.phase);
          const flowY = Math.sin(cl.x * 0.009 - time * 1.9 + cl.phase);
          cl.vx += flowX * turbStrength * dt;
          cl.vy += (flowY * turbStrength - 26) * dt;
          cl.x += cl.vx * dt;
          cl.y += cl.vy * dt;
        }

        if (ptr.active) {
          const dx = cl.x - ptr.x;
          const dy = cl.y - ptr.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 1 && dist < 130) {
            const f = (1 - dist / 130) * 190 * dt;
            cl.x += (dx / dist) * f;
            cl.y += (dy / dist) * f;
          }
        }

        const pad = cl.baseSize * 0.55;
        if (cl.x < -pad) cl.x = width + pad;
        if (cl.x > width + pad) cl.x = -pad;
        if (cl.y < -pad) cl.y = height + pad;
        if (cl.y > height + pad) cl.y = -pad;

        cl.rotation +=
          (cl.vRot + (i % 2 === 0 ? 0.65 : -0.65) * (0.65 + energy * 2.3)) * dt;

        const bandVal = frame.bars[(i * 2) % 26] ?? bass;
        const dynSize =
          cl.baseSize *
          (0.86 +
            bass * 0.45 * levelMult +
            beat * 0.36 * levelMult +
            bandVal * 0.28);

        const dynAlpha = Math.min(
          0.95,
          cl.alpha *
            (0.55 + bass * 0.6 + beat * 0.5 + drop * 0.35) *
            (isFullVj ? 1.15 : 0.96)
        );

        const sprite = bank.sprites[cl.colorSlot][cl.variant];
        drawRotatedSprite(sprite, cl.x, cl.y, dynSize, cl.rotation, dynAlpha);
      }

      // =====================================================================
      // 3. PRE-BAKED VOLUMETRIC VAPOR SHOCK-WAVES (ZERO GRADIENT ALLOC!)
      // =====================================================================
      for (let i = 0; i < MAX_WAVES; i++) {
        const w = waves[i];
        if (!w.active) continue;
        w.radius += w.speed * dt;
        const progress = w.radius / w.maxRadius;
        const a = w.alpha * Math.pow(1 - progress, 1.5);
        if (progress >= 1 || a <= 0.015) {
          w.active = false;
          continue;
        }
        drawCenteredSprite(bank.rings[w.colorSlot], w.x, w.y, w.radius * 2, a);
      }

      // =====================================================================
      // 4. HIGH-VELOCITY BASS-BLASTED SMOKE JET PUFFS
      // =====================================================================
      for (let i = 0; i < MAX_BURSTS; i++) {
        const b = bursts[i];
        if (!b.active) continue;
        b.life += dt;
        if (b.life >= b.maxLife) {
          b.active = false;
          continue;
        }
        const t = b.life / b.maxLife;
        b.vx *= Math.pow(0.93, dt * 60);
        b.vy *= Math.pow(0.93, dt * 60);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.size += b.growSpeed * (1 - t * 0.45) * dt;
        b.rotation += b.vRot * dt;

        const fade = t < 0.1 ? t / 0.1 : Math.pow(1 - (t - 0.1) / 0.9, 1.35);
        const sprite = bank.sprites[b.colorSlot][b.variant];
        drawRotatedSprite(sprite, b.x, b.y, b.size, b.rotation, b.alpha * fade);
      }

      // =====================================================================
      // 5. PRE-BAKED INTERNAL CLOUD LIGHTNING FLASHES (ZERO GRADIENT ALLOC!)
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
        const a = Math.pow(1 - t, 1.5) * 0.9;
        drawCenteredSprite(
          bank.glows[fl.colorSlot],
          fl.x,
          fl.y,
          fl.size * (0.85 + t * 0.5),
          a
        );
      }

      // =====================================================================
      // 6. FAST GLOWING EMBERS / SPARKS
      // =====================================================================
      const emberDrag = Math.pow(0.92, dt * 60);
      for (let i = 0; i < emberCount; i++) {
        const em = embers[i];
        em.vx *= emberDrag;
        em.vy = em.vy * emberDrag - (40 + bass * 85 + treble * 50) * (1 - emberDrag);
        em.x +=
          em.vx * dt +
          Math.sin(time * 3.8 + em.phase) * (32 + treble * 72) * dt;
        em.y += em.vy * dt;

        if (em.x < -12 || em.x > width + 12 || em.y < -12 || em.y > height + 18) {
          em.x = Math.random() * width;
          em.y = height + 6;
          em.vx = (Math.random() - 0.5) * 55;
          em.vy = -45 - Math.random() * 85;
          continue;
        }

        const r = em.size * (0.85 + bass * 0.9 + snare * 1.0);
        const a = Math.min(1, em.alpha * (0.55 + energy * 0.65 + beat * 0.4));
        ctx.globalAlpha = a;
        ctx.fillStyle = rgbaStr(bank.colors[em.colorSlot], 1);
        ctx.beginPath();
        ctx.arc(em.x, em.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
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
