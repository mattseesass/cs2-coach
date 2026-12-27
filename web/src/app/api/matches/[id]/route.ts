import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { deleteMatch, getMatch, kickWorker } from "@/lib/matches";
import { problemsFor } from "@/lib/problems";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET: status (poll while queued/parsing) and, when done, the top problems. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await params;
  kickWorker();
  const match = getMatch(steamid, id);
  if (!match) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ match, report: match.summary ? problemsFor(match) : null });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await params;
  return deleteMatch(steamid, id)
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "cannot delete" }, { status: 409 });
}
