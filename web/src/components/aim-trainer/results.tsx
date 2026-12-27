"use client";
/**
 * The results screen. Wide two-column layout (fullscreen-first, one column when narrow), dopamine first:
 * score (counts up, heat-coloured, with its grade) → your bracket climb → rank (this run + overall, vs all
 * players) → progress → stats (colour-coded). Slow embers drift behind the card. Click / Space skips;
 * Space, Enter or R then takes the primary action. Clicks in the first second are ignored.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MODE_META } from "./meta";
import { accuracyLine, crowdLine, percentileOf, progressOf, resultItems, statColor, timelineLabel, weakSpots } from "./insights";
import { CardEmbers } from "./fire";
import { Bars, RankBadge } from "./ui";
import { GRADES, decilesFor, gradeInfo, heatOf, type PlayerRanks } from "./ranks";
import type { UiSfx } from "./ui-sfx";
import type { BestPrompt, BracketEntry, CrowdStats, TrainerResult } from "./types";

export interface ResultAction {
  label: string;
  onClick: () => void;
}

export interface ResultsCardProps {
  r: TrainerResult;
  eyebrow: ReactNode;
  /** Play the reveal (count-up, sounds). False when re-opening an old result. */
  animate: boolean;
  sfx: UiSfx | null;
  /** Personal best before this run; undefined = no comparison (dailies). */
  prevBest?: number;
  /** Earlier scores for this mode, oldest → newest (excluding this run). */
  history: number[];
  crowd?: CrowdStats;
  primary: ResultAction & { go?: boolean };
  secondary: ResultAction[];
  shareLabel: string;
  onShare: () => void;
  bestPrompt?: BestPrompt;
  /** Nearby players (from the host) and the player's standing before this run. */
  bracket?: { entries: BracketEntry[]; from?: number };
  /** This run's rank and the overall rank (practice only). */
  ranks?: PlayerRanks;
  /** Banner above the score, e.g. "Warm-up · not scored". */
  note?: ReactNode;
  /** Extra content at the bottom (next daily countdown…). */
  footer?: ReactNode;
}

const ENTER_MS = 260;
const STEP_MS = 110;
/** Clicks and keys are ignored this long after the card appears (players are still clicking from the run). */
const GUARD_MS = 1000;
const easeQuart = (t: number) => 1 - Math.pow(1 - t, 4);

/** How many players the bracket climb passes, and the time per step (shared with Bracket's own timing). */
function bracketSteps(entries: BracketEntry[], from: number | undefined, score: number) {
  const standing = Math.max(from ?? -Infinity, score);
  const startIdx = from === undefined ? entries.length : entries.filter((o) => o.score > from).length;
  const endIdx = entries.filter((o) => o.score > standing).length;
  return Math.max(0, startIdx - endIdx);
}
const climbStep = (steps: number) => Math.max(130, Math.min(280, 1200 / steps));

/** Counts the first number in `text` up from zero, keeping its formatting ("73.4%", "1,250", "0.09s"). */
function CountUp({ text, delay, dur = 600, play }: { text: string; delay: number; dur?: number; play: boolean }) {
  const m = /\d[\d,]*(?:\.\d+)?/.exec(text);
  const [p, setP] = useState(play && m ? 0 : 1);
  useEffect(() => {
    if (!play || !m) return;
    let raf = 0;
    let t0 = 0;
    const to = window.setTimeout(() => {
      const step = (now: number) => {
        t0 ||= now;
        const t = Math.min(1, (now - t0) / dur);
        setP(t);
        if (t < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, delay);
    return () => {
      clearTimeout(to);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, play]);
  if (!m || !play || p >= 1) return <>{text}</>;
  const raw = m[0];
  const dec = raw.includes(".") ? raw.split(".")[1].length : 0;
  const val = parseFloat(raw.replace(/,/g, ""));
  const v = val * easeQuart(p);
  const s = raw.includes(",") ? v.toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec);
  return (
    <>
      {text.slice(0, m.index)}
      {s}
      {text.slice(m.index + raw.length)}
    </>
  );
}

/**
 * "Your bracket": ~10 players with scores near yours. Your row starts where your previous standing put you
 * and climbs past each player you beat (#8 → #4), one step at a time with a rising tick.
 */
function Bracket({ entries, from, score, play, delay, sfx }: { entries: BracketEntry[]; from?: number; score: number; play: boolean; delay: number; sfx: UiSfx | null }) {
  const others = [...entries].sort((a, b) => b.score - a.score);
  const standing = Math.max(from ?? -Infinity, score);
  const startIdx = from === undefined ? others.length : others.filter((o) => o.score > from).length;
  const endIdx = others.filter((o) => o.score > standing).length;
  const steps = startIdx - endIdx;
  const [idx, setIdx] = useState(play ? startIdx : endIdx);
  const [started, setStarted] = useState(!play);
  const [landed, setLanded] = useState(!play);
  useEffect(() => {
    if (!play) {
      setIdx(endIdx);
      setStarted(true);
      setLanded(true);
      return;
    }
    const timers: number[] = [];
    const per = steps > 0 ? climbStep(steps) : 0;
    timers.push(window.setTimeout(() => setStarted(true), delay));
    for (let k = 1; k <= steps; k++) {
      timers.push(
        window.setTimeout(() => {
          setIdx(startIdx - k);
          sfx?.fill(Math.min(1, 0.3 + (0.7 * k) / steps));
        }, delay + k * per),
      );
    }
    timers.push(
      window.setTimeout(() => {
        setLanded(true);
        if (steps > 0) sfx?.stamp();
      }, delay + steps * per + 140),
    );
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play]);

  const n = others.length + 1;
  const above = endIdx > 0 ? others[endIdx - 1] : null;
  const youScore = started ? standing : from ?? score;
  return (
    <>
      <div className="cat-panelhead">
        <span className="cat-lbl">Your bracket</span>
        <span className={`cat-boardmove${landed && steps > 0 ? " up" : ""}`}>
          {from === undefined ? (
            <>
              New · <b>#{idx + 1}</b>
            </>
          ) : steps > 0 ? (
            idx < startIdx ? (
              <>
                #{startIdx + 1} <span aria-hidden>→</span> <b>#{idx + 1}</b>
              </>
            ) : (
              <b>#{startIdx + 1}</b>
            )
          ) : above ? (
            <>
              <b>{(above.score - standing + 1).toLocaleString()}</b> to pass {above.name}
            </>
          ) : (
            "Top of your bracket"
          )}
        </span>
      </div>
      <div className="cat-board" style={{ ["--n" as string]: n } as CSSProperties} role="list" aria-label="Players with scores near yours">
        {others.map((o, i) => {
          const pos = i < idx ? i : i + 1;
          // The player you just passed flashes until the climb lands.
          const justPassed = started && !landed && i === idx && i < startIdx;
          return (
            <div
              key={o.name}
              role="listitem"
              className={`row${justPassed ? " passed" : ""}${play ? " enter" : ""}`}
              style={{ transform: `translateY(${pos * 100}%)`, ["--ri" as string]: pos } as CSSProperties}
            >
              <span className="rk">#{pos + 1}</span>
              <span className="nm">{o.name}</span>
              <span className="sc">{o.score.toLocaleString()}</span>
            </div>
          );
        })}
        <div role="listitem" className={`row you${landed ? " landed" : ""}${started && !landed ? " climbing" : ""}`} style={{ transform: `translateY(${idx * 100}%)` }}>
          <span className="rk">#{idx + 1}</span>
          <span className="nm">You</span>
          <span className="sc">{youScore.toLocaleString()}</span>
        </div>
      </div>
    </>
  );
}

export function ResultsCard(p: ResultsCardProps) {
  const { r, animate, sfx } = p;
  const meta = MODE_META[r.mode];
  const isBest = p.prevBest !== undefined && r.score > p.prevBest;
  const tracked = !r.daily && !r.warmup;
  const items = resultItems(r);
  const crowd = crowdLine(r, p.crowd);
  const prog = progressOf(r.score, p.history);
  const tips = weakSpots(r);
  const ranks = p.ranks;
  const acc = accuracyLine(r);
  const reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const play = animate && !reduced;

  // Heat: the score's colour (and the embers) follow where the shown value sits among players.
  const deciles = decilesFor(r.mode, r.difficulty, r.durationMs / 1000, p.crowd, r.daily);
  const heatAt = (v: number) => percentileOf(v, deciles) ?? 0;
  const runPct = heatAt(r.score);

  // Reveal order (dopamine first): score → accuracy → percentile → grade → bracket → rank → progress → stats.
  const countMs = Math.min(1500, 800 + String(r.score).length * 110);
  const S = ENTER_MS + countMs;
  const accAt = S + 140;
  const pctAt = S + 560;
  const gradeAt = S + 760;
  const boardAt = S + 1080;
  const steps = p.bracket ? bracketSteps(p.bracket.entries, p.bracket.from, r.score) : 0;
  const boardDur = p.bracket ? (steps > 0 ? steps * climbStep(steps) + 420 : 360) : 200;
  const rankAt = boardAt + boardDur;
  const overallAt = rankAt + 420;
  const progAt = overallAt + 360;
  const statsAt = progAt + 260;
  const tileCount = items.length + (r.killsByLevel ? 1 : 0);
  const endAt = statsAt + tileCount * STEP_MS + 500;

  const [shown, setShown] = useState(play ? 0 : r.score);
  const [settled, setSettled] = useState(!play);
  const [skipped, setSkipped] = useState(false);
  const [slam, setSlam] = useState(false);
  const [gradeOn, setGradeOn] = useState(!play);
  const [rankStage, setRankStage] = useState(play ? 0 : 2);
  const [finished, setFinished] = useState(!play);
  const [bump, setBump] = useState(0);
  /** 0 = normal; 1–2 = tighter spacing, applied only when the content doesn't fit the window (never scroll). */
  const [tight, setTight] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const check = () => {
      if (el.scrollHeight > el.clientHeight + 2) setTight((t) => Math.min(2, t + 1));
    };
    // Belt and braces: observer + window resize + a couple of delayed checks (fonts / late layout).
    const ro = new ResizeObserver(check);
    ro.observe(el);
    window.addEventListener("resize", check);
    const ids = [60, 400, 1200].map((ms) => window.setTimeout(check, ms));
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", check);
      ids.forEach(clearTimeout);
    };
  }, [tight]);
  const heatLevel = useRef(heatOf(heatAt(play ? 0 : r.score)).level);
  const mountedAt = useRef(performance.now());
  const guarded = () => performance.now() - mountedAt.current < GUARD_MS;
  const timers = useRef<number[]>([]);
  const raf = useRef(0);
  const done = useRef(!play);
  const primaryRef = useRef(p.primary.onClick);
  primaryRef.current = p.primary.onClick;

  const overallUp = !!ranks?.overallBefore && ranks.overall.index > ranks.overallBefore.index;
  const overallDown = !!ranks?.overallBefore && ranks.overall.index < ranks.overallBefore.index;

  const clearAll = () => {
    cancelAnimationFrame(raf.current);
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  useEffect(() => {
    if (!animate) return;
    if (reduced) {
      sfx?.slam();
      if (isBest) sfx?.fanfare();
      if (r.grade) sfx?.grade(GRADES.findIndex((g) => g.id === r.grade));
      return;
    }
    const later = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    sfx?.whoosh();
    later(ENTER_MS, () => {
      let t0 = 0;
      const step = (now: number) => {
        t0 ||= now;
        const t = Math.min(1, (now - t0) / countMs);
        const v = Math.round(r.score * easeQuart(t));
        setShown(v);
        const lvl = heatOf(heatAt(v)).level;
        if (lvl > heatLevel.current) {
          heatLevel.current = lvl;
          setBump((b) => b + 1);
          sfx?.rank();
        }
        if (t < 1) {
          sfx?.tick(t);
          raf.current = requestAnimationFrame(step);
        }
      };
      raf.current = requestAnimationFrame(step);
    });
    later(S, () => {
      cancelAnimationFrame(raf.current);
      setShown(r.score);
      setSettled(true);
      setSlam(true);
      sfx?.slam();
      if (isBest) later(140, () => sfx?.fanfare());
    });
    later(accAt, () => sfx?.reveal(0));
    if (crowd) later(pctAt, () => sfx?.reveal(2));
    if (r.grade) {
      const lvl = GRADES.findIndex((g) => g.id === r.grade);
      later(gradeAt, () => {
        setGradeOn(true);
        sfx?.grade(lvl);
      });
    }
    if (ranks) {
      later(rankAt, () => {
        setRankStage(1);
        sfx?.stamp();
      });
      later(overallAt, () => {
        setRankStage(2);
        if (overallUp) sfx?.rankUp();
        else sfx?.stamp();
      });
    }
    for (let i = 0; i < tileCount; i++) later(statsAt + i * STEP_MS, () => sfx?.reveal(i));
    later(endAt, () => {
      done.current = true;
      setFinished(true);
    });
    return clearAll;
    // Runs once per result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.finishedAt, animate]);

  /** Click / Space during the reveal jumps to the end. */
  const skip = () => {
    if (done.current) return;
    clearAll();
    done.current = true;
    if (!settled) {
      setShown(r.score);
      setSettled(true);
      setSlam(true);
      sfx?.slam();
      if (isBest) sfx?.fanfare();
    }
    if (!gradeOn && r.grade) sfx?.grade(GRADES.findIndex((g) => g.id === r.grade));
    setGradeOn(true);
    setRankStage(2);
    setSkipped(true);
    setFinished(true);
  };
  const skipRef = useRef(skip);
  skipRef.current = skip;

  // Space / Enter / R: skip the reveal, then play the primary action. Ignores keys still held from the run.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || guarded()) return;
      if (e.code !== "Space" && e.code !== "Enter" && e.code !== "KeyR") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (tag === "BUTTON" && e.code !== "KeyR") return; // native button activation
      e.preventDefault();
      if (!done.current) skipRef.current();
      else primaryRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const d = (ms: number) => ({ ["--d" as string]: `${ms}ms` }) as CSSProperties;
  const countPlay = play && !skipped;
  const fx = play && !skipped;
  // Site average = the median of the score distribution this run is judged against.
  const siteAvg = Math.round(deciles[Math.floor(deciles.length / 2)] ?? 0);
  const siteDelta = r.score - siteAvg;
  const maxHist = Math.max(1, r.score, siteAvg, ...prog.recent) * 1.08;
  const grade = r.grade ? gradeInfo(r.grade) : null;
  const shownPct = heatAt(shown);
  const heat = heatOf(shownPct);
  // Embers behind the card: a few faint ones always, more and hotter the better the run; a best always lights them gold.
  let embers = [0.25, 0.6, 1.1, 1.8, 2.6][heat.level] + (shownPct >= 99.5 ? 0.4 : 0);
  let emberColor = heat.color;
  if (isBest && settled && heat.level < 3) {
    embers = Math.max(embers, 1.3);
    emberColor = "#ffc23d";
  }

  // Grid: score | bracket, then rank, progress and tips down the left beside the stats (see the CSS areas).
  // Tips ride inside the progress panel (one line) when there is one, so they never add a row.
  const tipPanel = tips.length > 0 && !tracked;
  const left = [ranks ? "rank" : "", tracked ? "prog" : "", tipPanel ? "tips" : ""].filter(Boolean);
  const rows: string[] = [];
  if (p.note) rows.push('"note note"');
  if (!left.length) rows.push('"hero board"', '"stats board"');
  else if (left.length === 1) rows.push('"hero board"', `"${left[0]} stats"`);
  else {
    rows.push('"hero board"', `"${left[0]} board"`);
    left.slice(1).forEach((a) => rows.push(`"${a} stats"`));
  }
  if (p.footer) rows.push('"extra extra"');
  const areas = rows.join(" ");

  return (
    <div
      className={`cat-card cat-results${play ? " enter" : " still"}${skipped ? " skip" : ""}${tight ? ` tight t${tight}` : ""}`}
      style={{ ["--accent" as string]: meta.accent } as CSSProperties}
      onPointerDownCapture={(e) => {
        if (guarded()) {
          e.preventDefault();
          e.stopPropagation();
        } else skip();
      }}
      onClickCapture={(e) => {
        // Swallow clicks that land in the first second (buttons included).
        if (guarded()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <header className="cat-reshead">
        <div>
          <div className="cat-eyebrow o">{p.eyebrow}</div>
          <h3>{meta.name}</h3>
        </div>
        {isBest && p.bestPrompt && (
          <button type="button" className="cat-promptlink cat-rv" style={d(pctAt + 200)} title={p.bestPrompt.body} onClick={() => p.bestPrompt?.onClick(r)}>
            {p.bestPrompt.title} · <b>{p.bestPrompt.cta}</b>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="M2 6h7M6 2.5 9.5 6 6 9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          </button>
        )}
      </header>

      <div className="cat-resbody" ref={bodyRef}>
        <div className="cat-resgrid" style={{ ["--areas" as string]: areas } as CSSProperties}>
          {p.note && <div className="cat-note ga-note">{p.note}</div>}

          <section className={`cat-panel ga-hero cat-hero3${isBest && settled ? " pb" : ""}${slam && fx ? " slam" : ""}${settled ? " set" : ""}`}>
            {!reduced && <CardEmbers intensity={embers} color={emberColor} />}
            <div className="main">
              <div className="cat-lbl">{isBest && settled ? "New personal best" : "Score"}</div>
              <div className="cat-score">
                <span
                  key={bump}
                  className={`num${bump && fx ? " bump" : ""}`}
                  aria-live="polite"
                  style={{ ["--k" as string]: Math.min(1, 4.6 / r.score.toLocaleString().length), ["--heat" as string]: heat.color } as CSSProperties}
                >
                  {shown.toLocaleString()}
                </span>
              </div>
              {/* Two labelled figures under the score: accuracy and where the run stands among players. */}
              <div className="cat-keyinfo">
                <div className="cat-rv" style={d(accAt)}>
                  <span className="cat-lbl">{acc.label}</span>
                  <b style={{ color: statColor(acc.label, r, runPct) }}>
                    <CountUp text={`${(acc.value * 100).toFixed(1)}%`} delay={accAt} dur={650} play={countPlay} />
                  </b>
                </div>
                {crowd && (
                  <div className="cat-rv" style={d(pctAt)}>
                    <span className="cat-lbl">Standing</span>
                    {/* Always the short form ("Top 85%"), so it never wraps; who it's against goes underneath. */}
                    <b>Top {Math.max(1, Math.round(100 - crowd.percentile))}%</b>
                    {crowd.text.includes(" of ") && <small>of {crowd.text.split(" of ").slice(1).join(" of ")}</small>}
                  </div>
                )}
              </div>
            </div>
            {grade && (
              <div
                className={`cat-grade g-${grade.id.toLowerCase()}${gradeOn ? " on" : ""}${gradeOn && fx ? " in" : ""}`}
                style={{ ["--g" as string]: grade.color } as CSSProperties}
                aria-label={`Grade ${grade.id}`}
              >
                <span className="cat-lbl">Grade</span>
                <b>{grade.id}</b>
              </div>
            )}
          </section>

          {p.bracket ? (
            <section className="cat-panel ga-board cat-bracket cat-rv" style={d(boardAt - 200)}>
              <Bracket entries={p.bracket.entries} from={p.bracket.from} score={r.score} play={countPlay} delay={boardAt} sfx={sfx} />
            </section>
          ) : (
            <section className="cat-panel ga-board cat-timeline3 cat-rv" style={d(boardAt - 200)}>
              <div className="cat-panelhead">
                <span className="cat-lbl">{timelineLabel(r)}</span>
                <span className="cat-lbl">{r.timeline.length}s</span>
              </div>
              <Bars values={r.timeline} max={meta.kind === "accuracy" ? 1 : Math.max(1, ...r.timeline)} label={timelineLabel(r)} bare />
            </section>
          )}

          {ranks && (
            <section className="cat-panel ga-rank cat-rank4 cat-rv" style={d(rankAt - 160)}>
              <div className="cat-vs">
                <div className={`side${rankStage >= 1 ? " on" : ""}${rankStage >= 1 && fx ? " in" : ""}`} style={{ ["--tier" as string]: ranks.run.tier.color } as CSSProperties}>
                  <RankBadge index={ranks.run.index} color={ranks.run.tier.color} />
                  <div>
                    <small>This run</small>
                    <b>{ranks.run.tier.name}</b>
                  </div>
                </div>
                <span className="mid" aria-hidden>
                  VS
                </span>
                <div className={`side right${rankStage >= 2 ? " on" : ""}${rankStage >= 2 && fx ? " in" : ""}`} style={{ ["--tier" as string]: ranks.overall.tier.color } as CSSProperties}>
                  <div>
                    <small>Overall</small>
                    <b>{ranks.overall.tier.name}</b>
                    {rankStage >= 2 && overallUp && ranks.overallBefore && <em>↑ from {ranks.overallBefore.tier.name}</em>}
                    {rankStage >= 2 && overallDown && ranks.overallBefore && <em className="down">↓ from {ranks.overallBefore.tier.name}</em>}
                    {rankStage >= 2 && !overallUp && !overallDown && <em className="flat">last 10 runs</em>}
                  </div>
                  <RankBadge index={ranks.overall.index} color={ranks.overall.tier.color} />
                </div>
              </div>
            </section>
          )}

          {tracked && (
            <section className="cat-panel ga-prog cat-prog3 cat-rv" style={d(progAt)}>
              <div className="cat-panelhead">
                <span className="cat-lbl">{prog.recent.length ? `Last ${Math.min(10, prog.recent.length + 1)} runs` : "This run"}</span>
                <span className="cat-deltas">
                  {prog.delta !== undefined && (
                    <span className={`cat-delta${prog.delta >= 0 ? " up" : ""}`}>
                      {prog.delta >= 0 ? "+" : "−"}
                      <CountUp text={Math.abs(prog.delta).toLocaleString()} delay={progAt + 80} play={countPlay} /> vs your avg
                    </span>
                  )}
                  {siteAvg > 0 && (
                    <span className={`cat-delta${siteDelta >= 0 ? " up" : ""}`}>
                      {siteDelta >= 0 ? "+" : "−"}
                      <CountUp text={Math.abs(siteDelta).toLocaleString()} delay={progAt + 160} play={countPlay} /> vs site avg
                    </span>
                  )}
                </span>
              </div>
              <div className="cat-hist" role="img" aria-label={`Recent scores; site average ${siteAvg.toLocaleString()}`}>
                {Array.from({ length: Math.max(0, 9 - prog.recent.slice(-9).length) }, (_, i) => (
                  <i key={`e${i}`} className="empty" />
                ))}
                {prog.recent.slice(-9).map((v, i) => (
                  <i key={i} style={{ height: `${Math.max(6, (v / maxHist) * 100)}%`, ["--i" as string]: i } as CSSProperties} />
                ))}
                <i className="now" style={{ height: `${Math.max(6, (r.score / maxHist) * 100)}%`, ["--i" as string]: 10 } as CSSProperties} />
                {siteAvg > 0 && (
                  <span className="avgline" style={{ bottom: `${(siteAvg / maxHist) * 100}%` }}>
                    <em>Site avg {siteAvg.toLocaleString()}</em>
                  </span>
                )}
              </div>
              {tips.length > 0 && (
                <p className="cat-tipline">
                  <span className="cat-lbl">Work on</span> {tips[0]}
                </p>
              )}
            </section>
          )}

          {tipPanel && (
            <section className="cat-panel ga-tips cat-tips3 cat-rv" style={d(endAt - 400)}>
              <div className="cat-panelhead">
                <span className="cat-lbl">Work on</span>
              </div>
              {prog.offRun && <p className="cat-forgive">Off run. Your average is {prog.avg?.toLocaleString()}; one run barely moves it.</p>}
              {tips.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </section>
          )}

          <section className="cat-panel ga-stats cat-statgrid cat-rv" style={d(statsAt - 160)}>
            {items.map(([k, v], i) => (
              <div className="cat-rv" key={k} style={d(statsAt + i * STEP_MS)}>
                <div className="cat-lbl">{k}</div>
                <div className="v" style={{ color: statColor(k, r, runPct) }}>
                  <CountUp text={v} delay={statsAt + i * STEP_MS} play={countPlay} />
                </div>
              </div>
            ))}
            {r.killsByLevel && (
              <div className="levels cat-rv" style={d(statsAt + items.length * STEP_MS)}>
                {(["low", "mid", "high"] as const).map((l) => (
                  <div key={l}>
                    <div className="cat-lbl">{l} ground</div>
                    <div className="v">
                      {r.killsByLevel?.[l] ?? 0}
                      <small> / {r.targetsByLevel?.[l] ?? 0}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {p.footer && <div className="ga-extra cat-resextra">{p.footer}</div>}
        </div>
      </div>

      <footer className="cat-resfoot">
        <button type="button" className="cat-cta cat-primary" onClick={p.primary.onClick}>
          {p.primary.label}
          <svg viewBox="0 0 12 12" aria-hidden>
            <path d="M2 6h7M6 2.5 9.5 6 6 9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        </button>
        {p.secondary.map((a) => (
          <button key={a.label} type="button" className="cat-ghost" onClick={a.onClick}>
            {a.label}
          </button>
        ))}
        <button type="button" className="cat-ghost" onClick={p.onShare} title="Copies an image of this result">
          {p.shareLabel}
        </button>
      </footer>
    </div>
  );
}
