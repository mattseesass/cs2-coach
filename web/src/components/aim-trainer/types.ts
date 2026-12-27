/** Run grade, F (lowest) to SS (top ~0.5% — almost unreachable). */
export type Grade = "F" | "D" | "C" | "B" | "A" | "S" | "SS";

export type Mode = "tracking" | "flicks" | "headshots" | "airtrack" | "switching" | "precision" | "peeks" | "range" | "arena" | "strafe" | "spray" | "counter";
export type Difficulty = "easy" | "medium" | "hard";

export const MODES: Mode[] = ["tracking", "flicks", "headshots", "airtrack", "switching", "precision", "peeks", "range", "arena", "strafe", "spray", "counter"];

export type DotShape = "square" | "circle" | "diamond" | "ring";

export interface CrosshairSettings {
  color: string;
  /** 0.2..1 */
  alpha: number;
  /** Arm length in px (0 = no lines). */
  size: number;
  /** Gap from center in px. */
  gap: number;
  thickness: number;
  /** Hide the top line. */
  tStyle: boolean;
  dot: boolean;
  dotShape: DotShape;
  dotSize: number;
  outline: boolean;
  outlineThickness: number;
  outlineColor: string;
  circle: boolean;
  circleRadius: number;
}

export interface CrosshairPreset {
  name: string;
  crosshair: CrosshairSettings;
}

export type ChallengeKills = 0 | 50 | 100 | 150 | 200 | 250;

/** Range mode options (all live-editable, also via hotkeys). */
export interface RangeConfig {
  /** 0..30 */
  bots: number;
  platforms: boolean;
  peekWalls: boolean;
  botMove: boolean;
  botCrouch: boolean;
  headshotOnly: boolean;
  killFeed: boolean;
  impacts: boolean;
  team: "ct" | "t";
  /** 0 = free play, otherwise kill this many bots as fast as possible. */
  challenge: ChallengeKills;
}

import type { WeaponId } from "./weapons";

export type Weapon = WeaponId;

/** Movement modes (Range, Arena). */
/** Movement + gun feel: CS2 (acceleration, counter-strafing, spray) or Overwatch (instant, always accurate). */
export type GameFeel = "cs" | "ow";

export interface MovementSettings {
  /**
   * "cs": CS2 movement (weapon run speeds, friction, counter-strafing) and shooting (moving inaccuracy, spray recoil).
   * "ow": Overwatch-style — fixed 5.5 m/s, near-instant start/stop, strong air control; shots always
   * land on the crosshair (no moving spread, no spray pattern). Strafe-mode bots move the same way.
   */
  feel?: GameFeel;
  /** Weapon held: sets CS2 run speed, fire rate, recoil and moving spread (see weapons.ts). */
  weapon: Weapon;
  /** Shots spread while moving faster than 34% of max speed or airborne (counter-strafe to be accurate). */
  inaccuracy: boolean;
  /** Show velocity (u/s) on the HUD. */
  showSpeed: boolean;
  /** Spray recoil (where bullets land); automatic guns fire while held. */
  recoil: boolean;
  /** Visual recoil: the view kicks with the spray. Off = bullets still spray but the screen stays still. */
  viewPunch: boolean;
}

export interface TrainerSettings {
  /** CS2 in-game sensitivity. Yaw per mouse count = sensitivity * 0.022°, same as CS2. */
  sensitivity: number;
  /** Difficulty used in practice mode (daily uses its own fixed difficulty). */
  difficulty: Difficulty;
  sound: boolean;
  /** 0..1 */
  volume: number;
  /** Mouse DPI, only used to display cm/360. */
  dpi: number;
  /**
   * Windows pointer speed notch (1-11, default 6). Only applied when the browser can't give raw input
   * (Firefox/Safari), where mouse movement arrives already scaled by this setting.
   */
  windowsPointerSpeed: number;
  crosshair: CrosshairSettings;
  /** The player's saved crosshairs (max 12). */
  crosshairPresets: CrosshairPreset[];
  range: RangeConfig;
  movement: MovementSettings;
  /** Show a tracer and an impact dot for every shot (all click modes). */
  bullets: boolean;
  /** Hitmarkers, kill shards, streak counter and callouts, headshot kick. Cosmetic. */
  hitEffects: boolean;
  /** No room walls: train under an open night sky (stars, moon). */
  nightSky?: boolean;
  /** Bots drawn as original anime-style girls instead of training dummies (cosmetic: same hitboxes). */
  animeBots?: boolean;
  /** A rising note per streak step. */
  streakSounds: boolean;
  /** @deprecated The live pace readout was removed; kept so old saved settings still type-check. */
  showPace?: boolean;
  /** Show the first-person (placeholder) pistol in click modes. */
  showWeapon: boolean;
}

export const DEFAULT_SETTINGS: TrainerSettings = {
  sensitivity: 1.0,
  difficulty: "medium",
  sound: true,
  volume: 0.6,
  dpi: 800,
  windowsPointerSpeed: 6,
  crosshair: {
    color: "#2fff00",
    alpha: 1,
    size: 5,
    gap: 3,
    thickness: 2,
    tStyle: false,
    dot: false,
    dotShape: "square",
    dotSize: 2,
    outline: true,
    outlineThickness: 1,
    outlineColor: "#000000",
    circle: false,
    circleRadius: 10,
  },
  crosshairPresets: [],
  movement: { feel: "cs", weapon: "glock", inaccuracy: true, showSpeed: true, recoil: true, viewPunch: true },
  bullets: true,
  hitEffects: true,
  nightSky: false,
  animeBots: false,
  streakSounds: true,
  showWeapon: true,
  range: {
    bots: 10,
    platforms: false,
    peekWalls: false,
    botMove: false,
    botCrouch: false,
    headshotOnly: false,
    killFeed: true,
    impacts: true,
    team: "t",
    challenge: 0,
  },
};

export type TrainerState = "idle" | "countdown" | "running" | "paused" | "finished";

export interface LiveStats {
  elapsedMs: number;
  remainingMs: number;
  score: number;
  /** 0..1. Tracking modes: time on target / time. Flicks / precision: hits / shots. Headshots: headshots / shots. */
  accuracy: number;
  hits: number;
  onTarget: boolean;
  headshots?: number;
  lives?: number;
  radar?: { x: number; y: number }[];
  /** Horizontal speed in u/s (movement modes). */
  speed?: number;
  /** Magazine (guns with ammo, in gun modes): rounds left, size, reload progress 0..1 (-1 = not reloading). */
  ammo?: { n: number; max: number; reload: number };
  /** True when a shot right now would be accurate (slow enough and on the ground). */
  accurate?: boolean;
  /** Verdict on the last shot or spray (Spray, Counter-strafe); a new id means a new verdict. */
  callout?: { id: number; ok: boolean; text: string };
}

export interface TrainerResult {
  mode: Mode;
  version: 2;
  seed: string;
  difficulty: Difficulty;
  daily: boolean;
  /** The daily's key (e.g. "2026-11-08") when `daily` is true. */
  dailyKey: string | null;
  durationMs: number;
  score: number;
  /** 0..1, see LiveStats.accuracy for the per-mode meaning. */
  accuracy: number;
  /** One value per second. Tracking / air track: accuracy (0..1). Other modes: kills that second. */
  timeline: number[];
  pauseCount: number;
  sensitivity: number;
  startedAt: string;
  finishedAt: string;

  // Tracking
  headAccuracy?: number;
  onTargetMs?: number;
  headMs?: number;
  longestStreakMs?: number;

  // Flicks / headshots
  hits?: number;
  shots?: number;
  headshots?: number;
  targets?: number;
  avgTimeToKillMs?: number;

  // Strafe (hits / headshots above count kills)
  headHits?: number;
  bodyHits?: number;

  // Spray (accuracy = hit rate of bullet 6 and later)
  sprays?: number;
  earlyHitRate?: number;

  // Counter-strafe (accuracy = shots fired while stopped)
  movingShots?: number;

  // Arena
  livesLeft?: number;
  breaches?: number;

  // Range (challenge runs only)
  range?: RangeConfig;

  // Peeks
  killsByLevel?: { low: number; mid: number; high: number };
  targetsByLevel?: { low: number; mid: number; high: number };

  /** F–SS, from where the score sits in the score distribution (crowd numbers, or built-in estimates). */
  grade?: Grade;
  /** Longest hit streak (click modes) or kill chain (Switching, Arena, Range). */
  bestStreak?: number;

  /** Daily only: 1 for the first attempt, 2 for the rerun, … */
  attempt?: number;
  /** Unscored warm-up run (practice of the daily's mode before playing it). */
  warmup?: boolean;
}

/**
 * Crowd numbers for percentiles ("better than 73% of medium players").
 * Score distributions are 11 ascending values: the score at p0, p10, … p100.
 */
export interface CrowdStats {
  /** Keyed "mode:difficulty" (e.g. "tracking:medium"), falling back to "mode". */
  scoreDeciles?: Partial<Record<string, number[]>>;
  /** Players who have finished today's daily. */
  dailyPlayers?: number;
  /** Today's daily score distribution (11 values, p0..p100). */
  dailyDeciles?: number[];
  /** Marks the numbers as placeholder data (shows a small "Sample data" tag). */
  sample?: boolean;
}

/** One player in the "your bracket" mini-leaderboard. */
export interface BracketEntry {
  name: string;
  score: number;
}

/** What the trainer asks the host for when a run ends. */
export interface BracketQuery {
  mode: Mode;
  difficulty: Difficulty;
  daily: boolean;
  score: number;
  /** The player's standing before this run (previous best / earlier daily attempt). */
  from?: number;
}

/** Optional call-to-action shown on the results screen when the player sets a new best. */
export interface BestPrompt {
  title: string;
  body?: string;
  cta: string;
  onClick: (result: TrainerResult) => void;
}

/** @deprecated v1 name, kept for compatibility. */
export type TrackingResult = TrainerResult;
