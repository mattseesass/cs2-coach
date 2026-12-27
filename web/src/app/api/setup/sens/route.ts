import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { saveProfile, saveSensTest, type Profile } from "@/lib/setup-store";

/** POST {oldSens, tests} saves a finished sens test. PUT {rank, dpi, sens} saves the intake answers. */
export async function POST(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { oldSens?: unknown; tests?: unknown } | null;
  const out = body ? saveSensTest(steamid, body.oldSens, body.tests) : null;
  if (!out) return NextResponse.json({ error: "invalid test" }, { status: 400 });
  return NextResponse.json(out);
}

export async function PUT(req: NextRequest) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Profile | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "bad request" }, { status: 400 });
  saveProfile(steamid, body);
  return NextResponse.json({ ok: true });
}
