"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { mergeTrainerSettings, type DrillRun } from "@/components/DrillStage";
import type { TrainerResult, TrainerSettings } from "@/components/aim-trainer/types";
import { cmPer360 } from "@/components/aim-trainer/meta";
import { LOADING, RANKS, pick, sensReaction, sensVerdict, testReaction } from "@/lib/roast";
import { DRILL_SECONDS, ROUND_STEPS, confidenceNote, nextRound, planRound, points, recommend, sensFromConfig, type SensTest } from "@/lib/sens";
import type { Profile } from "@/lib/setup-store";

const DrillStage = dynamic(() => import("@/components/DrillStage").then((m) => m.DrillStage), { ssr: false });

type Phase = "intake" | "warmup" | "test" | "roundDone" | "result";
type HistoryRow = { oldSens: number; newSens: number; createdAt: string };

const DRILL_NAMES = { flicks: "Flicks", tracking: "Tracking" } as const;
const WARMUP_SECONDS = 20;

export function SetupClient({
  profile,
  trainerSettings,
  history,
}: {
  profile: Profile;
  trainerSettings: Partial<TrainerSettings>;
  history: HistoryRow[];
}) {
  const [phase, setPhase] = useState<Phase>("intake");
  const [sensText, setSensText] = useState(String(profile.sens ?? trainerSettings.sensitivity ?? ""));
  const [paste, setPaste] = useState("");
  const [dpi, setDpi] = useState(String(profile.dpi ?? trainerSettings.dpi ?? 800));
  const [rank, setRank] = useState<string | undefined>(profile.rank);
  const [seed] = useState(() => Math.floor(Math.random() * 1e9));

  const [tests, setTests] = useState<SensTest[]>([]);
  const [idx, setIdx] = useState(0);
  const [drill, setDrill] = useState<0 | 1>(0);
  const [round, setRound] = useState(0);
  const [lastLine, setLastLine] = useState<string | null>(null);
  const [saved, setSaved] = useState<"no" | "saving" | "yes" | "error">("no");

  const baseSens = Number(sensText);
  const sensOk = baseSens > 0 && baseSens <= 10;
  const dpiNum = Number(dpi);
  const settings = useMemo(() => mergeTrainerSettings({ ...trainerSettings, dpi: dpiNum || 800 }), [trainerSettings, dpiNum]);

  const start = () => {
    if (!sensOk) return;
    void fetch("/api/setup/sens", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rank, dpi: dpiNum || undefined, sens: baseSens }),
    }).catch(() => {});
    setTests(planRound(0, baseSens, seed, 0));
    setIdx(0);
    setDrill(0);
    setRound(0);
    setLastLine(null);
    setSaved("no");
    setPhase("warmup");
  };

  const current = tests[idx];
  const drillName = drill === 0 ? "flicks" : "tracking";

  const run: DrillRun | null = useMemo(() => {
    if (phase === "warmup") {
      return {
        id: "warmup",
        mode: "flicks",
        seed: `warmup-${seed}`,
        sens: baseSens,
        seconds: WARMUP_SECONDS,
        title: "Warm-up (doesn't count)",
        subtitle: `${WARMUP_SECONDS} s of flicks at your current sens. Shake the rust off. We're not looking. (We are.)`,
      };
    }
    if (phase === "test" && current) {
      return {
        id: `${idx}-${drill}`,
        mode: drillName,
        // Same targets for every sens in a round, so only the sens changes.
        seed: `setup-${drillName}-r${current.round}-${seed}`,
        sens: current.sens,
        seconds: DRILL_SECONDS,
        title: `Sens ${current.label} · ${DRILL_NAMES[drillName]}`,
        subtitle:
          drillName === "flicks"
            ? `${DRILL_SECONDS} s. Click the targets. Fast and accurate both count.`
            : `${DRILL_SECONDS} s. Keep the crosshair on the bot. Head time counts more.`,
      };
    }
    return null;
  }, [phase, current, idx, drill, drillName, seed, baseSens]);

  const finishRound = useCallback(
    (all: SensTest[], r: number) => {
      const rec = recommend(all);
      if (!rec) return;
      if (r === 0) {
        const next = nextRound(all, 1, seed);
        setTests([...all, ...next]);
        setRound(1);
        setIdx(all.length);
        setDrill(0);
        return;
      }
      if (r === 1) {
        setPhase("roundDone");
        return;
      }
      setPhase("result");
    },
    [seed],
  );

  const onDone = useCallback(
    (res: TrainerResult) => {
      if (phase === "warmup") {
        setLastLine(`Warm-up done: ${Math.round(res.accuracy * 100)}% accuracy. Now it counts.`);
        setPhase("test");
        return;
      }
      if (phase !== "test" || !current) return;
      const entry = { score: res.score, accuracy: res.accuracy };
      const updated = tests.map((t, i) => (i === idx ? { ...t, [drillName]: entry } : t));
      setTests(updated);
      // Reaction compares this run with the same drill in the player's earlier tests.
      const same = updated.map((t) => t[drillName]?.score).filter((x): x is number => typeof x === "number");
      const avg = same.reduce((a, b) => a + b, 0) / same.length;
      setLastLine(testReaction(drillName, avg > 0 ? res.score / avg : 1, res.accuracy, seed + idx * 2 + drill));
      if (drill === 0) {
        setDrill(1);
        return;
      }
      const roundEnd = idx + 1 >= updated.length || updated[idx + 1].round !== current.round;
      if (!roundEnd) {
        setIdx(idx + 1);
        setDrill(0);
        return;
      }
      finishRound(updated, current.round);
    },
    [phase, current, tests, idx, drill, drillName, seed, finishRound],
  );

  const oneMoreRound = () => {
    const next = nextRound(tests, 2, seed);
    if (!next.length) return;
    setTests([...tests, ...next]);
    setRound(2);
    setIdx(tests.length);
    setDrill(0);
    setPhase("test");
  };

  const result = phase === "result" ? recommend(tests) : null;

  const save = useCallback(async () => {
    setSaved("saving");
    try {
      const res = await fetch("/api/setup/sens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldSens: baseSens, tests }),
      });
      setSaved(res.ok ? "yes" : "error");
    } catch {
      setSaved("error");
    }
  }, [baseSens, tests]);

  // Save once when the result shows.
  useEffect(() => {
    if (phase === "result" && saved === "no") void save();
  }, [phase, saved, save]);

  const totalTests = round >= 2 ? tests.length : 6;
  const testNo = Math.min(idx + 1, totalTests);

  /* ---------- screens ---------- */

  if (phase === "intake") {
    const rankLine = RANKS.find((r) => r.id === rank)?.line;
    return (
      <section className="setup">
        <p className="kicker">Setup test · about 8 minutes</p>
        <h1 className="big">Let&apos;s find out if it was the settings.</h1>
        <p className="lead">Spoiler: it usually isn&apos;t. But we&apos;ll test it properly, like an eye test. You play short drills at different sensitivities. You won&apos;t know which one is which.</p>

        <div className="card">
          <label className="field">
            <span>Your CS2 sensitivity. Be honest, we&apos;ll test it anyway.</span>
            <input inputMode="decimal" value={sensText} onChange={(e) => setSensText(e.target.value.replace(",", "."))} placeholder="e.g. 1.25" />
          </label>
          {sensOk ? <p className="quip">{sensReaction(baseSens)}</p> : null}
          <details className="paste">
            <summary>Don&apos;t know it? Paste your config or console line</summary>
            <textarea
              value={paste}
              onChange={(e) => {
                setPaste(e.target.value);
                const v = sensFromConfig(e.target.value);
                if (v) setSensText(String(v));
              }}
              placeholder={'sensitivity "1.25"'}
              rows={3}
            />
            <small>Find it in CS2: Settings → Keyboard / Mouse → Mouse Sensitivity. Or type sensitivity in the console.</small>
          </details>

          <label className="field">
            <span>Mouse DPI (on the mouse or in its software)</span>
            <input inputMode="numeric" value={dpi} onChange={(e) => setDpi(e.target.value.replace(/\D/g, ""))} placeholder="800" />
          </label>
          {sensOk && dpiNum > 0 ? (
            <p className="note">
              eDPI {Math.round(baseSens * dpiNum)} · {cmPer360(baseSens, dpiNum).toFixed(1)} cm per 360°
            </p>
          ) : null}

          <div className="field">
            <span>Your rank. This is just for the jokes. Mostly.</span>
            <div className="chips">
              {RANKS.map((r) => (
                <button key={r.id} type="button" className={`chip${rank === r.id ? " on" : ""}`} onClick={() => setRank(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          {rankLine ? <p className="quip">{rankLine}</p> : null}

          <button className="steam-btn" type="button" disabled={!sensOk} onClick={start}>
            Start the test
          </button>
          <p className="note">Use the mouse and mousepad you play CS2 with. Chrome or Edge on a PC works best.</p>
        </div>

        {history.length ? (
          <div className="card">
            <b>Your earlier tests</b>
            <ul className="hist">
              {history.map((h) => (
                <li key={h.createdAt}>
                  {new Date(h.createdAt).toLocaleDateString()}: {h.oldSens} → <b>{h.newSens}</b>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    );
  }

  if (phase === "roundDone") {
    const rec = recommend(tests);
    return (
      <section className="setup">
        <p className="kicker">2 rounds done · 6 tests</p>
        <h1 className="big">{pick(["The AI has seen enough.", "We have a suspect."], seed)}</h1>
        <p className="lead">
          We can show your result now, or run one more round of 3 tests (about 3 minutes) closer to your best value
          {rec ? ` (somewhere near ${rec.sens.toFixed(2)})` : ""} to make it more exact.
        </p>
        <div className="row">
          <button className="steam-btn" type="button" onClick={oneMoreRound}>
            One more round
          </button>
          <button className="linkbtn big-link" type="button" onClick={() => setPhase("result")}>
            Show me
          </button>
        </div>
      </section>
    );
  }

  if (phase === "result" && result) {
    const verdict = sensVerdict({ oldSens: baseSens, newSens: result.sens, spread: result.spread });
    const ps = points(tests);
    return (
      <section className="setup">
        <p className="kicker">Your result</p>
        <h1 className="big">{verdict.title}</h1>
        <p className="lead">{verdict.body}</p>
        <div className="stats">
          <div>
            <span>Old sens</span>
            <b className="dim">{baseSens}</b>
          </div>
          <div>
            <span>New sens</span>
            <b className="hl">{result.sens.toFixed(2)}</b>
          </div>
          <div>
            <span>eDPI</span>
            <b>{dpiNum ? Math.round(result.sens * dpiNum) : "–"}</b>
          </div>
          <div>
            <span>cm per 360°</span>
            <b>{dpiNum ? cmPer360(result.sens, dpiNum).toFixed(1) : "–"}</b>
          </div>
        </div>
        <p className="note">{confidenceNote(result)}</p>
        <SensChart points={ps} best={result.sens} />
        <div className="row">
          <Link className="steam-btn" href={`/config?sens=${result.sens.toFixed(2)}`}>
            Get my config
          </Link>
          <button className="linkbtn big-link" type="button" onClick={() => setPhase("intake")}>
            Test again
          </button>
        </div>
        <p className="note">
          {saved === "saving" ? "Saving…" : saved === "yes" ? "Saved to your account. Retest in a week and we'll show if it moved." : saved === "error" ? "Couldn't save this one. The result above is still right." : null}
        </p>
        <p className="note small">
          How it works: each sens got a flick drill (speed × accuracy) and a tracking drill (time on target). Each score is compared with
          your own average, so a bad day hits every sens equally. Round 1 tests ±{ROUND_STEPS[0] * 100}%, round 2 ±
          {ROUND_STEPS[1] * 100}%, round 3 ±{ROUND_STEPS[2] * 100}% around your best so far.
        </p>
      </section>
    );
  }

  // warmup / test: the stage stays mounted so the 3D engine is made only once.
  return (
    <section className="setup">
      <div className="testbar">
        <span>{phase === "warmup" ? "Warm-up" : `Round ${round + 1} · Test ${testNo} of ${totalTests} · ${DRILL_NAMES[drillName]} ${drill + 1}/2`}</span>
        <span className="quip-inline">{lastLine ?? pick(LOADING, seed)}</span>
      </div>
      {run ? <DrillStage run={run} settings={settings} onDone={onDone} /> : null}
      <p className="note">Esc pauses. You can&apos;t see which sens you&apos;re on. That&apos;s the point.</p>
    </section>
  );
}

function SensChart({ points: ps, best }: { points: { sens: number; combined: number }[]; best: number }) {
  if (ps.length < 2) return null;
  const W = 640, H = 200, P = 32;
  const xs = ps.map((p) => p.sens);
  const ys = ps.map((p) => p.combined);
  const x0 = Math.min(...xs, best), x1 = Math.max(...xs, best);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sx = (x: number) => P + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * P);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0 || 1)) * (H - 2 * P);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score per sensitivity">
        <line x1={P} y1={H - P} x2={W - P} y2={H - P} className="axis" />
        <line x1={sx(best)} y1={P / 2} x2={sx(best)} y2={H - P} className="bestline" />
        <polyline points={ps.map((p) => `${sx(p.sens)},${sy(p.combined)}`).join(" ")} className="curve" />
        {ps.map((p) => (
          <g key={p.sens}>
            <circle cx={sx(p.sens)} cy={sy(p.combined)} r={5} className="dot" />
            <text x={sx(p.sens)} y={H - P + 18} textAnchor="middle" className="tick">
              {p.sens.toFixed(2)}
            </text>
          </g>
        ))}
      </svg>
      <figcaption>Your score at each sens you tested (higher is better). The line is our pick.</figcaption>
    </figure>
  );
}
