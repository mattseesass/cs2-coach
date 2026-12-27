/**
 * In-run feedback: hit streaks with a soft rising note per hit and a small streak counter well below the
 * crosshair (five pips fill per hit; each full set warms the colour). No pop-up text: eyes stay on the targets.
 * Purely cosmetic — nothing here changes the score. Driven by the scenario sound events the engine already
 * emits ("hit", "head", "shot", "body", "track"…), so every mode gets it without per-mode code.
 */
import type { Mode } from "./types";

/**
 * count: consecutive scoring clicks, a miss resets (Flicks, Headshots, Precision, Peeks).
 * chain: kills in quick succession, resets after `timeout` s without a kill (gun modes, Switching).
 * lock:  seconds continuously on target (Tracking, Air Track) — one step per half second.
 */
type Kind = { type: "count" } | { type: "chain"; timeout: number } | { type: "lock" };

const KINDS: Record<Mode, Kind> = {
  flicks: { type: "count" },
  headshots: { type: "count" },
  precision: { type: "count" },
  peeks: { type: "count" },
  switching: { type: "chain", timeout: 2.5 },
  arena: { type: "chain", timeout: 3 },
  strafe: { type: "chain", timeout: 3 },
  spray: { type: "chain", timeout: 0.5 },
  counter: { type: "chain", timeout: 3 },
  range: { type: "chain", timeout: 3 },
  tracking: { type: "lock" },
  airtrack: { type: "lock" },
};

export type ToneFn = (freq: number, peak: number, len: number, type?: OscillatorType, delay?: number, attack?: number) => void;

export interface JuiceOptions {
  /** Streak counter. */
  fx: boolean;
  /** Notes per streak step. */
  sounds: boolean;
}

// Major pentatonic from C4: low, warm and always musical.
const PENT = [0, 2, 4, 7, 9];
const noteFreq = (step: number) => {
  const i = Math.min(step, 14);
  return 261.63 * Math.pow(2, (PENT[i % 5] + 12 * Math.floor(i / 5)) / 12);
};
/** Heat colours per completed set of five (white → green → yellow → red → purple). */
const SET_COLORS = ["#ffffff", "#2fff00", "#ffc23d", "#ff4d4d", "#c86bff"];

export class Juice {
  /** Current streak: hits (count), kills (chain) or half-seconds (lock). */
  streak = 0;
  /** Best streak this run (seconds for lock modes). */
  best = 0;
  kind: Kind = { type: "count" };

  private root: HTMLDivElement;
  private box: HTMLDivElement;
  private num: HTMLElement;
  private pips: HTMLElement[] = [];
  private lastKill = -1e9;
  private lastTrack = -1e9;
  private lockStart = 0;

  constructor(host: HTMLElement, private tone: ToneFn, private opts: () => JuiceOptions) {
    this.root = document.createElement("div");
    this.root.className = "cat-juice";
    this.root.setAttribute("aria-hidden", "true");
    this.box = document.createElement("div");
    this.box.className = "cat-streak";
    this.num = document.createElement("b");
    const row = document.createElement("span");
    row.className = "pips";
    for (let i = 0; i < 5; i++) {
      const p = document.createElement("i");
      row.appendChild(p);
      this.pips.push(p);
    }
    this.box.append(this.num, row);
    this.root.append(this.box);
    host.appendChild(this.root);
  }

  reset(mode: Mode) {
    this.kind = KINDS[mode];
    this.streak = this.best = 0;
    this.lastKill = this.lastTrack = -1e9;
    this.render();
  }

  /** Scenario sound event at sim time `t` (seconds). */
  event(k: string, t: number) {
    const kind = this.kind;
    if (k === "hit" || k === "head") {
      if (kind.type === "count") this.step();
      else if (kind.type === "chain") {
        if (t - this.lastKill > kind.timeout) this.streak = 0;
        this.lastKill = t;
        this.step();
      }
    } else if (k === "shot") {
      if (kind.type === "count") this.break();
    } else if (k === "body") {
      // Headshots-mode body hit, HS-only body hit, or an Arena bot reaching you.
      if (kind.type !== "lock") this.break();
    } else if ((k === "track" || k === "trackHead") && kind.type === "lock") {
      if (t - this.lastTrack > 0.1) {
        this.lockStart = t;
        this.streak = 0;
      }
      this.lastTrack = t;
      const steps = Math.floor((t - this.lockStart) * 2);
      if (steps > this.streak) {
        this.streak = steps - 1;
        this.step();
      }
      this.best = Math.max(this.best, Math.floor((t - this.lockStart) * 10) / 10);
    }
  }

  /** Per sim tick: chain timeouts and broken locks. */
  tick(t: number) {
    const kind = this.kind;
    if (kind.type === "chain" && this.streak > 0 && t - this.lastKill > kind.timeout) this.break(true);
    else if (kind.type === "lock" && this.streak > 0 && t - this.lastTrack > 0.1) this.break();
  }

  private step() {
    this.streak++;
    if (this.kind.type !== "lock") this.best = Math.max(this.best, this.streak);
    const n = this.streak;
    if (this.opts().sounds && n >= 2) {
      // Soft, slow-attack sine with a long tail; a quiet fifth joins from 5, an octave shimmer from 10.
      const f = noteFreq(n - 2);
      this.tone(f, 0.11, 0.32, "sine", 0.02, 0.012);
      if (n >= 5) this.tone(f * 1.5, 0.035, 0.28, "sine", 0.03, 0.02);
      if (n >= 10) this.tone(f * 2, 0.025, 0.36, "sine", 0.05, 0.03);
      // Every 5th: a gentle chord swell — the audible milestone.
      if (n % 5 === 0) [1, 1.25, 1.5, 2].forEach((m, i) => this.tone(f * m, 0.04, 0.6, "sine", 0.06 + i * 0.03, 0.05));
    }
    this.render(true, n % 5 === 0);
  }

  private break(quiet = false) {
    if (this.streak >= 5 && !quiet && this.opts().sounds) {
      this.tone(196, 0.05, 0.22, "sine", 0, 0.01);
      this.tone(147, 0.05, 0.3, "sine", 0.07, 0.01);
    }
    if (this.streak > 0) {
      this.streak = 0;
      this.render();
    }
  }

  private render(bump = false, set = false) {
    const k = this.kind.type;
    const n = this.streak;
    const show = this.opts().fx && n >= (k === "chain" ? 2 : 3);
    this.box.classList.toggle("on", show);
    if (!show) return;
    this.num.textContent = k === "lock" ? `${(n / 2).toFixed(1)}s` : `${n}`;
    const sets = Math.floor(n / 5);
    const color = SET_COLORS[Math.min(SET_COLORS.length - 1, sets)];
    this.box.style.setProperty("--sc", color);
    const filled = n % 5 === 0 ? 5 : n % 5;
    this.pips.forEach((p, i) => p.classList.toggle("f", i < filled));
    if (bump) {
      this.box.classList.remove("bump", "set");
      void this.box.offsetWidth; // restart the animation
      this.box.classList.add(set ? "set" : "bump");
    }
  }

  /** Hide everything (pause, menus). */
  hide(hidden: boolean) {
    this.root.style.visibility = hidden ? "hidden" : "";
  }

  dispose() {
    this.root.remove();
  }
}
