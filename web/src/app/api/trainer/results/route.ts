import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { saveResult } from "@/lib/trainer-store";

export async function POST(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { clientId?: unknown; result?: unknown } | null;
  if (!body || typeof body.clientId !== "string") return NextResponse.json({ error: "bad request" }, { status: 400 });
  const out = saveResult(steamid, body.clientId, body.result);
  if (out !== "ok") return NextResponse.json({ error: "invalid result" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
