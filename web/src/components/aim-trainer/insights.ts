/** Pure helpers for the results screen: stat rows, percentiles, progress and weak-spot tips. */
import { DIFFICULTIES, MODE_META, pct } from "./meta";
import type { CrowdStats, Difficulty, TrainerResult } from "./types";

const sec = (ms?: number, d = 1) => `${((ms ?? 0) / 1000).toFixed(d)}s`;
const hsRate = (r: TrainerResult) => (r.hits ? (r.headshots ?? 0) / r.hits : 0);
const perSec = (r: TrainerResult) => (r.hits ?? 0) / Math.max(1, r.durationMs / 1000);

/** The four headline stats for a mode, as [label, value]. */
export function resultItems(r: TrainerResult): [string, string][] {
  switch (r.mode) {
    case "arena":
      return [
        ["Kills", `${r.hits ?? 0} / ${r.targets ?? 0}`],
        ["Headshots", `${r.headshots ?? 0} (${pct(hsRate(r), 0)})`],
        ["Accuracy", pct(r.accuracy)],
        ["Lives left", `${r.livesLeft ?? 0}`],
      ];
    case "strafe": {
      const all = (r.headHits ?? 0) + (r.bodyHits ?? 0);
      return [
        ["Kills", String(r.hits ?? 0)],
        ["Head hits", `${r.headHits ?? 0} (${pct(all ? (r.headHits ?? 0) / all : 0, 0)})`],
        ["Accuracy", pct(r.accuracy)],
        ["Time to kill", `${r.avgTimeToKillMs ?? 0}ms`],
      ];
    }
    case "spray":
      return [
        ["Bullet 6+ hits", pct(r.accuracy, 0)],
        ["First 5 hits", pct(r.earlyHitRate, 0)],
        ["Full sprays", `${r.sprays ?? 0} / ${r.targets ?? 0}`],
        ["Headshots", String(r.headshots ?? 0)],
      ];
    case "counter":
      return [
        ["Kills", `${r.hits ?? 0} / ${r.targets ?? 0}`],
        ["Shots stopped", pct(r.accuracy, 0)],
        ["Shots moving", String(r.movingShots ?? 0)],
        ["Time to kill", `${r.avgTimeToKillMs ?? 0}ms`],
      ];
    case "range":
      return [
        ["Time", sec(r.durationMs, 2)],
        ["Accuracy", pct(r.accuracy)],
        ["Headshots", `${r.headshots ?? 0} (${pct(hsRate(r), 0)})`],
        ["Avg / kill", `${r.avgTimeToKillMs ?? 0}ms`],
      ];
    case "airtrack":
      return [
        ["On target", pct(r.accuracy)],
        ["Longest lock", sec(r.longestStreakMs, 2)],
        ["Time on target", sec(r.onTargetMs)],
        ["Difficulty", r.difficulty],
      ];
    case "switching":
      return [
        ["Kills", String(r.hits ?? 0)],
        ["On target", pct(r.accuracy)],
        ["Avg time to kill", `${r.avgTimeToKillMs ?? 0}ms`],
        ["Kills / sec", perSec(r).toFixed(2)],
      ];
    case "peeks":
      return [
        ["Kills", `${r.hits ?? 0} / ${r.targets ?? 0}`],
        ["Headshots", `${r.headshots ?? 0}`],
        ["Accuracy", pct(r.accuracy)],
        ["Avg reaction", `${r.avgTimeToKillMs ?? 0}ms`],
      ];
    case "precision":
      return [
        ["Hits", String(r.hits ?? 0)],
        ["Accuracy", pct(r.accuracy)],
        ["Avg time / hit", `${r.avgTimeToKillMs ?? 0}ms`],
        ["Shots", String(r.shots ?? 0)],
      ];
    case "tracking":
      return [
        ["On target", pct(r.accuracy)],
        ["Head time", pct(r.headAccuracy)],
        ["Longest lock", sec(r.longestStreakMs, 2)],
        ["Time on bot", sec(r.onTargetMs)],
      ];
    case "flicks":
      return [
        ["Hits", String(r.hits ?? 0)],
        ["Accuracy", pct(r.accuracy)],
        ["Kills / sec", perSec(r).toFixed(2)],
        ["Avg kill gap", `${r.avgTimeToKillMs ?? 0}ms`],
      ];
    default:
      return [
        ["Headshots", `${r.headshots ?? 0} / ${r.targets ?? 0}`],
        ["HS accuracy", pct(r.accuracy)],
        ["Avg reaction", `${r.avgTimeToKillMs ?? 0}ms`],
        ["Shots", String(r.shots ?? 0)],
      ];
  }
}

export function timelineLabel(r: TrainerResult) {
  if (MODE_META[r.mode].kind === "accuracy") return "Accuracy per second";
  return r.mode === "precision" || r.mode === "flicks" ? "Hits per second" : "Kills per second";
}

/** 0..100: share of the distribution below `score`. `deciles` = 11 ascending values (p0..p100). */
export function percentileOf(score: number, deciles?: number[]): number | undefined {
  if (!deciles || deciles.length < 2) return undefined;
  const n = deciles.length - 1;
  if (score <= deciles[0]) return 0;
  if (score >= deciles[n]) return 100;
  for (let i = 0; i < n; i++) {
    const a = deciles[i];
    const b = deciles[i + 1];
    if (score <= b) return ((i + (b > a ? (score - a) / (b - a) : 1)) / n) * 100;
  }
  return 100;
}

/** Raw percentile of a result against the crowd numbers (practice: per mode/difficulty; daily: today's). */
export function crowdPercentile(r: TrainerResult, crowd?: CrowdStats): number | undefined {
  if (!crowd) return undefined;
  if (r.daily) return percentileOf(r.score, crowd.dailyDeciles);
  return percentileOf(r.score, crowd.scoreDeciles?.[`${r.mode}:${r.difficulty}`] ?? crowd.scoreDeciles?.[r.mode]);
}

export interface CrowdLine {
  /** 0..100 */
  percentile: number;
  text: string;
}

/** "Better than 73% of medium players" / "Top 12% of 3,412 players today". */
export function crowdLine(r: TrainerResult, crowd?: CrowdStats): CrowdLine | undefined {
  if (!crowd) return undefined;
  const p = crowdPercentile(r, crowd);
  if (r.daily) {
    if (p === undefined || p < 10) return undefined;
    const top = Math.max(1, Math.round(100 - p));
    const n = crowd.dailyPlayers;
    return { percentile: p, text: `Top ${top}%${n ? ` of ${n.toLocaleString()} players today` : " today"}` };
  }
  // A rank near the bottom only discourages; the progress block carries those runs instead.
  if (p === undefined || p < 10) return undefined;
  if (p >= 50) return { percentile: p, text: `Top ${Math.max(1, Math.round(100 - p))}% of ${r.difficulty} players` };
  return { percentile: p, text: `Better than ${Math.round(p)}% of ${r.difficulty} players` };
}

export interface Progress {
  /** Previous scores used for the chart (oldest → newest), max 12. */
  recent: number[];
  avg?: number;
  delta?: number;
  /** Clearly below the player's norm: show forgiving copy. */
  offRun: boolean;
}

export function progressOf(score: number, history: number[]): Progress {
  const recent = history.slice(-12);
  const last = history.slice(-10);
  if (!last.length) return { recent, offRun: false };
  const avg = last.reduce((a, b) => a + b, 0) / last.length;
  const delta = Math.round(score - avg);
  return { recent, avg: Math.round(avg), delta, offRun: last.length >= 2 && score < avg * 0.8 };
}

/** Up to two concrete things to work on, derived from the run's numbers. */
export function weakSpots(r: TrainerResult): string[] {
  const out: string[] = [];
  const acc = r.accuracy;
  const ttk = r.avgTimeToKillMs ?? 0;
  if (r.shots === 0) return ["No shots fired this run. Click to shoot — every hit counts."];
  switch (r.mode) {
    case "tracking":
      if ((r.headAccuracy ?? 0) < acc * 0.35) out.push(`Only ${pct(r.headAccuracy, 0)} of your time was on the head. Sit a few pixels higher: same tracking, more damage.`);
      if (acc < 0.55) out.push("You lose the bot when it changes direction. Relax your grip and let your arm follow; don't wait to react.");
      else if ((r.longestStreakMs ?? 0) < 2500) out.push(`Longest lock was ${sec(r.longestStreakMs)}. Aim to stay on through two direction changes in a row.`);
      break;
    case "airtrack":
      if (acc < 0.5) out.push("The target arcs: follow its curve, not straight lines. Smooth beats fast here.");
      if ((r.longestStreakMs ?? 0) < 2000) out.push(`Longest lock was ${sec(r.longestStreakMs)}. Try a lower sensitivity for smoother vertical tracking.`);
      break;
    case "flicks":
      if (acc < 0.7) out.push(`${pct(acc, 0)} accuracy: you're overflicking. Slow down 10% — misses cost more than speed earns.`);
      else if (acc > 0.92 && perSec(r) < 1.3) out.push("Very accurate. You can afford to push speed: click as soon as you're on the target.");
      break;
    case "headshots":
      if (ttk > 650) out.push(`${ttk}ms average reaction. Keep your crosshair at head height so you only move sideways.`);
      if (acc < 0.6) out.push(`${pct(acc, 0)} of your shots hit the head. Flick to the head, not the body, then correct.`);
      break;
    case "switching":
      if (ttk > 900) out.push(`${ttk}ms per kill. Commit to the closest target and move on the instant it drops.`);
      if (acc < 0.6) out.push("You drift off targets while draining them. Lower your speed for the hold, then flick.");
      break;
    case "precision":
      if (acc < 0.8) out.push(`${pct(acc, 0)} accuracy. Precision punishes misses: let the crosshair settle before you click.`);
      else if (ttk > 1100) out.push("Clean accuracy. Now trim the time between hits.");
      break;
    case "peeks": {
      const k = r.killsByLevel;
      const t = r.targetsByLevel;
      if (k && t) {
        const rows = (["low", "mid", "high"] as const).filter((l) => t[l] > 0).map((l) => ({ l, ratio: k[l] / t[l] }));
        const worst = rows.sort((a, b) => a.ratio - b.ratio)[0];
        if (worst && worst.ratio < 0.85) out.push(`Weak spot: ${worst.l} ground (${k[worst.l]}/${t[worst.l]}). Pre-aim where ${worst.l} peeks appear between spawns.`);
      }
      if (ttk > 700) out.push(`${ttk}ms average reaction. Hold your crosshair where the next peek is most likely, not in the middle.`);
      break;
    }
    case "arena":
      if ((r.livesLeft ?? 1) === 0) out.push("Bots reached you. Clear the closest first — red dots on the radar are the urgent ones.");
      else if ((r.breaches ?? 0) > 0) out.push(`${r.breaches} bot${r.breaches === 1 ? "" : "s"} got through. Check the radar between kills.`);
      if (r.hits && hsRate(r) < 0.25) out.push(`${pct(hsRate(r), 0)} headshots. Keep your crosshair at head height while you turn.`);
      break;
    case "strafe": {
      const all = (r.headHits ?? 0) + (r.bodyHits ?? 0);
      const head = all ? (r.headHits ?? 0) / all : 0;
      if (acc < 0.35) out.push(`${pct(acc, 0)} of your shots hit. Match the bot's speed first, then click: shoot when your crosshair moves with it, not after it.`);
      if (all && head < 0.3) out.push(`${pct(head, 0)} of your hits were on the head. Two headshots kill, four body shots: keep your crosshair at head height.`);
      if (ttk > 1200) out.push(`${ttk}ms from first hit to kill. Stay on the same bot until it drops instead of spreading damage.`);
      break;
    }
    case "spray":
      if ((r.sprays ?? 0) < (r.targets ?? 0)) out.push("Some sprays stopped before 30 bullets. Hold the trigger for the whole magazine: the late bullets are the drill.");
      if (acc < 0.5) out.push(`${pct(acc, 0)} of bullets 6+ hit. Pull down harder after bullet 5, then drag slightly left and right with the pattern.`);
      else if ((r.earlyHitRate ?? 0) < 0.7) out.push("The first bullets miss. Put the crosshair on the head before you click.");
      break;
    case "counter":
      if (acc < 0.7) out.push(`${pct(acc, 0)} of shots were stopped. Tap the opposite key, then click when the ring turns green.`);
      if (ttk > 900) out.push(`${ttk}ms per kill. Stop and shoot in one motion: tap, click.`);
      break;
    case "range":
      if (r.hits && hsRate(r) < 0.3) out.push(`${pct(hsRate(r), 0)} headshots. Aim at head height, not centre mass.`);
      if (acc < 0.45) out.push("Low accuracy: stop before you shoot. Tap the opposite key to counter-strafe for a perfect first shot.");
      break;
  }
  if (r.pauseCount > 1 && out.length < 2) out.push(`You paused ${r.pauseCount} times. Uninterrupted runs give a truer score.`);
  return out.slice(0, 2);
}

export type NextStep = { kind: "harder"; difficulty: Difficulty; label: string } | { kind: "again"; label: string };

/** What the primary button on a practice result should offer. */
export function nextStep(r: TrainerResult, prevBest: number | undefined, percentile: number | undefined): NextStep {
  const i = DIFFICULTIES.indexOf(r.difficulty);
  const harder = DIFFICULTIES[i + 1];
  const strong = percentile !== undefined ? percentile >= 80 : prevBest !== undefined && r.score > prevBest * 1.1;
  if (harder && strong && r.mode !== "range") return { kind: "harder", difficulty: harder, label: `Try ${harder} mode` };
  if (r.mode === "arena" && (r.livesLeft ?? 1) === 0) return { kind: "again", label: "Run it back" };
  if (prevBest !== undefined && r.score > prevBest) return { kind: "again", label: "Beat it again" };
  if (prevBest !== undefined && r.score >= prevBest * 0.9) return { kind: "again", label: `Again · ${(prevBest - r.score + 1).toLocaleString()} to best` };
  return { kind: "again", label: "Play again" };
}

/* ---------- score, built term by term (shown on the results screen) ---------- */

export interface ScoreTerm {
  /** e.g. "Hits", "Accuracy", "Speed bonus" */
  label: string;
  /** e.g. "84 × 100", "× 0.93", "+640" */
  text: string;
  /** Multiplies the running total instead of adding to it. */
  mul?: boolean;
  /** Running total after this term. The last one always equals the score. */
  total: number;
}

/** How the run's score is made, in the order it's built. */
export function scoreTerms(r: TrainerResult): ScoreTerm[] {
  const out: ScoreTerm[] = [];
  let total = 0;
  const add = (label: string, text: string, amount: number) => {
    total += amount;
    out.push({ label, text, total: Math.round(total) });
  };
  const mul = (label: string, k: number) => {
    total *= k;
    out.push({ label, text: `× ${k.toFixed(2)}`, mul: true, total: Math.round(total) });
  };
  const sec = (ms?: number) => `${((ms ?? 0) / 1000).toFixed(1)}s`;
  const hits = r.hits ?? 0;
  const hs = r.headshots ?? 0;
  switch (r.mode) {
    case "tracking": {
      const head = r.headMs ?? 0;
      const body = Math.max(0, (r.onTargetMs ?? 0) - head);
      add("On body", `${sec(body)} × 100`, (body / 1000) * 100);
      add("On head", `${sec(head)} × 400`, (head / 1000) * 400);
      break;
    }
    case "airtrack":
      add("On target", `${sec(r.onTargetMs)} × 100`, ((r.onTargetMs ?? 0) / 1000) * 100);
      break;
    case "flicks":
      add("Hits", `${hits} × 100`, hits * 100);
      if (hits) mul("Accuracy", r.accuracy);
      break;
    case "precision":
      add("Hits", `${hits} × 100`, hits * 100);
      if (hits) mul("Accuracy²", r.accuracy * r.accuracy);
      break;
    case "switching":
      add("Kills", `${hits} × 100`, hits * 100);
      break;
    case "headshots": {
      const body = Math.max(0, hits - hs);
      add("Headshots", `${hs} × 100`, hs * 100);
      if (body) add("Body hits", `${body} × 10`, body * 10);
      break;
    }
    case "peeks":
      add("Kills", `${hits} × 100`, hits * 100);
      if (hs) add("Headshots", `${hs} × 50`, hs * 50);
      break;
    case "strafe":
      add("Damage", `${(r.headHits ?? 0)} × 50 + ${(r.bodyHits ?? 0)} × 25`, (r.headHits ?? 0) * 50 + (r.bodyHits ?? 0) * 25);
      add("Kills", `${hits} × 50`, hits * 50);
      break;
    case "spray":
      add("Hits", `${hits} × 10–15`, r.score);
      break;
    case "counter":
      add("Kills", `${hits} × 100`, hits * 100);
      if (hs) add("Headshots", `${hs} × 50`, hs * 50);
      break;
    case "arena":
      add("Kills", `${hits} × 100`, hits * 100);
      if (hs) add("Headshots", `${hs} × 50`, hs * 50);
      break;
    case "range": {
      const perMin = r.durationMs ? (hits * 60000) / r.durationMs : 0;
      add("Kills / min", `${perMin.toFixed(1)} × 100`, r.score);
      break;
    }
  }
  // Speed bonuses (Headshots, Peeks) and rounding: whatever is left makes the total exact.
  const rest = r.score - Math.round(total);
  if (Math.abs(rest) >= 5 && (r.mode === "headshots" || r.mode === "peeks" || r.mode === "counter")) add("Speed bonus", `+${rest.toLocaleString()}`, rest);
  if (!out.length) out.push({ label: "Score", text: r.score.toLocaleString(), total: r.score });
  out[out.length - 1].total = r.score;
  return out;
}

/* ---------- colour-coded stats (same heat scale as the score: grey → green → yellow → red → purple) ---------- */

const HEAT5 = ["#8e8e9a", "#2fff00", "#ffc23d", "#ff4d4d", "#c86bff"];
const band = (v: number, cuts: number[]) => HEAT5[cuts.filter((c) => v >= c).length];

/**
 * Colour for one stat tile. Accuracy-type stats use their own %, times use speed bands (faster = hotter),
 * volume stats (hits, kills, rate) follow the run's overall percentile.
 */
export function statColor(label: string, r: TrainerResult, runPercentile: number): string {
  const l = label.toLowerCase();
  if (l.includes("accuracy") || l === "on target") return band(r.accuracy * 100, [50, 70, 85, 93]);
  if (l.includes("head time")) return band((r.headAccuracy ?? 0) * 100, [10, 25, 40, 55]);
  if (l.includes("avg") || l.includes("reaction")) {
    const ms = r.avgTimeToKillMs ?? 0;
    if (!ms) return HEAT5[0];
    return HEAT5[4 - [350, 500, 700, 1000].filter((c) => ms >= c).length];
  }
  if (l.includes("longest")) return band((r.longestStreakMs ?? 0) / 1000, [1, 2, 3, 5]);
  if (l.includes("lives") || l === "shots" || l === "difficulty" || l === "time") return "#ffffff";
  return band(runPercentile, [20, 60, 78, 92]);
}

/** The accuracy figure shown on the score card, labelled for the mode. */
export function accuracyLine(r: TrainerResult): { label: string; value: number } {
  const label = r.mode === "tracking" || r.mode === "airtrack" || r.mode === "switching" ? "On target" : r.mode === "headshots" ? "HS accuracy" : "Accuracy";
  return { label, value: r.accuracy };
}
