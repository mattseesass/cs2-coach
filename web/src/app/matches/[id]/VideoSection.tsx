"use client";

import { useCallback, useEffect, useState } from "react";

// "Make the video" (step 6): starts the local video runner on this PC and plays the result here.
// Hidden on the public site (the API answers enabled: false).

type State = { enabled: boolean; stage?: string; done?: number; total?: number; seconds?: number; hasVideo?: boolean; at?: number };

const STAGE: Record<string, string> = {
  script: "Writing the script…",
  voice: "Recording the voice-over…",
  clips: "Recording the clips…",
  edit: "Editing the video…",
};

export function VideoSection({ matchId }: { matchId: string }) {
  const [s, setS] = useState<State | null>(null);
  const [v, setV] = useState(0);
  const load = useCallback(async () => {
    const r = await fetch(`/api/matches/${matchId}/video`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setS((await r.json()) as State);
  }, [matchId]);
  useEffect(() => {
    void load();
  }, [load]);
  const running = !!s?.stage && s.stage in STAGE;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [running, load]);
  useEffect(() => {
    if (s?.stage === "done") setV(s.at ?? Date.now());
  }, [s?.stage, s?.at]);

  if (!s?.enabled) return null;
  const start = async (capture: "cs2" | "radar", fresh = false) => {
    await fetch(`/api/matches/${matchId}/video`, { method: "POST", body: JSON.stringify({ capture, fresh }) }).catch(() => null);
    setS({ ...s, stage: "script" });
    setTimeout(load, 1500);
  };

  return (
    <section className="card video-card">
      <b className="h">Video breakdown</b>
      {running ? (
        <>
          <p className="quip">
            {STAGE[s.stage!]}
            {s.stage === "clips" && s.total ? ` ${s.done ?? 0}/${s.total}` : ""}
          </p>
          <div className="bar indeterminate">
            <i />
          </div>
          <p className="note">CS2 opens by itself to record the clips and closes when it is done. Don&apos;t touch the game window meanwhile.</p>
        </>
      ) : s.stage === "done" || s.hasVideo ? (
        <>
          <video key={v} className="video-player" controls preload="metadata" src={`/api/matches/${matchId}/video?file=1&v=${v}`} />
          <div className="video-actions">
            <button type="button" className="linkbtn" onClick={() => start("cs2", true)}>
              Make it again
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="note">
            Turns this review into a narrated video: CS2 plays the key rounds, the voice-over explains them, and it edits itself. Takes
            about 10 minutes.
          </p>
          {s.stage === "failed" || s.stage === "stopped" ? <p className="error">The last run stopped. Try again.</p> : null}
          <div className="video-actions">
            <button type="button" className="steam-btn" onClick={() => start("cs2")}>
              Make the video
            </button>
            <button type="button" className="linkbtn" onClick={() => start("radar")}>
              2D only (no CS2)
            </button>
          </div>
        </>
      )}
    </section>
  );
}
