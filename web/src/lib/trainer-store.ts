import "server-only";
import { MODE_META } from "@/components/aim-trainer/meta";
import type { Mode, TrainerResult, TrainerSettings } from "@/components/aim-trainer/types";
import { db, now } from "./db";

const MODES = new Set(Object.keys(MODE_META));
const DIFFICULTIES = new Set(["easy", "medium", "hard"]);
const MAX_JSON = 64 * 1024;
const HISTORY_PER_MODE = 30;

export type TrainerState = {
  settings: Partial<TrainerSettings>;
  personalBests: Partial<Record<Mode, number>>;
  history: Partial<Record<Mode, number[]>>;
  dailyResult: TrainerResult | null;
};

export function loadTrainerState(steamid: string, todayKey: string): TrainerState {
  const d = db();
  const s = d.prepare("SELECT json FROM trainer_settings WHERE steamid = ?").get(steamid) as { json: string } | undefined;
  const settings = s ? (JSON.parse(s.json) as Partial<TrainerSettings>) : {};

  const personalBests: Partial<Record<Mode, number>> = {};
  for (const r of d
    .prepare("SELECT mode, MAX(score) AS best FROM trainer_results WHERE steamid = ? AND daily = 0 AND warmup = 0 GROUP BY mode")
    .all(steamid) as { mode: Mode; best: number }[]) {
    personalBests[r.mode] = r.best;
  }

  const history: Partial<Record<Mode, number[]>> = {};
  for (const r of d
    .prepare(
      `SELECT mode, score FROM (
         SELECT mode, score, finished_at,
                ROW_NUMBER() OVER (PARTITION BY mode ORDER BY finished_at DESC) AS rn
         FROM trainer_results WHERE steamid = ? AND daily = 0 AND warmup = 0)
       WHERE rn <= ? ORDER BY mode, finished_at ASC`,
    )
    .all(steamid, HISTORY_PER_MODE) as { mode: Mode; score: number }[]) {
    (history[r.mode] ??= []).push(r.score);
  }

  // Best daily run of today, with the highest attempt number seen (the trainer uses it to lock the rerun).
  const daily = d
    .prepare("SELECT json FROM trainer_results WHERE steamid = ? AND daily = 1 AND daily_key = ? ORDER BY score DESC LIMIT 1")
    .get(steamid, todayKey) as { json: string } | undefined;
  const maxAttempt = d
    .prepare("SELECT COUNT(*) AS n FROM trainer_results WHERE steamid = ? AND daily = 1 AND daily_key = ? AND warmup = 0")
    .get(steamid, todayKey) as { n: number };
  const dailyResult = daily ? ({ ...JSON.parse(daily.json), attempt: Math.max(1, maxAttempt.n) } as TrainerResult) : null;

  return { settings, personalBests, history, dailyResult };
}

/** A valid session cookie can outlive its user row (e.g. a reset database): make sure the row exists. */
export function ensureUser(steamid: string) {
  const t = now();
  db().prepare("INSERT OR IGNORE INTO users (steamid, created_at, last_login) VALUES (?, ?, ?)").run(steamid, t, t);
}

export function saveSettings(steamid: string, settings: unknown): boolean {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return false;
  const json = JSON.stringify(settings);
  if (json.length > MAX_JSON) return false;
  ensureUser(steamid);
  db()
    .prepare(
      `INSERT INTO trainer_settings (steamid, json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (steamid) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    )
    .run(steamid, json, now());
  return true;
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Stores one finished run. `clientId` makes retries from the offline queue safe (stored once). */
export function saveResult(steamid: string, clientId: string, r: unknown): "ok" | "invalid" {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(clientId)) return "invalid";
  if (!r || typeof r !== "object") return "invalid";
  const x = r as Partial<TrainerResult>;
  if (typeof x.mode !== "string" || !MODES.has(x.mode)) return "invalid";
  if (typeof x.difficulty !== "string" || !DIFFICULTIES.has(x.difficulty)) return "invalid";
  if (!num(x.score) || !num(x.accuracy) || !num(x.sensitivity) || !num(x.durationMs)) return "invalid";
  if (typeof x.finishedAt !== "string" || Number.isNaN(Date.parse(x.finishedAt))) return "invalid";
  const json = JSON.stringify(r);
  if (json.length > MAX_JSON) return "invalid";
  ensureUser(steamid);
  db()
    .prepare(
      `INSERT OR IGNORE INTO trainer_results
         (steamid, client_id, mode, difficulty, daily, daily_key, warmup, score, accuracy, sensitivity, json, finished_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      steamid,
      clientId,
      x.mode,
      x.difficulty,
      x.daily ? 1 : 0,
      x.daily ? (x.dailyKey ?? null) : null,
      x.warmup ? 1 : 0,
      x.score!,
      x.accuracy!,
      x.sensitivity!,
      json,
      new Date(x.finishedAt).toISOString(),
      now(),
    );
  return "ok";
}
