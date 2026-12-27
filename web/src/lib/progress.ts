import "server-only";
import { db } from "./db";
import type { Detector, MatchSummary } from "./matches";
import { CATALOG, MIN_SEVERITY, ORDER, drillHref, rankScore } from "./problems";
import { sensHistory } from "./setup-store";

// Step 7: before/after. Everything here comes from data the site already stores (parsed matches, sens tests,
// trainer runs). No AI calls, no new tracking.

export type Point = { at: string; v: number; label?: string };
export type Series = { id: string; title: string; unit: string; better: "up" | "down"; points: Point[]; note?: string };
export type Compare = { id: string; title: string; before: number | null; now: number | null; unit: string; better: "up" | "down"; digits: number };

export interface Challenge {
  startedAt: string;
  revealed: boolean;
  before: number; // matches before the start
  after: number; // matches since
  /** Only after the reveal (never sent to the page before: no spoilers). */
  result?: { passed: boolean; coachBefore: number | null; coachAfter: number | null; better: number; worse: number; same: number; checks: number };
}

/** One trainer mode the match problems point to, with how much it has been played. */
export interface FocusDrill {
  mode: string;
  label: string;
  /** Daily goal in runs (one run is about a minute). */
  goal: number;
  runsToday: number;
  runsWeek: number;
  runs: number;
  lastAt: string | null;
  /** Scores at the difficulty of the latest run, so easy and hard runs are never mixed. */
  difficulty: string | null;
  firstScore: number | null;
  bestScore: number | null;
  lastScore: number | null;
  href: string;
}

/** A problem from the recent matches, worst first, with the drills that train it. */
export interface Focus {
  id: string;
  title: string;
  /** The real number, averaged over the recent matches (e.g. "34%"). */
  value: string;
  /** 0–100, higher is better (same scale as the 8 checks chart). */
  score: number;
  /** In how many of the recent matches this was a problem. */
  hits: number;
  seen: number;
  /** Score in the latest match minus the average of the ones before (null with one match). */
  trend: number | null;
  fix: string;
  inGame: string;
  drills: FocusDrill[];
  /** Drills that also train this, already shown under a worse problem above. */
  also: string[];
}

export interface TrainerMode {
  id: string;
  title: string;
  runs: number;
  runsWeek: number;
  lastAt: string;
  difficulty: string;
  firstScore: number;
  bestScore: number;
  lastScore: number;
}

export interface Progress {
  /** What to train next, from the recent matches (before the challenge while it runs: no spoilers). */
  focus: Focus[];
  /** How many matches the focus is based on. */
  focusFrom: number;
  /** Every mode played, most played first. */
  trainerModes: TrainerMode[];
  challenge: Challenge | null;
  matches: number;
  firstAt: string | null;
  compare: Compare[];
  rating: Series | null;
  coach: Series | null;
  detectors: Series[];
  sens: Series | null;
  trainer: Series[];
}

/** 0 (bad) … 100 (good) from the parser's calibrated severities; only detectors with enough data count. */
export function coachScore(s: MatchSummary): number | null {
  const sev = s.detectors.filter((d) => d.enough_data && d.severity != null).map((d) => d.severity as number);
  if (sev.length < 3) return null;
  return Math.round(100 * (1 - sev.reduce((a, b) => a + b, 0) / sev.length));
}

const avg = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Before = the first matches, now = the latest ones (up to 3 each, never overlapping). */
function split<T>(xs: T[]): [T[], T[]] {
  if (xs.length < 2) return [xs, []];
  const k = Math.min(3, Math.floor(xs.length / 2));
  return [xs.slice(0, k), xs.slice(-k)];
}

const MODE_NAME: Record<string, string> = {
  tracking: "Tracking", flicks: "Flicks", headshots: "Headshots", airtrack: "Air Track", switching: "Switching",
  precision: "Precision", peeks: "Peeks", range: "Range", arena: "Arena", strafe: "Strafe",
  spray: "Spray Control", counter: "Counter-Strafe",
};

export function progressData(steamid: string): Progress {
  const rows = db()
    .prepare(
      `SELECT m.id, m.map, m.summary, COALESCE(a.played_at, m.finished_at, m.created_at) AS at
       FROM matches m LEFT JOIN auto_fetch a ON a.match_id = m.id AND a.steamid = m.steamid
       WHERE m.steamid = ? AND m.status = 'done' AND m.summary IS NOT NULL
       ORDER BY at ASC`,
    )
    .all(steamid) as { id: string; map: string | null; summary: string; at: string }[];
  const ms = rows.map((r) => ({ id: r.id, map: r.map, at: r.at, s: JSON.parse(r.summary) as MatchSummary }));
  const mapLabel = (m: { map: string | null; s: MatchSummary }) =>
    `${(m.map ?? "?").replace(/^de_/, "")} ${m.s.score.won}-${m.s.score.lost}`;

  // Premier rating: the rating after each match (what the game showed when it ended).
  const ratingPts: Point[] = ms
    .filter((m) => m.s.rank?.type === "premier" && (m.s.rank.after ?? m.s.rank.before))
    .map((m) => ({ at: m.at, v: (m.s.rank!.after ?? m.s.rank!.before)!, label: mapLabel(m) }));
  const coachPts: Point[] = ms.flatMap((m) => {
    const v = coachScore(m.s);
    return v == null ? [] : [{ at: m.at, v, label: mapLabel(m) }];
  });

  const detectors: Series[] = Object.entries(CATALOG).map(([id, c]) => ({
    id,
    title: c.title,
    unit: "",
    better: "up" as const,
    note: c.explain,
    points: ms.flatMap((m) => {
      const d = m.s.detectors.find((x) => x.id === id);
      if (!d || !d.enough_data || d.severity == null) return [];
      return [{ at: m.at, v: Math.round(100 * (1 - d.severity)), label: d.value == null ? mapLabel(m) : `${c.format(d)} · ${mapLabel(m)}` }];
    }),
  }));

  // The challenge: matches before the start are "before", matches since are "after".
  const ch = db().prepare("SELECT started_at, revealed_at FROM challenge WHERE steamid = ?").get(steamid) as
    | { started_at: string; revealed_at: string | null }
    | undefined;
  const isAfter = (m: { at: string }) => !!ch && Date.parse(m.at) >= Date.parse(ch.started_at);
  const [b, n] = ch ? [ms.filter((m) => !isAfter(m)), ms.filter(isAfter)] : split(ms);
  let challenge: Challenge | null = null;
  if (ch) {
    challenge = { startedAt: ch.started_at, revealed: !!ch.revealed_at, before: b.length, after: n.length };
    if (ch.revealed_at) {
      const det = (xs: typeof ms, id: string) =>
        avg(xs.map((m) => m.s.detectors.find((d) => d.id === id)).map((d) => (d && d.enough_data && d.severity != null ? 100 * (1 - d.severity) : null)));
      let better = 0, worse = 0, same = 0;
      for (const id of Object.keys(CATALOG)) {
        const x = det(b, id), y = det(n, id);
        if (x == null || y == null) continue;
        if (y - x > 3) better++;
        else if (x - y > 3) worse++;
        else same++;
      }
      const coachBefore = avg(b.map((m) => coachScore(m.s)));
      const coachAfter = avg(n.map((m) => coachScore(m.s)));
      challenge.result = {
        passed: coachBefore != null && coachAfter != null && coachAfter > coachBefore && better >= worse,
        coachBefore: coachBefore == null ? null : Math.round(coachBefore),
        coachAfter: coachAfter == null ? null : Math.round(coachAfter),
        better, worse, same, checks: better + worse + same,
      };
    }
  }
  const hidden = !!ch && !ch.revealed_at; // running: hide everything that would show the "after"
  const pick = (xs: typeof ms, f: (s: MatchSummary) => number | null | undefined) => avg(xs.map((m) => f(m.s)));
  const kd = (s: MatchSummary) => (s.player.deaths ? s.player.kills / s.player.deaths : s.player.kills);
  const [rb, rn] = ch ? [ratingPts.filter((p) => !isAfter(p)), ratingPts.filter(isAfter)] : split(ratingPts);
  const compare: Compare[] = [
    { id: "coach", title: "Coach score", before: pick(b, coachScore), now: pick(n, coachScore), unit: "", better: "up", digits: 0 },
    { id: "rating", title: "Premier rating", before: avg(rb.map((p) => p.v)), now: avg(rn.map((p) => p.v)), unit: "", better: "up", digits: 0 },
    { id: "adr", title: "ADR", before: pick(b, (s) => s.player.adr), now: pick(n, (s) => s.player.adr), unit: "", better: "up", digits: 0 },
    { id: "kd", title: "K/D", before: pick(b, kd), now: pick(n, kd), unit: "", better: "up", digits: 2 },
    { id: "hs", title: "Headshot %", before: pick(b, (s) => s.player.hs_pct), now: pick(n, (s) => s.player.hs_pct), unit: "%", better: "up", digits: 0 },
    { id: "reaction", title: "Reaction time", before: pick(b, (s) => s.player.reaction_ms), now: pick(n, (s) => s.player.reaction_ms), unit: " ms", better: "down", digits: 0 },
  ];

  const sensRows = sensHistory(steamid, 50).reverse();
  const sens: Series | null = sensRows.length
    ? {
        id: "sens",
        title: "Sensitivity",
        unit: "",
        better: "up",
        points: [
          { at: sensRows[0].createdAt, v: sensRows[0].oldSens, label: "before the first test" },
          ...sensRows.map((r) => ({ at: r.createdAt, v: r.newSens, label: `test result (was ${r.oldSens})` })),
        ],
      }
    : null;

  // Trainer: best score per mode per day (warm-ups and dailies left out, like the trainer's own chart).
  const tr = db()
    .prepare(
      `SELECT mode, substr(finished_at, 1, 10) AS day, MAX(score) AS best FROM trainer_results
       WHERE steamid = ? AND warmup = 0 AND daily = 0 GROUP BY mode, day ORDER BY day ASC`,
    )
    .all(steamid) as { mode: string; day: string; best: number }[];
  const byMode = new Map<string, Point[]>();
  for (const r of tr) byMode.set(r.mode, [...(byMode.get(r.mode) ?? []), { at: r.day, v: r.best }]);
  const trainer: Series[] = [...byMode.entries()]
    .filter(([, pts]) => pts.length >= 1)
    .sort((x, y) => y[1].length - x[1].length)
    .map(([mode, pts]) => ({ id: mode, title: MODE_NAME[mode] ?? mode, unit: "", better: "up", points: pts }));

  // Every trainer run (warm-ups left out), for the play counts and the focus drills.
  const runs = db()
    .prepare(
      `SELECT mode, difficulty, score, finished_at AS at FROM trainer_results
       WHERE steamid = ? AND warmup = 0 ORDER BY finished_at ASC`,
    )
    .all(steamid) as { mode: string; difficulty: string; score: number; at: string }[];
  // "Today" and "this week" in the PC's own time zone (the site runs on the player's PC).
  const localDay = (at: string) => new Date(at).toLocaleDateString("en-CA");
  const today = localDay(new Date().toISOString());
  const weekAgo = Date.now() - 7 * 86400000;
  const modeStats = (mode: string) => {
    const all = runs.filter((r) => r.mode === mode);
    const last = all[all.length - 1];
    const same = last ? all.filter((r) => r.difficulty === last.difficulty) : [];
    return {
      runs: all.length,
      runsToday: all.filter((r) => localDay(r.at) === today).length,
      runsWeek: all.filter((r) => Date.parse(r.at) >= weekAgo).length,
      lastAt: last?.at ?? null,
      difficulty: last?.difficulty ?? null,
      firstScore: same[0]?.score ?? null,
      bestScore: same.length ? Math.max(...same.map((r) => r.score)) : null,
      lastScore: last?.score ?? null,
    };
  };
  const trainerModes: TrainerMode[] = [...new Set(runs.map((r) => r.mode))]
    .map((mode) => {
      const s = modeStats(mode);
      return {
        id: mode,
        title: MODE_NAME[mode] ?? mode,
        runs: s.runs,
        runsWeek: s.runsWeek,
        lastAt: s.lastAt!,
        difficulty: s.difficulty!,
        firstScore: s.firstScore!,
        bestScore: s.bestScore!,
        lastScore: s.lastScore!,
      };
    })
    .sort((x, y) => y.runs - x.runs || Date.parse(y.lastAt) - Date.parse(x.lastAt));

  // What to train next: the worst problems over the last 5 matches (while the challenge runs, only the matches
  // before it, so the page never hints at how the new matches went).
  const pool = (hidden ? b : ms).slice(-5);
  const focus: Focus[] = Object.keys(CATALOG)
    .map((id) => {
      const per = pool
        .map((m) => m.s.detectors.find((d) => d.id === id))
        .filter((d): d is Detector => !!d && d.enough_data && d.severity != null && d.value != null);
      if (!per.length) return null;
      const sev = per.reduce((a, d) => a + d.severity!, 0) / per.length;
      return { id, per, sev };
    })
    .filter((x): x is { id: string; per: Detector[]; sev: number } => !!x && x.sev >= MIN_SEVERITY)
    .sort(
      (x, y) => rankScore({ id: y.id, severity: y.sev }) - rankScore({ id: x.id, severity: x.sev }) || ORDER.indexOf(x.id) - ORDER.indexOf(y.id),
    )
    .slice(0, 3)
    .map(({ id, per, sev }) => {
      const c = CATALOG[id];
      // Format the average like a single match: the value (and economy's count) averaged.
      const mean: Detector = { ...per[per.length - 1], value: per.reduce((a, d) => a + d.value!, 0) / per.length };
      if (id === "economy") mean.mistakes = Math.round(per.reduce((a, d) => a + Number(d.mistakes ?? 0), 0) / per.length);
      const scoreOf = (d: Detector) => 100 * (1 - d.severity!);
      const earlier = per.slice(0, -1);
      return {
        id,
        title: c.title,
        value: c.format(mean),
        score: Math.round(100 * (1 - sev)),
        hits: per.filter((d) => d.severity! >= MIN_SEVERITY).length,
        seen: per.length,
        trend: earlier.length ? Math.round(scoreOf(per[per.length - 1]) - earlier.reduce((a, d) => a + scoreOf(d), 0) / earlier.length) : null,
        fix: c.fix,
        inGame: c.inGame,
        drills: c.drills.map((d) => ({ mode: d.mode, label: d.label, goal: d.minutes, href: drillHref([d]), ...modeStats(d.mode) })),
        also: [] as string[],
      };
    });
  // A drill shows once, under the worst problem it trains; later problems name it instead of repeating it
  // (two tiles for one mode would show two different daily goals).
  const shown = new Map<string, FocusDrill>();
  for (const f of focus) {
    const keep: FocusDrill[] = [];
    for (const d of f.drills) {
      const first = shown.get(d.mode);
      if (first) {
        first.goal = Math.max(first.goal, d.goal);
        f.also.push(first.label);
      } else {
        shown.set(d.mode, d);
        keep.push(d);
      }
    }
    f.drills = keep;
  }

  const cut = <T extends { at: string }>(pts: T[]) => (hidden ? pts.filter((p) => Date.parse(p.at) < Date.parse(ch!.started_at)) : pts);
  return {
    focus,
    focusFrom: pool.length,
    trainerModes,
    challenge,
    matches: ms.length,
    firstAt: ms[0]?.at ?? null,
    compare: hidden ? compare.map((c) => ({ ...c, now: null })) : compare,
    rating: ratingPts.length ? { id: "rating", title: "Premier rating", unit: "", better: "up", points: cut(ratingPts) } : null,
    coach: coachPts.length ? { id: "coach", title: "Coach score", unit: "", better: "up", points: cut(coachPts) } : null,
    detectors: detectors.map((d) => ({ ...d, points: cut(d.points) })),
    sens,
    trainer,
  };
}
