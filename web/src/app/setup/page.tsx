import { redirect } from "next/navigation";
import { currentSteamId } from "@/lib/session";
import { loadProfile, sensHistory } from "@/lib/setup-store";
import { db } from "@/lib/db";
import { Header } from "../Header";
import { SetupClient } from "./SetupClient";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const steamid = await currentSteamId();
  if (!steamid) redirect("/api/auth/steam");
  const profile = loadProfile(steamid);
  const s = db().prepare("SELECT json FROM trainer_settings WHERE steamid = ?").get(steamid) as { json: string } | undefined;
  const trainerSettings = s ? JSON.parse(s.json) : {};
  const history = sensHistory(steamid, 5).map(({ oldSens, newSens, createdAt }) => ({ oldSens, newSens, createdAt }));
  return (
    <>
      <Header steamid={steamid} />
      <main className="page">
        <SetupClient profile={profile} trainerSettings={trainerSettings} history={history} />
      </main>
    </>
  );
}
