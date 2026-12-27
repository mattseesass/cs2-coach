import "server-only";
import { db } from "./db";

// The home page plan is: Claude (1) finds your settings, (2) reads your stats and trains your
// mistakes, (3) watches your demos like a coach. Then (4) before/after. Status only: never results (no spoilers).

export interface PlanState {
  sensTests: number;
  matchesDone: number;
  matchesWaiting: number;
  reviews: number;
  trainerRuns: number;
  autoConnected: boolean;
  firstReviewedMatch: string | null;
  challenge: "none" | "running" | "revealed";
}

export function planState(steamid: string): PlanState {
  const d = db();
  const n = (sql: string) => (d.prepare(sql).get(steamid) as { n: number }).n;
  const auto = d.prepare("SELECT connected FROM auto_fetch_status WHERE steamid = ?").get(steamid) as { connected: number } | undefined;
  const rev = d
    .prepare(
      `SELECT m.id FROM match_reviews r JOIN matches m ON m.id = r.match_id
       WHERE m.steamid = ? AND r.status = 'done' ORDER BY r.finished_at DESC LIMIT 1`,
    )
    .get(steamid) as { id: string } | undefined;
  return {
    sensTests: n("SELECT COUNT(*) AS n FROM settings_tests WHERE steamid = ? AND kind = 'sens'"),
    matchesDone: n("SELECT COUNT(*) AS n FROM matches WHERE steamid = ? AND status = 'done'"),
    matchesWaiting: n("SELECT COUNT(*) AS n FROM matches WHERE steamid = ? AND status IN ('queued', 'parsing')"),
    reviews: n("SELECT COUNT(*) AS n FROM match_reviews r JOIN matches m ON m.id = r.match_id WHERE m.steamid = ? AND r.status = 'done'"),
    trainerRuns: n("SELECT COUNT(*) AS n FROM trainer_results WHERE steamid = ? AND warmup = 0"),
    autoConnected: !!auto?.connected,
    firstReviewedMatch: rev?.id ?? null,
    challenge: ((): PlanState["challenge"] => {
      const c = d.prepare("SELECT revealed_at FROM challenge WHERE steamid = ?").get(steamid) as { revealed_at: string | null } | undefined;
      return !c ? "none" : c.revealed_at ? "revealed" : "running";
    })(),
  };
}
