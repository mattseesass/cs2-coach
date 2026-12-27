import type { ChallengeKills, RangeConfig } from "./types";

export const MAX_BOTS = 30;
const BOT_PRESETS = [5, 10, 15, 20, 30];
const CHALLENGES: ChallengeKills[] = [0, 50, 100, 150, 200, 250];

type ToggleKey = "platforms" | "peekWalls" | "botMove" | "botCrouch" | "headshotOnly" | "killFeed" | "impacts";

const TOGGLES: { key: ToggleKey; label: string; hint: string; hotkey: string }[] = [
  { key: "platforms", label: "Platforms", hint: "Bots on raised ledges", hotkey: "1" },
  { key: "peekWalls", label: "Peek walls", hint: "Cover in front of the range", hotkey: "2" },
  { key: "botMove", label: "Bot movement", hint: "Bots ADAD strafe", hotkey: "3" },
  { key: "botCrouch", label: "Bot crouch", hint: "Bots crouch at random", hotkey: "4" },
  { key: "headshotOnly", label: "Headshot only", hint: "Body shots don't kill", hotkey: "H" },
  { key: "killFeed", label: "Kill feed", hint: "Top-right kill log", hotkey: "K" },
  { key: "impacts", label: "Bullet impacts", hint: "Marks where misses land", hotkey: "I" },
];

const HOTKEY_CODES: Record<string, ToggleKey> = {
  Digit1: "platforms",
  Digit2: "peekWalls",
  Digit3: "botMove",
  Digit4: "botCrouch",
  KeyH: "headshotOnly",
  KeyK: "killFeed",
  KeyI: "impacts",
};

/** Maps an in-game key press to a Range change. Returns null if the key isn't a Range hotkey. */
export function rangeHotkey(code: string, cfg: RangeConfig): { next?: RangeConfig; respawn?: boolean; label: string } | null {
  const t = HOTKEY_CODES[code];
  if (t) {
    const next = { ...cfg, [t]: !cfg[t] };
    const meta = TOGGLES.find((x) => x.key === t)!;
    return { next, label: `${meta.label} ${next[t] ? "on" : "off"}` };
  }
  if (code === "BracketRight" || code === "Equal" || code === "NumpadAdd") {
    const bots = Math.min(MAX_BOTS, cfg.bots + 1);
    return { next: { ...cfg, bots }, label: `Bots: ${bots}` };
  }
  if (code === "BracketLeft" || code === "Minus" || code === "NumpadSubtract") {
    const bots = Math.max(0, cfg.bots - 1);
    return { next: { ...cfg, bots }, label: `Bots: ${bots}` };
  }
  if (code === "KeyT") {
    const team = cfg.team === "ct" ? "t" : "ct";
    return { next: { ...cfg, team }, label: `Bot team: ${team.toUpperCase()}` };
  }
  if (code === "KeyR") return { respawn: true, label: "Bots respawned" };
  return null;
}

export function RangePanel({
  cfg,
  onChange,
  challengeLocked,
}: {
  cfg: RangeConfig;
  onChange: (next: RangeConfig) => void;
  /** Mid-run: the challenge only applies after a restart. */
  challengeLocked?: boolean;
}) {
  const set = (patch: Partial<RangeConfig>) => onChange({ ...cfg, ...patch });
  return (
    <div className="cat-range-panel">
      <div className="cat-rp-sec">
        <div className="cat-rp-head">
          <span className="cat-eyebrow">Bots</span>
          <span className="cat-kbd">[ ]</span>
        </div>
        <div className="cat-rp-bots">
          <button type="button" className="cat-iconbox sm" aria-label="Fewer bots" onClick={() => set({ bots: Math.max(0, cfg.bots - 1) })}>
            −
          </button>
          <b className="cat-rp-count">{cfg.bots}</b>
          <button type="button" className="cat-iconbox sm" aria-label="More bots" onClick={() => set({ bots: Math.min(MAX_BOTS, cfg.bots + 1) })}>
            +
          </button>
          <div className="cat-tabs">
            {BOT_PRESETS.map((n) => (
              <button key={n} type="button" className="cat-tab" aria-pressed={cfg.bots === n} onClick={() => set({ bots: n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cat-rp-grid">
        {TOGGLES.map((t) => (
          <button key={t.key} type="button" className="cat-rp-toggle" aria-pressed={cfg[t.key]} onClick={() => set({ [t.key]: !cfg[t.key] })}>
            <span>
              <b>{t.label}</b>
              <small>{t.hint}</small>
            </span>
            <span className="cat-kbd">{t.hotkey}</span>
            <i className="cat-toggle" aria-hidden />
          </button>
        ))}
        <div className="cat-rp-toggle static">
          <span>
            <b>Bot team</b>
            <small>Colour scheme</small>
          </span>
          <span className="cat-kbd">T</span>
          <div className="cat-tabs">
            {(["ct", "t"] as const).map((tm) => (
              <button key={tm} type="button" className="cat-tab" aria-pressed={cfg.team === tm} onClick={() => set({ team: tm })}>
                {tm.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cat-rp-sec">
        <div className="cat-rp-head">
          <span className="cat-eyebrow">Challenge · kill N bots as fast as you can</span>
          {challengeLocked && <span className="cat-eyebrow" style={{ color: "var(--c-gold)" }}>Applies on restart</span>}
        </div>
        <div className="cat-tabs" style={{ display: "flex" }}>
          {CHALLENGES.map((n) => (
            <button key={n} type="button" className="cat-tab" style={{ flex: 1, justifyContent: "center" }} aria-pressed={cfg.challenge === n} onClick={() => set({ challenge: n })}>
              {n === 0 ? "Free play" : n}
            </button>
          ))}
        </div>
      </div>

      <div className="cat-rp-keys">
        {[
          ["WASD", "Move"],
          ["Space", "Jump"],
          ["C", "Crouch"],
          ["Shift", "Walk"],
          ["R", "Respawn bots"],
          ["Esc", "This menu"],
        ].map(([k, v]) => (
          <span key={k}>
            <span className="cat-kbd">{k}</span> {v}
          </span>
        ))}
      </div>
    </div>
  );
}
