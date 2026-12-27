/**
 * Sensitivity finder (spec §4.1), run like an eye test.
 * Round 1 tests base × 0.8 / 1.0 / 1.2, round 2 tests best × 0.9 / 1.0 / 1.1, round 3 (optional) best × 0.95 / 1.0 / 1.05.
 * Each test = a flick drill + a tracking drill at that sens. The player does not see which sens is which.
 * Scores are compared within the player's own session: each drill score is divided by that drill's average.
 */

export const ROUND_STEPS = [0.2, 0.1, 0.05] as const;
export const DRILLS = ["flicks", "tracking"] as const;
export type Drill = (typeof DRILLS)[number];
export const DRILL_SECONDS = 30;

export type SensTest = {
  round: number;
  label: string;
  sens: number;
  flicks?: { score: number; accuracy: number };
  tracking?: { score: number; accuracy: number };
};

export type SensPoint = { sens: number; flick: number; track: number; combined: number };

const round2 = (x: number) => Math.round(x * 100) / 100;
export const clampSens = (x: number) => Math.min(10, Math.max(0.1, x));

/** Small seeded shuffle so a reload keeps the same order. */
function shuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed >>> 0 || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function planRound(round: number, center: number, seed: number, labelOffset: number, stepOverride?: number): SensTest[] {
  const step = stepOverride ?? ROUND_STEPS[round];
  const values = [...new Set([center * (1 - step), center, center * (1 + step)].map((v) => round2(clampSens(v))))];
  return shuffle(values, seed + round * 97).map((sens, i) => ({
    round,
    sens,
    label: String.fromCharCode(65 + labelOffset + i),
  }));
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

/** One point per sens value (repeats are averaged), scores relative to the player's own average. */
export function points(tests: SensTest[]): SensPoint[] {
  const done = tests.filter((t) => t.flicks && t.tracking);
  if (!done.length) return [];
  const fAvg = mean(done.map((t) => t.flicks!.score)) || 1;
  const tAvg = mean(done.map((t) => t.tracking!.score)) || 1;
  const by = new Map<number, { f: number[]; t: number[] }>();
  for (const t of done) {
    const e = by.get(t.sens) ?? { f: [], t: [] };
    e.f.push(t.flicks!.score / fAvg);
    e.t.push(t.tracking!.score / tAvg);
    by.set(t.sens, e);
  }
  return [...by.entries()]
    .map(([sens, e]) => {
      const flick = mean(e.f);
      const track = mean(e.t);
      return { sens, flick, track, combined: (flick + track) / 2 };
    })
    .sort((a, b) => a.sens - b.sens);
}

const argmax = (ps: SensPoint[], k: keyof SensPoint) => ps.reduce((b, p) => (p[k] > b[k] ? p : b), ps[0]);

/** Best sens so far: the top point, or the top of a parabola through all points (log scale) when it fits. */
export function recommend(tests: SensTest[]) {
  const ps = points(tests);
  if (!ps.length) return null;
  const top = argmax(ps, "combined");
  let best = top.sens;
  if (ps.length >= 3) {
    const v = fitPeak(ps.map((p) => [Math.log(p.sens), p.combined] as [number, number]));
    if (v !== null) {
      const s = Math.exp(v);
      const lo = ps[0].sens;
      const hi = ps[ps.length - 1].sens;
      // Only trust the curve inside the tested range and near the measured top.
      if (s >= lo && s <= hi && Math.abs(s - top.sens) / top.sens <= 0.12) best = s;
    }
  }
  const combined = ps.map((p) => p.combined);
  const spread = (Math.max(...combined) - Math.min(...combined)) / (mean(combined) || 1);
  return {
    sens: round2(best),
    flickBest: argmax(ps, "flick").sens,
    trackBest: argmax(ps, "track").sens,
    spread,
    points: ps,
  };
}

/** Least-squares parabola y = a x² + b x + c; returns the peak x, or null if it is not a peak. */
function fitPeak(xy: [number, number][]): number | null {
  const n = xy.length;
  let sx = 0, sx2 = 0, sx3 = 0, sx4 = 0, sy = 0, sxy = 0, sx2y = 0;
  for (const [x, y] of xy) {
    sx += x; sx2 += x * x; sx3 += x ** 3; sx4 += x ** 4;
    sy += y; sxy += x * y; sx2y += x * x * y;
  }
  const m = [
    [sx4, sx3, sx2, sx2y],
    [sx3, sx2, sx, sxy],
    [sx2, sx, n, sy],
  ];
  // Gaussian elimination.
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    if (Math.abs(m[i][i]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = m[r][i] / m[i][i];
      for (let c = i; c < 4; c++) m[r][c] -= f * m[i][c];
    }
  }
  const a = m[0][3] / m[0][0];
  const b = m[1][3] / m[1][1];
  if (!(a < 0)) return null;
  return -b / (2 * a);
}

/** True when the best point so far is the lowest or highest sens tested: the real best may lie outside. */
export function bestAtEdge(tests: SensTest[]): boolean {
  const ps = points(tests);
  if (ps.length < 3) return false;
  const top = argmax(ps, "combined");
  return top.sens === ps[0].sens || top.sens === ps[ps.length - 1].sens;
}

/** Next round: centre on the best so far. Narrow the step, unless the best sat at the edge (then keep it wide). */
export function nextRound(tests: SensTest[], round: number, seed: number): SensTest[] {
  const rec = recommend(tests);
  if (!rec) return [];
  const step = bestAtEdge(tests) ? ROUND_STEPS[Math.max(0, round - 1)] : ROUND_STEPS[round];
  return planRound(round, rec.sens, seed, tests.length, step);
}

/** "Your flicks prefer lower, your tracking prefers higher" style note. */
export function confidenceNote(r: NonNullable<ReturnType<typeof recommend>>): string {
  const ps = r.points;
  if (ps.length >= 3 && (r.sens <= ps[0].sens || r.sens >= ps[ps.length - 1].sens)) {
    return `Your best was at the ${r.sens <= ps[0].sens ? "low" : "high"} end of what we tested. Run the test again starting from ${r.sens.toFixed(2)} to be sure.`;
  }
  if (r.spread < 0.06) return "Every sens scored about the same for you. Pick any sens in this range and stop changing it.";
  const f = r.flickBest, t = r.trackBest;
  if (Math.abs(f - t) / r.sens < 0.06) return "Your flicks and your tracking agree on this one. High confidence.";
  const [lowName, highName] = f < t ? ["flicks", "tracking"] : ["tracking", "flicks"];
  return `Your ${lowName} prefer lower (${Math.min(f, t).toFixed(2)}), your ${highName} prefer higher (${Math.max(f, t).toFixed(2)}). We picked the balance.`;
}

/** Parses "sensitivity 1.25" (or "sensitivity "1.25"") out of a pasted config or console line. */
export function sensFromConfig(text: string): number | null {
  const m = /(?:^|[\s;])sensitivity\s+"?([0-9]*\.?[0-9]+)"?/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  return v > 0 && v <= 10 ? v : null;
}
