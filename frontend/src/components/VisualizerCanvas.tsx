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
  layer: 0 | 1 | 2;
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
  thickness: number;
  alpha: number;
  colorSlot: 0 | 1 | 2 | 3;
}

interface Ember {
  x: number;
  y: number;
  px: number;
  py: number;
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
  radius: number;
  life: number;
  maxLife: number;
  colorSlot: 0 | 1 | 2 | 3;
}

type RGB = [number, number, number];

const SPRITE_SIZE = 224;
const MAX_BURSTS = 36;
const MAX_WAVES = 10;
const MAX_FLASHES = 10;

function deriveAccentColor(pal: CoverPalette): RGB {
  const [r1, , b1] = pal.primary;
  const [, g2, b2] = pal.secondary;
  return [
    Math.min(255, Math.round(r1 * 0.35 + b2 * 0.65 + 42)),
    Math.min(255, Math.round(g2 * 0.45 + r1 * 0.35 + 26)),
    Math.min(255, Math.round(b1 * 0.45 + g2 * 0.5 + 52)),
  ];
}

/**
 * Pre-bakes high-contrast, billowy, textured smoke & glowing plasma-vapor sprites
 * onto offscreen canvases (runs ONLY when track palette changes, <4ms).
 */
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

  // Multi-lobe turbulent cloud body with punchy contrast so movement is super crisp & visible
  const lobes = isPlasma ? 16 : 20;
  for (let i = 0; i < lobes; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = Math.pow(rand(), 0.68) * half * 0.48;
    const lx = half + Math.cos(angle) * dist;
    const ly = half + Math.sin(angle) * dist;
    const lr = half * (0.22 + rand() * 0.34);

    const shade = isPlasma ? 0.9 + rand() * 0.35 : 0.65 + rand() * 0.5;
    const r = Math.min(255, Math.round(rgb[0] * shade + (isPlasma ? 28 : 0)));
    const g = Math.min(255, Math.round(rgb[1] * shade + (isPlasma ? 24 : 0)));
    const b = Math.min(255, Math.round(rgb[2] * shade + (isPlasma ? 28 : 0)));
    const peakA = isPlasma ? 0.24 + rand() * 0.16 : 0.26 + rand() * 0.18;

    const grad = octx.createRadialGradient(lx, ly, lr * 0.04, lx, ly, lr);
    grad.addColorStop(0, `rgba(${r},${g},${b},${peakA.toFixed(3)})`);
    grad.addColorStop(0.42, `rgba(${r},${g},${b},${(peakA * 0.58).toFixed(3)})`);
    grad.addColorStop(0.78, `rgba(${r},${g},${b},${(peakA * 0.16).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);

    octx.fillStyle = grad;
    octx.beginPath();
    octx.arc(lx, ly, lr, 0, Math.PI * 2);
    octx.fill();
  }

  // Carve turbulent swirls inside the cloud so rotation & churning are immediately dramatic
  octx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 8; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = (0.14 + rand() * 0.44) * half;
    const wx = half + Math.cos(angle) * dist;
    const wy = half + Math.sin(angle) * dist;
    const wr = half * (0.12 + rand() * 0.18);
    const carve = octx.createRadialGradient(wx, wy, 0, wx, wy, wr);
    carve.addColorStop(0, "rgba(0,0,0,0.42)");
    carve.addColorStop(1, "rgba(0,0,0,0)");
    octx.fillStyle = carve;
    octx.beginPath();
    octx.arc(wx, wy, wr, 0, Math.PI * 2);
    octx.fill();
  }

  // Soft circular edge mask (zero square seams)
  octx.globalCompositeOperation = "destination-in";
  const mask = octx.createRadialGradient(half, half, half * 0.22, half, half, half);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.74, "rgba(0,0,0,0.78)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = mask;
  octx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);

  return off;
}

interface PaletteSpriteBank {
  key: string;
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
      createSmokeSprite(rgb, 1337 + idx * 7919, false),
      createSmokeSprite(rgb, 9973 + idx * 3571, true),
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

    let bank = buildSpriteBank(propsRef.current.palette);

    // Pre-allocated churning smoke cloud pool
    const cloudCount = width < 768 ? 20 : 30;
    const clouds: SmokeCloud[] = Array.from({ length: cloudCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 160,
      vy: (Math.random() - 0.5) * 140 - 30,
      baseSize: 200 + Math.random() * 260,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 1.4,
      alpha: 0.36 + Math.random() * 0.34,
      colorSlot: (i % 4) as 0 | 1 | 2 | 3,
      variant: (i % 2) as 0 | 1,
      phase: Math.random() * Math.PI * 2,
      layer: (i % 3) as 0 | 1 | 2,
      orbitAngle: Math.random() * Math.PI * 2,
      orbitRadius: 90 + Math.random() * 340,
    }));

    // Pre-allocated fast bass-blasted smoke jet puffs
    const bursts: BurstPuff[] = Array.from({ length: MAX_BURSTS }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 140,
      growSpeed: 320,
      rotation: 0,
      vRot: 0,
      life: 0,
      maxLife: 0.9,
      colorSlot: 0,
      variant: 1,
      alpha: 0.75,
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
          b.vRot = (Math.random() - 0.5) * 4.2;
          b.life = 0;
          b.maxLife = maxLife;
          b.colorSlot = colorSlot;
          b.variant = variant;
          b.alpha = alpha;
          return;
        }
      }
    };

    // Pre-allocated thick volumetric vapor shock-waves (soft glowing smoke rings, not thin lines!)
    const waves: VaporWave[] = Array.from({ length: MAX_WAVES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 60,
      maxRadius: 600,
      speed: 500,
      thickness: 48,
      alpha: 0.5,
      colorSlot: 0,
    }));

    const spawnVaporWave = (
      x: number,
      y: number,
      startR: number,
      maxR: number,
      speed: number,
      thickness: number,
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
          w.thickness = thickness;
          w.alpha = alpha;
          w.colorSlot = colorSlot;
          return;
        }
      }
    };

    // Pre-allocated internal thundercloud / nebula glow flashes
    const flashes: CloudFlash[] = Array.from({ length: MAX_FLASHES }, () => ({
      active: false,
      x: 0,
      y: 0,
      radius: 280,
      life: 0,
      maxLife: 0.28,
      colorSlot: 2,
    }));

    const spawnCloudFlash = (
      x: number,
      y: number,
      radius: number,
      colorSlot: 0 | 1 | 2 | 3,
      maxLife = 0.26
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

    // Pre-allocated high-speed glowing embers / sparks with motion trails
    const emberCount = width < 768 ? 48 : 88;
    const embers: Ember[] = Array.from({ length: emberCount }, (_, i) => {
      const x = Math.random() * width;
      const y = Math.random() * height;
      return {
        x,
        y,
        px: x,
        py: y,
        vx: (Math.random() - 0.5) * 90,
        vy: -55 - Math.random() * 110,
        size: 2.0 + Math.random() * 4.4,
        alpha: 0.35 + Math.random() * 0.6,
        colorSlot: (i % 4) as 0 | 1 | 2 | 3,
        phase: Math.random() * Math.PI * 2,
      };
    });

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
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.translate(x, y);
      ctx.rotate(rotation);
      const half = size * 0.5;
      ctx.drawImage(sprite, -half, -half, size, size);
      ctx.restore();
    };

    let spotSweep = 0;
    let colorCycle = 0;

    const draw = (frame: AudioReactorFrame, dt: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        stageMode: mode,
        reactorIntensity: level,
        scenePreset: preset,
      } = propsRef.current;

      const palKey = `${pal.primary.join(",")}|${pal.secondary.join(",")}|${pal.highlight.join(",")}`;
      if (!bank.key.startsWith(palKey)) {
        bank = buildSpriteBank(pal);
      }

      const isFullVj = mode === "vj";
      const levelMult = prefersReducedMotion
        ? 0.25
        : level === "chaos"
          ? 1.48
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

      ctx.clearRect(0, 0, width, height);

      const cx = isFullVj || width < 1024 ? width * 0.5 : width * 0.31;
      const cy = isFullVj ? height * 0.48 : height * 0.46;
      const maxDim = Math.max(width, height);

      // =====================================================================
      // EXPLOSIVE BEAT / DROP SMOKE JETS, VAPOR SHOCK-WAVES & CLOUD LIGHTNING
      // =====================================================================
      if (frame.beatTriggered && !prefersReducedMotion) {
        colorCycle = (colorCycle + 1) % 4;
        const puffCount = isAmbient
          ? 1
          : frame.dropTriggered
            ? level === "chaos"
              ? 10
              : 7
            : level === "chaos"
              ? 5
              : 4;

        for (let p = 0; p < puffCount; p++) {
          const isFogCanon = activeScene === "stagefog";
          const ang = isFogCanon
            ? -Math.PI * (0.28 + Math.random() * 0.44)
            : (p / puffCount) * Math.PI * 2 + Math.random() * 0.55;
          const spd =
            (frame.dropTriggered ? 540 : 320) *
            levelMult *
            (0.75 + Math.random() * 0.55);
          const ox = isFogCanon
            ? width * (0.1 + Math.random() * 0.8)
            : cx + Math.cos(ang) * 35;
          const oy = isFogCanon
            ? height * 0.96
            : cy + Math.sin(ang) * 35;
          const slot = ((colorCycle + p) % 4) as 0 | 1 | 2 | 3;

          spawnBurstPuff(
            ox,
            oy,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            (frame.dropTriggered ? 210 : 145) * levelMult,
            (frame.dropTriggered ? 440 : 300) * levelMult,
            slot,
            p % 2 === 0 ? 1 : 0,
            Math.min(0.95, (0.55 + bass * 0.45) * levelMult),
            frame.dropTriggered ? 0.95 : 0.72
          );
        }

        // Thick volumetric vapor shock-wave blasting out from center!
        if (!isAmbient) {
          spawnVaporWave(
            cx,
            cy,
            75,
            maxDim * (frame.dropTriggered ? 0.88 : 0.62),
            (frame.dropTriggered ? 920 : 620) * levelMult,
            frame.dropTriggered ? 78 : 48,
            Math.min(0.8, (0.36 + bass * 0.42) * levelMult),
            (colorCycle % 4) as 0 | 1 | 2 | 3
          );
          if (frame.dropTriggered) {
            spawnVaporWave(
              cx,
              cy,
              40,
              maxDim * 0.95,
              1180 * levelMult,
              96,
              0.75,
              ((colorCycle + 2) % 4) as 0 | 1 | 2 | 3
            );
          }
        }

        // Internal cloud-lighting thunder flashes
        const flashCount = frame.dropTriggered
          ? 4
          : activeScene === "thundercloud" || isDropPhase
            ? 2
            : isAmbient
              ? 0
              : 1;
        for (let f = 0; f < flashCount; f++) {
          const fx =
            f === 0
              ? cx + (Math.random() - 0.5) * 220
              : Math.random() * width;
          const fy =
            f === 0
              ? cy + (Math.random() - 0.5) * 220
              : Math.random() * height * 0.85;
          spawnCloudFlash(
            fx,
            fy,
            (260 + bass * 260) * levelMult,
            ((colorCycle + f) % 4) as 0 | 1 | 2 | 3,
            frame.dropTriggered ? 0.34 : 0.2
          );
        }

        // Violent physical blast wave pushing all clouds & embers outward!
        const push = (frame.dropTriggered ? 420 : isAmbient ? 80 : 210) * levelMult;
        for (let i = 0; i < cloudCount; i++) {
          const cl = clouds[i];
          const dx = cl.x - cx;
          const dy = cl.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const falloff = Math.max(0.25, 1 - dist / (maxDim * 0.9));
          cl.vx += (dx / dist) * push * falloff;
          cl.vy += (dy / dist) * push * falloff;
          cl.vRot += (Math.random() - 0.5) * (frame.dropTriggered ? 3.5 : 1.4);
        }
        for (let i = 0; i < emberCount; i++) {
          const em = embers[i];
          const dx = em.x - cx;
          const dy = em.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          em.vx += (dx / dist) * push * 1.9 + (Math.random() - 0.5) * 140;
          em.vy += (dy / dist) * push * 1.9 - 110;
        }
      }

      // Snare hit sparks extra internal flash & ember whip!
      if (snare > 0.55 && !isAmbient && !prefersReducedMotion) {
        spawnCloudFlash(
          Math.random() * width,
          Math.random() * height * 0.75,
          200 * levelMult,
          2,
          0.14
        );
      }

      // =====================================================================
      // 1. VOLUMETRIC STAGE SPOTLIGHTS / PULSING NEBULA CORE WASH
      // =====================================================================
      if (activeScene === "stagefog" || activeScene === "aurora") {
        spotSweep += dt * (isAmbient ? 0.6 : 1.8 + energy * 3.8 + beat * 2.5);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const shaftCount = activeScene === "stagefog" ? 6 : 4;
        for (let i = 0; i < shaftCount; i++) {
          const anchorX = width * ((i + 0.5) / shaftCount);
          const sway = Math.sin(spotSweep + i * 1.45) * width * 0.34;
          const topX = anchorX + sway * 0.25;
          const botX = anchorX + sway;
          const spreadTop = 32 + mid * 45;
          const spreadBot = 175 + bass * 220 + beat * 130;
          const shaftAlpha =
            (activeScene === "aurora" ? 0.16 : 0.13) +
            bass * 0.2 +
            beat * 0.16 +
            drop * 0.14;

          const grad = ctx.createLinearGradient(topX, 0, botX, height);
          const col = bank.colors[(i + colorCycle) % 4];
          grad.addColorStop(0, rgbaStr(col, shaftAlpha));
          grad.addColorStop(0.55, rgbaStr(bank.colors[(i + 2) % 4], shaftAlpha * 0.52));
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
        const coreR = maxDim * (0.36 + sub * 0.24 + beat * 0.18 + drop * 0.18);
        const coreAlpha = Math.min(
          0.72,
          (isAmbient ? 0.2 : 0.3 + bass * 0.34 + beat * 0.24) *
            Math.min(1.2, levelMult)
        );
        const grad = ctx.createRadialGradient(cx, cy, coreR * 0.04, cx, cy, coreR);
        grad.addColorStop(0, rgbaStr(bank.colors[2], coreAlpha * 0.8));
        grad.addColorStop(0.38, rgbaStr(bank.colors[colorCycle % 4], coreAlpha * 0.55));
        grad.addColorStop(0.74, rgbaStr(bank.colors[(colorCycle + 1) % 4], coreAlpha * 0.28));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      // =====================================================================
      // 2. FAST-CHURNING VOLUMETRIC SMOKE CLOUDS (CURL TURBULENCE + BASS SURGE)
      // =====================================================================
      const ptr = pointerRef.current;
      const drag = Math.pow(0.92, dt * 60);
      const turbStrength = prefersReducedMotion
        ? 30
        : (isAmbient ? 140 : 380 + energy * 620 + beat * 450) * levelMult;
      const speedFactor = prefersReducedMotion
        ? 0.25
        : playing || frame.isLive
          ? isAmbient
            ? 0.9
            : 1.8 + energy * 3.4 + treble * 1.8
          : 0.4;

      for (let layer = 0; layer < 3; layer++) {
        ctx.globalCompositeOperation = layer === 0 ? "source-over" : "lighter";

        for (let i = 0; i < cloudCount; i++) {
          const cl = clouds[i];
          if (cl.layer !== layer) continue;

          cl.vx *= drag;
          cl.vy *= drag;
          cl.vRot *= Math.pow(0.96, dt * 60);

          if (activeScene === "ink") {
            // High-speed swirling plasma/ink cyclone around cover!
            const spinSpd =
              (isAmbient ? 0.5 : 1.35 + energy * 2.8 + beat * 2.4 + drop * 2.2) *
              (i % 2 === 0 ? 1 : -0.75);
            cl.orbitAngle += dt * spinSpd;
            const targetR =
              cl.orbitRadius *
              (isBuildup ? 0.72 : 0.92 + bass * 0.42 + beat * 0.28);
            const tx = cx + Math.cos(cl.orbitAngle) * targetR;
            const ty = cy + Math.sin(cl.orbitAngle) * targetR * 0.78;
            cl.x += (tx - cl.x) * Math.min(1, dt * 5.5) + cl.vx * dt;
            cl.y += (ty - cl.y) * Math.min(1, dt * 5.5) + cl.vy * dt;
          } else if (activeScene === "stagefog") {
            // Fast-rolling stage dry-ice fog surging upward on every beat!
            cl.x += (115 + (i % 4) * 55) * speedFactor * dt + cl.vx * dt;
            const surgeY =
              height * (0.64 + (i % 5) * 0.08) -
              (bass * 185 + beat * 115) * levelMult;
            cl.y += (surgeY - cl.y) * Math.min(1, dt * 4.5) + cl.vy * dt;
          } else if (activeScene === "aurora") {
            // Fast-rippling volumetric mist waves surging across the sky
            cl.x += (85 + Math.cos(time * 2.1 + cl.phase) * 95) * speedFactor * dt + cl.vx * dt;
            const waveY =
              height * (0.24 + (i % 4) * 0.16) +
              Math.sin(time * 3.2 + cl.x * 0.005 + cl.phase) *
                (70 + bass * 130 * levelMult);
            cl.y += (waveY - cl.y) * Math.min(1, dt * 4.2) + cl.vy * dt;
          } else {
            // Nebula & Thundercloud: lively curl-like turbulent storm flow!
            const flowX = Math.cos(cl.y * 0.0045 + time * 2.1 + cl.phase);
            const flowY = Math.sin(cl.x * 0.0045 - time * 1.9 + cl.phase);
            cl.vx += flowX * turbStrength * dt;
            cl.vy += (flowY * turbStrength - 45) * dt;
            cl.x += cl.vx * dt;
            cl.y += cl.vy * dt;
          }

          if (ptr.active) {
            const dx = cl.x - ptr.x;
            const dy = cl.y - ptr.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 240) {
              const f = (1 - dist / 240) * 320 * dt;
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
            (cl.vRot + (i % 2 === 0 ? 0.55 : -0.55) * (0.6 + energy * 2.2)) * dt;

          const bandVal = frame.bars[(i * 3) % 26] ?? bass;
          const dynSize =
            cl.baseSize *
            (0.84 +
              bass * 0.44 * levelMult +
              beat * 0.36 * levelMult +
              bandVal * 0.28);

          const dynAlpha = Math.min(
            0.92,
            cl.alpha *
              (layer === 0
                ? 0.72 + sub * 0.48
                : 0.5 + bass * 0.6 + beat * 0.5 + drop * 0.35) *
              (isFullVj ? 1.15 : 0.96)
          );

          const sprite = bank.sprites[cl.colorSlot][cl.variant];
          drawSprite(sprite, cl.x, cl.y, dynSize, cl.rotation, dynAlpha);
        }
      }

      // =====================================================================
      // 3. THICK VOLUMETRIC VAPOR SHOCK-WAVES (SOFT GLOWING SMOKE RINGS)
      // =====================================================================
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < MAX_WAVES; i++) {
        const w = waves[i];
        if (!w.active) continue;
        w.radius += w.speed * dt;
        const progress = w.radius / w.maxRadius;
        const a = w.alpha * Math.pow(1 - progress, 1.6);
        if (progress >= 1 || a <= 0.01) {
          w.active = false;
          continue;
        }
        const innerR = Math.max(1, w.radius - w.thickness * 0.65);
        const outerR = w.radius + w.thickness * 0.65;
        const col = bank.colors[w.colorSlot];
        const grad = ctx.createRadialGradient(w.x, w.y, innerR, w.x, w.y, outerR);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(0.5, rgbaStr(col, a));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(w.x, w.y, outerR, 0, Math.PI * 2);
        ctx.fill();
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
        drawSprite(sprite, b.x, b.y, b.size, b.rotation, b.alpha * fade);
      }

      // =====================================================================
      // 5. INTERNAL CLOUD LIGHTNING / PLASMA GLOW FLASHES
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
        const a = Math.pow(1 - t, 1.5) * 0.85;
        const col = bank.colors[fl.colorSlot];
        const r = fl.radius * (0.85 + t * 0.55);
        const grad = ctx.createRadialGradient(fl.x, fl.y, r * 0.04, fl.x, fl.y, r);
        grad.addColorStop(0, `rgba(255,255,255,${(a * 0.65).toFixed(3)})`);
        grad.addColorStop(0.32, rgbaStr(col, a * 0.82));
        grad.addColorStop(0.7, rgbaStr(bank.colors[0], a * 0.34));
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // =====================================================================
      // 6. RAGING GLOWING EMBERS / BOKEH SPARKS WITH VELOCITY STREAKS
      // =====================================================================
      const emberDrag = Math.pow(0.92, dt * 60);
      for (let i = 0; i < emberCount; i++) {
        const em = embers[i];
        em.px = em.x;
        em.py = em.y;
        em.vx *= emberDrag;
        em.vy = em.vy * emberDrag - (65 + bass * 130 + treble * 80) * (1 - emberDrag);
        em.x +=
          em.vx * dt +
          Math.sin(time * 3.8 + em.phase) * (55 + treble * 120) * dt;
        em.y += em.vy * dt;

        if (em.x < -20 || em.x > width + 20 || em.y < -20 || em.y > height + 30) {
          em.x = Math.random() * width;
          em.y = height + 10;
          em.px = em.x;
          em.py = em.y;
          em.vx = (Math.random() - 0.5) * 90;
          em.vy = -70 - Math.random() * 140;
          continue;
        }

        const r = em.size * (0.85 + bass * 0.95 + snare * 1.1);
        const a = Math.min(1, em.alpha * (0.5 + energy * 0.7 + beat * 0.45));
        const col = bank.colors[em.colorSlot];

        // Soft glowing bokeh halo
        ctx.fillStyle = rgbaStr(col, a * 0.34);
        ctx.beginPath();
        ctx.arc(em.x, em.y, r * 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Bright hot core
        ctx.fillStyle = `rgba(255,255,255,${(a * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(em.x, em.y, r * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }

      // =====================================================================
      // 7. DROP ATMOSPHERE SURGE (EDGES)
      // =====================================================================
      if (frame.flash > 0.02 && !isAmbient && !prefersReducedMotion) {
        const flashAlpha = Math.min(
          level === "chaos" ? 0.38 : 0.26,
          frame.flash * (level === "chaos" ? 0.45 : 0.3)
        );
        const grad = ctx.createRadialGradient(
          cx,
          cy,
          maxDim * 0.12,
          cx,
          cy,
          maxDim * 0.78
        );
        grad.addColorStop(0, rgbaStr(bank.colors[2], flashAlpha * 0.25));
        grad.addColorStop(0.52, rgbaStr(bank.colors[0], flashAlpha * 0.5));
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
