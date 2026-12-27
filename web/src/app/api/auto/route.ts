import { NextResponse } from "next/server";
import { autoStatus, syncAuto } from "@/lib/autofetch";
import { currentSteamId } from "@/lib/session";
import { ensureUser } from "@/lib/trainer-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: auto-fetch status (no ZeroStrike call). */
export async function GET() {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  return NextResponse.json(autoStatus(steamid));
}

/** POST: check ZeroStrike for new matches now (throttled per player). */
export async function POST() {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  ensureUser(steamid);
  return NextResponse.json(await syncAuto(steamid, true));
}
