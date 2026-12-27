"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { Challenge, Compare, Focus, FocusDrill, Point, Progress, Series } from "@/lib/progress";

// Step 7 charts. Hand-made SVG (no chart library): one series per chart, 2px line, hover crosshair + tooltip,
// a table view under every chart. Lines draw in once on load (looks good on camera); reduced motion skips that.

const fmt = (v: number | null, digits: number, unit = "") =>
  v == null ? "–" : `${v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}${unit}`;
const day = (at: string) => new Date(at.length <= 10 ? `${at}T12:00:00Z` : at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function headline(c: Compare | undefined, matches: number): string {
  if (matches < 2) return "One match is a sample, not a trend. Play another one. The AI is patient.";
  if (!c || c.before == null || c.now == null) return "Not enough data in these matches to judge. Suspicious, but fine.";
  const d = Math.round(c.now - c.before);
  if (d >= 5) return `Coach score up ${d}. Either you got better or the enemies got worse. We'll take it.`;
  if (d <= -5) return `Coach score down ${-d}. You practised. Just not the right things.`;
  return `Coach score moved ${d >= 0 ? "+" : ""}${d}. Consistent. Consistently this.`;
}

function CountUp({ to, digits, unit }: { to: number | null; digits: number; unit: string }) {
  const [v, setV] = useState<number | null>(to == null ? null : 0);
  useEffect(() => {
    if (to == null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setV(to);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 1100);
      setV(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{fmt(v, digits, unit)}</>;
}

function Tile({ c, hidden }: { c: Compare; hidden?: boolean }) {
  if (hidden)
    return (
      <div className="ptile flat">
        <span className="ptile-h">{c.title}</span>
        <span className="ptile-now">{fmt(c.before, c.digits, c.unit)}</span>
        <span className="ptile-was">before the challenge · now: hidden</span>
      </div>
    );
  const has = c.before != null && c.now != null;
  const diff = has ? c.now! - c.before! : 0;
  const eps = c.digits === 0 ? 0.5 : 0.005;
  const better = c.better === "up" ? diff > eps : diff < -eps;
  const worse = c.better === "up" ? diff < -eps : diff > eps;
  const cls = better ? "up" : worse ? "down" : "flat";
  return (
    <div className={`ptile ${cls}`}>
      <span className="ptile-h">{c.title}</span>
      <span className="ptile-now">
        <CountUp to={c.now ?? c.before} digits={c.digits} unit={c.unit.trim() === "ms" ? "" : c.unit} />
        {c.unit.trim() === "ms" && (c.now ?? c.before) != null ? <small className="ptile-unit"> ms</small> : null}
      </span>
      <span className="ptile-was">
        {has ? (
          <>
            was {fmt(c.before, c.digits, c.unit)} ·{" "}
            <b>
              {better ? "▲ better" : worse ? "▼ worse" : "= same"} {diff !== 0 && (better || worse) ? fmt(Math.abs(diff), c.digits, c.unit) : ""}
            </b>
          </>
        ) : c.before == null && c.now == null ? (
          "no data yet"
        ) : (
          "needs a 2nd match"
        )}
      </span>
    </div>
  );
}

function niceRange(vals: number[]): [number, number] {
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 1e-9) {
    const pad = Math.abs(hi) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  }
  const pad = (hi - lo) * 0.12;
  return [lo - pad, hi + pad];
}

function LineChart({ s, height = 220, digits = 0, compact = false }: { s: Series; height?: number; digits?: number; compact?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId().replace(/:/g, "");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = s.points;
  const padL = compact ? 8 : 52;
  const padR = compact ? 8 : 16;
  const padT = 14;
  const padB = compact ? 10 : 28;
  const [lo, hi] = niceRange(pts.map((p) => p.v));
  const x = (i: number) => (pts.length === 1 ? (padL + w - padR) / 2 : padL + (i * (w - padL - padR)) / (pts.length - 1));
  const y = (v: number) => padT + ((hi - v) * (height - padT - padB)) / (hi - lo);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const ticks = compact ? [] : [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) * w) / r.width;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setHover(best);
  };
  const h = hover == null ? null : pts[hover];
  return (
    <div className="pchart" ref={box}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        aria-label={`${s.title}: ${pts.map((p) => fmt(p.v, digits)).join(", ")}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id={clip}>
            <rect className="pdraw" x="0" y="0" width={w} height={height} />
          </clipPath>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} className="pgrid" />
            <text x={padL - 8} y={y(t) + 4} className="paxis" textAnchor="end">
              {fmt(t, digits)}
            </text>
          </g>
        ))}
        {!compact && pts.length > 0 ? (
          <>
            <text x={x(0)} y={height - 8} className="paxis" textAnchor={pts.length === 1 ? "middle" : "start"}>
              {day(pts[0].at)}
            </text>
            {pts.length > 1 ? (
              <text x={x(pts.length - 1)} y={height - 8} className="paxis" textAnchor="end">
                {day(pts[pts.length - 1].at)}
              </text>
            ) : null}
          </>
        ) : null}
        <g clipPath={`url(#${clip})`}>
          <path d={path} className="pline" />
          {pts.map((p, i) => (
            <circle key={i} cx={x(i)} cy={y(p.v)} r={hover === i ? 6 : pts.length <= 12 ? 4 : 0} className="pdot" />
          ))}
        </g>
        {!compact && pts.length > 1 ? (
          <text x={x(pts.length - 1)} y={y(pts[pts.length - 1].v) - 12} className="plabel" textAnchor="end">
            {fmt(pts[pts.length - 1].v, digits)}
          </text>
        ) : null}
        {hover != null ? <line x1={x(hover)} x2={x(hover)} y1={padT} y2={height - padB} className="pcross" /> : null}
      </svg>
      {h ? (
        <div
          className="ptip"
          style={{
            left: `${(x(hover!) / w) * 100}%`,
            // keep the tooltip inside the card near the edges (no sideways scroll on phones)
            transform: `translate(${x(hover!) / w > 0.7 ? "-100%" : x(hover!) / w < 0.3 ? "0" : "-50%"}, -100%)`,
          }}
        >
          <b>{fmt(h.v, digits)}</b>
          <span>
            {day(h.at)}
            {h.label ? ` · ${h.label}` : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Table({ s, digits = 0 }: { s: Series; digits?: number }) {
  return (
    <details className="ptable">
      <summary>Show the numbers</summary>
      <table>
        <tbody>
          {s.points.map((p, i) => (
            <tr key={i}>
              <td>{day(p.at)}</td>
              <td>{p.label ?? ""}</td>
              <td>{fmt(p.v, digits)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function BigChart({ s, empty, digits = 0, quip }: { s: Series | null; empty: string; digits?: number; quip?: string }) {
  return (
    <section className="card">
      <b className="h">{s?.title}</b>
      {quip ? <p className="note" style={{ margin: 0 }}>{quip}</p> : null}
      {s && s.points.length ? (
        <>
          <LineChart s={s} digits={digits} />
          <Table s={s} digits={digits} />
        </>
      ) : (
        <p className="note" style={{ margin: 0 }}>{empty}</p>
      )}
    </section>
  );
}

const delta = (pts: Point[]) => (pts.length > 1 ? pts[pts.length - 1].v - pts[0].v : null);
const num = (v: number | null) => (v == null ? "–" : Math.round(v).toLocaleString("en-US"));

function ago(at: string | null): string {
  if (!at) return "never";
  const d = Math.floor((Date.now() - Date.parse(at)) / 86400000);
  if (new Date(at).toDateString() === new Date().toDateString()) return "today";
  return d <= 1 ? "yesterday" : `${d} days ago`;
}

function DrillTile({ d }: { d: FocusDrill }) {
  const done = d.runsToday >= d.goal;
  const gain = d.firstScore != null && d.bestScore != null && d.runs > 1 ? d.bestScore - d.firstScore : null;
  return (
    <div className={`fdrill${done ? " done" : ""}`}>
      <div className="fdrill-h">
        <b>{d.label}</b>
        <span className="fdrill-state">{done ? "✓ Done today" : d.runs ? `Last: ${ago(d.lastAt)}` : "Not played yet"}</span>
      </div>
      <div className="fbar" role="img" aria-label={`Today ${d.runsToday} of ${d.goal} runs`}>
        <i style={{ transform: `scaleX(${Math.min(1, d.runsToday / d.goal)})` }} />
      </div>
      <dl className="fstats">
        <div>
          <dt>Today</dt>
          <dd>
            {d.runsToday}/{d.goal}
          </dd>
        </div>
        <div>
          <dt>Week</dt>
          <dd>{d.runsWeek}</dd>
        </div>
        <div>
          <dt>All</dt>
          <dd>{d.runs}</dd>
        </div>
        <div>
          <dt>Best{d.difficulty ? ` (${d.difficulty})` : ""}</dt>
          <dd>
            {num(d.bestScore)}
            {gain != null && gain > 0 ? <small className="up"> ▲{num(gain)}</small> : null}
          </dd>
        </div>
      </dl>
      <a className={done ? "linkbtn" : "steam-btn fdrill-go"} href={d.href}>
        {done ? "Play again" : "Train"}
      </a>
    </div>
  );
}

function FocusCard({ focus, from, hidden }: { focus: Focus[]; from: number; hidden: boolean }) {
  const due = focus.flatMap((f) => f.drills).filter((d, i, all) => all.findIndex((x) => x.mode === d.mode) === i);
  const left = due.filter((d) => d.runsToday < d.goal);
  return (
    <section className="card focus">
      <div className="focus-top">
        <b className="h">Train next</b>
        <span className="chip-s">{hidden ? `${from} matches before the challenge` : `Last ${from} ${from === 1 ? "match" : "matches"}`}</span>
        {left.length ? (
          <a className="steam-btn focus-all" href={`/train?focus=${left.map((d) => d.mode).join(",")}`}>
            Start today&apos;s drills ({left.length})
          </a>
        ) : due.length ? (
          <span className="focus-alldone">✓ All drills done today</span>
        ) : null}
      </div>
      {focus.length ? (
        <ol className="focus-list">
          {focus.map((f, i) => (
            <li key={f.id} className="focus-item">
              <div className="focus-head">
                <span className="focus-n">{i + 1}</span>
                <b className="focus-title">{f.title}</b>
                <span className="chip-s">{f.value}</span>
                <span className="chip-s">
                  Problem in {f.hits}/{f.seen} {f.seen === 1 ? "match" : "matches"}
                </span>
                {f.trend != null && !hidden ? (
                  <span className={`chip-s ${f.trend > 2 ? "up" : f.trend < -2 ? "down" : ""}`}>
                    {f.trend > 2 ? `▲ better last match` : f.trend < -2 ? `▼ worse last match` : "= same last match"}
                  </span>
                ) : null}
              </div>
              <p className="focus-fix">{f.fix}</p>
              {f.drills.length ? (
                <div className="fdrills">
                  {f.drills.map((d) => (
                    <DrillTile key={d.mode} d={d} />
                  ))}
                </div>
              ) : null}
              {f.also.length ? <p className="focus-also">Also trains this: {f.also.join(", ")} (above)</p> : null}
              {f.drills.length || f.also.length ? null : (
                <p className="focus-ingame">
                  <b>In game:</b> {f.inGame}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="note" style={{ margin: 0 }}>
          {from ? "No big problems in your recent matches. Suspicious. Keep the warm-up and play more." : "Play a match first. Then this tells you what to train."}
        </p>
      )}
    </section>
  );
}

const VERDICT = {
  pass: ["Challenge passed. The AI is as surprised as you are.", "Passed. Frame this page. It may not happen again."],
  fail: ["Challenge failed. The AI did its part.", "Failed. It was never the settings. It was never the AI either."],
};

function ChallengeCard({ c, matches }: { c: Challenge | null; matches: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const send = async (action: string) => {
    setErr(null);
    const r = await fetch("/api/challenge", { method: "POST", body: JSON.stringify({ action }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : { error: "no connection" };
    if (!r?.ok) setErr(j.error ?? "something broke");
    return !!r?.ok;
  };
  const start = async () => {
    setBusy(true);
    if (await send("start")) router.refresh();
    setBusy(false);
  };
  const reveal = async () => {
    setBusy(true);
    // A 3-2-1 before the result: made for the camera.
    for (const n of [3, 2, 1]) {
      setCount(n);
      await new Promise((r) => setTimeout(r, 900));
    }
    const okd = await send("reveal");
    setCount(null);
    setBusy(false);
    if (okd) router.refresh();
  };
  const reset = async () => {
    if (!window.confirm("Stop this challenge? Your matches stay; only the before/after split goes.")) return;
    if (await send("reset")) router.refresh();
  };

  if (!c)
    return (
      <section className="card challenge">
        <b className="h">The challenge</b>
        <p style={{ margin: 0 }}>
          Your matches so far become your <b>before</b>. Then play more matches. At the end, reveal if your stats got better.
        </p>
        <div className="row">
          <button type="button" className="steam-btn" disabled={busy || matches < 1} onClick={start}>
            Start the challenge
          </button>
          {matches < 1 ? <span className="note" style={{ margin: 0 }}>Needs one parsed match first.</span> : null}
        </div>
        {err ? <p className="error">{err}</p> : null}
      </section>
    );

  if (!c.revealed)
    return (
      <section className="card challenge running">
        <b className="h">Challenge running</b>
        {count != null ? (
          <div className="challenge-count" aria-live="assertive">
            {count}
          </div>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Started {day(c.startedAt)}. <b>{c.before}</b> {c.before === 1 ? "match" : "matches"} before, <b>{c.after}</b>{" "}
              {c.after === 1 ? "match" : "matches"} since. The result stays hidden until you reveal it.
            </p>
            <div className="row">
              <button type="button" className="steam-btn" disabled={busy || c.after < 1} onClick={reveal}>
                Reveal the result
              </button>
              {c.after < 1 ? <span className="note" style={{ margin: 0 }}>Play a match first.</span> : null}
              <button type="button" className="plan-extra linklike" onClick={reset}>
                Stop the challenge
              </button>
            </div>
          </>
        )}
        {err ? <p className="error">{err}</p> : null}
      </section>
    );

  const r = c.result!;
  const line = (r.passed ? VERDICT.pass : VERDICT.fail)[(c.before + c.after) % 2];
  return (
    <section className={`card challenge ${r.passed ? "passed" : "failed"}`}>
      <span className="challenge-verdict">{r.passed ? "PASSED" : "FAILED"}</span>
      <p className="quip" style={{ fontSize: 19 }}>{line}</p>
      <p style={{ margin: 0 }}>
        Coach score <b>{r.coachBefore ?? "–"}</b> → <b>{r.coachAfter ?? "–"}</b> · {r.better} of {r.checks} checks better, {r.worse} worse
        · {c.before} matches before, {c.after} after
      </p>
      <div className="row">
        <button type="button" className="plan-extra linklike" onClick={start}>
          Start a new challenge
        </button>
      </div>
      {err ? <p className="error">{err}</p> : null}
    </section>
  );
}

export function ProgressClient({ data }: { data: Progress }) {
  const coach = data.compare.find((c) => c.id === "coach");
  const dets = data.detectors.filter((d) => d.points.length);
  const hidden = !!data.challenge && !data.challenge.revealed;
  return (
    <div className="pwrap">
      <p className="quip progress-quip">
        {hidden ? "The AI has seen your new matches. It is not telling you. Yet." : headline(coach, data.matches)}
      </p>
      <p className="note progress-sub">
        {data.matches} {data.matches === 1 ? "match" : "matches"}
        {data.firstAt ? ` since ${day(data.firstAt)}` : ""}.{" "}
        {data.challenge
          ? "“Was” = your matches before the challenge, the big number = your matches since (averaged)."
          : "“Was” = your first matches, the big number = your latest (up to 3 each, averaged)."}
      </p>
      <ChallengeCard c={data.challenge} matches={data.matches} />
      <FocusCard focus={data.focus} from={data.focusFrom} hidden={hidden} />
      <div className="ptiles">
        {data.compare.map((c) => (
          <Tile key={c.id} c={c} hidden={hidden} />
        ))}
      </div>

      <div className="pgrid2">
        <BigChart
          s={data.rating ?? { id: "rating", title: "Premier rating", unit: "", better: "up", points: [] }}
          empty="No Premier rating in your demos yet. Play Premier, or the rating stays a mystery (like your utility)."
        />
        <BigChart
          s={data.coach ?? { id: "coach", title: "Coach score", unit: "", better: "up", points: [] }}
          quip="0–100 from the 8 checks below. Higher is better."
          empty="Needs a parsed match with enough rounds."
        />
      </div>

      {dets.length ? (
        <section className="card">
          <b className="h">The 8 checks, match by match</b>
          <p className="note" style={{ margin: 0 }}>Score 0–100 per check. Higher is better. Hover a point for the real number.</p>
          <div className="pmulti">
            {dets.map((d) => {
              const dv = delta(d.points);
              return (
                <div key={d.id} className="pmini" title={d.note}>
                  <div className="pmini-h">
                    <span>{d.title}</span>
                    <b className={dv == null ? "" : dv > 2 ? "up" : dv < -2 ? "down" : "flat"}>
                      {d.points[d.points.length - 1].v}
                      {dv == null ? "" : dv > 2 ? ` ▲${Math.round(dv)}` : dv < -2 ? ` ▼${Math.round(-dv)}` : " ="}
                    </b>
                  </div>
                  <LineChart s={d} height={70} compact />
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <div className="pgrid2">
        <BigChart
          s={data.sens ?? { id: "sens", title: "Sensitivity", unit: "", better: "up", points: [] }}
          digits={2}
          quip="Your in-game sens before and after each setup test."
          empty="No setup test yet. It was never the settings, but let's prove it."
        />
        <section className="card">
          <b className="h">Trainer</b>
          {data.trainerModes.length ? (
            <div className="ttable-wrap">
              <table className="ttable">
                <thead>
                  <tr>
                    <th>Mode</th>
                    <th>Runs</th>
                    <th>Week</th>
                    <th>Best</th>
                    <th>Last</th>
                    <th>Played</th>
                  </tr>
                </thead>
                <tbody>
                  {data.trainerModes.map((m) => {
                    const gain = m.runs > 1 ? m.bestScore - m.firstScore : 0;
                    return (
                      <tr key={m.id}>
                        <td>
                          {m.title} <small>{m.difficulty}</small>
                        </td>
                        <td>{m.runs}</td>
                        <td>{m.runsWeek}</td>
                        <td>
                          {num(m.bestScore)}
                          {gain > 0 ? <small className="up"> ▲{num(gain)}</small> : null}
                        </td>
                        <td>{num(m.lastScore)}</td>
                        <td>{ago(m.lastAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {data.trainer.length ? (
            <div className="pmulti">
              {data.trainer.slice(0, 6).map((t) => (
                <div key={t.id} className="pmini">
                  <div className="pmini-h">
                    <span>{t.title}, best per day</span>
                    <b>{Math.round(t.points[t.points.length - 1].v).toLocaleString("en-US")}</b>
                  </div>
                  <LineChart s={t} height={70} compact />
                </div>
              ))}
            </div>
          ) : (
            <p className="note" style={{ margin: 0 }}>No trainer runs yet. The bots are waiting. They are not scared.</p>
          )}
        </section>
      </div>
    </div>
  );
}
