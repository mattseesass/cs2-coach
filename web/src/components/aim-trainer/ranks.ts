/**
 * Per-mode rank tiers. Your rank is your best score. Thresholds come from the host's crowd numbers
 * when available (percentile bands), otherwise from built-in estimates per mode.
 */
import { percentileOf } from "./insights";
import type { CrowdStats, Difficulty, Grade, Mode } from "./types";

export interface Tier {
  id: string;
  name: string;
  color: string;
}

export const TIERS: Tier[] = [
  { id: "bronze", name: "Bronze", color: "#c98a4b" },
  { id: "silver", name: "Silver", color: "#c7ced8" },
  { id: "gold", name: "Gold", color: "#ffc23d" },
  { id: "platinum", name: "Platinum", color: "#5ee6d0" },
  { id: "diamond", name: "Diamond", color: "#7fb2ff" },
  { id: "elite", name: "Elite", color: "#ff5c8a" },
];

/** Percentile where each tier starts. */
const TIER_PCTL = [0, 25, 45, 65, 82, 95];

/**
 * Built-in 60 s medium medians, estimated from each mode's scoring: tracking 100/s on body and 400/s on head;
 * flicks hits×100×accuracy; precision hits×100×accuracy²; switching kills×100; headshots/peeks/arena
 * 100–150 per kill; strafe 150 per kill (damage + kill bonus); range kills per minute ×100.
 */
export const DEFAULT_MEDIANS: Record<Mode, number> = {
  tracking: 4500,
  flicks: 7000,
  headshots: 5500,
  airtrack: 3000,
  switching: 4500,
  precision: 3500,
  peeks: 5000,
  range: 4000,
  arena: 3500,
  strafe: 3000,
  spray: 2000,
  counter: 3000,
};
const SHAPE = [0.1, 0.4, 0.6, 0.75, 0.88, 1, 1.12, 1.25, 1.4, 1.6, 2.1];
const DIFF: Record<Difficulty, number> = { easy: 1.2, medium: 1, hard: 0.8 };

/** Score distribution (11 values, p0..p100) for a mode / difficulty / run length. */
export function defaultDeciles(mode: Mode, difficulty: Difficulty, durationSec = 60): number[] {
  // Range challenge scores are a rate (kills per minute); every other mode scales with run length.
  const len = mode === "range" ? 1 : durationSec / 60;
  return SHAPE.map((k) => Math.round(DEFAULT_MEDIANS[mode] * DIFF[difficulty] * len * k));
}

function scoreAt(deciles: number[], p: number) {
  const n = deciles.length - 1;
  const x = (p / 100) * n;
  const i = Math.min(n - 1, Math.floor(x));
  return Math.round(deciles[i] + (deciles[i + 1] - deciles[i]) * (x - i));
}

/** Score needed for each tier (index-aligned with TIERS). */
export function tierThresholds(mode: Mode, difficulty: Difficulty, durationSec: number, crowd?: CrowdStats): number[] {
  const d = crowd?.scoreDeciles?.[`${mode}:${difficulty}`] ?? crowd?.scoreDeciles?.[mode] ?? defaultDeciles(mode, difficulty, durationSec);
  return TIER_PCTL.map((p) => (p === 0 ? 0 : scoreAt(d, p)));
}

export interface RankInfo {
  tier: Tier;
  index: number;
  /** 0..1 progress from this tier to the next. */
  progress: number;
  /** Points to the next tier (undefined at the top). */
  need?: number;
  next?: Tier;
}

export function rankOf(score: number, thresholds: number[]): RankInfo {
  let index = 0;
  for (let i = thresholds.length - 1; i >= 0; i--) {
    if (score >= thresholds[i]) {
      index = i;
      break;
    }
  }
  const lo = thresholds[index];
  const hi = thresholds[index + 1];
  if (hi === undefined) return { tier: TIERS[index], index, progress: 1 };
  return { tier: TIERS[index], index, progress: Math.max(0, Math.min(1, (score - lo) / Math.max(1, hi - lo))), need: hi - score, next: TIERS[index + 1] };
}

export interface RunRank extends RankInfo {
  /** This run moved the player into a higher tier. */
  rankedUp: boolean;
  /** First ranked run for this mode. */
  placed: boolean;
  /** Where the bar starts: the previous best's tier and progress (Bronze, empty, on a first run). */
  from: { index: number; progress: number };
}

/** Rank after a practice run: based on max(previous best, this score). */
export function runRank(mode: Mode, difficulty: Difficulty, durationSec: number, score: number, prevBest: number | undefined, crowd?: CrowdStats): RunRank {
  const th = tierThresholds(mode, difficulty, durationSec, crowd);
  const after = rankOf(Math.max(prevBest ?? 0, score), th);
  const before = prevBest !== undefined ? rankOf(prevBest, th) : undefined;
  return {
    ...after,
    rankedUp: !!before && after.index > before.index,
    placed: !before,
    from: before ? { index: before.index, progress: before.progress } : { index: 0, progress: 0 },
  };
}

/* ---------- run grades ---------- */

export interface GradeInfo {
  id: Grade;
  color: string;
  /** Percentile where this grade starts. */
  from: number;
}

/** F → SS. SS starts at the 99.5th percentile: past the top of the built-in distribution's last decile step. */
/* Heat scale shared by the score colour and the grades: grey (almost nothing) → green (weak) → yellow → red → purple. */
export const HEAT = [
  { from: 0, color: "#8e8e9a" },
  { from: 20, color: "#2fff00" },
  { from: 60, color: "#ffc23d" },
  { from: 78, color: "#ff4d4d" },
  { from: 92, color: "#c86bff" },
];
export function heatOf(percentile: number) {
  let i = 0;
  for (let k = 0; k < HEAT.length; k++) if (percentile >= HEAT[k].from) i = k;
  return { level: i, color: HEAT[i].color };
}

export const GRADES: GradeInfo[] = [
  { id: "F", color: HEAT[0].color, from: 0 },
  { id: "D", color: HEAT[1].color, from: 20 },
  { id: "C", color: HEAT[1].color, from: 40 },
  { id: "B", color: HEAT[2].color, from: 60 },
  { id: "A", color: HEAT[3].color, from: 78 },
  { id: "S", color: HEAT[4].color, from: 92 },
  { id: "SS", color: HEAT[4].color, from: 99.5 },
];

export function gradeInfo(id: Grade): GradeInfo {
  return GRADES.find((g) => g.id === id) ?? GRADES[0];
}

/**
 * Grade for one run. Dailies use today's distribution when the host sends one; everything else the
 * mode/difficulty distribution from `crowd`, falling back to the built-in estimates for the run length.
 */
/** The score distribution a run is judged against (daily → today's, else mode/difficulty, else built-in). */
export function decilesFor(mode: Mode, difficulty: Difficulty, durationSec: number, crowd?: CrowdStats, daily = false): number[] {
  return (
    (daily ? crowd?.dailyDeciles : undefined) ??
    crowd?.scoreDeciles?.[`${mode}:${difficulty}`] ??
    crowd?.scoreDeciles?.[mode] ??
    defaultDeciles(mode, difficulty, durationSec)
  );
}

export function gradeOf(score: number, mode: Mode, difficulty: Difficulty, durationSec: number, crowd?: CrowdStats, daily = false): Grade {
  const p = percentileOf(score, decilesFor(mode, difficulty, durationSec, crowd, daily)) ?? 0;
  let g: Grade = "F";
  for (const x of GRADES) if (p >= x.from) g = x.id;
  return g;
}

/* ---------- run rank + overall rank (both against other players, not a grind bar) ---------- */

export interface PlayerRanks {
  /** Where this run's score sits among players. */
  run: RankInfo;
  /** Where your recent form sits: the average of your last 10 runs, this one included. */
  overall: RankInfo;
  /** Overall tier before this run (undefined on the first run). */
  overallBefore?: RankInfo;
}

export function playerRanks(mode: Mode, difficulty: Difficulty, durationSec: number, score: number, history: number[], crowd?: CrowdStats): PlayerRanks {
  const th = tierThresholds(mode, difficulty, durationSec, crowd);
  const recent = [...history.slice(-9), score];
  const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
  const before = history.length ? history.slice(-10) : null;
  return {
    run: rankOf(score, th),
    overall: rankOf(avg, th),
    overallBefore: before ? rankOf(before.reduce((a, b) => a + b, 0) / before.length, th) : undefined,
  };
}

/** Overall tier from a list of recent scores (for mode tiles). */
export function overallRank(mode: Mode, difficulty: Difficulty, durationSec: number, scores: number[], crowd?: CrowdStats): RankInfo | null {
  if (!scores.length) return null;
  const recent = scores.slice(-10);
  return rankOf(recent.reduce((a, b) => a + b, 0) / recent.length, tierThresholds(mode, difficulty, durationSec, crowd));
}
