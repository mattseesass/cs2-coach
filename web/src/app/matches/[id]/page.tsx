import { notFound, redirect } from "next/navigation";
import { currentSteamId } from "@/lib/session";
import { getMatch, kickWorker, matchDetail } from "@/lib/matches";
import { mapInfo } from "@/lib/mapgeo";
import { getReview, kickReviews } from "@/lib/review";
import { problemsFor } from "@/lib/problems";
import { Header } from "../../Header";
import { MatchClient } from "./MatchClient";

export const dynamic = "force-dynamic";

export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const steamid = await currentSteamId();
  if (!steamid) redirect("/api/auth/steam");
  const { id } = await params;
  kickWorker();
  const match = getMatch(steamid, id);
  if (!match) notFound();
  kickReviews();
  const detail = match.status === "done" ? (matchDetail(id) as { rounds?: { number: number }[] } | null) : null;
  const rounds = detail?.rounds?.map((r) => r.number) ?? [];
  return (
    <>
      <Header steamid={steamid} />
      <main className="page">
        <MatchClient
          initial={match}
          initialReport={match.summary ? problemsFor(match) : null}
          map={mapInfo(match.map)}
          rounds={rounds}
          initialReview={getReview(id)}
        />
      </main>
    </>
  );
}
