import { useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { DEFAULT_SETTINGS, type CrosshairPreset, type CrosshairSettings, type DotShape } from "./types";

const BASE = DEFAULT_SETTINGS.crosshair;

export const BUILTIN_PRESETS: CrosshairPreset[] = [
  { name: "Classic", crosshair: { ...BASE } },
  { name: "Small static", crosshair: { ...BASE, color: "#00e5ff", size: 3, gap: 1, thickness: 1 } },
  { name: "Dot only", crosshair: { ...BASE, size: 0, dot: true, dotShape: "circle", dotSize: 4, color: "#ff3df2" } },
  { name: "T-style", crosshair: { ...BASE, color: "#ffe600", size: 6, gap: 2, tStyle: true } },
  { name: "Circle dot", crosshair: { ...BASE, size: 0, dot: true, dotShape: "circle", dotSize: 3, circle: true, circleRadius: 9, color: "#ffffff" } },
  { name: "Big plus", crosshair: { ...BASE, color: "#ffffff", size: 9, gap: 4, thickness: 2, outline: false } },
  { name: "Ring", crosshair: { ...BASE, size: 3, gap: 6, dot: true, dotShape: "ring", dotSize: 4, color: "#2fff00" } },
];

const SWATCHES = ["#2fff00", "#00e5ff", "#ffe600", "#ff3df2", "#ff5c5c", "#ff810a", "#ffffff"];
const DOT_SHAPES: { id: DotShape; label: string }[] = [
  { id: "square", label: "Square" },
  { id: "circle", label: "Circle" },
  { id: "diamond", label: "Diamond" },
  { id: "ring", label: "Ring" },
];

const same = (a: CrosshairSettings, b: CrosshairSettings) => JSON.stringify(a) === JSON.stringify(b);

function Slider({
  id, label, min, max, step = 1, value, onChange, suffix,
}: { id: string; label: string; min: number; max: number; step?: number; value: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <div className="cat-xrow">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>
        {value}
        {suffix}
      </output>
    </div>
  );
}

function Toggle({ label, on, onChange, children }: { label: string; on: boolean; onChange: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className={`cat-xgroup${on ? " on" : ""}`}>
      <div className="cat-xgroup-head">
        <span className="lbl">{label}</span>
        <button type="button" className="cat-toggle" aria-label={label} aria-pressed={on} onClick={() => onChange(!on)} />
      </div>
      {on && children}
    </div>
  );
}

export function CrosshairEditor({
  x,
  onChange,
  presets,
  onPresetsChange,
  Preview,
}: {
  x: CrosshairSettings;
  onChange: (patch: Partial<CrosshairSettings>) => void;
  presets: CrosshairPreset[];
  onPresetsChange: (p: CrosshairPreset[]) => void;
  Preview: (p: { x: CrosshairSettings; style?: CSSProperties }) => ReactElement;
}) {
  const [bg, setBg] = useState<"dark" | "light" | "scene">("scene");
  const [name, setName] = useState("");
  const all = [...BUILTIN_PRESETS.map((p) => ({ ...p, builtin: true })), ...presets.map((p) => ({ ...p, builtin: false }))];

  const save = () => {
    const n = name.trim() || `Preset ${presets.length + 1}`;
    const next = [...presets.filter((p) => p.name !== n), { name: n, crosshair: { ...x } }].slice(-12);
    onPresetsChange(next);
    setName("");
  };

  return (
    <div className="cat-xedit">
      <div className="cat-xcol">
      <section className="cat-sec">
      <header className="cat-sechead">
        <b>Preview</b>
      </header>
      <div className={`cat-xprev big ${bg}`}>
        <Preview x={x} />
        <div className="cat-xprev-bg cat-tabs" role="group" aria-label="Preview background">
          {(["scene", "dark", "light"] as const).map((b) => (
            <button key={b} type="button" className="cat-tab" aria-pressed={bg === b} onClick={() => setBg(b)}>
              {b}
            </button>
          ))}
        </div>
      </div>

      </section>
      <section className="cat-sec">
      <header className="cat-sechead">
        <b>Presets</b>
        <span>Click to apply · save your own</span>
      </header>
      <div className="cat-presets">
        {all.map((p) => (
          <span key={(p.builtin ? "b:" : "u:") + p.name} className={`cat-preset${same(p.crosshair, x) ? " on" : ""}`}>
            <button type="button" onClick={() => onChange({ ...BASE, ...p.crosshair })} title={`Apply ${p.name}`}>
              <span className="cat-preset-mini">
                <Preview x={{ ...BASE, ...p.crosshair, size: Math.min(p.crosshair.size, 6), circleRadius: Math.min(p.crosshair.circleRadius, 8) }} />
              </span>
              {p.name}
            </button>
            {!p.builtin && (
              <button type="button" className="del" aria-label={`Delete ${p.name}`} onClick={() => onPresetsChange(presets.filter((q) => q.name !== p.name))}>
                ×
              </button>
            )}
          </span>
        ))}
      </div>
      <div className="cat-convrow" style={{ marginTop: 6 }}>
        <input
          className="cat-input"
          style={{ flex: 1, width: "auto", textAlign: "left" }}
          placeholder="Name this crosshair…"
          maxLength={24}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
        <button type="button" className="cat-btn sm" onClick={save}>
          Save preset
        </button>
      </div>

      </section>
      </div>
      <div className="cat-xcol">
      <section className="cat-sec">
      <header className="cat-sechead">
        <b>Colour</b>
      </header>
      <div className="cat-convrow">
        <div className="cat-swatches" role="group" aria-label="Crosshair color">
          {SWATCHES.map((c) => (
            <button key={c} type="button" aria-label={c} aria-pressed={x.color.toLowerCase() === c} style={{ background: c }} onClick={() => onChange({ color: c })} />
          ))}
        </div>
        <label className="cat-colorpick" title="Custom colour">
          <input type="color" value={x.color} onChange={(e) => onChange({ color: e.target.value })} aria-label="Custom crosshair colour" />
          <span>{x.color.toUpperCase()}</span>
        </label>
      </div>
      <Slider id="cat-x-alpha" label="Opacity" min={0.2} max={1} step={0.05} value={x.alpha} onChange={(v) => onChange({ alpha: v })} />

      </section>
      <section className="cat-sec">
      <header className="cat-sechead">
        <b>Lines</b>
      </header>
      <Slider id="cat-x-size" label="Length" min={0} max={14} value={x.size} onChange={(v) => onChange({ size: v })} />
      <Slider id="cat-x-gap" label="Gap" min={-3} max={12} value={x.gap} onChange={(v) => onChange({ gap: v })} />
      <Slider id="cat-x-th" label="Thickness" min={1} max={6} value={x.thickness} onChange={(v) => onChange({ thickness: v })} />
      <div className="cat-xgroup-head" style={{ padding: "6px 0" }}>
        <span className="lbl">T-style (no top line)</span>
        <button type="button" className="cat-toggle" aria-label="T-style" aria-pressed={x.tStyle} onClick={() => onChange({ tStyle: !x.tStyle })} />
      </div>

      </section>
      <section className="cat-sec">
      <header className="cat-sechead">
        <b>Extras</b>
      </header>
      <Toggle label="Center dot" on={x.dot} onChange={(v) => onChange({ dot: v })}>
        <div className="cat-tabs" role="group" aria-label="Dot shape" style={{ display: "flex", margin: "6px 0" }}>
          {DOT_SHAPES.map((s) => (
            <button key={s.id} type="button" className="cat-tab" style={{ flex: 1, justifyContent: "center" }} aria-pressed={x.dotShape === s.id} onClick={() => onChange({ dotShape: s.id })}>
              {s.label}
            </button>
          ))}
        </div>
        <Slider id="cat-x-dot" label="Dot size" min={1} max={10} value={x.dotSize} onChange={(v) => onChange({ dotSize: v })} />
      </Toggle>

      <Toggle label="Outline" on={x.outline} onChange={(v) => onChange({ outline: v })}>
        <Slider id="cat-x-ol" label="Thickness" min={1} max={3} value={x.outlineThickness} onChange={(v) => onChange({ outlineThickness: v })} />
        <div className="cat-convrow" style={{ marginTop: 4 }}>
          <span className="lbl" style={{ flex: 1 }}>Outline colour</span>
          <label className="cat-colorpick">
            <input type="color" value={x.outlineColor} onChange={(e) => onChange({ outlineColor: e.target.value })} aria-label="Outline colour" />
            <span>{x.outlineColor.toUpperCase()}</span>
          </label>
        </div>
      </Toggle>

      <Toggle label="Circle" on={x.circle} onChange={(v) => onChange({ circle: v })}>
        <Slider id="cat-x-cr" label="Radius" min={4} max={24} value={x.circleRadius} onChange={(v) => onChange({ circleRadius: v })} />
      </Toggle>

      </section>
      <button type="button" className="cat-ghost" style={{ width: "100%" }} onClick={() => onChange({ ...BASE })}>
        Reset to default
      </button>
      </div>
    </div>
  );
}
