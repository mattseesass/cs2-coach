import { NextResponse, type NextRequest } from "next/server";
import { db, now } from "@/lib/db";
import { currentSteamId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The before/after challenge. POST {action}: "start" (matches so far = before), "reveal" (show the result),
// "reset" (stop it). Start needs at least one parsed match, reveal at least one match after the start.
export async function POST(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { action } = ((await req.json().catch(() => ({}))) ?? {}) as { action?: string };
  const d = db();
  const row = d.prepare("SELECT started_at, revealed_at FROM challenge WHERE steamid = ?").get(steamid) as
    | { started_at: string; revealed_at: string | null }
    | undefined;
  const done = (sql: string, ...a: string[]) => (d.prepare(sql).get(steamid, ...a) as { n: number }).n;

  if (action === "start") {
    if (row && !row.revealed_at) return NextResponse.json({ error: "already running" }, { status: 409 });
    if (done("SELECT COUNT(*) AS n FROM matches WHERE steamid = ? AND status = 'done'") < 1)
      return NextResponse.json({ error: "needs a match first" }, { status: 400 });
    d.prepare(
      `INSERT INTO challenge (steamid, started_at, revealed_at) VALUES (?, ?, NULL)
       ON CONFLICT (steamid) DO UPDATE SET started_at = excluded.started_at, revealed_at = NULL`,
    ).run(steamid, now());
    return NextResponse.json({ ok: true });
  }
  if (action === "reveal") {
    if (!row) return NextResponse.json({ error: "no challenge" }, { status: 400 });
    const after = done(
      `SELECT COUNT(*) AS n FROM matches m LEFT JOIN auto_fetch a ON a.match_id = m.id AND a.steamid = m.steamid
       WHERE m.steamid = ? AND m.status = 'done' AND COALESCE(a.played_at, m.finished_at, m.created_at) >= ?`,
      row.started_at,
    );
    if (after < 1) return NextResponse.json({ error: "play a match first" }, { status: 400 });
    d.prepare("UPDATE challenge SET revealed_at = ? WHERE steamid = ?").run(now(), steamid);
    return NextResponse.json({ ok: true });
  }
  if (action === "reset") {
    d.prepare("DELETE FROM challenge WHERE steamid = ?").run(steamid);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
