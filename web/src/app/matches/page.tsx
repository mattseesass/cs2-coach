import { redirect } from "next/navigation";
import { currentSteamId } from "@/lib/session";
import { autoStatus } from "@/lib/autofetch";
import { kickWorker, listMatches } from "@/lib/matches";
import { Header } from "../Header";
import { MatchesClient } from "./MatchesClient";

export const dynamic = "force-dynamic";

export default async function MatchesPage() {
  const steamid = await currentSteamId();
  if (!steamid) redirect("/api/auth/steam");
  kickWorker();
  return (
    <>
      <Header steamid={steamid} />
      <main className="page">
        <MatchesClient initial={listMatches(steamid)} initialAuto={autoStatus(steamid)} />
      </main>
    </>
  );
}
