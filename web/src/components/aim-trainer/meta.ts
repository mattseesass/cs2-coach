import type { Difficulty, Mode, TrainerResult } from "./types";

export interface ModeMeta {
  name: string;
  accent: string;
  blurb: string;
  rules: string;
  /** Label for the HUD's right-hand stat. */
  stat: string;
  /** HUD/timeline show accuracy (0..1) for tracking-style modes, a count otherwise. */
  kind: "accuracy" | "count";
  /** Free-play modes are never picked as the daily. */
  noDaily?: boolean;
}

export const MODE_META: Record<Mode, ModeMeta> = {
  tracking: {
    name: "Tracking",
    accent: "var(--c-green)",
    blurb: "Stay on a strafing bot",
    rules: "Keep your crosshair on the bot as it ADADs. Head time scores 4×. No clicking needed.",
    stat: "Accuracy",
    kind: "accuracy",
  },
  flicks: {
    name: "Flicks",
    accent: "var(--c-blue)",
    blurb: "Click 3 targets on a grid",
    rules: "Shoot the orange targets as fast as you can. Score = hits × 100 × accuracy, so don't spray.",
    stat: "Hits",
    kind: "count",
  },
  headshots: {
    name: "Headshots",
    accent: "var(--c-purple)",
    blurb: "One-tap bots as they appear",
    rules: "Bots pop up for a split second. Tap the head: 100 pts + speed bonus. Body shots barely count.",
    stat: "Headshots",
    kind: "count",
  },
  airtrack: {
    name: "Air Track",
    accent: "var(--c-gold)",
    blurb: "Follow a floating target",
    rules: "Smoothly track a target that curves through the air. Pure time on target, no clicking.",
    stat: "Accuracy",
    kind: "accuracy",
  },
  switching: {
    name: "Switching",
    accent: "var(--c-red)",
    blurb: "Burn down 3 moving targets",
    rules: "Hold your crosshair on a target to drain its HP, then snap to the next. 100 pts per kill.",
    stat: "Kills",
    kind: "count",
  },
  precision: {
    name: "Precision",
    accent: "#3ee0c8",
    blurb: "Tiny targets, small adjustments",
    rules: "One tiny target at a time, always close to the last. Score = hits × 100 × accuracy², so every miss stings.",
    stat: "Hits",
    kind: "count",
  },
  peeks: {
    name: "Peeks",
    accent: "var(--c-orange)",
    blurb: "Hold angles on low, mid & high ground",
    rules: "Enemies peek from cover across a small map for a moment. Flick and click: any hit kills, headshots +50, faster = more.",
    stat: "Kills",
    kind: "count",
  },
  range: {
    name: "Range",
    accent: "#9cff2e",
    blurb: "Free-roam bot range",
    rules: "Walk around a bot range and shoot. Toggle platforms, peek walls, moving or crouching bots, headshot-only, or race a kill challenge.",
    stat: "Kills",
    kind: "count",
    noDaily: true,
  },
  arena: {
    name: "Arena",
    accent: "#ff5c8a",
    blurb: "Hold the middle, bots rush in",
    rules: "You stand in a small zone. Bots spawn all around and push in with real strafes, stops and crouches. Shoot them before they reach you: each one that gets in costs a life. Kill 100, headshot +50.",
    stat: "Kills",
    kind: "count",
  },
  strafe: {
    name: "Strafe",
    accent: "#4fd1ff",
    blurb: "Walk the room, track ADAD strafers",
    rules: "Walk anywhere in the chamber. Up to 5 bots strafe around you like real players: ADAD, jiggles, stops, crouches. 2 headshots or 4 body shots kill. Head 50, body 25, kill +50.",
    stat: "Kills",
    kind: "count",
  },
  spray: {
    name: "Spray Control",
    accent: "#ff5c5c",
    blurb: "Real AK pattern on a wall",
    rules: "AK-47 with the real CS2 spray pattern, 30 rounds and the real reload. Gray dots: where your bullets go if you do not pull. Aim at the green dot, hold the trigger and pull against the kick to keep your bullets in the green ring. Your holes stay until your next spray. Bullets 6 and later score most.",
    stat: "Hits",
    kind: "count",
    noDaily: true,
  },
  counter: {
    name: "Counter-Strafe",
    accent: "#4fffb0",
    blurb: "Run, stop, shoot. Only stopped shots kill",
    rules: "Run left and right with A and D. A bot appears while you run. Tap the opposite key to stop, then shoot. The ring around your crosshair turns green when you are stopped. Shots while moving never kill. Kill 100, headshot +50, fast kill bonus.",
    stat: "Kills",
    kind: "count",
    noDaily: true,
  },
};

export const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

/** UTC date key, e.g. "2026-11-08". */
export function utcDayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function nextUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function formatCountdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return [h, m, ss].map((n) => String(n).padStart(2, "0")).join(":");
}

export function pct(v: number | undefined, digits = 1) {
  return `${((v ?? 0) * 100).toFixed(digits)}%`;
}

/** Splits the timeline into 6 blocks and scores each as a green / yellow / red square. */
export function emojiStrip(r: TrainerResult) {
  const t = r.timeline;
  if (!t.length) return "";
  const n = 6;
  const max = MODE_META[r.mode].kind === "accuracy" ? 1 : Math.max(1, ...t);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const seg = t.slice(Math.floor((i * t.length) / n), Math.floor(((i + 1) * t.length) / n));
    const avg = seg.length ? seg.reduce((a, b) => a + b, 0) / seg.length / max : 0;
    out.push(avg >= 0.6 ? "🟩" : avg >= 0.35 ? "🟨" : "🟥");
  }
  return out.join("");
}

export function shareText(r: TrainerResult, dailyNumber?: number) {
  const m = MODE_META[r.mode];
  const head = r.daily ? `CS2DLE Aim Daily${dailyNumber ? ` #${dailyNumber}` : ""}` : "CS2DLE Aim";
  const extra =
    r.mode === "tracking" || r.mode === "airtrack"
      ? `${pct(r.accuracy)} on target`
      : r.mode === "switching"
        ? `${r.hits} kills · ${pct(r.accuracy)} on target`
        : r.mode === "headshots"
          ? `${r.headshots}/${r.targets} HS · ${r.avgTimeToKillMs}ms`
          : r.mode === "arena"
            ? `${r.hits} kills · ${pct(r.hits ? (r.headshots ?? 0) / r.hits : 0, 0)} HS · ${r.livesLeft} lives left`
          : r.mode === "strafe"
            ? `${r.hits} kills · ${pct(r.accuracy, 0)} acc · ${r.avgTimeToKillMs}ms to kill`
          : r.mode === "spray"
            ? `${pct(r.accuracy, 0)} late-spray hits · ${r.sprays ?? 0} full sprays`
          : r.mode === "counter"
            ? `${r.hits} kills · ${pct(r.accuracy, 0)} shots stopped`
          : r.mode === "range"
            ? `${r.hits} kills in ${(r.durationMs / 1000).toFixed(1)}s · ${pct(r.hits ? (r.headshots ?? 0) / r.hits : 0, 0)} HS`
          : r.mode === "peeks"
            ? `${r.hits}/${r.targets} kills · ${r.headshots} HS · ${r.avgTimeToKillMs}ms`
          : `${r.hits} hits · ${pct(r.accuracy)} acc`;
  return `${head} 🎯 ${m.name} (${r.difficulty})\n${r.grade ? `Grade ${r.grade} · ` : ""}${r.score.toLocaleString()} pts · ${extra}\n${emojiStrip(r)}\ncs2dle.net`;
}

/** cyrb53-style 32-bit string hash (seeds the RNG and picks the daily mode). */
export function hashSeed(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/* ---------- Sensitivity conversion ---------- */

/** Degrees of yaw per mouse count at sensitivity 1, per game. */
export const GAME_YAW = {
  cs2: { name: "CS2 / CS:GO", yaw: 0.022 },
  valorant: { name: "Valorant", yaw: 0.07 },
  apex: { name: "Apex Legends", yaw: 0.022 },
  overwatch: { name: "Overwatch 2", yaw: 0.0066 },
  cod: { name: "Call of Duty", yaw: 0.0066 },
} as const;
export type GameId = keyof typeof GAME_YAW;

const CS2_YAW = 0.022;

/** Converts another game's sensitivity to the trainer's (= CS2) sensitivity. */
export function toTrainerSens(game: GameId, sens: number) {
  return Math.round(((sens * GAME_YAW[game].yaw) / CS2_YAW) * 1000) / 1000;
}

/** cm of mouse travel for a full 360° turn. */
export function cmPer360(sens: number, dpi: number) {
  if (!(sens > 0) || !(dpi > 0)) return 0;
  return (360 / (sens * CS2_YAW) / dpi) * 2.54;
}

/** Windows pointer speed notch -> movement multiplier (with Enhance Pointer Precision off). */
export const WINDOWS_POINTER_MULT = [0, 0.03125, 0.0625, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5];
