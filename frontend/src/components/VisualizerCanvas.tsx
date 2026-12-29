import { useEffect, useRef } from "react";
import type { AudioFilterPreset } from "../types";
import type { CoverPalette } from "../colorPalette";
import type {
  AudioReactorFrame,
  FrameSubscriber,
  ReactorIntensity,
} from "../hooks/useAudioReactor";

interface VisualizerCanvasProps {
  palette: CoverPalette;
  isPlaying: boolean;
  audioFilter: AudioFilterPreset;
  stageMode: "stage" | "cinema" | "vj";
  reactorIntensity: ReactorIntensity;
  subscribe: (fn: FrameSubscriber) => () => void;
}

interface Particle {
  x: number;
  y: number;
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

export function VisualizerCanvas({
  palette,
  isPlaying,
  audioFilter,
  stageMode,
  reactorIntensity,
  subscribe,
}: VisualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    palette,
    isPlaying,
    audioFilter,
    stageMode,
    reactorIntensity,
  });

  useEffect(() => {
    propsRef.current = {
      palette,
      isPlaying,
      audioFilter,
      stageMode,
      reactorIntensity,
    };
  }, [palette, isPlaying, audioFilter, stageMode, reactorIntensity]);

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
      // Cap DPR at 1.5 for crisp visuals with much lower pixel fill-rate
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

    // Pre-allocated particle pool (zero GC during render)
    const particleCount = width < 768 ? 56 : 92;
    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.9,
      vy: (Math.random() - 0.5) * 0.9 - 0.2,
      size: 1.5 + Math.random() * 2.8,
      alpha: 0.3 + Math.random() * 0.6,
      hueSlot: (i % 3) as 0 | 1 | 2,
      phase: Math.random() * Math.PI * 2,
      orbitRadius: 110 + Math.random() * 290,
      orbitAngle: Math.random() * Math.PI * 2,
    }));

    // Pre-allocated shockwave pool
    const shockwaves: Shockwave[] = Array.from({ length: MAX_SHOCKWAVES }, () => ({
      active: false,
      radius: 0,
      maxRadius: 1,
      speed: 1,
      alpha: 0,
      lineWidth: 2,
      hueSlot: 0,
    }));

    const spawnShockwave = (
      startRadius: number,
      maxRadius: number,
      speed: number,
      alpha: number,
      lineWidth: number,
      hueSlot: 0 | 1 | 2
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
                : (Math.random() - 0.5) * (36 + t * 44);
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

    let beamAngle = 0;

    const draw = (frame: AudioReactorFrame, dt: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        stageMode: mode,
        reactorIntensity: level,
      } = propsRef.current;

      const isFullVj = mode === "vj";
      const levelMult =
        prefersReducedMotion
          ? 0.2
          : level === "chaos"
            ? 1.45
            : level === "extreme"
              ? 1.05
              : 0.6;
      const alphaMult = (isFullVj ? 1.0 : 0.82) * Math.min(1.25, levelMult);

      const bass = frame.bass;
      const sub = frame.subBass;
      const treble = frame.treble;
      const energy = frame.energy;
      const beat = frame.beat;
      const drop = frame.drop;
      const time = frame.time;

      ctx.clearRect(0, 0, width, height);

      // Center over album cover on desktop stage, or screen center in VJ / mobile
      const cx =
        isFullVj || width < 1024 ? width * 0.5 : width * 0.31;
      const cy = isFullVj ? height * 0.48 : height * 0.46;
      const maxDim = Math.max(width, height);
      const baseCoreR = Math.min(width, height) * (isFullVj ? 0.19 : 0.21);

      const isRetroGrid =
        filter === "vaporwave" ||
        filter === "lofi" ||
        isFullVj ||
        level === "chaos";
      const is8dMode = filter === "8d";

      // 1. Bass-Warped Perspective Horizon Grid
      if (isRetroGrid) {
        const gridAlpha =
          ((isFullVj ? 0.18 : 0.12) + bass * 0.22 + beat * 0.14) *
          Math.min(1, alphaMult);
        const horizonY = height * (0.64 - bass * 0.035);
        const gridHeight = height - horizonY;
        ctx.save();
        ctx.strokeStyle = getColor(1, pal, gridAlpha);
        ctx.lineWidth = 1 + beat * 0.9;

        const cols = 14;
        for (let i = -cols; i <= cols; i++) {
          const topX = cx + i * 26;
          const bottomX = cx + i * (165 + bass * 38);
          ctx.beginPath();
          ctx.moveTo(topX, horizonY);
          ctx.lineTo(bottomX, height);
          ctx.stroke();
        }

        const rows = 8;
        const scroll = (time * (0.55 + energy * 1.45)) % 1;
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

      // 2. Rotating Bass-Reactive Volumetric Laser Beams (Additive)
      if ((playing || frame.isLive) && !prefersReducedMotion) {
        const beamCount = level === "chaos" ? 10 : level === "extreme" ? 8 : 6;
        beamAngle += dt * (0.28 + energy * 1.15 + beat * 0.9) * (level === "chaos" ? 1.35 : 1);
        const beamAlpha =
          (0.04 + bass * 0.14 + beat * 0.14 + drop * 0.16) *
          Math.min(1.15, alphaMult);

        if (beamAlpha > 0.015) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const beamLen = maxDim * 1.15;
          const halfSpread = 0.045 + bass * 0.065 + beat * 0.04;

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
      }

      // 3. Spawn Bass Shockwaves & Lightning on Beat / Drop
      if (frame.beatTriggered && !prefersReducedMotion) {
        const ringAlpha = Math.min(0.85, (0.34 + bass * 0.45) * levelMult);
        spawnShockwave(
          baseCoreR * 0.85,
          maxDim * (0.58 + bass * 0.25),
          (320 + bass * 380) * levelMult,
          ringAlpha,
          2.2 + bass * 3.8,
          Math.random() > 0.45 ? 0 : 2
        );

        if (frame.dropTriggered) {
          // Massive double/triple concentric shockwave on drop!
          spawnShockwave(
            baseCoreR * 0.65,
            maxDim * 0.92,
            560 * levelMult,
            Math.min(0.95, 0.72 * levelMult),
            5.5,
            2
          );
          spawnShockwave(
            baseCoreR * 1.05,
            maxDim * 0.78,
            430 * levelMult,
            Math.min(0.85, 0.58 * levelMult),
            3.6,
            1
          );

          // Crackling bass lightning bolts on drop
          if (level !== "normal") {
            const boltCount = level === "chaos" ? 5 : 3;
            for (let b = 0; b < boltCount; b++) {
              spawnBolt(cx, cy, baseCoreR * 0.9, maxDim * 0.48, b % 2 === 0 ? 2 : 0);
            }
          }
        } else if (level === "chaos" && bass > 0.55) {
          spawnBolt(cx, cy, baseCoreR * 0.95, maxDim * 0.34, 2);
        }

        // Radial particle burst impulse on every beat
        const burstPower = (frame.dropTriggered ? 11.5 : 4.2) * levelMult;
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const dx = p.x - cx;
          const dy = p.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          const falloff = Math.max(0.2, 1 - dist / (maxDim * 0.75));
          p.vx += (dx / dist) * burstPower * falloff;
          p.vy += (dy / dist) * burstPower * falloff;
        }
      }

      // 4. Render Active Shockwaves (Additive)
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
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
        ctx.beginPath();
        ctx.arc(cx, cy, sw.radius, 0, Math.PI * 2);
        ctx.strokeStyle = getColor(sw.hueSlot, pal, curAlpha);
        ctx.lineWidth = sw.lineWidth * (1 - progress * 0.55);
        ctx.stroke();
      }
      ctx.restore();

      // 5. Radial Bass Reactor Equalizer Ring around Focal Core
      if (playing || frame.isLive) {
        const ringR = baseCoreR * (0.94 + sub * 0.14 + beat * 0.12);
        const maxSpike = (isFullVj ? 120 : 88) * levelMult;

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";

        for (let i = 0; i < RADIAL_BARS; i++) {
          const angle =
            (i / RADIAL_BARS) * Math.PI * 2 - Math.PI * 0.5 + time * 0.18;
          // Mirror 26 bars smoothly around the 48-bar ring
          const barIdx = Math.floor(
            (Math.abs(((i % (RADIAL_BARS / 2)) / (RADIAL_BARS / 2)) * 2 - 1) *
              25)
          );
          const val = frame.bars[barIdx] ?? 0;
          const spike =
            (6 + val * maxSpike * (0.75 + bass * 0.55)) *
            (prefersReducedMotion ? 0.25 : 1);

          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          const x1 = cx + cosA * ringR;
          const y1 = cy + sinA * ringR;
          const x2 = cx + cosA * (ringR + spike);
          const y2 = cy + sinA * (ringR + spike);

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = getColor(
            i % 3 === 0 ? 2 : i % 2 === 0 ? 0 : 1,
            pal,
            Math.min(0.9, (0.28 + val * 0.62) * Math.min(1.1, alphaMult))
          );
          ctx.lineWidth = 2.6 + val * 3.2;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 6. Render Bass Lightning Bolts (Additive)
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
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
        // Outer glow stroke (fast, no shadowBlur!)
        ctx.strokeStyle = getColor(b.hueSlot, pal, a * 0.45);
        ctx.lineWidth = 6.5;
        ctx.stroke();
        // Crisp hot core
        ctx.strokeStyle = `rgba(255,255,255,${(a * 0.85).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();

      // 7. Harmonic Bass Ribbons (Lower Stage Dual Waveforms)
      const waveAmp =
        ((playing || frame.isLive ? 14 + bass * 68 + beat * 32 : 6) *
          levelMult) *
        (isFullVj ? 1.15 : 0.85);
      const baseWaveY = isFullVj ? height * 0.8 : height * 0.88;
      const step = width < 768 ? 24 : 18;
      for (let layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        for (let x = 0; x <= width + step; x += step) {
          const norm = x / width;
          const barIdx = Math.min(25, Math.floor(norm * 26));
          const localSpec = (frame.bars[barIdx] ?? 0) * 28 * levelMult;
          const y =
            baseWaveY +
            Math.sin(norm * 7 + time * (2.4 + layer * 1.1 + energy * 2.5) + layer) *
              waveAmp +
            Math.cos(norm * 14 - time * (1.8 + treble * 4)) * (waveAmp * 0.35) -
            localSpec * (layer === 0 ? 1 : -0.6);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = getColor(
          layer === 0 ? 0 : 2,
          pal,
          Math.min(0.85, (playing || frame.isLive ? 0.35 + bass * 0.45 : 0.12))
        );
        ctx.lineWidth = (layer === 0 ? 2.6 : 1.6) + beat * 2.2;
        ctx.stroke();
      }

      // 8. Reactive Particle Storm
      const ptr = pointerRef.current;
      const speedMult = prefersReducedMotion
        ? 0.15
        : playing || frame.isLive
          ? 0.85 + energy * 2.4 + treble * 1.4
          : 0.25;
      const drag = Math.pow(0.92, dt * 60);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        if (is8dMode || (isFullVj && i % 3 === 0)) {
          p.orbitAngle += (0.008 + (i % 5) * 0.0025 + treble * 0.025) * speedMult;
          const dynRadius = p.orbitRadius * (1 + bass * 0.32 + beat * 0.2);
          const targetX = cx + Math.cos(p.orbitAngle) * dynRadius;
          const targetY = cy + Math.sin(p.orbitAngle) * (dynRadius * 0.6);
          p.x += (targetX - p.x) * 0.08;
          p.y += (targetY - p.y) * 0.08;
        } else {
          // Dampen burst velocity back toward drift velocity
          p.vx *= drag;
          p.vy *= drag;
          p.x +=
            p.vx * (dt * 60) +
            Math.sin(time * 1.3 + p.phase) * 0.5 * speedMult;
          p.y +=
            p.vy * (dt * 60) +
            (Math.cos(time + p.phase) * 0.4 - 0.25) * speedMult;

          if (ptr.active) {
            const dx = p.x - ptr.x;
            const dy = p.y - ptr.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 130) {
              const force = (1 - dist / 130) * 1.8;
              p.x += (dx / dist) * force;
              p.y += (dy / dist) * force;
            }
          }

          if (p.x < -24) p.x = width + 24;
          if (p.x > width + 24) p.x = -24;
          if (p.y < -24) p.y = height + 24;
          if (p.y > height + 24) p.y = -24;
        }

        const r =
          p.size *
          (0.9 + bass * 0.9 + beat * 0.75) *
          (level === "chaos" ? 1.2 : 1);
        const particleAlpha = Math.min(
          1,
          p.alpha * (0.55 + energy * 0.6 + beat * 0.35) * alphaMult
        );

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = getColor(p.hueSlot, pal, particleAlpha);
        ctx.fill();
      }

      // 9. Drop / Beat Edge Flash Vignette (Capped for comfort)
      if (frame.flash > 0.02 && !prefersReducedMotion) {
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
        grad.addColorStop(0, getColor(2, pal, flashAlpha * 0.25));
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
