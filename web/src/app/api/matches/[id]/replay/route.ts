import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { getMatch, matchDetail } from "@/lib/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET ?round=N: one round of the 2D replay (positions 4x a second, deaths, utility) plus player names. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await params;
  const match = getMatch(steamid, id);
  if (!match || match.status !== "done") return NextResponse.json({ error: "not found" }, { status: 404 });
  const d = matchDetail(id) as {
    map: string | null;
    replay: { step: number; players: Record<string, { name: string | null }>; rounds: { number: number }[] };
    rounds: { number: number; start_tick: number; side: string | null; won: boolean | null }[];
  } | null;
  if (!d) return NextResponse.json({ error: "no replay" }, { status: 404 });
  const n = Number(req.nextUrl.searchParams.get("round"));
  const round = d.replay.rounds.find((r) => r.number === n);
  if (!round) return NextResponse.json({ error: "no such round" }, { status: 404 });
  const info = d.rounds.find((r) => r.number === n);
  return NextResponse.json(
    { map: d.map, me: steamid, step: d.replay.step, players: d.replay.players, round, info },
    { headers: { "cache-control": "private, max-age=3600" } },
  );
}
