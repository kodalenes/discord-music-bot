import { useEffect, useRef } from "react";
import type { AudioFilterPreset } from "../types";
import type { CoverPalette } from "../colorPalette";

interface VisualizerCanvasProps {
  palette: CoverPalette;
  isPlaying: boolean;
  audioFilter: AudioFilterPreset;
  intensity?: "subtle" | "full";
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
  radius: number;
  maxRadius: number;
  alpha: number;
  hueSlot: 0 | 1 | 2;
}

export function VisualizerCanvas({
  palette,
  isPlaying,
  audioFilter,
  intensity = "subtle",
}: VisualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ palette, isPlaying, audioFilter, intensity });

  useEffect(() => {
    propsRef.current = { palette, isPlaying, audioFilter, intensity };
  }, [palette, isPlaying, audioFilter, intensity]);

  const pointerRef = useRef({ x: -9999, y: -9999, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let width = 0;
    let height = 0;
    let dpr = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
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
      pointerRef.current = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        active: true,
      };
    };
    const onPointerLeave = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerleave", onPointerLeave);

    const particleCount = 68;
    const particles: Particle[] = Array.from({ length: particleCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.65,
      vy: (Math.random() - 0.5) * 0.65 - 0.15,
      size: 1.4 + Math.random() * 2.8,
      alpha: 0.25 + Math.random() * 0.55,
      hueSlot: (i % 3) as 0 | 1 | 2,
      phase: Math.random() * Math.PI * 2,
      orbitRadius: 90 + Math.random() * 260,
      orbitAngle: Math.random() * Math.PI * 2,
    }));

    const shockwaves: Shockwave[] = [];
    let lastBeatTime = 0;
    let animId = 0;
    let time = 0;

    const getColor = (slot: 0 | 1 | 2, pal: CoverPalette, alpha: number) => {
      const rgb =
        slot === 0 ? pal.primary : slot === 1 ? pal.secondary : pal.highlight;
      return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
    };

    const render = (now: number) => {
      const {
        palette: pal,
        isPlaying: playing,
        audioFilter: filter,
        intensity: mode,
      } = propsRef.current;

      const isBassMode =
        filter === "bassboost" || filter === "subbass" || filter === "club";
      const is8dMode = filter === "8d";
      const isRetroGrid = filter === "vaporwave" || filter === "lofi";
      const isHighEnergy =
        filter === "nightcore" || filter === "rock" || filter === "pop";

      const speedMult = prefersReducedMotion
        ? 0.08
        : !playing
          ? 0.22
          : isHighEnergy
            ? 1.7
            : isBassMode
              ? 1.3
              : 1.0;

      const alphaMult = mode === "full" ? 1.0 : 0.62;
      time += 0.016 * speedMult;

      ctx.clearRect(0, 0, width, height);

      const cx = mode === "full" ? width * 0.5 : width * 0.3;
      const cy = height * 0.5;

      // 1. Retro Perspective Horizon Grid for Vaporwave / Lo-Fi (or subtle in full VJ mode)
      if (isRetroGrid || mode === "full") {
        const gridAlpha = (isRetroGrid ? 0.24 : 0.1) * alphaMult;
        const horizonY = height * 0.62;
        const gridHeight = height - horizonY;
        ctx.save();
        ctx.strokeStyle = getColor(1, pal, gridAlpha);
        ctx.lineWidth = 1;

        const cols = 14;
        for (let i = -cols; i <= cols; i++) {
          const topX = cx + i * 26;
          const bottomX = cx + i * 165;
          ctx.beginPath();
          ctx.moveTo(topX, horizonY);
          ctx.lineTo(bottomX, height);
          ctx.stroke();
        }

        const rows = 9;
        const scroll = (time * 0.65) % 1;
        for (let r = 0; r < rows; r++) {
          const t = (r + scroll) / rows;
          const y = horizonY + t * t * gridHeight;
          ctx.strokeStyle = getColor(0, pal, gridAlpha * (0.3 + t * 0.7));
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Periodic Bass Shockwave Rings
      const beatInterval = isBassMode ? 620 : isHighEnergy ? 540 : 1150;
      if (playing && !prefersReducedMotion && now - lastBeatTime > beatInterval) {
        lastBeatTime = now;
        shockwaves.push({
          radius: mode === "full" ? 70 : 120,
          maxRadius: Math.max(width, height) * (isBassMode ? 0.62 : 0.45),
          alpha: (isBassMode ? 0.45 : 0.24) * alphaMult,
          hueSlot: Math.random() > 0.5 ? 0 : 2,
        });
      }

      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.radius += (isBassMode ? 4.4 : 2.6) * speedMult;
        const progress = sw.radius / sw.maxRadius;
        const curAlpha = sw.alpha * (1 - progress);
        if (progress >= 1 || curAlpha <= 0.005) {
          shockwaves.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(cx, cy, sw.radius, 0, Math.PI * 2);
        ctx.strokeStyle = getColor(sw.hueSlot, pal, curAlpha);
        ctx.lineWidth = isBassMode ? 2.4 : 1.4;
        ctx.stroke();
      }

      // 3. Harmonic Sound Ribbons (Dual Sine Waves across lower stage)
      const waveAmp =
        (playing ? (isBassMode ? 38 : isHighEnergy ? 32 : 24) : 7) * alphaMult;
      const baseWaveY = mode === "full" ? height * 0.78 : height * 0.86;
      for (let layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        const step = 18;
        for (let x = 0; x <= width + step; x += step) {
          const norm = x / width;
          const y =
            baseWaveY +
            Math.sin(norm * 6 + time * (1.8 + layer * 0.7) + layer) * waveAmp +
            Math.cos(norm * 11 - time * 1.3) * (waveAmp * 0.45);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = getColor(
          layer === 0 ? 0 : 2,
          pal,
          (playing ? 0.34 : 0.12) * alphaMult
        );
        ctx.lineWidth = layer === 0 ? 2.2 : 1.4;
        ctx.stroke();
      }

      // 4. Reactive Constellation & Orbital Particles
      const ptr = pointerRef.current;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        if (is8dMode || (mode === "full" && i % 3 === 0)) {
          p.orbitAngle += (0.008 + (i % 5) * 0.002) * speedMult;
          const targetX = cx + Math.cos(p.orbitAngle) * p.orbitRadius;
          const targetY = cy + Math.sin(p.orbitAngle) * (p.orbitRadius * 0.56);
          p.x += (targetX - p.x) * 0.05;
          p.y += (targetY - p.y) * 0.05;
        } else {
          p.x += p.vx * speedMult + Math.sin(time + p.phase) * 0.35 * speedMult;
          p.y += p.vy * speedMult + Math.cos(time * 0.8 + p.phase) * 0.25 * speedMult;

          if (ptr.active) {
            const dx = p.x - ptr.x;
            const dy = p.y - ptr.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && dist < 130) {
              const force = (1 - dist / 130) * 1.4;
              p.x += (dx / dist) * force;
              p.y += (dy / dist) * force;
            }
          }

          if (p.x < -20) p.x = width + 20;
          if (p.x > width + 20) p.x = -20;
          if (p.y < -20) p.y = height + 20;
          if (p.y > height + 20) p.y = -20;
        }

        const pulse = playing
          ? 0.72 + Math.sin(time * 3.2 + p.phase) * 0.28
          : 0.45;
        const r = p.size * (playing ? 1.15 : 0.9);
        const particleAlpha = p.alpha * pulse * alphaMult;

        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = getColor(p.hueSlot, pal, particleAlpha);
        ctx.fill();

        // Subtle connecting lines in full VJ mode
        if (mode === "full" && i % 2 === 0) {
          for (let j = i + 1; j < Math.min(i + 8, particles.length); j++) {
            const q = particles[j];
            const dist = Math.hypot(p.x - q.x, p.y - q.y);
            if (dist < 115) {
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(q.x, q.y);
              ctx.strokeStyle = getColor(
                p.hueSlot,
                pal,
                (1 - dist / 115) * 0.14 * alphaMult
              );
              ctx.lineWidth = 0.8;
              ctx.stroke();
            }
          }
        }
      }

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 w-full h-full z-[1]"
      aria-hidden="true"
    />
  );
}
