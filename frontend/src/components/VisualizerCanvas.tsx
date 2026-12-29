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
  | "supernova"
  | "warp"
  | "cybergrid"
  | "vortex"
  | "mirror";

export const VISUAL_SCENE_LIST: { id: VisualScenePreset; label: string }[] = [
  { id: "auto", label: "Oto (Şarkıya Göre)" },
  { id: "supernova", label: "Süpernova Lazer" },
  { id: "warp", label: "Hiper-Uzay Tüneli" },
  { id: "cybergrid", label: "Synthwave Dağ & Izgara" },
  { id: "vortex", label: "Plazma Girdap" },
  { id: "mirror", label: "Sismik Dalga & Prizma" },
];

const CONCRETE_SCENES: Exclude<VisualScenePreset, "auto">[] = [
  "supernova",
  "warp",
  "cybergrid",
  "vortex",
  "mirror",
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

interface Particle {
  x: number;
  y: number;
  z: number; // used for 3D warp starfield
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  hueSlot: 0 | 1 | 2;
  phase: number;
  orbitRadius: number;
  orbitAngle: number;
}

interface Shockwave {
  active: boolean;
  radius: number;
  maxRadius: number;
  speed: number;
  alpha: number;
  lineWidth: number;
  hueSlot: 0 | 1 | 2;
  sides: number; // 0 = circle, 6 = hexagon, 4 = diamond
  rotation: number;
}

interface LightningBolt {
  active: boolean;
  life: number;
  maxLife: number;
  hueSlot: 0 | 1 | 2;
  pointsX: Float32Array;
  pointsY: Float32Array;
  count: number;
}

const MAX_SHOCKWAVES = 18;
const MAX_BOLTS = 8;
const BOLT_SEGMENTS = 10;
const RADIAL_BARS = 48;
const TUNNEL_RINGS = 12;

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
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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

    // Pre-allocated particle / 3D star pool (zero GC during render)
    const particleCount = width < 768 ? 56 : 96;
    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => ({
      x: (Math.random() - 0.5) * 2,
      y: (Math.random() - 0.5) * 2,
      z: 0.1 + Math.random() * 0.9,
      vx: (Math.random() - 0.5) * 0.9,
      vy: (Math.random() - 0.5) * 0.9 - 0.15,
      size: 1.5 + Math.random() * 2.8,
      alpha: 0.3 + Math.random() * 0.6,
      hueSlot: (i % 3) as 0 | 1 | 2,
      phase: Math.random() * Math.PI * 2,
      orbitRadius: 95 + Math.random() * 310,
      orbitAngle: Math.random() * Math.PI * 2,
    }));

    // Screen-space positions for 2D drift particles
    const px2d = new Float32Array(particleCount);
    const py2d = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i++) {
      px2d[i] = Math.random() * width;
      py2d[i] = Math.random() * height;
    }

    // Pre-allocated shockwave pool
    const shockwaves: Shockwave[] = Array.from({ length: MAX_SHOCKWAVES }, () => ({
      active: false,
      radius: 0,
      maxRadius: 1,
      speed: 1,
      alpha: 0,
      lineWidth: 2,
      hueSlot: 0,
      sides: 0,
      rotation: 0,
    }));

    const spawnShockwave = (
      startRadius: number,
      maxRadius: number,
      speed: number,
      alpha: number,
      lineWidth: number,
      hueSlot: 0 | 1 | 2,
      sides = 0,
      rotation = 0
    ) => {
      for (let i = 0; i < MAX_SHOCKWAVES; i++) {
        const sw = shockwaves[i];
        if (!sw.active) {
          sw.active = true;
          sw.radius = startRadius;
          sw.maxRadius = maxRadius;
          sw.speed = speed;
          sw.alpha = alpha;
          sw.lineWidth = lineWidth;
          sw.hueSlot = hueSlot;
          sw.sides = sides;
          sw.rotation = rotation;
          return;
        }
      }
    };

    // Pre-allocated lightning bolt pool
    const bolts: LightningBolt[] = Array.from({ length: MAX_BOLTS }, () => ({
      active: false,
      life: 0,
      maxLife: 0.2,
      hueSlot: 2,
      pointsX: new Float32Array(BOLT_SEGMENTS + 1),
      pointsY: new Float32Array(BOLT_SEGMENTS + 1),
      count: BOLT_SEGMENTS + 1,
    }));

    const spawnBolt = (
      cx: number,
      cy: number,
      baseRadius: number,
      reach: number,
      hueSlot: 0 | 1 | 2
    ) => {
      for (let i = 0; i < MAX_BOLTS; i++) {
        const b = bolts[i];
        if (!b.active) {
          const angle = Math.random() * Math.PI * 2;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          const perpX = -sinA;
          const perpY = cosA;

          b.active = true;
          b.life = 0;
          b.maxLife = 0.14 + Math.random() * 0.12;
          b.hueSlot = hueSlot;
          for (let s = 0; s <= BOLT_SEGMENTS; s++) {
            const t = s / BOLT_SEGMENTS;
            const dist = baseRadius + t * reach;
            const jitter =
              s === 0 || s === BOLT_SEGMENTS
                ? 0
                : (Math.random() - 0.5) * (34 + t * 48);
            b.pointsX[s] = cx + cosA * dist + perpX * jitter;
            b.pointsY[s] = cy + sinA * dist + perpY * jitter;
          }
          return;
        }
      }
    };

    const getColor = (slot: 0 | 1 | 2, pal: CoverPalette, alpha: number) => {
      const rgb =
        slot === 0 ? pal.primary : slot === 1 ? pal.secondary : pal.highlight;
      return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})`;
    };

    const strokePolygon = (
      cx: number,
      cy: number,
      r: number,
      sides: number,
      rot: number
    ) => {
      ctx.beginPath();
      for (let s = 0; s <= sides; s++) {
        const a = rot + (s / sides) * Math.PI * 2;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    let beamAngle = 0;
    let tunnelDepth = 0;
    let tunnelTwist = 0;
    let vortexSpin = 0;

    const draw = (frame: AudioReactorFrame, dt: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        stageMode: mode,
        reactorIntensity: level,
        scenePreset: preset,
      } = propsRef.current;

      const isFullVj = mode === "vj";
      const levelMult = prefersReducedMotion
        ? 0.2
        : level === "chaos"
          ? 1.45
          : level === "extreme"
            ? 1.05
            : 0.6;
      const alphaMult = (isFullVj ? 1.0 : 0.85) * Math.min(1.25, levelMult);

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

      // Resolve active scene: manual choice OR auto-selected by song & drop epoch (+ filter hint)
      let activeScene: Exclude<VisualScenePreset, "auto">;
      if (preset !== "auto") {
        activeScene = preset;
      } else if (filter === "vaporwave" || filter === "lofi") {
        activeScene = "cybergrid";
      } else if (filter === "8d") {
        activeScene = "vortex";
      } else {
        activeScene = CONCRETE_SCENES[frame.sceneEpoch % CONCRETE_SCENES.length];
      }

      ctx.clearRect(0, 0, width, height);

      const cx = isFullVj || width < 1024 ? width * 0.5 : width * 0.31;
      const cy = isFullVj ? height * 0.48 : height * 0.46;
      const maxDim = Math.max(width, height);
      const baseCoreR = Math.min(width, height) * (isFullVj ? 0.19 : 0.21);

      // Spawn phase-aware shockwaves & lightning on beat / drop
      if (frame.beatTriggered && !prefersReducedMotion && !isAmbient) {
        const shapeSides =
          activeScene === "warp" ? 6 : activeScene === "mirror" ? 4 : 0;
        const ringAlpha = Math.min(0.88, (0.3 + bass * 0.48) * levelMult);
        spawnShockwave(
          baseCoreR * 0.82,
          maxDim * (0.58 + bass * 0.25),
          (310 + bass * 420) * levelMult,
          ringAlpha,
          2.2 + bass * 3.8,
          Math.random() > 0.45 ? 0 : 2,
          shapeSides,
          time
        );

        if (frame.dropTriggered) {
          spawnShockwave(
            baseCoreR * 0.65,
            maxDim * 0.94,
            580 * levelMult,
            Math.min(0.95, 0.75 * levelMult),
            5.5,
            2,
            shapeSides,
            time + 0.3
          );
          spawnShockwave(
            baseCoreR * 1.05,
            maxDim * 0.8,
            440 * levelMult,
            Math.min(0.85, 0.58 * levelMult),
            3.6,
            1,
            0,
            0
          );

          if (level !== "normal") {
            const boltCount = level === "chaos" ? 5 : 3;
            for (let b = 0; b < boltCount; b++) {
              spawnBolt(cx, cy, baseCoreR * 0.88, maxDim * 0.48, b % 2 === 0 ? 2 : 0);
            }
          }
        } else if ((level === "chaos" || isDropPhase) && bass > 0.58) {
          spawnBolt(cx, cy, baseCoreR * 0.95, maxDim * 0.36, 2);
        }

        // Radial particle kick
        const burstPower = (frame.dropTriggered ? 12 : 4.2) * levelMult;
        for (let i = 0; i < particleCount; i++) {
          const dx = px2d[i] - cx;
          const dy = py2d[i] - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const falloff = Math.max(0.2, 1 - dist / (maxDim * 0.75));
          particles[i].vx += (dx / dist) * burstPower * falloff;
          particles[i].vy += (dy / dist) * burstPower * falloff;
        }
      }

      // =====================================================================
      // SCENE 1: SUPERNOVA REACTOR (Lasers + Radial Bass Ring + Energy Core)
      // =====================================================================
      if (activeScene === "supernova") {
        if ((playing || frame.isLive) && !prefersReducedMotion) {
          const beamCount = isAmbient ? 4 : level === "chaos" ? 10 : 8;
          beamAngle +=
            dt *
            (isAmbient ? 0.14 : 0.28 + energy * 1.3 + beat * 0.95) *
            (isBuildup ? 1.6 : 1);
          const beamAlpha =
            (isAmbient ? 0.035 : 0.045 + bass * 0.15 + beat * 0.15 + drop * 0.16) *
            Math.min(1.15, alphaMult);

          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const beamLen = maxDim * 1.15;
          const halfSpread = isAmbient ? 0.08 : 0.04 + bass * 0.068 + beat * 0.04;

          for (let i = 0; i < beamCount; i++) {
            const a = beamAngle + (i * Math.PI * 2) / beamCount;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(
              cx + Math.cos(a - halfSpread) * beamLen,
              cy + Math.sin(a - halfSpread) * beamLen
            );
            ctx.lineTo(
              cx + Math.cos(a + halfSpread) * beamLen,
              cy + Math.sin(a + halfSpread) * beamLen
            );
            ctx.closePath();
            ctx.fillStyle = getColor((i % 3) as 0 | 1 | 2, pal, beamAlpha);
            ctx.fill();
          }
          ctx.restore();
        }

        // Radial Bass Reactor Ring
        if (playing || frame.isLive) {
          const ringR = baseCoreR * (0.94 + sub * 0.16 + beat * 0.14);
          const maxSpike = (isFullVj ? 128 : 94) * levelMult * (isAmbient ? 0.45 : 1);

          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.lineCap = "round";
          for (let i = 0; i < RADIAL_BARS; i++) {
            const angle = (i / RADIAL_BARS) * Math.PI * 2 - Math.PI * 0.5 + time * 0.22;
            const barIdx = Math.floor(
              Math.abs(((i % (RADIAL_BARS / 2)) / (RADIAL_BARS / 2)) * 2 - 1) * 25
            );
            const val = frame.bars[barIdx] ?? 0;
            const spike =
              (5 + val * maxSpike * (0.7 + bass * 0.6)) *
              (prefersReducedMotion ? 0.25 : 1);
            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);
            ctx.beginPath();
            ctx.moveTo(cx + cosA * ringR, cy + sinA * ringR);
            ctx.lineTo(cx + cosA * (ringR + spike), cy + sinA * (ringR + spike));
            ctx.strokeStyle = getColor(
              i % 3 === 0 ? 2 : i % 2 === 0 ? 0 : 1,
              pal,
              Math.min(0.92, (0.26 + val * 0.65) * Math.min(1.1, alphaMult))
            );
            ctx.lineWidth = 2.6 + val * 3.4;
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // =====================================================================
      // SCENE 2: HYPER-SPACE WARP TUNNEL (3D Polygon Tunnel + Warp Starfield)
      // =====================================================================
      else if (activeScene === "warp") {
        const warpSpeed = prefersReducedMotion
          ? 0.08
          : (isAmbient ? 0.22 : 0.45 + energy * 1.9 + bass * 1.6 + drop * 1.5) *
            (isBuildup ? 1.5 : 1);
        tunnelDepth = (tunnelDepth + dt * warpSpeed) % 1;
        tunnelTwist += dt * (0.25 + mid * 0.9 + beat * 1.2) * (isDropPhase ? 1.5 : 1);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        // 3D Flying Neon Hexagon Tunnel
        const sides = isDropPhase ? 6 : 8;
        for (let r = 0; r < TUNNEL_RINGS; r++) {
          const z = (r + tunnelDepth) / TUNNEL_RINGS; // 0 (far) -> 1 (near)
          const persp = z * z;
          const radius = baseCoreR * 0.35 + persp * maxDim * (0.78 + bass * 0.14);
          const barVal = frame.bars[Math.min(25, r * 2)] ?? 0;
          const ringAlpha =
            Math.sin(z * Math.PI) *
            (0.16 + bass * 0.42 + barVal * 0.35) *
            Math.min(1.15, alphaMult);
          if (ringAlpha < 0.015) continue;

          ctx.strokeStyle = getColor((r % 3) as 0 | 1 | 2, pal, ringAlpha);
          ctx.lineWidth = 1.2 + persp * (2.6 + beat * 3.2);
          strokePolygon(cx, cy, radius, sides, tunnelTwist + z * 1.15);
        }

        // 3D Warp Speed Star Streaks
        for (let i = 0; i < particleCount; i++) {
          const p = particles[i];
          const prevZ = p.z;
          p.z -= dt * warpSpeed * (0.55 + (i % 5) * 0.12);
          if (p.z <= 0.04) {
            p.x = (Math.random() - 0.5) * 2;
            p.y = (Math.random() - 0.5) * 2;
            p.z = 1.0;
            continue;
          }
          const sx = cx + (p.x / p.z) * maxDim * 0.42;
          const sy = cy + (p.y / p.z) * maxDim * 0.42;
          const px = cx + (p.x / prevZ) * maxDim * 0.42;
          const py = cy + (p.y / prevZ) * maxDim * 0.42;
          const a = Math.min(0.95, (1 - p.z) * (0.45 + treble * 0.65 + beat * 0.4));
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(sx, sy);
          ctx.strokeStyle = getColor(p.hueSlot, pal, a);
          ctx.lineWidth = 1.2 + (1 - p.z) * (2.2 + bass * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // =====================================================================
      // SCENE 3: SYNTHWAVE CYBERGRID (Bass Mountains + Pulsing Sun + Neon Floor)
      // =====================================================================
      else if (activeScene === "cybergrid") {
        const horizonY = height * (0.58 - bass * 0.035);
        const gridHeight = height - horizonY;

        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        // Pulsing Outrun Sun Core behind horizon
        const sunR = Math.min(width, height) * (0.17 + sub * 0.06 + beat * 0.05);
        const sunGrad = ctx.createRadialGradient(
          cx,
          horizonY - sunR * 0.25,
          sunR * 0.1,
          cx,
          horizonY - sunR * 0.25,
          sunR * 1.4
        );
        sunGrad.addColorStop(0, getColor(2, pal, 0.55 + beat * 0.35));
        sunGrad.addColorStop(0.55, getColor(0, pal, 0.32 + bass * 0.28));
        sunGrad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(cx, horizonY - sunR * 0.25, sunR * 1.4, 0, Math.PI * 2);
        ctx.fill();

        // Real-Time Bass-Sculpted Neon Mountain Silhouette across horizon
        ctx.beginPath();
        ctx.moveTo(0, horizonY);
        const segments = 26;
        for (let i = 0; i <= segments; i++) {
          const t = i / segments;
          const x = t * width;
          // Mirror spectrum from center outward for dramatic mountain peaks
          const distFromCenter = Math.abs(t - 0.5) * 2;
          const barIdx = Math.min(25, Math.floor((1 - distFromCenter) * 25));
          const val = frame.bars[barIdx] ?? 0;
          const peakH =
            (18 + val * (140 + bass * 90) * levelMult) *
            (0.35 + 0.65 * Math.sin(t * Math.PI));
          ctx.lineTo(x, horizonY - peakH);
        }
        ctx.lineTo(width, horizonY);
        ctx.closePath();
        ctx.fillStyle = getColor(0, pal, 0.16 + bass * 0.22);
        ctx.fill();
        ctx.strokeStyle = getColor(2, pal, 0.55 + beat * 0.4);
        ctx.lineWidth = 2 + beat * 2.2;
        ctx.stroke();

        // Racing Perspective Grid Floor
        const gridAlpha = (0.16 + bass * 0.32 + beat * 0.18) * Math.min(1.1, alphaMult);
        ctx.strokeStyle = getColor(1, pal, gridAlpha);
        ctx.lineWidth = 1.1 + beat * 1.1;

        const cols = 16;
        for (let i = -cols; i <= cols; i++) {
          ctx.beginPath();
          ctx.moveTo(cx + i * 24, horizonY);
          ctx.lineTo(cx + i * (175 + bass * 42), height);
          ctx.stroke();
        }
        const rows = 9;
        const scroll = (time * (0.65 + energy * 2.1)) % 1;
        for (let r = 0; r < rows; r++) {
          const t = (r + scroll) / rows;
          const y = horizonY + t * t * gridHeight;
          ctx.strokeStyle = getColor(0, pal, gridAlpha * (0.25 + t * 0.75));
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // =====================================================================
      // SCENE 4: PLASMA VORTEX (Swirling Multi-Arm Galaxy Streams + Sparks)
      // =====================================================================
      else if (activeScene === "vortex") {
        vortexSpin +=
          dt * (isAmbient ? 0.35 : 0.75 + energy * 2.4 + treble * 1.8) * (isDropPhase ? 1.45 : 1);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        const arms = level === "chaos" ? 7 : 5;
        const steps = 26;
        for (let arm = 0; arm < arms; arm++) {
          const armBase = vortexSpin + (arm / arms) * Math.PI * 2;
          ctx.beginPath();
          for (let s = 0; s < steps; s++) {
            const t = s / (steps - 1);
            const barVal = frame.bars[s] ?? 0;
            const r =
              baseCoreR * 0.55 +
              t * maxDim * (0.52 + bass * 0.18) +
              barVal * 46 * levelMult;
            const twist = armBase + t * (2.6 + mid * 1.8) + Math.sin(time * 2 + t * 5) * 0.2;
            const x = cx + Math.cos(twist) * r;
            const y = cy + Math.sin(twist) * r;
            if (s === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = getColor(
            (arm % 3) as 0 | 1 | 2,
            pal,
            Math.min(0.85, (0.22 + bass * 0.45 + beat * 0.28) * Math.min(1.1, alphaMult))
          );
          ctx.lineWidth = 2.2 + bass * 3.5 + beat * 2.4;
          ctx.stroke();
        }

        // Orbiting glowing plasma nodes
        for (let i = 0; i < particleCount; i++) {
          const p = particles[i];
          p.orbitAngle +=
            dt * (0.55 + (i % 5) * 0.18 + treble * 2.1 + beat * 1.5);
          const dynR = p.orbitRadius * (0.85 + bass * 0.45 + beat * 0.25);
          const x = cx + Math.cos(p.orbitAngle) * dynR;
          const y = cy + Math.sin(p.orbitAngle) * dynR * 0.72;
          const r = p.size * (1.0 + bass * 1.1 + snare * 1.2);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = getColor(p.hueSlot, pal, Math.min(0.95, p.alpha * (0.6 + energy * 0.7)));
          ctx.fill();
        }
        ctx.restore();
      }

      // =====================================================================
      // SCENE 5: MIRROR SEISMIC WAVE & PRISM (Top+Bottom Mirrored Bass Waves)
      // =====================================================================
      else if (activeScene === "mirror") {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        const waveLayers = 3;
        const step = width < 768 ? 22 : 16;
        const ampBase =
          (isAmbient ? 16 : 26 + bass * 105 + beat * 52) *
          levelMult *
          (isFullVj ? 1.15 : 0.9);

        for (let layer = 0; layer < waveLayers; layer++) {
          const color = getColor(
            (layer % 3) as 0 | 1 | 2,
            pal,
            Math.min(0.9, (0.28 + bass * 0.5 + beat * 0.25) * (1 - layer * 0.18))
          );
          ctx.strokeStyle = color;
          ctx.lineWidth = (3.2 - layer * 0.7) + beat * 2.5;

          // Draw mirrored top & bottom seismic waveforms around center line
          for (const dir of [-1, 1]) {
            ctx.beginPath();
            for (let x = 0; x <= width + step; x += step) {
              const norm = x / width;
              const barIdx = Math.min(25, Math.floor(Math.abs(norm - 0.5) * 2 * 25));
              const spec = (frame.bars[barIdx] ?? 0) * ampBase * 0.9;
              const env = Math.sin(norm * Math.PI);
              const wave =
                Math.sin(norm * (8 + layer * 4) + time * (3 + layer * 1.4 + energy * 2)) *
                (ampBase * 0.35);
              const y = cy + dir * (38 + (spec + Math.abs(wave)) * env);
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }

        // Rotating Neon Prism Diamonds behind cover
        for (let d = 0; d < 3; d++) {
          const r = baseCoreR * (0.95 + d * 0.38 + bass * 0.24 + beat * 0.18);
          ctx.strokeStyle = getColor((d % 3) as 0 | 1 | 2, pal, 0.22 + bass * 0.42);
          ctx.lineWidth = 1.8 + beat * 2.4;
          strokePolygon(cx, cy, r, 4, time * (0.35 + d * 0.2) * (d % 2 === 0 ? 1 : -1));
        }
        ctx.restore();
      }

      // =====================================================================
      // SHARED OVERLAY FX (Shockwaves, Lightning, Drift Particles, Drop Flash)
      // =====================================================================
      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Active Shockwaves
      for (let i = 0; i < MAX_SHOCKWAVES; i++) {
        const sw = shockwaves[i];
        if (!sw.active) continue;
        sw.radius += sw.speed * dt;
        const progress = sw.radius / sw.maxRadius;
        const curAlpha = sw.alpha * (1 - progress) * (1 - progress);
        if (progress >= 1 || curAlpha <= 0.008) {
          sw.active = false;
          continue;
        }
        ctx.strokeStyle = getColor(sw.hueSlot, pal, curAlpha);
        ctx.lineWidth = sw.lineWidth * (1 - progress * 0.55);
        if (sw.sides >= 3) {
          strokePolygon(cx, cy, sw.radius, sw.sides, sw.rotation + progress * 0.8);
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, sw.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Active Lightning Bolts
      ctx.lineJoin = "round";
      for (let i = 0; i < MAX_BOLTS; i++) {
        const b = bolts[i];
        if (!b.active) continue;
        b.life += dt;
        if (b.life >= b.maxLife) {
          b.active = false;
          continue;
        }
        const a = 1 - b.life / b.maxLife;
        ctx.beginPath();
        ctx.moveTo(b.pointsX[0], b.pointsY[0]);
        for (let s = 1; s < b.count; s++) {
          ctx.lineTo(b.pointsX[s], b.pointsY[s]);
        }
        ctx.strokeStyle = getColor(b.hueSlot, pal, a * 0.48);
        ctx.lineWidth = 6.5;
        ctx.stroke();
        ctx.strokeStyle = `rgba(255,255,255,${(a * 0.88).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();

      // Ambient / Burst Drift Particles (skip for warp & vortex which draw their own stars/nodes)
      if (activeScene !== "warp" && activeScene !== "vortex") {
        const ptr = pointerRef.current;
        const speedMult = prefersReducedMotion
          ? 0.15
          : playing || frame.isLive
            ? (isAmbient ? 0.45 : 0.9 + energy * 2.3 + treble * 1.4)
            : 0.22;
        const drag = Math.pow(0.92, dt * 60);

        for (let i = 0; i < particleCount; i++) {
          const p = particles[i];
          p.vx *= drag;
          p.vy *= drag;
          px2d[i] += p.vx * (dt * 60) + Math.sin(time * 1.3 + p.phase) * 0.5 * speedMult;
          py2d[i] += p.vy * (dt * 60) + (Math.cos(time + p.phase) * 0.4 - 0.25) * speedMult;

          if (ptr.active) {
            const dx = px2d[i] - ptr.x;
            const dy = py2d[i] - ptr.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 130) {
              const force = (1 - dist / 130) * 1.8;
              px2d[i] += (dx / dist) * force;
              py2d[i] += (dy / dist) * force;
            }
          }

          if (px2d[i] < -20) px2d[i] = width + 20;
          if (px2d[i] > width + 20) px2d[i] = -20;
          if (py2d[i] < -20) py2d[i] = height + 20;
          if (py2d[i] > height + 20) py2d[i] = -20;

          const r = p.size * (0.85 + bass * 0.95 + beat * 0.75);
          const a = Math.min(1, p.alpha * (0.5 + energy * 0.65 + beat * 0.35) * alphaMult);
          ctx.beginPath();
          ctx.arc(px2d[i], py2d[i], r, 0, Math.PI * 2);
          ctx.fillStyle = getColor(p.hueSlot, pal, a);
          ctx.fill();
        }
      }

      // Drop / Beat Edge Flash Vignette (never flashes in calm ambient sections!)
      if (frame.flash > 0.02 && !isAmbient && !prefersReducedMotion) {
        const flashAlpha = Math.min(
          level === "chaos" ? 0.34 : 0.22,
          frame.flash * (level === "chaos" ? 0.42 : 0.26)
        );
        const grad = ctx.createRadialGradient(
          cx,
          cy,
          baseCoreR * 0.6,
          cx,
          cy,
          maxDim * 0.78
        );
        grad.addColorStop(0, getColor(2, pal, flashAlpha * 0.22));
        grad.addColorStop(0.55, getColor(0, pal, flashAlpha * 0.45));
        grad.addColorStop(1, getColor(1, pal, flashAlpha));
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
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
