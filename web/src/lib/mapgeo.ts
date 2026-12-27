import maps from "./maps.json";

// World position -> radar fraction and callout name. Data: game overview + callout areas (from
// the game's own env_cs_place volumes).

type Place = { name: string; level: string; shapes: number[][][] };
export type MapInfo = {
  slug: string;
  pos_x: number;
  pos_y: number;
  scale: number;
  k: number;
  crop: { x: number; y: number; w: number; h: number };
  split: number | null;
  aspect: number;
  levels: string[];
  places: Place[];
};

const MAPS = (maps as unknown as { maps: Record<string, MapInfo> }).maps;

export function mapInfo(file: string | null | undefined): MapInfo | null {
  return (file && MAPS[file]) || null;
}

export const radarUrl = (m: MapInfo, level: string) => `/radar/${m.slug}${level === "lower" ? "-lower" : ""}.webp`;

export function toFrac(m: MapInfo, x: number, y: number): [number, number] {
  return [((x - m.pos_x) / m.scale * m.k - m.crop.x) / m.crop.w, ((m.pos_y - y) / m.scale * m.k - m.crop.y) / m.crop.h];
}

export function levelOf(m: MapInfo, z: number | undefined): "upper" | "lower" {
  return m.split != null && m.levels.includes("lower") && z != null && z < m.split ? "lower" : "upper";
}

function inside(px: number, py: number, poly: number[][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function distToPoly(px: number, py: number, poly: number[][]) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

/** Callout name at a world position, or the nearest one within ~3% of the radar. */
export function placeAt(m: MapInfo | null, pos: number[] | undefined): string | null {
  if (!m || !pos || (pos[0] === 0 && pos[1] === 0)) return null;
  const [fx, fy] = toFrac(m, pos[0], pos[1]);
  const lv = levelOf(m, pos[2]);
  const pool = m.places.filter((p) => p.level === lv || m.levels.length === 1);
  for (const p of pool) if (p.shapes.some((s) => inside(fx, fy, s))) return p.name;
  let best: { name: string; d: number } | null = null;
  for (const p of pool) for (const s of p.shapes) {
    const d = distToPoly(fx, fy, s);
    if (!best || d < best.d) best = { name: p.name, d };
  }
  return best && best.d < 0.03 ? best.name : null;
}
