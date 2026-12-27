import "server-only";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { db, now } from "./db";

// Demo parsing runs in the Python parser (../parser). One parse at a time, low priority, RAM-guarded:
// the rule is "never over 85% CPU or RAM".

export type MatchStatus = "queued" | "parsing" | "done" | "failed" | "not_in_demo";

export interface Detector {
  id: string;
  value: number | null;
  unit: string;
  sample: number;
  enough_data: boolean;
  severity: number | null;
  [extra: string]: unknown;
}

export interface MatchSummary {
  map: string | null;
  rounds_played: number;
  score: { won: number; lost: number };
  player: { steamid: string; name: string | null; kills: number; deaths: number; adr: number; hs_pct: number; reaction_ms: number | null };
  detectors: Detector[];
  /** Rank at the end of the match (parser 3+); null when hidden or not in the demo. */
  rank?: { type: "premier" | "competitive" | "wingman"; before: number | null; after: number | null; wins: number } | null;
}

export interface MatchRow {
  id: string;
  steamid: string;
  source: string;
  file_name: string | null;
  file_size: number | null;
  status: MatchStatus;
  error: string | null;
  map: string | null;
  summary: MatchSummary | null;
  created_at: string;
  finished_at: string | null;
  queue_position: number | null;
}

export const MAX_UPLOAD_BYTES = 800 * 1024 * 1024;
export const MAX_PENDING_PER_USER = 3;
const PARSE_TIMEOUT_MS = 10 * 60 * 1000;
// You can raise both: PARSE_RAM_LIMIT / PARSE_RAM_START in .env.local.
const RAM_LIMIT = Number(process.env.PARSE_RAM_LIMIT) || 85;
const RAM_START_LIMIT = Number(process.env.PARSE_RAM_START) || 78; // don't start a parse unless there is room for it
const MAX_ATTEMPTS = 2;

const dataDir = () => path.dirname(process.env.COACH_DB_PATH || path.join(process.cwd(), "data", "coach.db"));
export const uploadDir = () => path.join(dataDir(), "uploads");
export const resultDir = () => path.join(dataDir(), "matches");
const parserDir = () => process.env.COACH_PARSER_DIR || path.join(process.cwd(), "..", "parser");
const pythonExe = () =>
  process.env.COACH_PYTHON ||
  path.join(parserDir(), ".venv", process.platform === "win32" ? "Scripts\\python.exe" : "bin/python");

export const newMatchId = () => randomBytes(9).toString("base64url");

const ramPercent = () => 100 * (1 - os.freemem() / os.totalmem());

function rowOut(r: Record<string, unknown>): MatchRow {
  const status = r.status as MatchStatus;
  let queue_position: number | null = null;
  if (status === "queued") {
    const q = db()
      .prepare("SELECT COUNT(*) AS n FROM matches WHERE status IN ('queued','parsing') AND created_at < ?")
      .get(r.created_at as string) as { n: number };
    queue_position = q.n + 1;
  }
  return {
    id: r.id as string,
    steamid: r.steamid as string,
    source: r.source as string,
    file_name: (r.file_name as string) ?? null,
    file_size: (r.file_size as number) ?? null,
    status,
    error: (r.error as string) ?? null,
    map: (r.map as string) ?? null,
    summary: r.summary ? (JSON.parse(r.summary as string) as MatchSummary) : null,
    created_at: r.created_at as string,
    finished_at: (r.finished_at as string) ?? null,
    queue_position,
  };
}

export function listMatches(steamid: string, limit = 30): MatchRow[] {
  const rows = db()
    .prepare("SELECT * FROM matches WHERE steamid = ? ORDER BY created_at DESC LIMIT ?")
    .all(steamid, limit) as Record<string, unknown>[];
  return rows.map(rowOut);
}

export function getMatch(steamid: string, id: string): MatchRow | null {
  const r = db().prepare("SELECT * FROM matches WHERE id = ? AND steamid = ?").get(id, steamid) as
    | Record<string, unknown>
    | undefined;
  return r ? rowOut(r) : null;
}

/** Full parser output (rounds, deaths, replay) for the review and the 2D replay. */
export function matchDetail(id: string): Record<string, unknown> | null {
  const f = path.join(resultDir(), `${id}.json`);
  if (!/^[A-Za-z0-9_-]+$/.test(id) || !existsSync(f)) return null;
  return JSON.parse(readFileSync(f, "utf-8"));
}

export function pendingCount(steamid: string): number {
  const r = db()
    .prepare("SELECT COUNT(*) AS n FROM matches WHERE steamid = ? AND status IN ('queued','parsing')")
    .get(steamid) as { n: number };
  return r.n;
}

/** Register an uploaded file (already on disk at tmpPath) and queue it. */
export function queueUpload(
  steamid: string,
  id: string,
  tmpPath: string,
  fileName: string,
  kind: "dem" | "bz2" | "gz",
  source: "upload" | "auto" = "upload",
): MatchRow {
  mkdirSync(uploadDir(), { recursive: true });
  const dest = path.join(uploadDir(), `${id}${kind === "dem" ? ".dem" : `.dem.${kind}`}`);
  renameSync(tmpPath, dest);
  const size = statSync(dest).size;
  db()
    .prepare(
      "INSERT INTO matches (id, steamid, source, file_name, file_size, status, created_at) VALUES (?, ?, ?, ?, ?, 'queued', ?)",
    )
    .run(id, steamid, source, fileName.slice(0, 200), size, now());
  kickWorker();
  return getMatch(steamid, id)!;
}

export function deleteMatch(steamid: string, id: string): boolean {
  const m = getMatch(steamid, id);
  if (!m) return false;
  db().prepare("DELETE FROM matches WHERE id = ? AND steamid = ?").run(id, steamid);
  // A running parse finishes on its own; finish() sees the row is gone and removes its files.
  if (m.status === "parsing") return true;
  for (const f of [path.join(resultDir(), `${id}.json`), ...demoFiles(id)]) rmSync(f, { force: true });
  return true;
}

export function demoFiles(id: string) {
  return [".dem", ".dem.bz2", ".dem.gz"].map((ext) => path.join(uploadDir(), id + ext)).filter((f) => existsSync(f));
}

// ---------------------------------------------------------------- worker

const g = globalThis as unknown as { __coachWorker?: { running: boolean; child: ChildProcess | null; booted: boolean } };
const worker = (g.__coachWorker ??= { running: false, child: null, booted: false });

export function kickWorker() {
  if (!worker.booted) {
    worker.booted = true;
    // A parse that was running when the server stopped goes back in the queue.
    db().prepare("UPDATE matches SET status = 'queued' WHERE status = 'parsing'").run();
    cleanLeftovers();
  }
  if (worker.running) return;
  worker.running = true;
  void loop().finally(() => {
    worker.running = false;
  });
}

async function loop() {
  for (;;) {
    const job = db()
      .prepare("SELECT id, steamid FROM matches WHERE status = 'queued' ORDER BY created_at LIMIT 1")
      .get() as { id: string; steamid: string } | undefined;
    if (!job) {
      cleanLeftovers();
      return;
    }
    // Wait for room on the machine before starting, as long as it takes (e.g. until CS2 is closed). A busy PC never
    // fails a match: it stays "queued" and starts when RAM is free.
    while (ramPercent() > RAM_START_LIMIT) await sleep(5000);
    try {
      db()
        .prepare("UPDATE matches SET status = 'parsing', started_at = ?, attempts = attempts + 1 WHERE id = ?")
        .run(now(), job.id);
      const out = await runParser(job.id, job.steamid);
      finish(job.id, out);
    } catch (e) {
      // Never leave a row "parsing" (the page would wait forever) and never stop the queue.
      db()
        .prepare("UPDATE matches SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
        .run(`internal: ${String((e as Error)?.message ?? e).slice(0, 200)}`, now(), job.id);
    }
  }
}

type ParseOutcome =
  | { kind: "ok"; result: Record<string, unknown> }
  | { kind: "not_in_demo" }
  | { kind: "error"; error: string; retry: boolean };

function runParser(id: string, steamid: string): Promise<ParseOutcome> {
  const demo = demoFiles(id)[0];
  if (!demo) return Promise.resolve({ kind: "error", error: "file_missing", retry: false });
  mkdirSync(resultDir(), { recursive: true });
  const outFile = path.join(resultDir(), `${id}.json`);
  const tmpOut = outFile + ".part";
  return new Promise((resolve) => {
    let stdout = "";
    let done = false;
    const child = spawn(pythonExe(), ["-m", "coach.parse", demo, "--steamid", steamid, "--out", tmpOut], {
      cwd: parserDir(),
      env: { ...process.env, RAYON_NUM_THREADS: "2", PYTHONIOENCODING: "utf-8" },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    worker.child = child;
    let hot = 0;
    const guard = setInterval(() => {
      hot = ramPercent() > RAM_LIMIT ? hot + 1 : 0;
      if (hot >= 3) stop("server_busy", true);
    }, 2000);
    const timer = setTimeout(() => stop("timeout", false), PARSE_TIMEOUT_MS);
    const end = (o: ParseOutcome) => {
      if (done) return;
      done = true;
      clearInterval(guard);
      clearTimeout(timer);
      worker.child = null;
      resolve(o);
    };
    function stop(error: string, retry: boolean) {
      child.kill();
      end({ kind: "error", error, retry });
    }
    child.stdout!.on("data", (b) => (stdout += b.toString()));
    child.stderr!.on("data", () => {}); // drain so the pipe never blocks
    child.on("error", (e) => end({ kind: "error", error: `spawn: ${e.message}`, retry: false }));
    child.on("close", (code) => {
      if (code === 0 && existsSync(tmpOut)) {
        try {
          const result = JSON.parse(readFileSync(tmpOut, "utf-8"));
          renameSync(tmpOut, outFile);
          return end({ kind: "ok", result });
        } catch (e) {
          return end({ kind: "error", error: `bad output: ${(e as Error).message}`, retry: false });
        }
      }
      rmSync(tmpOut, { force: true });
      if (code === 3) return end({ kind: "not_in_demo" });
      let detail = `exit ${code}`;
      try {
        detail = (JSON.parse(stdout.trim().split("\n").pop() || "{}").detail as string) || detail;
      } catch {}
      end({ kind: "error", error: detail.slice(0, 300), retry: false });
    });
  });
}

/** Files no match row points to any more: half uploads, results of matches deleted while parsing. */
function cleanLeftovers() {
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const known = new Set((db().prepare("SELECT id FROM matches").all() as { id: string }[]).map((r) => r.id));
  for (const dir of [uploadDir(), resultDir()]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const full = path.join(dir, f);
      const id = f.split(".")[0];
      const stale = f.endsWith(".part") ? statSync(full).mtimeMs < hourAgo : !known.has(id);
      if (stale) rmSync(full, { force: true });
    }
  }
}

function finish(id: string, o: ParseOutcome) {
  const d = db();
  if (!d.prepare("SELECT 1 FROM matches WHERE id = ?").get(id)) {
    // Deleted while it was parsing: drop everything it produced.
    for (const f of [path.join(resultDir(), `${id}.json`), ...demoFiles(id)]) rmSync(f, { force: true });
    return;
  }
  if (o.kind === "ok") {
    const r = o.result as Record<string, unknown> & MatchSummary;
    const summary: MatchSummary = {
      map: r.map,
      rounds_played: r.rounds_played,
      score: r.score,
      player: r.player,
      detectors: r.detectors,
      rank: r.rank ?? null,
    };
    d.prepare("UPDATE matches SET status = 'done', error = NULL, map = ?, summary = ?, finished_at = ? WHERE id = ?").run(
      r.map ?? null,
      JSON.stringify(summary),
      now(),
      id,
    );
    // The result file has everything the site needs. On a local PC the video runner also needs the demo for CS2
    // playback: COACH_KEEP_DEMOS=1 keeps it (deleting the match still removes it).
    if (process.env.COACH_KEEP_DEMOS !== "1") for (const f of demoFiles(id)) rmSync(f, { force: true });
    return;
  }
  if (o.kind === "not_in_demo") {
    d.prepare("UPDATE matches SET status = 'not_in_demo', finished_at = ? WHERE id = ?").run(now(), id);
    for (const f of demoFiles(id)) rmSync(f, { force: true });
    return;
  }
  const row = d.prepare("SELECT attempts FROM matches WHERE id = ?").get(id) as { attempts: number };
  if (o.error === "server_busy") {
    // Stopped by the RAM guard: back in the queue, and this try does not count.
    d.prepare("UPDATE matches SET status = 'queued', error = ?, attempts = attempts - 1 WHERE id = ?").run(o.error, id);
    return;
  }
  if (o.retry && row.attempts < MAX_ATTEMPTS) {
    d.prepare("UPDATE matches SET status = 'queued', error = ? WHERE id = ?").run(o.error, id);
    return;
  }
  d.prepare("UPDATE matches SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(o.error, now(), id);
  for (const f of demoFiles(id)) rmSync(f, { force: true });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
