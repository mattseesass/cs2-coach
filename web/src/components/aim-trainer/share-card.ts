/** 1200×630 PNG result card (link-preview size), drawn on a canvas in the cs2dle style. */
import { MODE_META } from "./meta";
import { resultItems } from "./insights";
import { gradeInfo } from "./ranks";
import type { TrainerResult } from "./types";

const W = 1200;
const H = 630;
const FONT = '"Chakra Petch", system-ui, sans-serif';

export interface ShareCardOptions {
  dailyNumber?: number;
  newBest?: boolean;
  /** e.g. "Better than 73% of medium players" */
  crowd?: string;
  /** Rank tier after the run. */
  rank?: { name: string; color: string };
}

export async function renderShareCard(r: TrainerResult, o: ShareCardOptions = {}): Promise<Blob> {
  try {
    await Promise.all([document.fonts.load(`700 64px ${FONT}`), document.fonts.load(`600 20px ${FONT}`)]);
  } catch {
    /* system font fallback */
  }
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  if (!g) throw new Error("2d canvas unavailable");
  const m = MODE_META[r.mode];
  const accent = resolveColor(m.accent);

  // Background: deep panel, faint grid, accent glow.
  g.fillStyle = "#111115";
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.8, 40, 10, W * 0.8, 40, 620);
  glow.addColorStop(0, hexA(accent, 0.16));
  glow.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(255,255,255,0.035)";
  g.lineWidth = 1;
  for (let x = 0; x <= W; x += 40) line(g, x + 0.5, 0, x + 0.5, H);
  for (let y = 0; y <= H; y += 40) line(g, 0, y + 0.5, W, y + 0.5);
  g.strokeStyle = "rgba(255,255,255,0.12)";
  g.strokeRect(0.5, 0.5, W - 1, H - 1);
  g.fillStyle = "#ff810a";
  g.fillRect(0, H - 6, W, 6);

  const L = 72;
  g.textBaseline = "alphabetic";
  // Eyebrow
  g.fillStyle = "rgba(255,255,255,0.58)";
  g.font = `600 20px ${FONT}`;
  spaced(g, (r.daily ? `CS2DLE · AIM DAILY${o.dailyNumber ? ` #${o.dailyNumber}` : ""}` : "CS2DLE · AIM TRAINER").toUpperCase(), L, 92, 3);
  // Title
  g.font = `700 64px ${FONT}`;
  g.fillStyle = "#fff";
  const w0 = 0;
  g.fillStyle = accent;
  g.fillText(m.name, L + w0, 168);
  g.font = `600 24px ${FONT}`;
  g.fillStyle = "rgba(255,255,255,0.75)";
  const dur = r.mode === "range" ? `${r.targets ?? 0} kills` : `${Math.round(r.durationMs / 1000)}s`;
  const sub = `${cap(r.difficulty)} · ${dur}`;
  g.fillText(sub, L, 208);
  if (o.rank) {
    const x = L + g.measureText(sub).width + 26;
    g.fillStyle = o.rank.color;
    g.save();
    g.translate(x, 200);
    g.rotate(Math.PI / 4);
    g.fillRect(-6, -6, 12, 12);
    g.restore();
    g.font = `700 24px ${FONT}`;
    g.fillText(o.rank.name, x + 16, 208);
  }

  // Score
  g.fillStyle = "rgba(255,255,255,0.58)";
  g.font = `600 18px ${FONT}`;
  spaced(g, "SCORE", L, 282, 3);
  g.font = `700 132px ${FONT}`;
  g.fillStyle = "#ffc23d";
  const score = r.score.toLocaleString();
  g.fillText(score, L - 4, 398);
  const sw = g.measureText(score).width;
  // Grade box beside the score.
  if (r.grade) {
    const gi = gradeInfo(r.grade);
    g.font = `italic 700 96px ${FONT}`;
    const gw = Math.max(110, g.measureText(r.grade).width + 40);
    const gx = Math.min(L + sw + 28, 760 - 24 - gw);
    const gy = 290;
    g.fillStyle = hexA(gi.color, 0.12);
    g.fillRect(gx, gy, gw, 120);
    g.strokeStyle = gi.color;
    g.lineWidth = 3;
    g.strokeRect(gx + 1.5, gy + 1.5, gw - 3, 117);
    g.fillStyle = gi.color;
    g.textAlign = "center";
    g.fillText(r.grade, gx + gw / 2 - 4, gy + 98);
    g.font = `600 13px ${FONT}`;
    g.fillText("GRADE", gx + gw / 2, gy + 20);
    g.textAlign = "left";
  }
  let lineX = L;
  if (o.newBest) {
    chip(g, "NEW BEST", L, 414, "#ffc23d");
    lineX = L + "NEW BEST".length * 15 + 32 + 18;
  }
  if (o.crowd) {
    g.font = `600 24px ${FONT}`;
    g.fillStyle = "#fff";
    g.fillText(o.crowd, lineX, 444);
  }

  // Stat boxes (right column)
  const items = resultItems(r);
  const bx = 760;
  const bw = 368;
  const bh = 78;
  items.slice(0, 4).forEach(([k, v], i) => {
    const y = 72 + i * (bh + 12);
    g.fillStyle = "rgba(0,0,0,0.35)";
    g.fillRect(bx, y, bw, bh);
    g.strokeStyle = "rgba(255,255,255,0.10)";
    g.strokeRect(bx + 0.5, y + 0.5, bw - 1, bh - 1);
    g.fillStyle = "rgba(255,255,255,0.58)";
    g.font = `600 15px ${FONT}`;
    spaced(g, k.toUpperCase(), bx + 18, y + 28, 2);
    g.fillStyle = "#fff";
    g.font = `700 32px ${FONT}`;
    g.fillText(v, bx + 18, y + 64);
  });

  // Timeline bars
  const t = r.timeline;
  if (t.length) {
    const top = 488;
    const bh2 = 86;
    const max = m.kind === "accuracy" ? 1 : Math.max(1, ...t);
    const gap = 3;
    const cw = (W - L * 2 - gap * (t.length - 1)) / t.length;
    g.fillStyle = "rgba(0,0,0,0.3)";
    g.fillRect(L - 10, top - 10, W - L * 2 + 20, bh2 + 20);
    t.forEach((v, i) => {
      const h = Math.max(3, (v / max) * bh2);
      g.fillStyle = hexA(accent, 0.85);
      g.fillRect(L + i * (cw + gap), top + bh2 - h, Math.max(1, cw), h);
    });
  }
  g.fillStyle = "rgba(255,255,255,0.58)";
  g.font = `600 18px ${FONT}`;
  g.textAlign = "right";
  g.fillText("cs2dle.net", W - L, H - 24);
  g.textAlign = "left";

  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob failed"))), "image/png"));
}

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

function spaced(g: CanvasRenderingContext2D, s: string, x: number, y: number, track: number) {
  for (const ch of s) {
    g.fillText(ch, x, y);
    x += g.measureText(ch).width + track;
  }
}

function chip(g: CanvasRenderingContext2D, s: string, x: number, y: number, color: string) {
  g.font = `700 20px ${FONT}`;
  const w = s.length * 15 + 32;
  g.fillStyle = hexA(color, 0.14);
  g.fillRect(x, y, w, 44);
  g.strokeStyle = hexA(color, 0.7);
  g.lineWidth = 2;
  g.strokeRect(x + 1, y + 1, w - 2, 42);
  g.fillStyle = color;
  spaced(g, s, x + 16, y + 29, 2);
}

function hexA(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const TOKENS: Record<string, string> = {
  "--c-green": "#2fff00",
  "--c-blue": "#7fb2ff",
  "--c-purple": "#c86bff",
  "--c-gold": "#ffc23d",
  "--c-red": "#ff5c5c",
  "--c-orange": "#ff810a",
};
/** Mode accents may be CSS vars; the canvas needs a literal hex. */
function resolveColor(c: string) {
  const v = /^var\((--[\w-]+)/.exec(c);
  return v ? TOKENS[v[1]] ?? "#2fff00" : c;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
