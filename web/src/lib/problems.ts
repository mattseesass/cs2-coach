import { PROBLEM_LINES, REPORT_LINES, pick } from "./roast";
import type { Detector, MatchRow } from "./matches";
import type { Mode } from "@/components/aim-trainer/types";

// Turns the parser's detectors into the "top 3 problems" card and a daily routine. Rule-based, no AI cost.
// Severity (0 good … 1 bad) comes from the parser's calibrated thresholds; this file only ranks and words it.

export interface Drill {
  mode: Mode;
  label: string;
  minutes: number;
}

interface Catalog {
  title: string;
  /** What the number means, in plain words. */
  explain: string;
  format: (d: Detector) => string;
  fix: string;
  drills: Drill[];
  /** A task for the next real match or an offline server. */
  inGame: string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export const CATALOG: Record<string, Catalog> = {
  crosshair_placement: {
    title: "Crosshair placement",
    explain: "How far your crosshair is from the enemy's head at the moment they come into view (median).",
    format: (d) => `${d.value!.toFixed(1)}°`,
    fix: "Walk with your crosshair at head height, on the next spot an enemy can appear. Not on the floor, not on the wall you already cleared.",
    drills: [
      { mode: "peeks", label: "Peeks", minutes: 5 },
      { mode: "counter", label: "Counter-Strafe", minutes: 3 },
    ],
    inGame: "On an offline server, walk your main map once and stop at every corner: is the crosshair already on head height?",
  },
  time_to_damage: {
    title: "Slow first damage",
    explain: "Time from an enemy coming into view to your first damage on them (median).",
    format: (d) => `${Math.round(d.value!)} ms`,
    fix: "Pre-aim the spots enemies hold, so you only need a small flick. Shoot when the crosshair is on them, not after a second look.",
    drills: [
      { mode: "flicks", label: "Flicks", minutes: 5 },
      { mode: "headshots", label: "Headshots", minutes: 3 },
    ],
    inGame: "One deathmatch: one tap per enemy, at the head. No spraying.",
  },
  moving_shots: {
    title: "Shooting while moving",
    explain: "Share of your shots fired while you moved too fast to be accurate.",
    format: (d) => pct(d.value!),
    fix: "Counter-strafe: tap the opposite movement key, then shoot. Stop first, then click.",
    drills: [
      { mode: "counter", label: "Counter-Strafe", minutes: 5 },
      { mode: "strafe", label: "Strafe", minutes: 3 },
    ],
    inGame: "One deathmatch where you only shoot after a counter-strafe. Slow is fine.",
  },
  spray: {
    title: "Spray control",
    explain: "Hit rate of bullet 6 and later in your sprays with rifles and SMGs.",
    format: (d) => pct(d.value!),
    fix: "Burst 3–5 bullets at range. Up close, pull down and slightly left/right like the pattern. Learn the first 10 bullets of the AK and M4.",
    drills: [
      { mode: "spray", label: "Spray Control", minutes: 5 },
      { mode: "range", label: "Range", minutes: 3 },
    ],
    inGame: "Offline server: 30 sprays at a wall at 10 m. Keep the holes in a small group.",
  },
  untraded_deaths: {
    title: "Dying alone",
    explain: "Share of your deaths where no teammate killed your killer within 3 seconds.",
    format: (d) => pct(d.value!),
    fix: "Play close enough to a teammate that they can trade you. If you go alone, go for info and live.",
    drills: [],
    inGame: "Next match: before you peek, check the minimap. Is a teammate close enough to trade?",
  },
  dry_deaths: {
    title: "Dry peeks",
    explain: "Share of your deaths with no flash, smoke, HE or molly from you or a teammate nearby in the 3 seconds before.",
    format: (d) => pct(d.value!),
    fix: "Take fights with utility. Flash for yourself, or ask for a flash and peek on it.",
    drills: [],
    inGame: "Learn one pop-flash for your favourite spot on your main map. Use it every round you play there.",
  },
  wasted_utility: {
    title: "Wasted utility",
    explain: "Share of your flashes, HEs and mollies that blinded or hurt no enemy. Smokes are not judged.",
    format: (d) => pct(d.value!),
    fix: "Throw utility at a spot an enemy holds, not just in their direction. Fewer, better grenades.",
    drills: [],
    inGame: "Offline server: learn 2 flashes and 1 molly for one site. Then use only those.",
  },
  economy: {
    title: "Economy",
    explain: "Rounds where you bought while the team saved, or saved while the team bought.",
    format: (d) => `${d.mistakes ?? 0} rounds`,
    fix: "Buy with the team. If they save, you save, unless the team calls otherwise.",
    drills: [],
    inGame: "Next match: check your teammates' money in the buy menu before you buy.",
  },
};

// Tie-break order when severities are equal: mechanics the trainer can fix first.
export const ORDER = Object.keys(CATALOG);
export const MIN_SEVERITY = 0.35;
// Trades, dry peeks and utility depend on teammates and the round, and are high even for pros: rank them a bit
// lower so a clear aim or movement problem comes first. Checked on 50 players (parser/calibration_report.py).
const RANK_WEIGHT: Record<string, number> = { untraded_deaths: 0.75, dry_deaths: 0.8, wasted_utility: 0.7, economy: 0.9 };
export const rankScore = (d: Pick<Detector, "id" | "severity">) => (d.severity ?? 0) * (RANK_WEIGHT[d.id] ?? 1);

export interface Problem {
  id: string;
  title: string;
  value: string;
  severity: number;
  roast: string;
  explain: string;
  fix: string;
  drills: Drill[];
  inGame: string;
  sample: number;
}

export interface StatLine {
  id: string;
  title: string;
  value: string | null;
  severity: number | null;
  enough: boolean;
  sample: number;
  explain: string;
}

export interface Report {
  headline: string;
  problems: Problem[];
  stats: StatLine[];
  routine: { label: string; minutes: number; href?: string }[];
  thin: boolean;
}

function fill(line: string, d: Detector, value: string) {
  const n = Number(d[COUNT_FIELD[d.id] ?? ""] ?? 0);
  return line
    .replaceAll("{v}", value)
    .replaceAll("{n}", String(n))
    .replaceAll("{s}", String(d.sample))
    .replaceAll("{k}", String(Math.max(0, d.sample - n)));
}

/** Which extra parser field holds the "how many" count for each detector. */
const COUNT_FIELD: Record<string, string> = {
  economy: "mistakes",
  spray: "hits",
  moving_shots: "moving",
  untraded_deaths: "untraded",
  dry_deaths: "dry",
  wasted_utility: "wasted",
};

export const drillHref = (drills: Drill[]) => `/train?focus=${drills.map((d) => d.mode).join(",")}`;

export function problemsFor(match: Pick<MatchRow, "id" | "summary">): Report {
  const dets = match.summary?.detectors ?? [];
  const stats: StatLine[] = dets
    .filter((d) => CATALOG[d.id])
    .map((d) => ({
      id: d.id,
      title: CATALOG[d.id].title,
      value: d.value == null ? null : CATALOG[d.id].format(d),
      severity: d.severity,
      enough: d.enough_data,
      sample: d.sample,
      explain: CATALOG[d.id].explain,
    }));
  const ranked = dets
    .filter((d) => CATALOG[d.id] && d.enough_data && d.value != null && (d.severity ?? 0) >= MIN_SEVERITY)
    .sort((a, b) => rankScore(b) - rankScore(a) || ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
    .slice(0, 3);
  const problems: Problem[] = ranked.map((d) => {
    const c = CATALOG[d.id];
    const value = c.format(d);
    return {
      id: d.id,
      title: c.title,
      value,
      severity: d.severity ?? 0,
      // When a detector counts things, the {n}/{s} lines read better than a bare percentage.
      roast: fill(pick(PROBLEM_LINES[d.id], `${match.id}:${d.id}`), d, value),
      explain: c.explain,
      fix: c.fix,
      drills: c.drills,
      inGame: c.inGame,
      sample: d.sample,
    };
  });
  const thin = dets.filter((d) => d.enough_data).length < 4;

  // Routine: about 20 minutes. Warm-up, then the drills for the worst mechanical problems, then one in-game task.
  const routine: Report["routine"] = [{ label: "Warm-up: Flicks", minutes: 3, href: drillHref([{ mode: "flicks", label: "", minutes: 0 }]) }];
  const seen = new Set<Mode>(["flicks"]);
  for (const p of problems) {
    for (const d of p.drills) {
      if (seen.has(d.mode) || routine.length >= 4) continue;
      seen.add(d.mode);
      routine.push({ label: `${d.label} (for ${p.title.toLowerCase()})`, minutes: d.minutes, href: drillHref([d]) });
    }
  }
  if (routine.length < 3) routine.push({ label: "Tracking", minutes: 3, href: drillHref([{ mode: "tracking", label: "", minutes: 0 }]) });
  if (problems[0]) routine.push({ label: problems[0].inGame, minutes: 10 });

  return {
    headline: problems.length ? problems[0].roast : thin ? REPORT_LINES.thin : REPORT_LINES.clean,
    problems,
    stats,
    routine,
    thin,
  };
}
