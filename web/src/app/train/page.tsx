import { redirect } from "next/navigation";
import { utcDayKey } from "@/components/aim-trainer/meta";
import { MODES, type Mode } from "@/components/aim-trainer/types";
import { currentSteamId } from "@/lib/session";
import { loadTrainerState } from "@/lib/trainer-store";
import { Header } from "../Header";
import { TrainClient } from "./TrainClient";

export const dynamic = "force-dynamic";

export default async function TrainPage({ searchParams }: { searchParams: Promise<{ focus?: string }> }) {
  const steamid = await currentSteamId();
  if (!steamid) redirect("/api/auth/steam");
  const state = loadTrainerState(steamid, utcDayKey(new Date()));
  // ?focus=peeks,headshots: drills picked by the match report. Only those modes show, with a way back to all.
  const focus = ((await searchParams).focus ?? "").split(",").filter((m): m is Mode => (MODES as string[]).includes(m));
  return (
    <>
      <Header steamid={steamid} />
      <main className="page train-page">
        <TrainClient steamid={steamid} initial={state} focus={focus.length ? focus : undefined} />
      </main>
    </>
  );
}
