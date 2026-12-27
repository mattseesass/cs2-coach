import { currentSteamId } from "@/lib/session";
import { loadProfile, sensHistory } from "@/lib/setup-store";
import { Header } from "../Header";
import { ConfigClient } from "./ConfigClient";

export const dynamic = "force-dynamic";

export default async function ConfigPage({ searchParams }: { searchParams: Promise<{ sens?: string }> }) {
  const steamid = await currentSteamId();
  const q = Number((await searchParams).sens);
  const profile = steamid ? loadProfile(steamid) : {};
  const last = steamid ? sensHistory(steamid, 1)[0] : undefined;
  const sens = q > 0 && q <= 10 ? q : (last?.newSens ?? profile.sens ?? 1.25);
  return (
    <>
      <Header steamid={steamid} />
      <main className="page">
        <ConfigClient initialSens={sens} dpi={profile.dpi} fromTest={!!(q > 0 || last)} />
      </main>
    </>
  );
}
