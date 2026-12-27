import { NextResponse, type NextRequest } from "next/server";
import { currentSteamId } from "@/lib/session";
import { getMatch } from "@/lib/matches";
import { backendPlan } from "@/lib/claude";
import { MAX_REVIEWS_PER_DAY, getReview, kickReviews, requestReview, reviewsToday } from "@/lib/review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET: review status (poll while queued/running). */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await params;
  if (!getMatch(steamid, id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  kickReviews();
  return NextResponse.json({ review: getReview(id) });
}

/** POST: start the review for a parsed match. */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const steamid = await currentSteamId();
  if (!steamid) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await params;
  const match = getMatch(steamid, id);
  if (!match) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (match.status !== "done") return NextResponse.json({ error: "not_parsed" }, { status: 409 });
  if (!backendPlan().length) return NextResponse.json({ error: "no_backend" }, { status: 503 });
  const cur = getReview(id);
  if (!cur || cur.status === "failed") {
    if (reviewsToday(steamid) >= MAX_REVIEWS_PER_DAY) return NextResponse.json({ error: "daily_limit" }, { status: 429 });
  }
  return NextResponse.json({ review: requestReview(match) });
}
