"use client";

/**
 * Runs one fixed drill with the trainer's engine (no menu, no mode picker): used by the setup test.
 * The parent sets `run`; the player clicks to start; `onDone` gets the result.
 */
import { useEffect, useRef, useState } from "react";
import type { AimEngine } from "./aim-trainer/engine";
import { AIM_TRAINER_CSS } from "./aim-trainer/styles";
import { DEFAULT_SETTINGS, type LiveStats, type Mode, type TrainerResult, type TrainerSettings, type TrainerState } from "./aim-trainer/types";
import { CrosshairView } from "./aim-trainer/ui";

export type DrillRun = { id: string; mode: Mode; seed: string; sens: number; seconds: number; title: string; subtitle?: string };

export function mergeTrainerSettings(s?: Partial<TrainerSettings>): TrainerSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    crosshair: { ...DEFAULT_SETTINGS.crosshair, ...s?.crosshair },
    range: { ...DEFAULT_SETTINGS.range, ...s?.range },
    movement: { ...DEFAULT_SETTINGS.movement, ...s?.movement },
    crosshairPresets: s?.crosshairPresets ?? [],
  };
}

export function DrillStage({
  run,
  settings,
  onDone,
}: {
  run: DrillRun;
  settings: TrainerSettings;
  onDone: (r: TrainerResult) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<AimEngine | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<TrainerState>("idle");
  const [count, setCount] = useState(3);
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [lockError, setLockError] = useState(false);
  const [fatal, setFatal] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    let disposed = false;
    let engine: AimEngine | null = null;
    import("./aim-trainer/engine")
      .then(({ AimEngine }) => {
        if (disposed || !canvasRef.current) return;
        try {
          engine = new AimEngine(
            canvasRef.current,
            { ...settings, sensitivity: runRef.current.sens },
            { mode: runRef.current.mode, difficulty: "medium", seed: runRef.current.seed, durationMs: runRef.current.seconds * 1000 },
            {
              onState: (s, c) => {
                setState(s);
                setCount(c);
                if (s === "running" || s === "countdown") setLockError(false);
              },
              onStats: setStats,
              onComplete: (r) => {
                if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                doneRef.current({ ...r, daily: false, dailyKey: null });
              },
              onLockError: () => setLockError(true),
            },
          );
          engineRef.current = engine;
          setReady(true);
        } catch {
          setFatal(true);
        }
      })
      .catch(() => setFatal(true));
    return () => {
      disposed = true;
      engine?.destroy();
      engineRef.current = null;
    };
    // The engine is made once; runs and settings are pushed in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New run: new sens + mode + seed. The engine ignores configure() mid-run, which is what we want.
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setSettings({ ...settings, sensitivity: run.sens });
    e.configure({ mode: run.mode, difficulty: "medium", seed: run.seed, durationMs: run.seconds * 1000 });
    setStats(null);
  }, [ready, run.id, run.mode, run.seed, run.sens, run.seconds, settings]);

  const start = () => {
    const e = engineRef.current;
    if (!e) return;
    const el = stageRef.current;
    if (el && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    e.begin();
  };

  const inRun = state === "countdown" || state === "running";
  const remaining = stats ? stats.remainingMs : run.seconds * 1000;

  return (
    <div className="cat-root drill-root">
      <style>{AIM_TRAINER_CSS}</style>
      <div ref={stageRef} className="cat-stage drill-stage">
        <div ref={canvasRef} className="cat-canvas" />
        <CrosshairView x={settings.crosshair} />
        {inRun && state === "running" ? (
          <div className="drill-hud">
            <b>{(remaining / 1000).toFixed(1)}</b>
            <span>{Math.round((stats?.accuracy ?? 0) * 100)}%</span>
          </div>
        ) : null}
        {state === "countdown" ? <div className="drill-count">{count}</div> : null}
        {!inRun ? (
          <button className="drill-overlay" onClick={start} disabled={!ready || fatal} type="button">
            {fatal ? (
              <span className="drill-title">Your browser can't run the 3D trainer (no WebGL). Try Chrome on a PC.</span>
            ) : (
              <>
                <span className="drill-title">{run.title}</span>
                {run.subtitle ? <span className="drill-sub">{run.subtitle}</span> : null}
                <span className="drill-go">{!ready ? "Loading…" : state === "paused" ? "Click to continue" : "Click to start"}</span>
                {lockError ? <span className="drill-sub">The browser didn't lock the mouse. Click again.</span> : null}
              </>
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}
