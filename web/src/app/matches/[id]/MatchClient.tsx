"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { MatchRow } from "@/lib/matches";
import type { Report } from "@/lib/problems";
import { REPORT_LINES, pick } from "@/lib/roast";
import type { MapInfo } from "@/lib/mapgeo";
import type { ReviewRow } from "@/lib/review";
import { ReviewSection } from "./ReviewSection";

function level(sev: number | null, enough: boolean) {
  if (!enough || sev == null) return { cls: "lv-na", label: "Not enough data" };
  if (sev >= 0.66) return { cls: "lv-bad", label: "Problem" };
  if (sev >= 0.35) return { cls: "lv-mid", label: "Could be better" };
  return { cls: "lv-ok", label: "Fine" };
}

export function MatchClient({
  initial,
  initialReport,
  map,
  rounds,
  initialReview,
}: {
  initial: MatchRow;
  initialReport: Report | null;
  map: MapInfo | null;
  rounds: number[];
  initialReview: ReviewRow | null;
}) {
  const [match, setMatch] = useState(initial);
  const [report, setReport] = useState(initialReport);
  const [tick, setTick] = useState(0);
  const waiting = match.status === "queued" || match.status === "parsing";

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(async () => {
      setTick((n) => n + 1);
      const r = await fetch(`/api/matches/${match.id}`, { cache: "no-store" }).catch(() => null);
      if (!r?.ok) return;
      const body = (await r.json()) as { match: MatchRow; report: Report | null };
      setMatch(body.match);
      setReport(body.report);
    }, 2000);
    return () => clearInterval(t);
  }, [waiting, match.id]);

  if (waiting) {
    return (
      <div className="report">
        <p className="kicker">Match review</p>
        <h1 className="big">{match.status === "queued" && (match.queue_position ?? 1) > 1 ? `In line (#${match.queue_position})` : "Reading your demo"}</h1>
        <p className="quip">{pick(REPORT_LINES.parsing, Math.floor(tick / 3))}</p>
        <div className="bar indeterminate">
          <i />
        </div>
        <p className="note">A full match takes about 20–40 seconds. You can leave this page; it keeps going.</p>
      </div>
    );
  }

  if (match.status !== "done" || !match.summary || !report) {
    const line =
      match.status === "not_in_demo" ? REPORT_LINES.not_in_demo : match.error === "server_busy" ? REPORT_LINES.busy : REPORT_LINES.failed;
    return (
      <div className="report">
        <p className="kicker">Match review</p>
        <h1 className="big">{match.status === "not_in_demo" ? "Wrong demo" : "That didn't work"}</h1>
        <p className="quip">{line}</p>
        <Link className="steam-btn" href="/matches">
          Upload another demo
        </Link>
      </div>
    );
  }

  const s = match.summary;
  const p = s.player;
  return (
    <div className="report">
      <p className="kicker">
        Match review · {s.map?.replace(/^de_/, "") ?? "unknown map"} · {s.score.won}–{s.score.lost}
      </p>
      <h1 className="big">{report.problems.length ? "Your top 3 problems" : "Match report"}</h1>
      <p className="quip">{report.headline}</p>

      <div className="stats">
        <div>
          <span>K / D</span>
          <b>
            {p.kills}/{p.deaths}
          </b>
        </div>
        <div>
          <span>ADR</span>
          <b>{Math.round(p.adr)}</b>
        </div>
        <div>
          <span>Headshot %</span>
          <b>{Math.round(p.hs_pct)}%</b>
        </div>
        <div>
          <span>Rounds</span>
          <b>{s.rounds_played}</b>
        </div>
      </div>

      {report.problems.map((pr, i) => (
        <section key={pr.id} className="card problem">
          <div className="ph">
            <span className="pn">#{i + 1}</span>
            <b className="h">{pr.title}</b>
            <span className="pv">{pr.value}</span>
          </div>
          {i > 0 ? <p className="quip">{pr.roast}</p> : null}
          <p className="pexp">{pr.explain}</p>
          <p className="pfix">
            <b>Fix:</b> {pr.fix}
          </p>
          <div className="row">
            {pr.drills.length ? (
              <Link className="steam-btn big-link" href={`/train?focus=${pr.drills.map((d) => d.mode).join(",")}`}>
                Train it: {pr.drills.map((d) => d.label).join(" + ")}
              </Link>
            ) : null}
            <span className="pgame">In game: {pr.inGame}</span>
          </div>
        </section>
      ))}

      <section className="card">
        <b className="h">Your routine (about {report.routine.reduce((a, r) => a + r.minutes, 0)} min a day)</b>
        <ol className="plain">
          {report.routine.map((r, i) => (
            <li key={i}>
              {r.href ? <Link href={r.href}>{r.label}</Link> : r.label} · {r.minutes} min
            </li>
          ))}
        </ol>
      </section>

      {rounds.length ? <ReviewSection matchId={match.id} map={map} rounds={rounds} initial={initialReview} /> : null}

      <section className="card">
        <b className="h">All numbers</b>
        <div className="slist">
          {report.stats.map((st) => {
            const lv = level(st.severity, st.enough);
            return (
              <div key={st.id} className={`srow ${lv.cls}`} title={st.explain}>
                <span>{st.title}</span>
                <b>{st.value ?? "–"}</b>
                <i>{lv.label}</i>
              </div>
            );
          })}
        </div>
        <p className="note">Hover a line to see how it is measured. Small samples are marked &quot;Not enough data&quot;.</p>
      </section>

      <div className="row">
        <Link className="linkbtn" href="/matches">
          All matches
        </Link>
      </div>
    </div>
  );
}
