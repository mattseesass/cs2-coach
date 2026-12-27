import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { saveSettings } from "@/lib/trainer-store";

export async function PUT(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!saveSettings(steamid, body)) return NextResponse.json({ error: "invalid settings" }, { status: 400 });
  return NextResponse.json({ ok: true });
}
