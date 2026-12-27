"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { AimEngine } from "./engine";
import { DIFFICULTIES, GAME_YAW, WINDOWS_POINTER_MULT, cmPer360, toTrainerSens, type GameId, hashSeed, MODE_META, formatCountdown, nextUtcMidnight, pct, shareText, utcDayKey } from "./meta";
import { AIM_TRAINER_CSS } from "./styles";
import {
  DEFAULT_SETTINGS,
  MODES,
  type BestPrompt,
  type BracketEntry,
  type BracketQuery,
  type CrosshairSettings,
  type CrowdStats,
  type Difficulty,
  type LiveStats,
  type RangeConfig,
  type Mode,
  type TrainerResult,
  type TrainerSettings,
  type TrainerState,
} from "./types";
import { CrosshairView, Icon, ModeArt } from "./ui";
import { ResultsCard, type ResultAction } from "./results";
import { UiSfx } from "./ui-sfx";
import { renderShareCard } from "./share-card";
import { crowdLine, crowdPercentile, nextStep } from "./insights";
import { gradeOf, overallRank, playerRanks } from "./ranks";
import { GAUNTLET_ROUNDS, roundSpec, summarize, type GauntletSummary, type RoundResult, type RoundSpec } from "./gauntlet";
import { GauntletIntro, GauntletOver, GauntletRound } from "./gauntlet-ui";
import { RangePanel, rangeHotkey } from "./range-ui";
import { CrosshairEditor } from "./crosshair-ui";
import { WEAPONS, WEAPON_CATEGORIES, weaponStats, type WeaponId } from "./weapons";

export interface AimTrainerProps {
  /** Initial / controlled settings. Missing fields fall back to defaults. */
  settings?: Partial<TrainerSettings>;
  /** Fires whenever the player changes a setting — persist it however you like. */
  onSettingsChange?: (settings: TrainerSettings) => void;
  /** Fires once when any run (daily or practice) finishes. */
  onComplete?: (result: TrainerResult) => void;
  /** Fires once per run, after the countdown (not on resume from pause). */
  onStart?: (run: { mode: Mode; difficulty: Difficulty; daily: boolean }) => void;
  /** Replace the default share behaviour (image + text to clipboard / share sheet). `image` is a 1200×630 PNG. */
  onShare?: (text: string, result: TrainerResult, image?: Blob) => void;
  /** Fires when a practice run beats the previous best — the best moment to ask for a sign-up. */
  onPersonalBest?: (result: TrainerResult, prevBest: number) => void;
  /** Optional call-to-action shown on the results screen on a new best (e.g. "Sign up to keep it"). */
  bestPrompt?: BestPrompt;
  /** Primary action after the daily (e.g. go to the next cs2dle game). Without it the button offers practice. */
  onNext?: (result: TrainerResult | null) => void;
  /** Label for `onNext`. Default "Next game". */
  nextLabel?: string;
  /** Earlier scores per mode (oldest → newest) for the progress chart; this session's runs are added automatically. */
  history?: Partial<Record<Mode, number[]>>;
  /** Score distributions for percentiles and the daily player count. */
  crowd?: CrowdStats;
  /**
   * About 10 other players with scores near the player's (their bracket). The results screen shows the
   * player climbing through them, e.g. #8 → #4, instead of a global rank. Without it, a per-second chart shows.
   */
  bracket?: (q: BracketQuery) => BracketEntry[];
  /** Show the Gauntlet (8 stages of short rounds with rising targets). Default false (parked for now). */
  enableGauntlet?: boolean;
  /** The player's best Gauntlet run (from your backend). */
  gauntletBest?: GauntletSummary | null;
  /** Fires when a Gauntlet run ends (failed, quit or cleared). Gauntlet rounds don't fire onComplete. */
  onGauntletEnd?: (summary: GauntletSummary) => void;

  /** Which modes to offer. Default: all. */
  modes?: Mode[];
  /** Run length per mode in seconds. Default 60 each. */
  durations?: Partial<Record<Mode, number>>;
  /** Personal bests to show on the menu tiles (and to detect "new best"). */
  personalBests?: Partial<Record<Mode, number>>;
  /** Practice seed. Omit for a fresh random bot path every run. */
  practiceSeed?: string;

  /** Show the Daily tab. Default true. */
  enableDaily?: boolean;
  /** Daily identifier; same key = same scenario for everyone. Default: UTC date. */
  dailyKey?: string;
  /** Shown as "Daily #N". */
  dailyNumber?: number;
  /** When the next daily unlocks (epoch ms). Default: next UTC midnight. */
  nextDailyAt?: number;
  /** Force the daily's mode. Default: rotates by dailyKey. */
  dailyMode?: Mode;
  /** Default "medium". */
  dailyDifficulty?: Difficulty;
  /** The player's result for today's daily, if they already played (from your backend). Locks the daily. */
  dailyResult?: TrainerResult | null;
  /** Let the daily be replayed without limit. Default false. */
  allowDailyRetry?: boolean;
  /** Extra daily attempts after the first ("forgive a bad run"). Default 1. Results carry `attempt`. */
  dailyReruns?: number;

  /** Render the cs2dle page band (title, tabs, mode pips). Default true. */
  showHeader?: boolean;
  /** First screen. Default "practice" (the mode picker). */
  initialView?: "daily" | "practice";
  /** Put the game window into browser fullscreen when a run starts (Esc leaves it). Default true. */
  autoFullscreen?: boolean;
  className?: string;
  style?: CSSProperties;
}

const XHAIR_COLORS = ["#2fff00", "#00e5ff", "#ffe600", "#ff3df2", "#ff5c5c", "#ffffff"];

function mergeSettings(s?: Partial<TrainerSettings>): TrainerSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    crosshair: { ...DEFAULT_SETTINGS.crosshair, ...s?.crosshair },
    crosshairPresets: (s?.crosshairPresets ?? []).map((p) => ({ ...p, crosshair: { ...DEFAULT_SETTINGS.crosshair, ...p.crosshair } })),
    range: { ...DEFAULT_SETTINGS.range, ...s?.range },
    movement: {
      ...DEFAULT_SETTINGS.movement,
      ...s?.movement,
      // Unknown/old weapon ids fall back to the default (Glock).
      weapon: s?.movement?.weapon && s.movement.weapon in WEAPONS ? s.movement.weapon : DEFAULT_SETTINGS.movement.weapon,
    },
  };
}

const randomSeed = () => Math.random().toString(36).slice(2, 10);

type SettingsPatch = Omit<Partial<TrainerSettings>, "crosshair" | "range" | "movement"> & {
  crosshair?: Partial<CrosshairSettings>;
  range?: Partial<RangeConfig>;
  movement?: Partial<TrainerSettings["movement"]>;
};


/** Mode picker sections. */
const MODE_GROUPS: { title: string; modes: Mode[] }[] = [
  { title: "Aim drills", modes: ["headshots", "flicks", "precision", "airtrack", "switching", "tracking"] },
  { title: "Scenarios", modes: ["peeks", "strafe", "arena", "range"] },
  { title: "Fix your problems", modes: ["spray", "counter"] },
];

interface FeedItem {
  id: number;
  head: boolean;
  distance: number;
}
interface Run {
  mode: Mode;
  difficulty: Difficulty;
  daily: boolean;
  /** Personal best when the run started (the host may update bests in onComplete). */
  prevBest?: number;
  /** Scores before this run, for the progress chart. */
  prevHistory: number[];
  /** Unscored practice of the daily's mode. */
  warmup?: boolean;
  /** Daily attempt number (1 = first). */
  attempt?: number;
  /** Set when this run is a Gauntlet round. */
  gauntlet?: RoundSpec;
}

interface GauntletRun {
  seed: string;
  results: RoundResult[];
  /** Round being played / just played (0-based). */
  current: number;
  phase: "intro" | "playing" | "round" | "over";
}

type Fatal = "webgl" | "load";

export function AimTrainer({
  settings: settingsProp,
  onSettingsChange,
  onComplete,
  onStart,
  onShare,
  onPersonalBest,
  bestPrompt,
  onNext,
  nextLabel = "Next game",
  history,
  crowd,
  bracket,
  enableGauntlet = false,
  gauntletBest,
  onGauntletEnd,
  modes = MODES,
  durations,
  personalBests,
  practiceSeed,
  enableDaily = true,
  dailyKey: dailyKeyProp,
  dailyNumber,
  nextDailyAt,
  dailyMode: dailyModeProp,
  dailyDifficulty = "medium",
  dailyResult,
  allowDailyRetry = false,
  dailyReruns = 1,
  showHeader = true,
  initialView,
  autoFullscreen = true,
  className,
  style,
}: AimTrainerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<AimEngine | null>(null);

  const [settings, setSettings] = useState(() => mergeSettings(settingsProp));
  const [sensDraft, setSensDraft] = useState(String(settings.sensitivity));
  // The mode picker is the first screen; Daily is opt-in from the tab.
  const [view, setView] = useState<"daily" | "practice">(initialView ?? "practice");
  const [state, setState] = useState<TrainerState>("idle");
  const [countdown, setCountdown] = useState(3);
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [result, setResult] = useState<TrainerResult | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [sessionDaily, setSessionDaily] = useState<TrainerResult | null>(null);
  const [lockError, setLockError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [isFs, setIsFs] = useState(false);
  const [rawInput, setRawInput] = useState<boolean | null>(null);
  const [convGame, setConvGame] = useState<GameId>("cs2");
  const [convSens, setConvSens] = useState("");
  const [dpiDraft, setDpiDraft] = useState(String(settings.dpi));
  const [rangeSetup, setRangeSetup] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"mouse" | "crosshair" | "movement" | "sound">("mouse");
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [sessionHistory, setSessionHistory] = useState<Partial<Record<Mode, number[]>>>({});
  const [dailyTries, setDailyTries] = useState<{ key: string; n: number }>({ key: "", n: 0 });
  const [fatal, setFatal] = useState<Fatal | null>(null);
  const [noMouse, setNoMouse] = useState(false);
  const [shareMsg, setShareMsg] = useState("");
  /** Whether the browser granted Keyboard Lock for Esc (Chromium, fullscreen). Otherwise Esc leaves fullscreen; P pauses. */
  const [escLocked, setEscLocked] = useState(false);
  const [gauntlet, setGauntlet] = useState<GauntletRun | null>(null);
  const [gauntletSessionBest, setGauntletSessionBest] = useState<GauntletSummary | null>(null);
  const sfxRef = useRef<UiSfx | null>(null);
  const shareImg = useRef<{ key: string; blob: Blob } | null>(null);
  const bracketCache = useRef<{ key: string; entries: BracketEntry[] } | null>(null);

  useEffect(() => {
    const sfx = new UiSfx(() => (settingsRef.current.sound ? settingsRef.current.volume : 0));
    sfxRef.current = sfx;
    // Phones / tablets: no mouse, no pointer lock. Explain instead of failing silently.
    if (window.matchMedia && !window.matchMedia("(any-pointer: fine)").matches) setNoMouse(true);
    return () => {
      sfx.dispose();
      sfxRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onFs = () => {
      const fs = !!stageRef.current && document.fullscreenElement === stageRef.current;
      setIsFs(fs);
      // Re-lock Esc every time the game goes fullscreen, however it got there (the lock drops when fullscreen ends).
      if (fs) lockKeysRef.current();
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const cb = useRef({ onComplete, onStart, onSettingsChange, onPersonalBest });
  cb.current = { onComplete, onStart, onSettingsChange, onPersonalBest };
  const runRef = useRef<Run | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const dailyKey = dailyKeyProp ?? utcDayKey(new Date(now));
  const dailyPool = modes.filter((m) => !MODE_META[m].noDaily);
  const dailyMode = dailyModeProp ?? dailyPool[hashSeed(`mode:${dailyKey}`) % Math.max(1, dailyPool.length)] ?? modes[0];
  const hostDaily = dailyResult && (!dailyResult.dailyKey || dailyResult.dailyKey === dailyKey) ? dailyResult : null;
  const ownDaily = sessionDaily?.dailyKey === dailyKey ? sessionDaily : null;
  // Best attempt counts.
  const dailyDone = hostDaily && ownDaily ? (ownDaily.score > hostDaily.score ? ownDaily : hostDaily) : hostDaily ?? ownDaily;
  const dailyUsed = Math.max(hostDaily ? hostDaily.attempt ?? 1 : 0, dailyTries.key === dailyKey ? dailyTries.n : 0);
  const rerunsLeft = allowDailyRetry ? Infinity : Math.max(0, 1 + dailyReruns - dailyUsed);
  const unlockAt = nextDailyAt ?? nextUtcMidnight(now);
  const dur = useCallback((m: Mode) => (m === "range" ? Infinity : durations?.[m] ?? 60), [durations]);

  // Sync controlled settings from the host.
  const propKey = JSON.stringify(settingsProp ?? {});
  useEffect(() => {
    const next = mergeSettings(settingsProp);
    setSettings(next);
    setSensDraft(String(next.sensitivity));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propKey]);

  // Clock for the "next daily" countdown.
  useEffect(() => {
    if (!enableDaily) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [enableDaily]);

  // Create the engine client-side only (three.js needs WebGL / DOM).
  useEffect(() => {
    let disposed = false;
    let engine: AimEngine | null = null;
    let startedOnce = false;
    import("./engine").then(({ AimEngine }) => {
      if (disposed || !canvasRef.current) return;
      try {
      engine = new AimEngine(
        canvasRef.current,
        settingsRef.current,
        { mode: "tracking", difficulty: settingsRef.current.difficulty, seed: "menu", durationMs: 60000 },
        {
          onState: (s, c) => {
            if (s === "running" && !startedOnce && runRef.current) {
              startedOnce = true;
              const { mode, difficulty, daily } = runRef.current;
              if (daily) {
                const key = dailyKeyRef.current;
                setDailyTries((t) => ({ key, n: (t.key === key ? t.n : 0) + 1 }));
              }
              cb.current.onStart?.({ mode, difficulty, daily });
            }
            if (s === "idle" || s === "finished") startedOnce = false;
            setState(s);
            setCountdown(c);
            if (s === "countdown" || s === "running") setLockError(false);
          },
          onStats: setStats,
          onComplete: (r) => {
            const rr = runRef.current;
            const full: TrainerResult = {
              ...r,
              daily: !!rr?.daily,
              dailyKey: rr?.daily ? dailyKeyRef.current : null,
              ...(rr?.daily ? { attempt: rr.attempt ?? 1 } : {}),
              ...(rr?.warmup ? { warmup: true } : {}),
            };
            full.grade = gradeOf(full.score, full.mode, full.difficulty, gradeCtx.current.dur(full.mode), gradeCtx.current.crowd, full.daily);
            setResult(full);
            if (rr?.gauntlet) {
              const spec = rr.gauntlet;
              const round: RoundResult = { spec, score: full.score, passed: full.score >= spec.target };
              setGauntlet((g) => (g ? { ...g, phase: "round", results: [...g.results, round] } : g));
              return;
            }
            if (full.daily) setSessionDaily((prev) => (prev && prev.dailyKey === full.dailyKey && prev.score >= full.score ? prev : full));
            else if (!full.warmup) setSessionHistory((h) => ({ ...h, [full.mode]: [...(h[full.mode] ?? []), full.score] }));
            if (!full.daily && !full.warmup && rr?.prevBest !== undefined && full.score > rr.prevBest) cb.current.onPersonalBest?.(full, rr.prevBest);
            cb.current.onComplete?.(full);
          },
          onLockError: () => setLockError(true),
          onRawInput: setRawInput,
          onRangeAction: (a) => rangeActionRef.current(a),
          onKill: ({ head, distance }) => {
            const id = ++feedId.current;
            setFeed((f) => [...f.slice(-5), { id, head, distance }]);
            setTimeout(() => setFeed((f) => f.filter((x) => x.id !== id)), 4000);
          },
        },
      );
      } catch (err) {
        console.error("[aim-trainer] WebGL init failed", err);
        setFatal("webgl");
        return;
      }
      engineRef.current = engine;
      setReady(true);
    }).catch((err) => {
      console.error("[aim-trainer] failed to load the engine", err);
      if (!disposed) setFatal("load");
    });
    return () => {
      disposed = true;
      engine?.destroy();
      engineRef.current = null;
      setReady(false);
    };
  }, []);

  const feedId = useRef(0);
  const rangeActionRef = useRef<(a: string) => void>(() => {});
  const rangeChallengeAtStart = useRef(0);
  const gradeCtx = useRef({ dur, crowd });
  gradeCtx.current = { dur, crowd };
  const dailyKeyRef = useRef(dailyKey);
  dailyKeyRef.current = dailyKey;

  useEffect(() => {
    engineRef.current?.setSettings(settings);
  }, [settings, ready]);

  // Range options apply live (bots, platforms, walls…).
  const rangeKey = JSON.stringify(settings.range);
  useEffect(() => {
    if (run?.mode === "range") engineRef.current?.setRange(settings.range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, run?.mode]);

  const update = useCallback((patch: SettingsPatch) => {
    // Side effect stays outside the state updater (StrictMode double-invokes updaters).
    const prev = settingsRef.current;
    const next: TrainerSettings = {
      ...prev,
      ...patch,
      crosshair: { ...prev.crosshair, ...patch.crosshair },
      range: { ...prev.range, ...patch.range },
      movement: { ...prev.movement, ...patch.movement },
    };
    settingsRef.current = next;
    setSettings(next);
    cb.current.onSettingsChange?.(next);
  }, []);

  const commitSens = () => {
    const v = parseFloat(sensDraft.replace(",", "."));
    if (Number.isFinite(v) && v > 0 && v <= 20) update({ sensitivity: Math.round(v * 1000) / 1000 });
    else setSensDraft(String(settings.sensitivity));
  };

  /** Host bests + this session's runs. */
  const historyOf = (m: Mode) => [...(history?.[m] ?? []), ...(sessionHistory[m] ?? [])];
  const bestOf = (m: Mode) => {
    const all = [...(personalBests?.[m] !== undefined ? [personalBests[m] as number] : []), ...(sessionHistory[m] ?? [])];
    return all.length ? Math.max(...all) : undefined;
  };

  /** Must run inside a click handler: it requests pointer lock. */
  const startRun = (mode: Mode, daily: boolean, opts: { difficulty?: Difficulty; warmup?: boolean; gauntlet?: RoundSpec; seed?: string } = {}) => {
    const e = engineRef.current;
    if (!e) return;
    const warmup = !daily && !!opts.warmup;
    const difficulty = opts.difficulty ?? (daily || warmup ? dailyDifficulty : settings.difficulty);
    if (!daily && !warmup && !opts.gauntlet && difficulty !== settings.difficulty) update({ difficulty });
    const r: Run = {
      mode,
      difficulty,
      daily,
      warmup,
      attempt: daily ? dailyUsed + 1 : undefined,
      gauntlet: opts.gauntlet,
      // Practice races your best; a daily rerun races today's best attempt. Gauntlet rounds race their target.
      prevBest: daily ? dailyDone?.score : warmup || opts.gauntlet ? undefined : bestOf(mode),
      prevHistory: daily || warmup || opts.gauntlet ? [] : historyOf(mode),
    };
    runRef.current = r;
    setRun(r);
    setResult(null);
    setStats(null);
    setLockError(false);
    setSettingsOpen(false);
    setShareMsg("");
    setRangeSetup(false);
    setFeed([]);
    const rc = settingsRef.current.range;
    rangeChallengeAtStart.current = rc.challenge;
    e.configure({
      mode,
      difficulty,
      seed: opts.seed ?? (daily ? `daily:${dailyKey}` : warmup ? randomSeed() : practiceSeed ?? randomSeed()),
      durationMs: (opts.gauntlet ? opts.gauntlet.durationSec : dur(mode)) * 1000,
      range: mode === "range" ? rc : undefined,
      countdownMs: mode === "range" && !rc.challenge ? 1000 : 3000,
    });
    enterFullscreen();
    e.begin();
  };

  /** Fullscreen + pointer lock are requested in the same click so one gesture covers both. */
  const enterFullscreen = () => {
    const el = stageRef.current;
    if (!autoFullscreen || !el || document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen({ navigationUI: "hide" }).then(lockKeys).catch(() => {});
  };

  /**
   * In fullscreen, Keyboard Lock lets the page receive Esc (it opens the pause menu instead of leaving
   * fullscreen; holding Esc still exits) and stops Ctrl+W / Ctrl+S from hitting the browser. Chromium only.
   */
  const lockKeys = () => {
    const kb = (navigator as Navigator & { keyboard?: { lock?: (keys?: string[]) => Promise<void> } }).keyboard;
    if (!kb?.lock) {
      setEscLocked(false);
      return;
    }
    kb.lock(["Escape", "KeyW", "KeyA", "KeyS", "KeyD", "KeyC", "ControlLeft", "Space"]).then(
      () => setEscLocked(true),
      () => setEscLocked(false),
    );
  };
  const lockKeysRef = useRef(lockKeys);
  lockKeysRef.current = lockKeys;

  const resume = () => {
    setLockError(false);
    enterFullscreen();
    engineRef.current?.begin();
  };

  /** Mode tiles / pips: Range opens its setup panel first, other modes start right away. */
  const pickMode = (m: Mode) => {
    setView("practice");
    // Range starts straight away; all its controls live on the in-world panel (and Esc menu).
    startRun(m, false);
  };

  const showToast = (text: string) => {
    const id = Date.now() + Math.random();
    setToast({ id, text });
    setTimeout(() => setToast((t) => (t?.id === id ? null : t)), 1400);
  };


  // Shots on the in-world Range panel.
  rangeActionRef.current = (a: string) => {
    const cfg = settingsRef.current.range;
    const e = engineRef.current;
    let next: RangeConfig | null = null;
    let label = "";
    if (a === "bots-" || a === "bots+") {
      const bots = Math.max(0, Math.min(30, cfg.bots + (a === "bots+" ? 1 : -1)));
      next = { ...cfg, bots };
      label = `Bots: ${bots}`;
    } else if (a.startsWith("bots:")) {
      next = { ...cfg, bots: Number(a.slice(5)) };
      label = `Bots: ${next.bots}`;
    } else if (a.startsWith("toggle:")) {
      const k = a.slice(7) as keyof RangeConfig;
      next = { ...cfg, [k]: !cfg[k] } as RangeConfig;
      label = `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${next[k] ? "on" : "off"}`;
    } else if (a.startsWith("team:")) {
      next = { ...cfg, team: a.slice(5) as RangeConfig["team"] };
      label = `Bot team: ${next.team.toUpperCase()}`;
    } else if (a.startsWith("challenge:")) {
      next = { ...cfg, challenge: Number(a.slice(10)) as RangeConfig["challenge"] };
      label = next.challenge ? `${next.challenge}-kill challenge: shoot START` : "Free play: shoot START";
    } else if (a === "start" && e) {
      rangeChallengeAtStart.current = cfg.challenge;
      setStats(null);
      setFeed([]);
      setResult(null);
      e.setRange(cfg);
      e.restart(cfg.challenge ? 3000 : 1000);
      label = cfg.challenge ? `${cfg.challenge}-kill challenge` : "Free play";
    } else if (a.startsWith("diff:")) {
      const d = a.slice(5) as Difficulty;
      update({ difficulty: d });
      e?.setDifficulty(d);
      label = `Difficulty: ${d}`;
    } else if (a === "respawn") {
      e?.respawnBots();
      label = "Bots respawned";
    }
    if (next) update({ range: next });
    if (label) showToast(label);
  };

  // In-game Range hotkeys (work while the mouse is locked).
  useEffect(() => {
    if (state !== "running" || run?.mode !== "range") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const h = rangeHotkey(e.code, settingsRef.current.range);
      if (!h) return;
      e.preventDefault();
      if (h.next) update({ range: h.next });
      if (h.respawn) engineRef.current?.respawnBots();
      showToast(h.label);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [state, run?.mode, update]);

  const toMenu = (v: "daily" | "practice" = view) => {
    setGauntlet(null);
    setRangeSetup(false);
    engineRef.current?.reset();
    setResult(null);
    setStats(null);
    setRun(null);
    runRef.current = null;
    setView(v);
  };

  const flashShare = (m: string) => {
    setShareMsg(m);
    setTimeout(() => setShareMsg((x) => (x === m ? "" : x)), 1800);
  };
  const resultKey = (r: TrainerResult) => `${r.mode}:${r.finishedAt}:${r.score}`;
  const imageFor = (r: TrainerResult): Promise<Blob> => {
    const k = resultKey(r);
    if (shareImg.current?.key === k) return Promise.resolve(shareImg.current.blob);
    const best = !r.daily && run?.prevBest !== undefined && r.score > run.prevBest;
    const rank = !r.daily && !r.warmup ? playerRanks(r.mode, r.difficulty, dur(r.mode), r.score, run?.prevHistory ?? [], crowd).run.tier : undefined;
    return renderShareCard(r, { dailyNumber: r.daily ? dailyNumber : undefined, newBest: best, crowd: crowdLine(r, crowd)?.text, rank }).then((blob) => {
      shareImg.current = { key: k, blob };
      return blob;
    });
  };
  // Pre-render the share image while the results animate, so Share works inside the click's user gesture.
  useEffect(() => {
    if (state === "finished" && result) imageFor(result).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, result]);

  const copyText = (text: string) =>
    navigator.clipboard?.writeText(text).then(
      () => flashShare("Text copied"),
      () => flashShare("Couldn't copy"),
    );

  const share = (r: TrainerResult) => {
    const text = shareText(r, r.daily ? dailyNumber : undefined);
    const img = imageFor(r);
    if (onShare) {
      img.then((b) => onShare(text, r, b), () => onShare(text, r));
      return;
    }
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    if (coarse && navigator.share) {
      const cached = shareImg.current?.key === resultKey(r) ? shareImg.current.blob : null;
      const file = cached ? new File([cached], `cs2dle-aim-${r.mode}.png`, { type: "image/png" }) : null;
      const data: ShareData = file && navigator.canShare?.({ files: [file] }) ? { files: [file], text } : { text };
      navigator.share(data).then(
        () => flashShare("Shared"),
        (e: DOMException) => {
          if (e?.name !== "AbortError") copyText(text);
        },
      );
      return;
    }
    // Desktop: image + text on the clipboard (paste into Discord etc.). The item takes a promise so
    // the write starts inside the click.
    try {
      const both = new ClipboardItem({ "image/png": img, "text/plain": new Blob([text], { type: "text/plain" }) });
      navigator.clipboard.write([both]).then(
        () => flashShare("Image copied"),
        () =>
          navigator.clipboard.write([new ClipboardItem({ "image/png": img })]).then(
            () => flashShare("Image copied"),
            () => copyText(text),
          ),
      );
    } catch {
      copyText(text);
    }
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.({ navigationUI: "hide" }).then(lockKeys).catch(() => {});
  };

  const inRun = state === "countdown" || state === "running" || state === "paused";
  const activeMode: Mode = run?.mode ?? (view === "daily" ? dailyMode : modes[0]);
  const meta = MODE_META[activeMode];
  const accentStyle = { ["--accent" as string]: meta.accent } as CSSProperties;
  const isRange = activeMode === "range";
  const isArena = activeMode === "arena";
  const isStrafe = activeMode === "strafe";
  const isCounter = activeMode === "counter";
  const challenge = isRange ? settings.range.challenge : 0;
  const durMs = isRange ? 1 : (run?.gauntlet ? run.gauntlet.durationSec : dur(activeMode)) * 1000;
  const remaining = stats ? stats.remainingMs : durMs;
  const tbOn = isRange
    ? challenge
      ? Math.floor(((stats?.hits ?? 0) / challenge) * 10)
      : 0
    : Math.ceil((remaining / durMs) * 10);
  const fmtClock = (ms: number) => {
    const s = ms / 1000;
    return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}` : s.toFixed(1);
  };

  /* ---------- screens ---------- */

  const shareLabel = shareMsg || "Share";
  const toModes: ResultAction = { label: "Modes", onClick: () => toMenu("practice") };

  /** Daily results: the next step leads out (host's next game, or practice), reruns are the secondary. */
  const dailyActions = (r: TrainerResult | null) => {
    const m = r?.mode ?? dailyMode;
    const primary = onNext
      ? { label: nextLabel, onClick: () => onNext(r), go: true }
      : { label: `Practice ${MODE_META[m].name}`, onClick: () => startRun(m, false, { difficulty: dailyDifficulty }) };
    const secondary: ResultAction[] =
      rerunsLeft > 0 ? [{ label: allowDailyRetry ? "Retry daily" : `Rerun · ${rerunsLeft} left`, onClick: () => startRun(m, true) }] : [toModes];
    return { primary, secondary };
  };

  /** Host's nearby players for this result (asked once per result). */
  const bracketFor = (r: TrainerResult, from?: number) => {
    if (!bracket) return undefined;
    const key = `${resultKey(r)}:${from ?? ""}`;
    if (bracketCache.current?.key !== key) {
      let entries: BracketEntry[] = [];
      try {
        entries = bracket({ mode: r.mode, difficulty: r.difficulty, daily: r.daily, score: r.score, from }) ?? [];
      } catch {
        entries = [];
      }
      bracketCache.current = { key, entries: entries.slice(0, 12) };
    }
    return bracketCache.current.entries.length ? { entries: bracketCache.current.entries, from } : undefined;
  };

  const dailyResultCard = (r: TrainerResult, animate: boolean) => {
    const a = dailyActions(r);
    const best = dailyDone && dailyDone.score > r.score ? dailyDone : null;
    return (
      <ResultsCard
        key={resultKey(r)}
        r={r}
        animate={animate}
        sfx={sfxRef.current}
        eyebrow={`Daily${dailyNumber ? ` #${dailyNumber}` : ""} · ${r.difficulty}${r.attempt && r.attempt > 1 ? ` · attempt ${r.attempt}` : ""}`}
        history={[]}
        crowd={crowd}
        bracket={bracketFor(r, animate && run?.daily ? run.prevBest : undefined)}
        primary={a.primary}
        secondary={a.secondary}
        shareLabel={shareLabel}
        onShare={() => share(r)}
        footer={
          <div className="cat-heroline">
            <span>
              Next daily in <b>{formatCountdown(unlockAt - now)}</b>
            </span>
            {best ? (
              <span>
                Today's best <b>{best.score.toLocaleString()}</b>
              </span>
            ) : rerunsLeft > 0 && !allowDailyRetry ? (
              <span>Your best attempt counts</span>
            ) : null}
          </div>
        }
      />
    );
  };

  const practiceResultCard = (r: TrainerResult) => {
    const prevBest = run && run.mode === r.mode ? run.prevBest : undefined;
    const step = nextStep(r, prevBest, crowdPercentile(r, crowd));
    const again = () => startRun(r.mode, false, { difficulty: r.difficulty });
    const primary =
      step.kind === "harder"
        ? { label: step.label, onClick: () => startRun(r.mode, false, { difficulty: step.difficulty }), go: true }
        : { label: step.label, onClick: again };
    const secondary: ResultAction[] = step.kind === "harder" ? [{ label: "Same again", onClick: again }, toModes] : [toModes];
    return (
      <ResultsCard
        key={resultKey(r)}
        r={r}
        animate
        sfx={sfxRef.current}
        eyebrow={r.mode === "range" ? `Challenge cleared · ${r.targets} kills` : `Run complete · ${r.difficulty} · ${Math.round(r.durationMs / 1000)}s`}
        prevBest={prevBest}
        ranks={playerRanks(r.mode, r.difficulty, dur(r.mode), r.score, run?.prevHistory ?? [], crowd)}
        history={run?.prevHistory ?? []}
        crowd={crowd}
        bracket={bracketFor(r, prevBest)}
        bestPrompt={bestPrompt}
        primary={primary}
        secondary={secondary}
        shareLabel={shareLabel}
        onShare={() => share(r)}
      />
    );
  };

  const warmupCard = (r: TrainerResult) => {
    const canPlay = !dailyDone || rerunsLeft > 0;
    return (
      <ResultsCard
        key={resultKey(r)}
        r={r}
        animate
        sfx={sfxRef.current}
        eyebrow={`Warm-up · ${r.difficulty}`}
        note="Warm-up — not scored. The daily uses its own bots, the same for everyone."
        history={[]}
        primary={
          canPlay
            ? { label: dailyDone ? `Rerun daily · ${rerunsLeft === Infinity ? "again" : `${rerunsLeft} left`}` : "Play daily now", go: true, onClick: () => startRun(dailyMode, true) }
            : { label: "Warm up again", onClick: () => startRun(r.mode, false, { warmup: true }) }
        }
        secondary={[canPlay ? { label: "Warm up again", onClick: () => startRun(r.mode, false, { warmup: true }) } : toModes]}
        shareLabel={shareLabel}
        onShare={() => share(r)}
      />
    );
  };

  const dm = MODE_META[dailyMode];
  const playDaily = () => {
    setView("daily");
    startRun(dailyMode, true);
  };
  const warmUp = () => {
    setView("daily");
    startRun(dailyMode, false, { warmup: true });
  };

  /* ---------- Gauntlet ---------- */
  const bestGauntlet = (() => {
    const a = gauntletBest ?? null;
    const b = gauntletSessionBest;
    if (!a || !b) return a ?? b;
    return b.cleared > a.cleared || (b.cleared === a.cleared && b.total > a.total) ? b : a;
  })();
  const startGauntlet = () => {
    setView("practice");
    setGauntlet({ seed: randomSeed(), results: [], current: 0, phase: "intro" });
  };
  /** Must run inside a click / key handler (pointer lock). */
  const playGauntletRound = (g: GauntletRun, index: number) => {
    const spec = roundSpec(g.seed, index);
    const nextRun: GauntletRun = { ...g, current: index, phase: "playing" };
    setGauntlet(nextRun);
    startRun(spec.mode, false, { difficulty: spec.difficulty, gauntlet: spec, seed: `gauntlet:${g.seed}:${index}` });
  };
  const endGauntlet = (g: GauntletRun) => {
    const summary = summarize(g.seed, g.results);
    setGauntlet({ ...g, phase: "over" });
    const prev = bestGauntlet;
    if (!prev || summary.cleared > prev.cleared || (summary.cleared === prev.cleared && summary.total > prev.total)) setGauntletSessionBest(summary);
    onGauntletEnd?.(summary);
  };

  /** Mode tiles lean a few degrees toward the mouse (Balatro-style weight). */
  const tiltTile = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(x * 9).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-y * 7).toFixed(2)}deg`);
  };
  const untiltTile = (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.style.setProperty("--ry", "0deg");
    e.currentTarget.style.setProperty("--rx", "0deg");
  };

  /** Friendly dead ends: never a blank screen. */
  const helpCard = (o: { eyebrow: string; title: ReactNode; body: string; points?: string[]; primary?: ResultAction; secondary?: ResultAction }) => (
    <div className="cat-overlay">
      <div className="cat-card cat-help">
        <div className="cat-eyebrow">{o.eyebrow}</div>
        <h3>{o.title}</h3>
        <p>{o.body}</p>
        {o.points && (
          <ul className="cat-helplist">
            {o.points.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
        <div className="cat-btnrow">
          {o.primary && (
            <button type="button" className="cat-cta go" onClick={o.primary.onClick}>
              {o.primary.label}
            </button>
          )}
          {o.secondary && (
            <button type="button" className="cat-ghost" onClick={o.secondary.onClick}>
              {o.secondary.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
  const nextAction: ResultAction | undefined = onNext ? { label: nextLabel, onClick: () => onNext(null) } : undefined;

  let screen: ReactNode = null;
  if (fatal === "webgl") {
    screen = helpCard({
      eyebrow: "3D unavailable",
      title: <>Your browser couldn't start <em>3D</em></>,
      body: "The trainer draws with WebGL, and this browser refused to start it.",
      points: [
        "Turn on hardware acceleration (Chrome: Settings → System → Use graphics acceleration).",
        "Update your graphics driver, then restart the browser.",
        "Or try another browser — Chrome, Edge and Firefox all work.",
      ],
      primary: { label: "Reload", onClick: () => location.reload() },
      secondary: nextAction,
    });
  } else if (fatal === "load") {
    screen = helpCard({
      eyebrow: "Connection",
      title: <>The trainer didn't <em>load</em></>,
      body: "Part of the game failed to download. Check your connection and reload.",
      primary: { label: "Reload", onClick: () => location.reload() },
      secondary: nextAction,
    });
  } else if (noMouse && state === "idle") {
    screen = helpCard({
      eyebrow: "Desktop only",
      title: <>Aim training needs a <em>mouse</em></>,
      body: "It locks your mouse to the game and uses your exact CS2 sensitivity, so it only works on a computer. Open this page on your PC to play.",
      primary: nextAction,
      secondary: { label: "Show it anyway", onClick: () => setNoMouse(false) },
    });
  } else if (lockError && !settingsOpen && state !== "running" && state !== "countdown") {
    const retry = () => {
      setLockError(false);
      if (state === "paused") resume();
      else if (run) startRun(run.mode, run.daily, { difficulty: run.difficulty, warmup: run.warmup });
    };
    screen = helpCard({
      eyebrow: "Mouse lock",
      title: <>The browser said <em>not yet</em></>,
      body: "Aiming needs your mouse locked to the game. One more click usually does it.",
      points: [
        "Just pressed Esc? Browsers block re-locking for about a second.",
        "Click inside the game, not on another window or popup.",
        "Embedded page? Its iframe needs allow=\"pointer-lock\".",
      ],
      primary: { label: "Try again", onClick: retry },
      secondary: {
        label: state === "paused" ? "Back" : "Menu",
        onClick: () => {
          setLockError(false);
          if (state !== "paused") toMenu();
        },
      },
    });
  } else if (settingsOpen && (!inRun || state === "paused")) {
    const x = settings.crosshair;
    screen = (
      <div className={`cat-overlay${inRun ? "" : " menu"}`}>
        <div className="cat-card cat-settings">
          <div className="cat-sethead">
            <div>
              <div className="cat-eyebrow">Settings</div>
              <h3>
                Your <em>setup</em>
              </h3>
            </div>
            <button type="button" className="cat-iconbox sm" aria-label="Close settings" onClick={() => setSettingsOpen(false)}>
              ×
            </button>
          </div>
          <div className="cat-tabs cat-settabs" role="tablist" aria-label="Settings sections">
            {(
              [
                ["mouse", "Mouse"],
                ["crosshair", "Crosshair"],
                ["movement", "Weapon"],
                ["sound", "Effects"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" role="tab" className="cat-tab" aria-selected={settingsTab === id} aria-pressed={settingsTab === id} onClick={() => setSettingsTab(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="cat-setbody">
          {settingsTab === "mouse" && (() => {
            const n = parseFloat(convSens.replace(",", "."));
            const converted = Number.isFinite(n) && n > 0 ? toTrainerSens(convGame, n) : null;
            const cm = cmPer360(settings.sensitivity, settings.dpi);
            const mult = WINDOWS_POINTER_MULT[settings.windowsPointerSpeed];
            return (
              <>
                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Sensitivity</b>
                    <span>Your CS2 sens carries over 1:1 (same yaw and FOV)</span>
                  </header>
                  <div className="cat-row">
                    <label htmlFor="cat-sens">
                      In-game sensitivity<small>m_yaw 0.022, like CS2</small>
                    </label>
                    <input
                      id="cat-sens"
                      className="cat-input"
                      inputMode="decimal"
                      value={sensDraft}
                      onChange={(e) => setSensDraft(e.target.value)}
                      onBlur={commitSens}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    />
                  </div>
                  <div className="cat-row">
                    <label htmlFor="cat-dpi">
                      Mouse DPI<small>
                        <b>{cm ? cm.toFixed(1) : "–"} cm</b> per 360°
                      </small>
                    </label>
                    <input
                      id="cat-dpi"
                      className="cat-input"
                      inputMode="numeric"
                      value={dpiDraft}
                      onChange={(e) => setDpiDraft(e.target.value)}
                      onBlur={() => {
                        const v = parseInt(dpiDraft, 10);
                        if (v >= 100 && v <= 32000) update({ dpi: v });
                        else setDpiDraft(String(settings.dpi));
                      }}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    />
                  </div>
                </section>

                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Convert from another game</b>
                    <span>Matches the same cm/360</span>
                  </header>
                  <div className="cat-convrow">
                    <select className="cat-input cat-select" aria-label="Convert from game" value={convGame} onChange={(e) => setConvGame(e.target.value as GameId)}>
                      {(Object.keys(GAME_YAW) as GameId[]).map((g) => (
                        <option key={g} value={g}>
                          {GAME_YAW[g].name}
                        </option>
                      ))}
                    </select>
                    <input
                      className="cat-input"
                      inputMode="decimal"
                      placeholder="Your sens"
                      aria-label={`${GAME_YAW[convGame].name} sensitivity`}
                      value={convSens}
                      onChange={(e) => setConvSens(e.target.value)}
                    />
                    <span className="cat-convarrow">→</span>
                    <b className="cat-convout">{converted ?? "–"}</b>
                    <button
                      type="button"
                      className="cat-ghost sm"
                      disabled={converted === null}
                      onClick={() => {
                        if (converted === null) return;
                        update({ sensitivity: converted });
                        setSensDraft(String(converted));
                      }}
                    >
                      Apply
                    </button>
                  </div>
                </section>

                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Input</b>
                    <span>How mouse movement reaches the game</span>
                  </header>
                  <div className="cat-row">
                    <span className="lbl">
                      Raw input
                      <small>
                        {rawInput === null
                          ? "Checked when you start a run."
                          : rawInput
                            ? "Mouse counts arrive untouched, exactly like CS2."
                            : "Not available in this browser: set your Windows pointer speed below so it gets undone."}
                      </small>
                    </span>
                    <span className={`cat-chip${rawInput ? " ok" : rawInput === false ? " gold" : ""}`}>{rawInput === null ? "Unknown" : rawInput ? "On" : "Off"}</span>
                  </div>
                  {rawInput !== true && (
                    <div className="cat-row">
                      <label htmlFor="cat-wps">
                        Windows pointer speed<small>Enhance Pointer Precision must be off</small>
                      </label>
                      <div className="cat-range">
                        <input id="cat-wps" type="range" min={1} max={11} step={1} value={settings.windowsPointerSpeed} onChange={(e) => update({ windowsPointerSpeed: Number(e.target.value) })} />
                        <output>
                          {settings.windowsPointerSpeed} <small style={{ display: "inline" }}>({mult}×)</small>
                        </output>
                      </div>
                    </div>
                  )}
                </section>
              </>
            );
          })()}
          {settingsTab === "crosshair" && (
            <CrosshairEditor
              x={x}
              onChange={(patch) => update({ crosshair: patch })}
              presets={settings.crosshairPresets}
              onPresetsChange={(crosshairPresets) => update({ crosshairPresets })}
              Preview={CrosshairView}
            />
          )}
          {settingsTab === "movement" && (() => {
            const cur = weaponStats(settings.movement.weapon);
            const feel = settings.movement.feel ?? "cs";
            const row = (label: string, hint: string, on: boolean, onToggle: () => void, disabled = false) => (
              <div className="cat-row">
                <span className="lbl">
                  {label}
                  <small>{hint}</small>
                </span>
                <button type="button" className="cat-toggle" aria-label={label} aria-pressed={on} disabled={disabled} onClick={onToggle} />
              </div>
            );
            return (
              <>
                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Display</b>
                    <span>All modes</span>
                  </header>
                  {row("Show bullets", "Tracer + impact dot per shot. Green = hit, gold = headshot, white = miss.", settings.bullets, () => update({ bullets: !settings.bullets }))}
                  {row("Show weapon", "Your gun in first person, with kick and muzzle flash.", settings.showWeapon, () => update({ showWeapon: !settings.showWeapon }))}
                </section>

                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Gun</b>
                    <span>Shown in every mode · fire rate and recoil apply in Strafe, Arena and Range</span>
                  </header>
                  <div className="cat-wcur">
                    <b>{cur.name}</b>
                    <span>
                      <b>{cur.speed}</b> u/s
                    </span>
                    <span>
                      <b>{Math.round(60 / cur.interval)}</b> rpm
                    </span>
                    <span>{cur.auto ? "Automatic" : "Semi-auto"}</span>
                  </div>
                  <div className="cat-wgrid" role="group" aria-label="Weapon">
                    {WEAPON_CATEGORIES.map((cat) => (
                      <div key={cat} className="cat-wcat">
                        <span className="cat-lbl">{cat}</span>
                        <div className="cat-wbtns">
                          {(Object.keys(WEAPONS) as WeaponId[])
                            .filter((id) => WEAPONS[id].category === cat)
                            .map((id) => (
                              <button
                                key={id}
                                type="button"
                                className="cat-wbtn"
                                aria-pressed={settings.movement.weapon === id}
                                title={`${WEAPONS[id].name}: ${WEAPONS[id].speed} u/s, ${Math.round(60 / WEAPONS[id].interval)} rpm, ${WEAPONS[id].auto ? "automatic" : "semi-auto"}`}
                                onClick={() => update({ movement: { weapon: id } })}
                              >
                                {WEAPONS[id].name}
                              </button>
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Handling</b>
                    <span>Strafe, Arena and Range · {feel === "ow" ? "Overwatch feel" : "movement matches CS2"}</span>
                  </header>
                  {row(
                    "Moving inaccuracy",
                    feel === "ow" ? "Off with the OW feel: shots always land on the crosshair." : "Shots only land true under 34% of max speed and on the ground: counter-strafe.",
                    settings.movement.inaccuracy && feel !== "ow",
                    () => update({ movement: { inaccuracy: !settings.movement.inaccuracy } }),
                    feel === "ow",
                  )}
                  {row(
                    "Recoil",
                    feel === "ow" ? "Off with the OW feel: no spray pattern." : "Sprays climb then sway; pull down to control. Taps recover.",
                    settings.movement.recoil && feel !== "ow",
                    () => update({ movement: { recoil: !settings.movement.recoil } }),
                    feel === "ow",
                  )}
                  {row(
                    "Visual recoil",
                    "Your view kicks with the spray. Off keeps the screen still.",
                    settings.movement.recoil && settings.movement.viewPunch && feel !== "ow",
                    () => update({ movement: { viewPunch: !settings.movement.viewPunch } }),
                    !settings.movement.recoil || feel === "ow",
                  )}
                  {row("Show speed", "Your speed in units per second, green when accurate.", settings.movement.showSpeed, () => update({ movement: { showSpeed: !settings.movement.showSpeed } }))}
                </section>

                <section className="cat-sec">
                  <header className="cat-sechead">
                    <b>Controls</b>
                    <span>Strafe, Arena and Range</span>
                  </header>
                  <div className="cat-row">
                    <span className="lbl">
                      Game feel
                      <small>
                        {feel === "ow"
                          ? "Overwatch: 5.5 m/s for every gun, instant start and stop, steer in the air. Shots land on the crosshair: no moving spread, no spray. Strafe bots move the same way."
                          : "CS2: run speed depends on your gun, you slide to a stop, counter-strafe to shoot accurately, sprays climb. Strafe bots counter-strafe too."}
                      </small>
                    </span>
                    <div className="cat-tabs" role="group" aria-label="Game feel">
                      {(["cs", "ow"] as const).map((f) => (
                        <button key={f} type="button" className="cat-tab" aria-pressed={feel === f} onClick={() => update({ movement: { feel: f } })}>
                          {f === "cs" ? "CS" : "OW"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="cat-keys">
                    {[
                      ["WASD", "Move"],
                      ["Space / Wheel", "Jump"],
                      ["Ctrl / C", "Crouch"],
                      ["Shift", "Walk"],
                      ["R", "Reload (Cobalt-S)"],
                      ["Esc / P", "Pause"],
                    ].map(([k, v]) => (
                      <span key={k}>
                        <span className="cat-kbd">{k}</span> {v}
                      </span>
                    ))}
                  </div>
                </section>
              </>
            );
          })()}
          {settingsTab === "sound" && (
            <>
              <section className="cat-sec">
                <header className="cat-sechead">
                  <b>Sound</b>
                </header>
                <div className="cat-row">
                  <span className="lbl">
                    Sounds<small>Shots, hits and menus</small>
                  </span>
                  <button type="button" className="cat-toggle" aria-label="Sounds" aria-pressed={settings.sound} onClick={() => update({ sound: !settings.sound })} />
                </div>
                <div className="cat-row">
                  <label htmlFor="cat-vol">Volume</label>
                  <div className="cat-range">
                    <input id="cat-vol" type="range" min={0} max={1} step={0.05} value={settings.volume} disabled={!settings.sound} onChange={(e) => update({ volume: Number(e.target.value) })} />
                    <output>{Math.round(settings.volume * 100)}</output>
                  </div>
                </div>
                <div className="cat-row">
                  <span className="lbl">
                    Streak notes<small>A soft rising note for every hit in a row</small>
                  </span>
                  <button type="button" className="cat-toggle" aria-label="Streak notes" aria-pressed={settings.streakSounds} disabled={!settings.sound} onClick={() => update({ streakSounds: !settings.streakSounds })} />
                </div>
              </section>
              <section className="cat-sec">
                <header className="cat-sechead">
                  <b>Visual</b>
                </header>
                <div className="cat-row">
                  <span className="lbl">
                    Hit effects<small>Targets crumble when killed, streak counter, headshot kick</small>
                  </span>
                  <button type="button" className="cat-toggle" aria-label="Hit effects" aria-pressed={settings.hitEffects} onClick={() => update({ hitEffects: !settings.hitEffects })} />
                </div>
                <div className="cat-row">
                  <span className="lbl">
                    Night sky<small>No walls: the range sits out in the open under a starry night sky</small>
                  </span>
                  <button type="button" className="cat-toggle" aria-label="Night sky" aria-pressed={!!settings.nightSky} onClick={() => update({ nightSky: !settings.nightSky })} />
                </div>
                <div className="cat-row">
                  <span className="lbl">
                    Anime girls<small>Swap the training dummies for anime-style girls. Looks only: same hitboxes, same movement</small>
                  </span>
                  <button type="button" className="cat-toggle" aria-label="Anime girls" aria-pressed={!!settings.animeBots} onClick={() => update({ animeBots: !settings.animeBots })} />
                </div>
              </section>
            </>
          )}
          </div>
          <div className="cat-setfoot">
            <span className="cat-hint" style={{ margin: 0 }}>Changes apply instantly and are saved.</span>
            <button type="button" className="cat-cta" onClick={() => setSettingsOpen(false)}>
              {state === "paused" ? "Back" : "Done"}
            </button>
          </div>
        </div>
      </div>
    );
  } else if (state === "countdown") {
    screen = (
      <div className="cat-overlay clear">
        {/* Just the number: the mode, difficulty and target are already on screen (HUD / previous card). */}
        <div className="cat-count" key={countdown}>
          <b>{countdown}</b>
        </div>
      </div>
    );
  } else if (state === "paused") {
    const isR = run?.mode === "range";
    screen = (
      <div className="cat-overlay">
        <div className={`cat-card cat-pause${isR ? " range" : ""}`}>
          <div className="cat-eyebrow">Paused{run?.daily ? " · Daily" : ""}</div>
          <h3>
            <em>{meta.name}</em>
          </h3>
          <p>{run?.daily ? "Your daily is on hold. Quitting now uses this attempt." : isR ? "Change options below, or shoot the console in-game." : "The clock is stopped."}</p>
          <div className="cat-pausebtns">
            <button type="button" className="cat-cta lg" onClick={resume}>
              Resume
            </button>
            {!run?.daily && !run?.gauntlet && (
              <button type="button" className="cat-ghost" onClick={() => { engineRef.current?.reset(); if (run) startRun(run.mode, false, { difficulty: run.difficulty, warmup: run.warmup }); }}>
                Restart
              </button>
            )}
            <button type="button" className="cat-ghost" onClick={() => setSettingsOpen(true)}>
              Settings
            </button>
            <button type="button" className="cat-ghost" onClick={() => toMenu(run?.daily ? "daily" : "practice")}>
              {run?.daily ? "Quit daily" : "Quit to menu"}
            </button>
          </div>
          {isR && (
            <div className="cat-pause-opts">
              <div className="cat-eyebrow">Range options</div>
              <div className="cat-rp-head" style={{ margin: "10px 0 8px" }}>
                <span className="cat-eyebrow">Difficulty</span>
                <div className="cat-tabs" role="group" aria-label="Difficulty">
                  {DIFFICULTIES.map((d) => (
                    <button key={d} type="button" className="cat-tab" aria-pressed={settings.difficulty === d} onClick={() => { update({ difficulty: d }); engineRef.current?.setDifficulty(d); }}>
                      {d}
                    </button>
                  ))}
                </div>
              </div>
              <RangePanel cfg={settings.range} onChange={(next) => update({ range: next })} challengeLocked={rangeChallengeAtStart.current !== settings.range.challenge} />
            </div>
          )}
          {isFs && (
            <div className="cat-hint">
              {escLocked ? "Esc opens this menu · hold Esc to leave fullscreen · " : "This browser leaves fullscreen on Esc — press P to pause instead · "}
              <button type="button" className="cat-link inline" onClick={toggleFullscreen}>
                Exit fullscreen
              </button>
            </div>
          )}
        </div>
      </div>
    );
  } else if (gauntlet && gauntlet.phase !== "playing" && (state === "idle" || state === "finished")) {
    const g = gauntlet;
    let card: ReactNode = null;
    if (g.phase === "intro") {
      card = <GauntletIntro first={roundSpec(g.seed, 0)} best={bestGauntlet} onStart={() => playGauntletRound(g, 0)} onBack={() => toMenu("practice")} />;
    } else if (g.phase === "round") {
      const last = g.results[g.results.length - 1];
      const nextIndex = g.current + 1;
      const next = last?.passed && nextIndex < GAUNTLET_ROUNDS ? roundSpec(g.seed, nextIndex) : undefined;
      if (last)
        card = (
          <GauntletRound
            key={g.current}
            spec={last.spec}
            result={last}
            results={g.results}
            next={next}
            sfx={sfxRef.current}
            onNext={() => (next ? playGauntletRound(g, nextIndex) : endGauntlet(g))}
            onQuit={() => endGauntlet(g)}
          />
        );
    } else if (g.phase === "over") {
      card = <GauntletOver summary={summarize(g.seed, g.results)} prevBest={gauntletBest ?? null} sfx={sfxRef.current} onAgain={startGauntlet} onMenu={() => toMenu("practice")} />;
    }
    screen = <div className={`cat-overlay${g.phase === "intro" ? " menu" : ""}`}>{card}</div>;
  } else if (state === "finished" && result) {
    screen = <div className="cat-overlay">{result.warmup ? warmupCard(result) : result.daily ? dailyResultCard(result, true) : practiceResultCard(result)}</div>;
  } else if (state === "idle" && view === "daily" && enableDaily) {
    screen = (
      <div className="cat-overlay menu">
        {dailyDone ? (
          dailyResultCard(dailyDone, false)
        ) : (
          <div className="cat-card cat-daily cat-results center" style={{ ["--accent" as string]: dm.accent } as CSSProperties}>
            <div className="cat-eyebrow">Daily challenge{dailyNumber ? ` #${dailyNumber}` : ""}</div>
            <h3>
              Today: <em>{dm.name}</em>
            </h3>
            <div className="cat-tile" style={{ ["--tc" as string]: dm.accent } as CSSProperties}>
              <div className="art">
                <ModeArt mode={dailyMode} />
              </div>
              <b>{dm.name}</b>
            </div>
            <p>{dm.rules}</p>
            <div className="cat-meta">
              <span className="cat-chip" style={{ textTransform: "capitalize" }}>{dailyDifficulty}</span>
              <span className="cat-chip">{dur(dailyMode)}s</span>
              <span className="cat-chip">{allowDailyRetry ? "Unlimited tries" : dailyReruns > 0 ? `1 try + ${dailyReruns} rerun${dailyReruns > 1 ? "s" : ""}` : "One attempt"}</span>
              {crowd?.dailyPlayers ? <span className="cat-chip"><b>{crowd.dailyPlayers.toLocaleString()}</b> played today</span> : <span className="cat-chip">Same bots for everyone</span>}
            </div>
            <div className="cat-btnrow">
              <button type="button" className="cat-cta go lg" disabled={!ready} onClick={playDaily}>
                {ready ? "Play daily" : "Loading…"}
              </button>
              <button type="button" className="cat-ghost" disabled={!ready} onClick={warmUp} title="An unscored practice run of today's mode">
                Warm up first
              </button>
            </div>
          </div>
        )}
      </div>
    );
  } else if (state === "idle") {
    screen = (
      <div className="cat-overlay menu">
        <div className="cat-menu">
          {enableDaily && (
            <div className={`cat-dstrip${dailyDone ? " done" : ""}`} style={{ ["--tc" as string]: dm.accent } as CSSProperties}>
              <div className="art" aria-hidden>
                <ModeArt mode={dailyMode} />
              </div>
              <div className="txt">
                <span className="cat-eyebrow">
                  Daily{dailyNumber ? ` #${dailyNumber}` : ""}
                  {dailyDone ? " · done" : ` · ${dailyDifficulty}`}
                </span>
                <b>
                  {dm.name}
                  {dailyDone && <em> {dailyDone.score.toLocaleString()}</em>}
                </b>
              </div>
              <span className="time">
                {dailyDone ? "New in" : "Ends in"} <b>{formatCountdown(unlockAt - now)}</b>
              </span>
              {dailyDone ? (
                <button type="button" className="cat-btn sm" onClick={() => toMenu("daily")}>
                  View
                </button>
              ) : (
                <button type="button" className="cat-cta go" disabled={!ready} onClick={playDaily}>
                  Play
                </button>
              )}
            </div>
          )}
          {enableGauntlet && (
            <button type="button" className="cat-gtile" disabled={!ready} onClick={startGauntlet} onPointerMove={tiltTile} onPointerLeave={untiltTile}>
              <span className="art" aria-hidden>
                <svg viewBox="0 0 120 64">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                    <rect key={i} x={6 + i * 14} y={52 - i * 6} width="10" height={8 + i * 6} rx="1" fill={i === 7 ? "#ff4d4d" : i > 4 ? "#ffc23d" : "rgba(255,255,255,.28)"} />
                  ))}
                </svg>
              </span>
              <span className="txt">
                <span className="cat-eyebrow o">New · Gauntlet</span>
                <b>8 stages. Beat every target.</b>
              </span>
              <span className="side">
                {bestGauntlet && (
                  <span className="best">
                    Best <b>stage {bestGauntlet.stage}</b>
                  </span>
                )}
                <span className="cat-cta play">Play</span>
              </span>
            </button>
          )}
          <div className="cat-menuhead">
            <div>
              <div className="cat-eyebrow">Infinite</div>
              <h3>Pick a mode</h3>
            </div>
            <div className="cat-diff">
              <span className="cat-eyebrow">Difficulty</span>
              <div className="cat-tabs" role="group" aria-label="Difficulty">
                {DIFFICULTIES.map((d) => (
                  <button key={d} type="button" className="cat-tab" aria-pressed={settings.difficulty === d} onClick={() => update({ difficulty: d })}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {MODE_GROUPS.map((g) => {
            const list = g.modes.filter((m) => modes.includes(m));
            if (!list.length) return null;
            return (
              <section key={g.title} className="cat-group">
                <div className="cat-grouphead">
                  <b>{g.title}</b>
                </div>
                <div className={`cat-tiles${list.length === 4 ? " four" : ""}`}>
                  {list.map((m) => {
                    const mm = MODE_META[m];
                    const best = bestOf(m);
                    // Tag = overall rank (average of recent runs vs all players), not the best ever.
                    const recent = historyOf(m);
                    const rk = overallRank(m, settings.difficulty, dur(m), recent.length ? recent : best !== undefined ? [best] : [], crowd);
                    return (
                      <button
                        key={m}
                        type="button"
                        className="cat-tile"
                        onPointerMove={tiltTile}
                        onPointerLeave={untiltTile}
                        style={{ ["--tc" as string]: mm.accent } as CSSProperties}
                        disabled={!ready}
                        onClick={() => pickMode(m)}
                        title={mm.rules}
                      >
                        {best !== undefined && rk && (
                          <span className="cat-chip best" style={{ ["--tier" as string]: rk.tier.color } as CSSProperties} title={`Overall rank on ${settings.difficulty}: ${rk.tier.name} (recent runs vs all players) · best ${best.toLocaleString()}`}>
                            <i />
                            {rk.tier.name} <b>{best.toLocaleString()}</b>
                          </span>
                        )}
                        <div className="art">
                          <ModeArt mode={m} />
                        </div>
                        <b>{mm.name}</b>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  const hudStat = meta.kind === "accuracy" ? pct(stats?.accuracy) : String(stats?.hits ?? 0);
  const hsPct = stats?.hits ? (stats.headshots ?? 0) / stats.hits : 0;

  return (
    <div className={`cat-root${className ? ` ${className}` : ""}`} style={{ ...accentStyle, ...style }}>
      <style>{AIM_TRAINER_CSS}</style>

      {showHeader && (
        <header className="cat-band">
          <div className="cat-bandin">
            <div>
              <h2 className="cat-h1">
                CS2 <em>Aim Trainer</em>
              </h2>
              <p className="cat-sub">Kovaak's-style drills with your exact CS2 sensitivity.</p>
            </div>
          </div>
        </header>
      )}

      <div ref={stageRef} className={`cat-stage${!inRun && !fatal ? " bar" : ""}`}>
        <div ref={canvasRef} className="cat-canvas" />
        {!(inRun && run?.gauntlet?.twist === "blind") && <CrosshairView x={settings.crosshair} />}

        {!inRun && !fatal && (
          <div className="cat-fsbar">
            {/* The picker already shows the daily (strip) and the modes, so no Daily/Infinite switch: just a way back. */}
            {view === "daily" || gauntlet ? (
              <button type="button" className="cat-ghost sm" onClick={() => toMenu("practice")}>
                ← Modes
              </button>
            ) : (
              <span />
            )}
            <div className="cat-today-r">
              <button type="button" className="cat-iconbox" aria-label="Settings" aria-pressed={settingsOpen} onClick={() => setSettingsOpen((o) => !o)}>
                {Icon.gear()}
              </button>
              <button type="button" className="cat-iconbox" aria-label={settings.sound ? "Mute" : "Unmute"} onClick={() => update({ sound: !settings.sound })}>
                {Icon.sound(settings.sound)}
              </button>
              <button type="button" className="cat-iconbox" aria-label={isFs ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
                {isFs ? Icon.exitFull() : Icon.full()}
              </button>
            </div>
          </div>
        )}

        {inRun && isRange && (
          <div className="cat-hud">
            <div className="cat-hudbox">
              <div className="cat-eyebrow">Kills</div>
              <div className="cat-hudval">
                {stats?.hits ?? 0}
                {challenge ? <small className="cat-hudsub"> / {challenge}</small> : null}
              </div>
            </div>
            <div className="cat-hudbox c">
              <div className="cat-eyebrow">{challenge ? "Challenge" : "Time"}</div>
              <div className="cat-hudval">{fmtClock(stats?.elapsedMs ?? 0)}</div>
              {challenge ? (
                <div className="cat-timebar">
                  {Array.from({ length: 10 }, (_, i) => (
                    <i key={i} className={i < tbOn ? "on" : undefined} />
                  ))}
                </div>
              ) : null}
            </div>
            <div className="cat-hudbox r">
              <div className="cat-eyebrow">HS · Acc</div>
              <div className="cat-hudval">
                {pct(hsPct, 0)}
                <small className="cat-hudsub"> · {pct(stats?.accuracy, 0)}</small>
              </div>
            </div>
          </div>
        )}

        {inRun && isRange && settings.range.killFeed && feed.length > 0 && (
          <div className="cat-feed" aria-live="polite">
            {feed.map((f) => (
              <div key={f.id} className={`cat-feeditem${f.head ? " hs" : ""}`}>
                <span>You</span>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M12 3v5M12 16v5M3 12h5M16 12h5" />
                  <circle cx="12" cy="12" r="3.5" />
                </svg>
                {f.head && <b>HS</b>}
                <span>Bot</span>
                <em>{Math.round(f.distance / 0.0254)}u</em>
              </div>
            ))}
          </div>
        )}

        {toast && state === "running" && <div className="cat-toast" key={toast.id}>{toast.text}</div>}

        {state === "running" && (
          <div className="cat-esc" aria-hidden>
            <span className="cat-kbd">{isFs && !escLocked ? "P" : "Esc"}</span> Menu
          </div>
        )}

        {inRun && stats?.ammo && (
          <div className={`cat-ammo${stats.ammo.reload >= 0 ? " rl" : ""}${stats.ammo.reload < 0 && stats.ammo.n <= 3 ? " low" : ""}`} aria-label={`${stats.ammo.n} of ${stats.ammo.max} rounds`}>
            {stats.ammo.reload >= 0 ? (
              <>
                <span>Reloading</span>
                <i>
                  <i style={{ width: `${Math.round(stats.ammo.reload * 100)}%` }} />
                </i>
              </>
            ) : (
              <>
                <b>{stats.ammo.n}</b>
                <span>/ {stats.ammo.max}</span>
                <span className="cat-kbd">R</span>
              </>
            )}
          </div>
        )}

        {inRun && (isRange || isArena || isStrafe || isCounter) && (settings.movement.showSpeed || isCounter) && (
          <div className={`cat-speed${stats?.accurate ? " ok" : ""}`}>
            <b>{Math.round(stats?.speed ?? 0)}</b> u/s
          </div>
        )}

        {inRun && isCounter && (
          /* Ring around the crosshair: green and tight when a shot would be accurate, red and wider the faster you move. */
          <div
            className={`cat-acc${stats?.accurate ? " ok" : ""}`}
            style={{ transform: `translate(-50%, -50%) scale(${1 + Math.min(1, (stats?.speed ?? 0) / 215) * 1.6})` }}
            aria-hidden
          />
        )}

        {inRun && stats?.callout && (
          <div key={stats.callout.id} className={`cat-callout${stats.callout.ok ? " ok" : ""}`} aria-live="polite">
            {stats.callout.text}
          </div>
        )}

        {inRun && isStrafe && (
          <div className="cat-radar" aria-hidden>
            <i className="fov" />
            <i className="me" />
            {(stats?.radar ?? []).map((b, i) => {
              const d = Math.hypot(b.x, b.y);
              const k = d > 1 ? 1 / d : 1;
              return <b key={i} style={{ left: `${50 + b.x * k * 46}%`, top: `${50 - b.y * k * 46}%` }} />;
            })}
          </div>
        )}

        {inRun && isArena && (
          <>
            <div className="cat-radar" aria-hidden>
              <i className="fov" />
              <i className="me" />
              {(stats?.radar ?? []).map((b, i) => {
                const d = Math.hypot(b.x, b.y);
                const k = d > 1 ? 1 / d : 1;
                return <b key={i} className={d < 0.35 ? "near" : undefined} style={{ left: `${50 + b.x * k * 46}%`, top: `${50 - b.y * k * 46}%` }} />;
              })}
            </div>
            <div className="cat-lives" aria-label={`${stats?.lives ?? 0} lives`}>
              {Array.from({ length: { easy: 5, medium: 3, hard: 3 }[run?.difficulty ?? "medium"] }, (_, i) => (
                <i key={i} className={i < (stats?.lives ?? 3) ? "on" : undefined} />
              ))}
            </div>
          </>
        )}

        {inRun && !isRange && (
          <div className="cat-hud">
            <div className="cat-hudbox">
              <div className="cat-eyebrow">{run?.gauntlet ? "Score / target" : "Score"}</div>
              <div className={`cat-hudval${run?.gauntlet && (stats?.score ?? 0) >= run.gauntlet.target ? " on" : ""}`}>
                {(stats?.score ?? 0).toLocaleString()}
                {run?.gauntlet && <small className="cat-hudsub"> / {run.gauntlet.target.toLocaleString()}</small>}
              </div>
            </div>
            <div className="cat-hudbox c">
              <div className="cat-eyebrow">Time</div>
              <div className="cat-hudval">{(remaining / 1000).toFixed(1)}</div>
              <div className="cat-timebar">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={i < tbOn ? (tbOn <= 2 ? "warn" : "on") : undefined} />
                ))}
              </div>
            </div>
            <div className="cat-hudbox r">
              <div className="cat-eyebrow">{meta.stat}</div>
              <div className={`cat-hudval${stats?.onTarget ? " on" : ""}`}>{hudStat}</div>
            </div>
          </div>
        )}

        {screen}
      </div>
    </div>
  );
}

export default AimTrainer;
