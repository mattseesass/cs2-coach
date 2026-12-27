import "server-only";
import { z } from "zod";
import { askStructured, BudgetError, type Backend } from "./claude";
import { db, now } from "./db";
import { mapInfo, placeAt } from "./mapgeo";
import { matchDetail, type MatchRow } from "./matches";
import { problemsFor } from "./problems";

// Claude match review: the parser's facts for 5-8 key rounds go to Claude, which writes what happened, the
// mistake and the fix per round, plus the patterns across the match. Rules pick the rounds; Claude only words them.

const TICKRATE = 64;

// ---------------------------------------------------------------- parser output (the parts used here)

type Kill = { tick: number; victim: string | null; weapon: string; headshot: boolean };
type Death = { tick: number; killer_name: string | null; weapon: string; traded: boolean; team_utility_before: boolean; nearest_teammate_units: number | null };
type RoundRow = {
  number: number; side: "T" | "CT" | null; won: boolean | null; kills: Kill[]; death: Death | null; damage: number;
  utility: { kind: string; tick: number; useful: boolean | null }[];
  econ: { equip: number; team_avg_equip: number; money_before: number; mistake: string | null } | null;
  start_tick: number; end_tick: number;
};
type Frame = [number, (string | number)[][]];
type ReplayRound = {
  number: number; frames: Frame[];
  deaths: { tick: number; victim: string | null; killer: string | null; weapon: string; headshot: boolean; pos: number[]; killer_pos?: number[] }[];
  utility: { kind: string; tick: number; by: string | null; pos: number[] }[];
};
type Detail = {
  map: string | null; rounds: RoundRow[]; player: { steamid: string; name: string | null };
  replay: { step: number; players: Record<string, { name: string | null }>; rounds: ReplayRound[] };
};

// ---------------------------------------------------------------- key rounds

export interface Moment {
  id: string;
  tick: number;
  label: string;
}
export interface KeyRound {
  number: number;
  why: string[];
  facts: string;
  moments: Moment[];
}

function frameAt(rr: ReplayRound | undefined, tick: number): Frame | null {
  if (!rr?.frames.length) return null;
  let best = rr.frames[0];
  for (const f of rr.frames) if (f[0] <= tick) best = f;
  return best;
}

export function keyRounds(d: Detail): KeyRound[] {
  const m = mapInfo(d.map);
  const me = d.player.steamid;
  const names = d.replay.players;
  const name = (sid: string | null) => (sid && names[sid]?.name) || "someone";
  let won = 0;
  let lost = 0;
  const scored: (KeyRound & { score: number })[] = [];
  for (const r of d.rounds) {
    const rr = d.replay.rounds.find((x) => x.number === r.number);
    const secs = (t: number) => Math.round((t - r.start_tick) / TICKRATE);
    const why: string[] = [];
    let score = 0;
    const lines: string[] = [];
    const moments: Moment[] = [];
    lines.push(`Round ${r.number} (${r.side ?? "?"} side, score before ${won}-${lost}, ${r.won == null ? "result unknown" : r.won ? "WON" : "LOST"})`);
    if (r.econ) {
      lines.push(`  Buy: your equipment $${r.econ.equip}, team average $${r.econ.team_avg_equip}, money before buying $${r.econ.money_before}${r.econ.mistake ? ` - ECONOMY MISTAKE: ${r.econ.mistake}` : ""}`);
      if (r.econ.mistake) { score += 2; why.push("economy"); }
    }
    for (const k of r.kills) {
      const dv = rr?.deaths.find((x) => x.tick === k.tick && names[x.victim ?? ""]?.name === k.victim);
      lines.push(`  ${secs(k.tick)}s: you killed ${k.victim ?? "?"} with ${k.weapon}${k.headshot ? " (headshot)" : ""}${placeAt(m, dv?.pos) ? ` at ${placeAt(m, dv?.pos)}` : ""}`);
      moments.push({ id: `k${k.tick}`, tick: k.tick, label: `kill on ${k.victim ?? "?"}` });
    }
    if (r.kills.length >= 3) { score += 3; why.push(`${r.kills.length} kills`); }
    else if (r.kills.length === 2 && r.won) { score += 1; why.push("2 kills in a won round"); }
    for (const u of r.utility) {
      const pos = rr?.utility.find((x) => x.tick === u.tick && x.by === me)?.pos;
      const at = placeAt(m, pos);
      lines.push(`  ${secs(u.tick)}s: your ${u.kind}${at ? ` landed at ${at}` : ""}${u.useful == null ? "" : u.useful ? " - hit/blinded an enemy" : " - hit nobody"}`);
    }
    if (r.death) {
      const dv = rr?.deaths.find((x) => x.victim === me && Math.abs(x.tick - r.death!.tick) <= 1);
      const f = frameAt(rr, r.death.tick);
      const myTeam = f?.[1].find((p) => p[0] === me)?.[1];
      const alive = f && myTeam != null ? { mates: f[1].filter((p) => p[1] === myTeam && p[0] !== me).length, enemies: f[1].filter((p) => p[1] !== myTeam).length } : null;
      const t = secs(r.death.tick);
      const where = placeAt(m, dv?.pos);
      const from = placeAt(m, dv?.killer_pos);
      lines.push(
        `  ${t}s: YOU DIED${where ? ` at ${where}` : ""} to ${r.death.killer_name ?? "?"} (${r.death.weapon})${from ? ` who was at ${from}` : ""}. ` +
          `${r.death.traded ? "A teammate traded you." : "Nobody traded you."} ` +
          `${r.death.team_utility_before ? "Team utility was used near you just before." : "No utility near you in the 3 s before."} ` +
          `${r.death.nearest_teammate_units != null ? `Nearest teammate ${Math.round(r.death.nearest_teammate_units / 52.5)} m away.` : "No teammate alive near you."}` +
          `${alive ? ` Alive at that moment (not counting you): ${alive.mates} teammates vs ${alive.enemies} enemies.` : ""}`,
      );
      moments.push({ id: `d${r.death.tick}`, tick: r.death.tick, label: "your death" });
      if (!r.death.traded && r.won === false) { score += 3; why.push("untraded death in a lost round"); }
      else if (!r.death.traded) score += 1;
      if (r.damage === 0) { score += 2; why.push("died without damage"); }
      if (!r.death.team_utility_before) score += 1;
      if (t < 20) { score += 1; why.push("died early"); }
      if (alive && alive.mates === 0 && alive.enemies >= 1 && r.kills.length) { score += 2; why.push("clutch attempt"); }
    } else {
      lines.push(`  You survived the round.`);
    }
    lines.push(`  Your damage this round: ${r.damage}`);
    if (r.won === true) won++;
    else if (r.won === false) lost++;
    scored.push({ number: r.number, why, facts: lines.join("\n"), moments, score });
  }
  const pick = scored.filter((s) => s.moments.length).sort((a, b) => b.score - a.score || a.number - b.number);
  const chosen = pick.filter((s, i) => i < 8 && (i < 5 || s.score >= 3));
  return chosen.sort((a, b) => a.number - b.number).map(({ score: _s, ...k }) => k);
}

// ---------------------------------------------------------------- Claude

export const ReviewSchema = z.object({
  headline: z.string().describe("One deadpan line about the whole match, built on a real number from the facts."),
  rounds: z.array(
    z.object({
      round: z.number().int().describe("Round number, one of the key rounds given."),
      title: z.string().describe("3-6 words, what this round was about."),
      verdict: z.enum(["mistake", "good", "unlucky"]),
      what_happened: z.string().describe("1-2 short sentences, only facts from the data."),
      mistake: z.string().describe("The decision that cost the round or the fight. For a good round: what made it work."),
      fix: z.string().describe("One concrete thing to do next time, in the imperative."),
      roast: z.string().describe("One short funny line about the play (never the person)."),
      pause_moment: z.string().describe("The id of the moment to pause the replay on, from that round's moment list."),
    }),
  ),
  patterns: z.array(z.string()).describe("2-3 habits that repeat across these rounds, each one sentence."),
  focus: z.string().describe("The one thing to work on next match, one sentence."),
});
type ReviewOut = z.infer<typeof ReviewSchema>;
export type ReviewRound = ReviewOut["rounds"][number] & { pause_tick: number };
export type Review = Omit<ReviewOut, "rounds"> & { rounds: ReviewRound[] };

const SYSTEM = `You are CS2 Coach, a brutally honest Counter-Strike 2 coach with the delivery of a tired teammate. Deadpan, short, a bit disappointed, never cruel.

You review key rounds of one player's match. The facts come from the demo file: positions, kills, deaths, trades, utility and money. Rules:
- Use only the facts given. Never invent positions, enemies, timings or numbers. If a fact is missing, don't guess it.
- Roast the play, never the person: decisions, aim, positioning, utility, economy. Nothing about looks, money in real life, country, gender or anything outside CS.
- Every roast rests on a fact from the data. Every round ends with a fix the player can do next match.
- Plain English, short sentences, no jargon a Silver wouldn't know (or explain it in 3 words). Callout names are fine.
- "Nobody traded you" is partly the team's fault: say what the player could do (play closer, wait for the team, take info and fall back), not that they are bad.
- A round can be good: say so honestly and say what made it work.
- Running gags you may use sparingly: Gold Nova; "it was never the settings"; the teammate who has to trade you; "the AI has seen enough".
- Distances are in metres. Times are seconds into the round.
Write one entry per key round, in the order given.`;

function prompt(match: MatchRow, d: Detail, rounds: KeyRound[]) {
  const s = match.summary!;
  const report = problemsFor(match);
  const nums = report.stats.filter((x) => x.enough && x.value).map((x) => `${x.title}: ${x.value}`).join("; ");
  return `Match: ${s.map ?? "unknown map"}, final score ${s.score.won}-${s.score.lost} for the player's team, ${s.rounds_played} rounds.
Player: ${d.player.name ?? "the player"}, ${s.player.kills} kills / ${s.player.deaths} deaths, ADR ${Math.round(s.player.adr)}, headshot ${Math.round(s.player.hs_pct)}%.
Whole-match numbers: ${nums || "not enough data"}.
Top problems found by the stats: ${report.problems.map((p) => `${p.title} (${p.value})`).join(", ") || "none"}.

Key rounds (picked because: see "why"):
${rounds
  .map((r) => `${r.facts}\n  why picked: ${r.why.join(", ") || "notable"}\n  moments (for pause_moment): ${r.moments.map((mo) => `${mo.id} = ${mo.label}`).join("; ")}`)
  .join("\n\n")}`;
}

// ---------------------------------------------------------------- jobs (one review at a time)

export const MAX_REVIEWS_PER_DAY = 5;

export interface ReviewRow {
  status: "queued" | "running" | "done" | "failed";
  backend: Backend | null;
  review: Review | null;
  error: string | null;
}

export function getReview(matchId: string): ReviewRow | null {
  const r = db().prepare("SELECT * FROM match_reviews WHERE match_id = ?").get(matchId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    status: r.status as ReviewRow["status"],
    backend: (r.backend as Backend) ?? null,
    review: r.json ? JSON.parse(r.json as string) : null,
    error: (r.error as string) ?? null,
  };
}

/** Claude review calls today for this player, failed ones and retries included (protects the budget). */
export function reviewsToday(steamid: string): number {
  const day = new Date().toISOString().slice(0, 10);
  const r = db()
    .prepare(
      "SELECT COUNT(DISTINCT c.match_id || ':' || substr(c.created_at, 1, 16)) AS n FROM claude_calls c JOIN matches m ON m.id = c.match_id WHERE m.steamid = ? AND c.purpose = 'review' AND c.created_at >= ?",
    )
    .get(steamid, day) as { n: number };
  return r.n;
}

const g = globalThis as unknown as { __coachReviewWorker?: { running: boolean } };
const worker = (g.__coachReviewWorker ??= { running: false });

/** Queue a review (no-op when one exists and didn't fail). */
export function requestReview(match: MatchRow): ReviewRow {
  const cur = getReview(match.id);
  if (cur && cur.status !== "failed") return cur;
  db()
    .prepare("INSERT INTO match_reviews (match_id, status, created_at) VALUES (?, 'queued', ?) ON CONFLICT(match_id) DO UPDATE SET status = 'queued', error = NULL, created_at = excluded.created_at")
    .run(match.id, now());
  kickReviews();
  return getReview(match.id)!;
}

export function kickReviews() {
  if (worker.running) return;
  worker.running = true;
  void (async () => {
    try {
      db().prepare("UPDATE match_reviews SET status = 'queued' WHERE status = 'running'").run();
      for (;;) {
        const job = db()
          .prepare("SELECT mr.match_id AS id, m.steamid FROM match_reviews mr JOIN matches m ON m.id = mr.match_id WHERE mr.status = 'queued' ORDER BY mr.created_at LIMIT 1")
          .get() as { id: string; steamid: string } | undefined;
        if (!job) return;
        db().prepare("UPDATE match_reviews SET status = 'running' WHERE match_id = ?").run(job.id);
        try {
          await runReview(job.id, job.steamid);
        } catch (e) {
          // Never leave a row "running": the page would poll forever.
          db().prepare("UPDATE match_reviews SET status = 'failed', error = ?, finished_at = ? WHERE match_id = ?").run(String((e as Error)?.message ?? e).slice(0, 300), now(), job.id);
        }
      }
    } finally {
      worker.running = false;
    }
  })();
}

async function runReview(id: string, steamid: string) {
  const fail = (error: string) =>
    db().prepare("UPDATE match_reviews SET status = 'failed', error = ?, finished_at = ? WHERE match_id = ?").run(error.slice(0, 300), now(), id);
  const match = db().prepare("SELECT * FROM matches WHERE id = ? AND steamid = ?").get(id, steamid) as Record<string, unknown> | undefined;
  const detail = matchDetail(id) as unknown as Detail | null;
  if (!match || !detail || !match.summary) return fail("match data missing");
  const row: MatchRow = { ...(match as unknown as MatchRow), summary: JSON.parse(match.summary as string), queue_position: null };
  const rounds = keyRounds(detail);
  if (!rounds.length) return fail("no key rounds");
  try {
    const res = await askStructured({ purpose: "review", matchId: id, system: SYSTEM, prompt: prompt(row, detail, rounds), schema: ReviewSchema });
    const byRound = new Map(rounds.map((r) => [r.number, r]));
    const review: Review = {
      ...res.data,
      // Keep only the rounds we asked about, and resolve the pause moment to a tick (fallback: first moment).
      rounds: res.data.rounds
        .filter((r) => byRound.has(r.round))
        .map((r) => {
          const k = byRound.get(r.round)!;
          const mo = k.moments.find((x) => x.id === r.pause_moment) ?? k.moments[k.moments.length - 1];
          return { ...r, pause_tick: mo.tick };
        }),
    };
    db()
      .prepare("UPDATE match_reviews SET status = 'done', backend = ?, json = ?, cost_usd = ?, error = NULL, finished_at = ? WHERE match_id = ?")
      .run(res.backend, JSON.stringify(review), res.costUsd, now(), id);
  } catch (e) {
    fail(e instanceof BudgetError ? "budget" : (e as Error).message || "failed");
  }
}
