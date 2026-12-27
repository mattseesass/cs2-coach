"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MapInfo } from "@/lib/mapgeo";
import type { ReviewRow } from "@/lib/review";
import { REVIEW_LINES, pick } from "@/lib/roast";
import { Replay, type Pause } from "./Replay";
import { VideoSection } from "./VideoSection";

const ERR: Record<string, string> = {
  budget: REVIEW_LINES.budget,
  daily_limit: REVIEW_LINES.limit,
};
const LEAD_IN_TICKS = 5 * 64; // start the replay 5 s before the key moment

export function ReviewSection({
  matchId,
  map,
  rounds,
  initial,
}: {
  matchId: string;
  map: MapInfo | null;
  rounds: number[];
  initial: ReviewRow | null;
}) {
  const [review, setReview] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const [round, setRound] = useState<number>(rounds[0] ?? 1);
  const [startTick, setStartTick] = useState<number | undefined>(undefined);
  const replayRef = useRef<HTMLDivElement>(null);
  const busy = review?.status === "queued" || review?.status === "running";

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      setN((x) => x + 1);
      const r = await fetch(`/api/matches/${matchId}/review`, { cache: "no-store" }).catch(() => null);
      if (r?.ok) setReview(((await r.json()) as { review: ReviewRow | null }).review);
    }, 2500);
    return () => clearInterval(t);
  }, [busy, matchId]);

  const start = async () => {
    setError(null);
    const r = await fetch(`/api/matches/${matchId}/review`, { method: "POST" }).catch(() => null);
    const body = r ? ((await r.json().catch(() => ({}))) as { review?: ReviewRow; error?: string }) : {};
    if (r?.ok && body.review) setReview(body.review);
    else setError(ERR[body.error ?? ""] ?? REVIEW_LINES.failed);
  };

  const rv = review?.status === "done" ? review.review : null;
  // Auto-pause on every reviewed moment in the round being watched.
  const pauses: Pause[] = useMemo(
    () =>
      (rv?.rounds ?? [])
        .filter((r) => r.round === round)
        .map((r) => ({
          tick: r.pause_tick,
          title: `Round ${r.round}: ${r.title}`,
          body: (
            <>
              <span>{r.mistake}</span>
              <span>
                <b>Fix:</b> {r.fix}
              </span>
            </>
          ),
        })),
    [rv, round],
  );

  const watch = (rn: number, tick: number) => {
    setRound(rn);
    setStartTick(Math.max(0, tick - LEAD_IN_TICKS));
    replayRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      <section className="card">
        <b className="h">AI review</b>
        {!review || review.status === "failed" ? (
          <div className="review-cta">
            <p className="quip">{review?.status === "failed" ? (ERR[review.error ?? ""] ?? REVIEW_LINES.failed) : REVIEW_LINES.cta}</p>
            <button type="button" className="steam-btn" onClick={start}>
              {review?.status === "failed" ? "Try again" : "Review my key rounds"}
            </button>
          </div>
        ) : null}
        {busy ? (
          <>
            <p className="quip">{pick(REVIEW_LINES.running, Math.floor(n / 3))}</p>
            <div className="bar indeterminate">
              <i />
            </div>
            <p className="note">This takes about a minute. You can watch the replay below meanwhile.</p>
          </>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        {rv ? (
          <>
            <p className="quip">{rv.headline}</p>
            <p className="focus">
              <b>Next match:</b> {rv.focus}
            </p>
            {rv.patterns.length ? (
              <ul className="patterns">
                {rv.patterns.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </section>

      {rv ? <VideoSection matchId={matchId} /> : null}

      {rv?.rounds.map((r) => (
        <section key={r.round} className={`card rv v-${r.verdict}`}>
          <div className="ph">
            <b className="h">
              Round {r.round}: {r.title}
            </b>
            <span className="tag">{r.verdict}</span>
          </div>
          <p>{r.what_happened}</p>
          <p className="quip">{r.roast}</p>
          <p>
            <b>{r.verdict === "good" ? "Why it worked:" : "The mistake:"}</b> {r.mistake}
          </p>
          <p>
            <b>Fix:</b> {r.fix}
          </p>
          {map ? (
            <button type="button" className="linkbtn" onClick={() => watch(r.round, r.pause_tick)}>
              Watch it on the 2D replay
            </button>
          ) : null}
        </section>
      ))}

      {map && rounds.length ? (
        <div ref={replayRef}>
          <Replay
            matchId={matchId}
            map={map}
            rounds={rounds}
            round={round}
            onRound={(x) => {
              setStartTick(undefined);
              setRound(x);
            }}
            pauses={pauses}
            startTick={startTick}
          />
        </div>
      ) : null}
    </>
  );
}
