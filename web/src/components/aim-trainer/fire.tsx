"use client";
/**
 * Results-card ambience: slow embers drawn on a canvas with additive blending from a pre-rendered glow sprite.
 */
import { useEffect, useRef } from "react";

/** A small crisp dot (solid core, short soft edge): reads as a speck, not a blurry glow. */
function dot(color: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, color);
  grd.addColorStop(0.5, color);
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 32, 32);
  return c;
}

interface Ember {
  x: number;
  y: number;
  vy: number;
  sway: number;
  phase: number;
  size: number;
  life: number;
  age: number;
}

/**
 * Slow embers drifting up behind the whole results card (behind all text). `intensity` 0…3 sets how many;
 * colour follows the score's heat. Deliberately slow and soft: ambience, not an effect.
 */
export function CardEmbers({ intensity, color }: { intensity: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ intensity, color });
  live.current = { intensity, color };

  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const embers: Ember[] = [];
    let spr = dot(live.current.color);
    let sprColor = live.current.color;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const fit = () => {
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const { intensity: k, color } = live.current;
      if (color !== sprColor) {
        spr = dot(color);
        sprColor = color;
      }
      const W = canvas.width;
      const H = canvas.height;
      acc += dt * (2 + k * 9);
      while (acc >= 1) {
        acc -= 1;
        embers.push({
          x: Math.random() * W,
          y: H * (0.75 + Math.random() * 0.3),
          vy: -(10 + Math.random() * 22) * dpr * (0.8 + k * 0.15),
          sway: (6 + Math.random() * 14) * dpr,
          phase: Math.random() * Math.PI * 2,
          size: (1 + Math.random() * 1.8 + k * 0.35) * dpr,
          life: 4 + Math.random() * 4,
          age: 0,
        });
      }
      g.clearRect(0, 0, W, H);
      // Normal blending (not additive) so the specks sit in the card instead of glowing over it.
      g.globalCompositeOperation = "source-over";
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        e.age += dt;
        if (e.age >= e.life || e.y < -20) {
          embers[i] = embers[embers.length - 1];
          embers.pop();
          continue;
        }
        e.y += e.vy * dt;
        const t = e.age / e.life;
        const x = e.x + Math.sin(e.phase + e.age * 0.8) * e.sway;
        const fade = Math.min(1, e.age / 0.8) * (1 - t);
        g.globalAlpha = fade * (0.28 + 0.06 * Math.min(3, k)) * (0.65 + 0.35 * Math.sin(e.phase + e.age * 3));
        g.drawImage(spr, x - e.size, e.y - e.size, e.size * 2, e.size * 2);
      }
      g.globalAlpha = 1;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} className="cat-embers" aria-hidden />;
}
