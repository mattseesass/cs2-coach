import Link from "next/link";
import { redirect } from "next/navigation";
import { currentSteamId } from "@/lib/session";
import { progressData } from "@/lib/progress";
import { Header } from "../Header";
import { ProgressClient } from "./ProgressClient";

export const dynamic = "force-dynamic";

export default async function ProgressPage() {
  const steamid = await currentSteamId();
  if (!steamid) redirect("/api/auth/steam");
  const data = progressData(steamid);
  return (
    <>
      <Header steamid={steamid} />
      <main className="page progress">
        <h1 className="progress-title">Before / after</h1>
        {data.matches === 0 && !data.sens && data.trainer.length === 0 ? (
          <section className="card">
            <p className="quip">No matches, no tests, no trainer runs. The AI cannot judge what it has not seen. Yet.</p>
            <p className="note" style={{ marginTop: 0 }}>
              Upload a match or connect auto-fetch on <Link href="/matches">Matches</Link>, then come back.
            </p>
          </section>
        ) : (
          <ProgressClient data={data} />
        )}
      </main>
    </>
  );
}
