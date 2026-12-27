"use client";
/** Gauntlet screens: run intro, round result (score vs target), and the end-of-run summary. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MODE_META } from "./meta";
import { ModeArt } from "./ui";
import { GAUNTLET_STAGES, ROUNDS_PER_STAGE, TWISTS, type GauntletSummary, type RoundResult, type RoundSpec } from "./gauntlet";
import type { UiSfx } from "./ui-sfx";

const ease = (t: number) => 1 - Math.pow(1 - t, 4);

/** Space / Enter run the primary action (after a short guard so clicks/keys from the round don't carry over). */
function usePrimaryKey(action: () => void, guardMs: number) {
  const ref = useRef(action);
  ref.current = action;
  useEffect(() => {
    const at = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || performance.now() - at < guardMs) return;
      if (e.code !== "Space" && e.code !== "Enter") return;
      if ((e.target as HTMLElement | null)?.tagName === "BUTTON") return;
      e.preventDefault();
      ref.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [guardMs]);
}

/** Swallows clicks for the first `ms` after mount (players are still clicking from the round). */
function useClickGuard(ms: number) {
  const at = useRef(performance.now());
  return {
    onClickCapture: (e: React.MouseEvent) => {
      if (performance.now() - at.current < ms) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}

/** 8 stages × 3 rounds: cleared = gold, failed = red, current pulses, the rest wait. */
export function StageTrack({ current, results }: { current: number; results: RoundResult[] }) {
  return (
    <div className="cat-gtrack" role="img" aria-label={`Stage ${Math.floor(current / ROUNDS_PER_STAGE) + 1} of ${GAUNTLET_STAGES}`}>
      {Array.from({ length: GAUNTLET_STAGES }, (_, s) => (
        <div key={s} className="stage">
          <div className="segs">
            {Array.from({ length: ROUNDS_PER_STAGE }, (_, r) => {
              const i = s * ROUNDS_PER_STAGE + r;
              const res = results[i];
              const cls = res ? (res.passed ? "pass" : "fail") : i === current ? "now" : "";
              return <i key={r} className={`${cls}${r === ROUNDS_PER_STAGE - 1 ? " boss" : ""}`} />;
            })}
          </div>
          <span>{s + 1}</span>
        </div>
      ))}
    </div>
  );
}

function RoundPreview({ spec, label }: { spec: RoundSpec; label: string }) {
  const m = MODE_META[spec.mode];
  return (
    <section className="cat-panel cat-gnext" style={{ ["--tc" as string]: m.accent } as CSSProperties}>
      <div className="art" aria-hidden>
        <ModeArt mode={spec.mode} />
      </div>
      <div className="body">
        <div className="cat-lbl">{label}</div>
        <b>
          {m.name}
          {spec.twist && <em> · Boss: {TWISTS[spec.twist].name}</em>}
        </b>
        <span>{spec.twist ? TWISTS[spec.twist].text : `${spec.durationSec}s · ${spec.difficulty}`}</span>
      </div>
      <div className="target">
        <div className="cat-lbl">Score to beat</div>
        <b>{spec.target.toLocaleString()}</b>
      </div>
    </section>
  );
}

function Shell({ eyebrow, title, children, footer, guard }: { eyebrow: string; title: ReactNode; children: ReactNode; footer: ReactNode; guard?: number }) {
  const g = useClickGuard(guard ?? 0);
  return (
    <div className="cat-card cat-results cat-gauntlet" {...g}>
      <header className="cat-reshead">
        <div>
          <div className="cat-eyebrow o">{eyebrow}</div>
          <h3>{title}</h3>
        </div>
      </header>
      <div className="cat-resbody cat-gbody">{children}</div>
      <footer className="cat-resfoot">{footer}</footer>
    </div>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 12 12" aria-hidden>
    <path d="M2 6h7M6 2.5 9.5 6 6 9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

export function GauntletIntro({ first, best, onStart, onBack }: { first: RoundSpec; best?: GauntletSummary | null; onStart: () => void; onBack: () => void }) {
  usePrimaryKey(onStart, 250);
  return (
    <Shell
      eyebrow="Gauntlet"
      title={
        <>
          8 stages. <em>Beat every target.</em>
        </>
      }
      footer={
        <>
          <button type="button" className="cat-cta cat-primary" onClick={onStart}>
            Start run <Arrow />
          </button>
          <button type="button" className="cat-ghost" onClick={onBack}>
            Back
          </button>
        </>
      }
    >
      <p className="cat-grules">
        Each round is {first.durationSec} seconds of a random drill. Reach the score to move on. Every third round is a boss with a twist.
        Miss one target and the run is over.
      </p>
      <StageTrack current={0} results={[]} />
      <RoundPreview spec={first} label="Round 1" />
      {best && (
        <div className="cat-heroline cat-gbest">
          <span>
            Best run: <b>stage {best.stage}</b> · {best.cleared} rounds · {best.total.toLocaleString()} pts
          </span>
        </div>
      )}
    </Shell>
  );
}

export function GauntletRound({
  spec,
  result,
  results,
  next,
  sfx,
  onNext,
  onQuit,
}: {
  spec: RoundSpec;
  result: RoundResult;
  results: RoundResult[];
  next?: RoundSpec;
  sfx: UiSfx | null;
  onNext: () => void;
  onQuit: () => void;
}) {
  const reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [shown, setShown] = useState(reduced ? result.score : 0);
  const [done, setDone] = useState(reduced);
  const crossed = useRef(false);
  usePrimaryKey(onNext, 1000);

  useEffect(() => {
    if (reduced) {
      if (result.passed) sfx?.rankUp();
      else sfx?.grade(0);
      return;
    }
    sfx?.whoosh();
    let raf = 0;
    let t0 = 0;
    const dur = Math.min(1600, 700 + String(result.score).length * 140);
    const start = window.setTimeout(() => {
      const step = (now: number) => {
        t0 ||= now;
        const t = Math.min(1, (now - t0) / dur);
        const v = Math.round(result.score * ease(t));
        setShown(v);
        if (!crossed.current && v >= spec.target) {
          crossed.current = true;
          sfx?.rankUp();
        }
        if (t < 1) {
          sfx?.tick(Math.min(1, v / spec.target));
          raf = requestAnimationFrame(step);
        } else {
          setDone(true);
          if (!result.passed) sfx?.grade(0);
          else sfx?.slam();
        }
      };
      raf = requestAnimationFrame(step);
    }, 260);
    return () => {
      clearTimeout(start);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const frac = Math.min(1, shown / spec.target);
  const over = shown >= spec.target;
  const m = MODE_META[spec.mode];
  const last = !next && result.passed;
  return (
    <Shell
      guard={1000}
      eyebrow={`Gauntlet · Stage ${spec.stage} · Round ${spec.round}${spec.twist ? ` · Boss: ${TWISTS[spec.twist].name}` : ""}`}
      title={
        <>
          <em style={{ color: m.accent }}>{m.name}</em>
        </>
      }
      footer={
        <>
          <button type="button" className="cat-cta cat-primary" onClick={onNext}>
            {result.passed ? (last ? "Finish run" : "Next round") : "See run"} <Arrow />
          </button>
          {result.passed && !last && (
            <button type="button" className="cat-ghost" onClick={onQuit}>
              Quit run
            </button>
          )}
        </>
      }
    >
      <section className={`cat-panel cat-gscore${over ? " over" : ""}${done && !result.passed ? " fail" : ""}`}>
        <div className="cat-panelhead">
          <span className="cat-lbl">Score</span>
          <span className="cat-lbl">
            Target <b>{spec.target.toLocaleString()}</b>
          </span>
        </div>
        <div className="cat-score">
          <span className="num">{shown.toLocaleString()}</span>
        </div>
        <div className="cat-gbar">
          <i style={{ width: `${frac * 100}%` }} />
          <span className="mark" />
        </div>
        <div className="cat-gstatus" style={{ visibility: done || over ? "visible" : "hidden" }}>
          {result.passed ? (
            <span className="pass">Cleared · +{(result.score - spec.target).toLocaleString()} over</span>
          ) : (
            <span className="fail">Short by {(spec.target - result.score).toLocaleString()} · run over</span>
          )}
        </div>
      </section>
      <StageTrack current={spec.index + (result.passed ? 1 : 0)} results={results} />
      {next && result.passed && <RoundPreview spec={next} label={`Next · Stage ${next.stage} · Round ${next.round}`} />}
    </Shell>
  );
}

export function GauntletOver({
  summary,
  prevBest,
  sfx,
  onAgain,
  onMenu,
}: {
  summary: GauntletSummary;
  prevBest?: GauntletSummary | null;
  sfx: UiSfx | null;
  onAgain: () => void;
  onMenu: () => void;
}) {
  const [shown, setShown] = useState(0);
  const better = !prevBest || summary.cleared > prevBest.cleared || (summary.cleared === prevBest.cleared && summary.total > prevBest.total);
  usePrimaryKey(onAgain, 700);
  useEffect(() => {
    let raf = 0;
    let t0 = 0;
    const step = (now: number) => {
      t0 ||= now;
      const t = Math.min(1, (now - t0) / 1200);
      setShown(Math.round(summary.total * ease(t)));
      if (t < 1) {
        sfx?.tick(t);
        raf = requestAnimationFrame(step);
      } else {
        sfx?.slam();
        if (better || summary.won) window.setTimeout(() => sfx?.fanfare(), 160);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Shell
      guard={600}
      eyebrow={summary.won ? "Gauntlet cleared" : "Run over"}
      title={summary.won ? <>All 8 stages <em>cleared</em></> : <>Reached stage <em>{summary.stage}</em></>}
      footer={
        <>
          <button type="button" className="cat-cta cat-primary" onClick={onAgain}>
            Run it back <Arrow />
          </button>
          <button type="button" className="cat-ghost" onClick={onMenu}>
            Modes
          </button>
        </>
      }
    >
      <section className="cat-panel cat-gscore">
        <div className="cat-panelhead">
          <span className={`cat-lbl${better ? " gold" : ""}`}>{better ? "New best run" : "Run total"}</span>
          <span className="cat-lbl">
            <b>{summary.cleared}</b> / 24 rounds
          </span>
        </div>
        <div className="cat-score">
          <span className="num">{shown.toLocaleString()}</span>
        </div>
        {prevBest && !better && (
          <div className="cat-heroline">
            <span>
              Best: <b>stage {prevBest.stage}</b> · {prevBest.cleared} rounds
            </span>
          </div>
        )}
      </section>
      <section className="cat-panel cat-gmap" aria-label="Run map">
        <div className="cat-panelhead">
          <span className="cat-lbl">Your run</span>
        </div>
        <div className="grid">
          {Array.from({ length: GAUNTLET_STAGES }, (_, s) => (
            <div key={s} className="col">
              {Array.from({ length: ROUNDS_PER_STAGE }, (_, r) => {
                const res = summary.rounds[s * ROUNDS_PER_STAGE + r];
                const mm = res ? MODE_META[res.spec.mode] : null;
                return (
                  <div
                    key={r}
                    className={`cell${res ? (res.passed ? " pass" : " fail") : ""}`}
                    style={mm ? ({ ["--tc" as string]: mm.accent } as CSSProperties) : undefined}
                    title={res ? `${mm?.name}: ${res.score.toLocaleString()} / ${res.spec.target.toLocaleString()}` : undefined}
                  >
                    {res ? mm?.name : ""}
                  </div>
                );
              })}
              <span>Stage {s + 1}</span>
            </div>
          ))}
        </div>
      </section>
    </Shell>
  );
}
