import "server-only";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { db, now } from "./db";
import { MAX_PENDING_PER_USER, MAX_UPLOAD_BYTES, newMatchId, pendingCount, queueUpload, uploadDir } from "./matches";

// Auto-fetch (step 5): ZeroStrike already polls Steam with the player's auth code and resolves every new match's
// demo link through its gcbot. We only read that list (GET /api/players/{id}/demos, partner API key) and
// download the demo straight from Valve. No Steam or GC calls from here, nothing touches the game.
// Env: ZEROSTRIKE_API_URL (the base URL of a compatible match engine), ZEROSTRIKE_API_KEY, ZEROSTRIKE_CONNECT_URL.

const CHECK_EVERY_MS = 90 * 1000; // per player, when the matches page asks
const BACKGROUND_EVERY_MS = 10 * 60 * 1000; // players who connected, while the server runs
const BACKGROUND_ACTIVE_DAYS = 14; // only players who logged in lately
const MAX_AGE_DAYS = 25; // Valve keeps demos for a few weeks
// A new connection fetches nothing old: only games played after connecting count (so "before"
// starts clean). The first sync marks the history skipped plus a CONNECTED marker row.
const CONNECTED = "__connected__";
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

export interface AutoStatus {
  configured: boolean;
  connectUrl: string;
  connected: boolean;
  pollError: string | null;
  error: string | null;
  checkedAt: string | null;
  downloading: number;
}

interface ZsDemo {
  id: number;
  valve_match_id: string | null;
  map: string | null;
  status: string;
  played_at: string | null;
  demo_url: string | null;
}

const apiUrl = () => (process.env.ZEROSTRIKE_API_URL || "").replace(/\/$/, "");
export const connectUrl = () => process.env.ZEROSTRIKE_CONNECT_URL || "https://cs2dle.net/check/connect";
export const autoConfigured = () => !!(apiUrl() && process.env.ZEROSTRIKE_API_KEY);

/** Only Valve's replay servers (plus extra hosts for local tests, never in production). */
export function allowedDemoUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (/^replay\d+\.valve\.net$/i.test(u.hostname) && /\.dem(\.bz2)?$/i.test(u.pathname)) return true;
  const extra = (process.env.COACH_DEMO_HOST_ALLOW || "").split(",").filter(Boolean);
  return process.env.NODE_ENV !== "production" && extra.includes(u.host);
}

export function autoStatus(steamid: string): AutoStatus {
  const s = db().prepare("SELECT * FROM auto_fetch_status WHERE steamid = ?").get(steamid) as
    | { connected: number; poll_error: string | null; error: string | null; checked_at: string }
    | undefined;
  const dl = db()
    .prepare("SELECT COUNT(*) AS n FROM auto_fetch WHERE steamid = ? AND state = 'downloading'")
    .get(steamid) as { n: number };
  return {
    configured: autoConfigured(),
    connectUrl: connectUrl(),
    connected: !!s?.connected,
    pollError: s?.poll_error ?? null,
    error: s?.error ?? null,
    checkedAt: s?.checked_at ?? null,
    downloading: dl.n,
  };
}

function saveStatus(steamid: string, connected: boolean, pollError: string | null, error: string | null) {
  db()
    .prepare(
      `INSERT INTO auto_fetch_status (steamid, connected, poll_error, error, checked_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(steamid) DO UPDATE SET connected = excluded.connected, poll_error = excluded.poll_error,
         error = excluded.error, checked_at = excluded.checked_at`,
    )
    .run(steamid, connected ? 1 : 0, pollError, error, now());
}

const g = globalThis as unknown as { __coachAuto?: { checking: Set<string>; chain: Promise<void>; timer: boolean } };
const state = (g.__coachAuto ??= { checking: new Set(), chain: Promise.resolve(), timer: false });

/** Ask ZeroStrike for new matches and queue downloads. Cheap to call: throttled per player. */
export async function syncAuto(steamid: string, force = false): Promise<AutoStatus> {
  startBackground();
  if (!autoConfigured()) return autoStatus(steamid);
  const last = autoStatus(steamid).checkedAt;
  const fresh = last && Date.now() - Date.parse(last) < (force ? 20_000 : CHECK_EVERY_MS);
  if (fresh || state.checking.has(steamid)) return autoStatus(steamid);
  if (force) askEnginePoll(steamid);
  state.checking.add(steamid);
  try {
    let body: { connected: boolean; poll_error: string | null; demos: ZsDemo[] };
    try {
      const r = await fetch(`${apiUrl()}/api/players/${steamid}/demos?limit=30`, {
        headers: { "X-API-Key": process.env.ZEROSTRIKE_API_KEY! },
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (r.status === 404) {
        // Unknown or hidden on ZeroStrike: same as not connected.
        saveStatus(steamid, false, null, null);
        return autoStatus(steamid);
      }
      if (!r.ok) throw new Error(`ZeroStrike HTTP ${r.status}`);
      body = await r.json();
    } catch (e) {
      saveStatus(steamid, autoStatus(steamid).connected, null, (e as Error).message.slice(0, 200));
      return autoStatus(steamid);
    }
    saveStatus(steamid, body.connected, body.poll_error, null);
    planDownloads(steamid, body.demos ?? [], body.connected);
    return autoStatus(steamid);
  } finally {
    state.checking.delete(steamid);
  }
}

/** "Check now": ZeroStrike polls an idle account only every few hours, so ask it to poll this player now, then
 *  look again after 1 and 3 minutes (Steam + the GC need a moment to hand over the new demo link). */
const followUps = new Set<string>();
function askEnginePoll(steamid: string) {
  void fetch(`${apiUrl()}/api/players/${steamid}/poll`, {
    method: "POST",
    headers: { "X-API-Key": process.env.ZEROSTRIKE_API_KEY! },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {});
  if (followUps.has(steamid)) return;
  followUps.add(steamid);
  for (const ms of [60_000, 180_000])
    setTimeout(() => {
      void syncAuto(steamid, true).catch(() => {});
      if (ms === 180_000) followUps.delete(steamid);
    }, ms);
}

/** No date yet = just imported = newest. (NaN would make the sort order random.) */
const playedMs = (m: ZsDemo) => (m.played_at ? Date.parse(m.played_at) || 0 : Number.MAX_SAFE_INTEGER);

function planDownloads(steamid: string, demos: ZsDemo[], connected: boolean) {
  const d = db();
  const seen = new Set(
    (d.prepare("SELECT valve_match_id FROM auto_fetch WHERE steamid = ?").all(steamid) as { valve_match_id: string }[]).map(
      (r) => r.valve_match_id,
    ),
  );
  const firstSync = !seen.has(CONNECTED);
  // Not connected on ZeroStrike yet: wait, so the history at the real moment of connecting is skipped.
  if (firstSync && !connected) return;
  const oldest = Date.now() - MAX_AGE_DAYS * 86400_000;
  // Newest first; matches still waiting for their link come back on a later check.
  const ready = demos
    .filter((m) => m.valve_match_id && m.demo_url && !seen.has(m.valve_match_id))
    .filter((m) => !m.played_at || Date.parse(m.played_at) >= oldest)
    .sort((a, b) => playedMs(b) - playedMs(a) || b.id - a.id);
  const busy = d.prepare("SELECT COUNT(*) AS n FROM auto_fetch WHERE steamid = ? AND state = 'downloading'").get(steamid) as {
    n: number;
  };
  const slots = firstSync ? 0 : Math.max(0, MAX_PENDING_PER_USER - pendingCount(steamid) - busy.n);
  const insert = d.prepare(
    "INSERT OR IGNORE INTO auto_fetch (steamid, valve_match_id, state, error, map, played_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  if (firstSync) insert.run(steamid, CONNECTED, "skipped", null, null, null, now());
  let taken = 0;
  for (const m of ready) {
    if (!allowedDemoUrl(m.demo_url!)) {
      insert.run(steamid, m.valve_match_id!, "failed", "demo link not on a Valve server", m.map, m.played_at, now());
    } else if (taken < slots) {
      taken++;
      insert.run(steamid, m.valve_match_id!, "downloading", null, m.map, m.played_at, now());
      const job = { steamid, vid: m.valve_match_id!, url: m.demo_url!, map: m.map, played: m.played_at };
      state.chain = state.chain.then(() => download(job)).then(
        () => {},
        () => {},
      );
    } else if (firstSync) {
      // Older history at the moment of connecting: never fetched.
      insert.run(steamid, m.valve_match_id!, "skipped", null, m.map, m.played_at, now());
    }
    // Otherwise (queue full) it stays unseen and is picked up by a later check.
  }
}

async function download(j: { steamid: string; vid: string; url: string; map: string | null; played: string | null }) {
  const d = db();
  const set = (st: string, error: string | null, matchId: string | null = null) =>
    d.prepare("UPDATE auto_fetch SET state = ?, error = ?, match_id = ? WHERE steamid = ? AND valve_match_id = ?").run(
      st,
      error,
      matchId,
      j.steamid,
      j.vid,
    );
  const id = newMatchId();
  mkdirSync(uploadDir(), { recursive: true });
  const tmp = path.join(uploadDir(), `${id}.part`);
  try {
    const r = await fetch(j.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (r.status === 404 || r.status === 410) return set("expired", "Valve deleted this demo");
    if (!r.ok || !r.body) throw new Error(`download HTTP ${r.status}`);
    if (Number(r.headers.get("content-length") || 0) > MAX_UPLOAD_BYTES) throw new Error("demo too big");
    let size = 0;
    let head = Buffer.alloc(0);
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream);
    body.on("data", (c: Buffer) => {
      size += c.length;
      if (head.length < 8) head = Buffer.concat([head, c]).subarray(0, 8);
      if (size > MAX_UPLOAD_BYTES) body.destroy(new Error("demo too big"));
    });
    await pipeline(body, createWriteStream(tmp));
    const kind = head.subarray(0, 3).toString("latin1") === "BZh" ? "bz2" : head.toString("latin1") === "PBDEMS2\0" ? "dem" : head[0] === 0x1f && head[1] === 0x8b ? "gz" : null;
    if (!kind || size < 1024 * 1024) throw new Error("not a CS2 demo");
    const day = j.played ? j.played.slice(0, 10) : "";
    const name = `${j.map ?? "match"} ${day}`.trim() + (kind === "dem" ? ".dem" : `.dem.${kind}`);
    const m = queueUpload(j.steamid, id, tmp, name, kind, "auto");
    set("queued", null, m.id);
  } catch (e) {
    rmSync(tmp, { force: true });
    set("failed", (e as Error).message.slice(0, 200));
  }
}

/** Every 10 minutes: check players who connected and logged in lately, one after another. */
function startBackground() {
  if (state.timer || !autoConfigured()) return;
  state.timer = true;
  // A download that was running when the server stopped: allow it again on the next check.
  db().prepare("DELETE FROM auto_fetch WHERE state = 'downloading'").run();
  const t = setInterval(async () => {
    const since = new Date(Date.now() - BACKGROUND_ACTIVE_DAYS * 86400_000).toISOString();
    const rows = db()
      .prepare(
        `SELECT s.steamid FROM auto_fetch_status s JOIN users u ON u.steamid = s.steamid
         WHERE s.connected = 1 AND u.last_login >= ?`,
      )
      .all(since) as { steamid: string }[];
    for (const r of rows) await syncAuto(r.steamid).catch(() => {});
  }, BACKGROUND_EVERY_MS);
  t.unref?.();
}
