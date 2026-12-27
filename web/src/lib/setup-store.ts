import "server-only";
import { db, now } from "./db";
import type { SensTest } from "./sens";
import { recommend } from "./sens";

export type Profile = { rank?: string; dpi?: number; sens?: number };

function ensureUser(steamid: string) {
  const t = now();
  db().prepare("INSERT OR IGNORE INTO users (steamid, created_at, last_login) VALUES (?, ?, ?)").run(steamid, t, t);
}

export function loadProfile(steamid: string): Profile {
  const r = db().prepare("SELECT json FROM player_profile WHERE steamid = ?").get(steamid) as { json: string } | undefined;
  return r ? (JSON.parse(r.json) as Profile) : {};
}

export function saveProfile(steamid: string, p: Profile) {
  ensureUser(steamid);
  const clean: Profile = {
    rank: typeof p.rank === "string" ? p.rank.slice(0, 32) : undefined,
    dpi: typeof p.dpi === "number" && p.dpi >= 100 && p.dpi <= 32000 ? Math.round(p.dpi) : undefined,
    sens: typeof p.sens === "number" && p.sens > 0 && p.sens <= 10 ? p.sens : undefined,
  };
  db()
    .prepare(
      `INSERT INTO player_profile (steamid, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (steamid) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    )
    .run(steamid, JSON.stringify(clean), now());
}

export type SensTestRow = { id: number; oldSens: number; newSens: number; createdAt: string; tests: SensTest[] };

export function sensHistory(steamid: string, limit = 10): SensTestRow[] {
  return (
    db()
      .prepare("SELECT id, old_value, new_value, json, created_at FROM settings_tests WHERE steamid = ? AND kind = 'sens' ORDER BY created_at DESC LIMIT ?")
      .all(steamid, limit) as { id: number; old_value: number; new_value: number; json: string; created_at: string }[]
  ).map((r) => ({ id: r.id, oldSens: r.old_value, newSens: r.new_value, createdAt: r.created_at, tests: JSON.parse(r.json).tests }));
}

/** The server recomputes the recommendation from the raw tests; it does not trust the client's number. */
export function saveSensTest(steamid: string, oldSens: unknown, tests: unknown): { newSens: number } | null {
  if (typeof oldSens !== "number" || !(oldSens > 0 && oldSens <= 10)) return null;
  if (!Array.isArray(tests) || tests.length < 3 || tests.length > 12) return null;
  const clean: SensTest[] = [];
  for (const t of tests as SensTest[]) {
    const ok = (d?: { score: number; accuracy: number }) =>
      d && Number.isFinite(d.score) && Number.isFinite(d.accuracy) && d.score >= 0 && d.accuracy >= 0 && d.accuracy <= 1;
    if (!t || typeof t.sens !== "number" || !(t.sens > 0 && t.sens <= 10) || !ok(t.flicks) || !ok(t.tracking)) return null;
    clean.push({
      round: Number(t.round) || 0,
      label: String(t.label).slice(0, 2),
      sens: t.sens,
      flicks: { score: t.flicks!.score, accuracy: t.flicks!.accuracy },
      tracking: { score: t.tracking!.score, accuracy: t.tracking!.accuracy },
    });
  }
  const rec = recommend(clean);
  if (!rec) return null;
  ensureUser(steamid);
  db()
    .prepare("INSERT INTO settings_tests (steamid, kind, old_value, new_value, json, created_at) VALUES (?, 'sens', ?, ?, ?, ?)")
    .run(steamid, oldSens, rec.sens, JSON.stringify({ tests: clean, spread: rec.spread, flickBest: rec.flickBest, trackBest: rec.trackBest }), now());
  return { newSens: rec.sens };
}
