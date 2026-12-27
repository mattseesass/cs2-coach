/**
 * Gauntlet: a run of short rounds with rising score targets (after Balatro's antes and blinds).
 * 8 stages × 3 rounds. Round 3 of every stage is a boss round with a twist. Miss a target and the run is over.
 */
import { hashSeed } from "./meta";
import { defaultDeciles } from "./ranks";
import type { Difficulty, Mode, TrainerResult } from "./types";

export const GAUNTLET_STAGES = 8;
export const ROUNDS_PER_STAGE = 3;
export const GAUNTLET_ROUNDS = GAUNTLET_STAGES * ROUNDS_PER_STAGE;
export const ROUND_SEC = 20;

/** Drills that fit a 20-second round (Arena and Range need longer and a gun). */
const POOL: Mode[] = ["flicks", "tracking", "headshots", "switching", "precision", "airtrack", "peeks"];

export type Twist = "blind" | "hard" | "sprint";
export const TWISTS: Record<Twist, { name: string; text: string }> = {
  blind: { name: "No crosshair", text: "Your crosshair is hidden this round." },
  hard: { name: "Hard bots", text: "Bots move like hard difficulty: faster, less predictable." },
  sprint: { name: "Sprint", text: "Only 12 seconds. The target is scaled down to match." },
};
const BOSS_ORDER: Twist[] = ["hard", "blind", "sprint", "hard", "blind", "sprint", "blind", "hard"];

export interface RoundSpec {
  /** 0-based index in the run (0 … 23). */
  index: number;
  /** 1-based. */
  stage: number;
  /** 1-based, 3 = boss. */
  round: number;
  mode: Mode;
  difficulty: Difficulty;
  durationSec: number;
  target: number;
  twist?: Twist;
}

export interface RoundResult {
  spec: RoundSpec;
  score: number;
  passed: boolean;
}

export interface GauntletSummary {
  seed: string;
  /** Rounds cleared (0 … 24). */
  cleared: number;
  /** Stage the run ended in (1 … 8), or 8 when cleared. */
  stage: number;
  total: number;
  won: boolean;
  rounds: RoundResult[];
}

function rng(seed: string) {
  let a = hashSeed(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The run's mode order: shuffled per seed, never the same drill twice in a row. */
export function gauntletModes(seed: string): Mode[] {
  const r = rng(`gauntlet:${seed}`);
  const out: Mode[] = [];
  while (out.length < GAUNTLET_ROUNDS) {
    const options = POOL.filter((m) => m !== out[out.length - 1]);
    out.push(options[Math.floor(r() * options.length)]);
  }
  return out;
}

/** Target = the drill's median score for the round length, scaled up stage by stage. */
export function roundSpec(seed: string, index: number): RoundSpec {
  const stage = Math.floor(index / ROUNDS_PER_STAGE) + 1;
  const round = (index % ROUNDS_PER_STAGE) + 1;
  const mode = gauntletModes(seed)[index];
  const twist = round === ROUNDS_PER_STAGE ? BOSS_ORDER[(stage - 1) % BOSS_ORDER.length] : undefined;
  const difficulty: Difficulty = twist === "hard" ? "hard" : "medium";
  const durationSec = twist === "sprint" ? 12 : ROUND_SEC;
  const median = defaultDeciles(mode, difficulty, durationSec)[5];
  const stageK = 0.4 + 0.12 * (stage - 1);
  const roundK = [1, 1.12, twist === "blind" ? 0.85 : 1.05][round - 1];
  const target = Math.max(100, Math.round((median * stageK * roundK) / 50) * 50);
  return { index, stage, round, mode, difficulty, durationSec, target, twist };
}

export function summarize(seed: string, rounds: RoundResult[]): GauntletSummary {
  const cleared = rounds.filter((r) => r.passed).length;
  const won = cleared >= GAUNTLET_ROUNDS;
  const last = rounds[rounds.length - 1];
  return {
    seed,
    cleared,
    stage: won ? GAUNTLET_STAGES : last ? last.spec.stage : 1,
    total: rounds.reduce((a, r) => a + r.score, 0),
    won,
    rounds,
  };
}

/** Result of the round just played. */
export function judge(spec: RoundSpec, r: TrainerResult): RoundResult {
  return { spec, score: r.score, passed: r.score >= spec.target };
}
