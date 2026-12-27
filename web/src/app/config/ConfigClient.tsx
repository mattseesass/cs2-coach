"use client";

import { useMemo, useState } from "react";
import { CONFIG_LINES } from "@/lib/roast";
import {
  AUDIO_DEFAULT,
  PRO_VIEWMODELS,
  PRO_XHAIRS,
  VIEWMODEL_DEFAULT,
  audioCommands,
  autoexec,
  crosshairCommands,
  oneLine,
  sameVm,
  sensCommands,
  viewmodelCommands,
  type AudioOpts,
  type ProXhair,
  type Viewmodel,
} from "@/lib/cs2config";

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="linkbtn"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

function Num({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span>
        {label} <b>{value}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** Pixel preview of a pro crosshair, drawn at its size on a 1080p screen × zoom. Close, not exact. */
function XhairPreview({ p, zoom = 2, size = 96 }: { p: ProXhair; zoom?: number; size?: number }) {
  const x = p.x;
  const k = zoom * (1080 / (x.screenHeight || 1080));
  const th = Math.max(1, Math.round(x.thickness * k));
  const len = x.style === 6 ? 0 : Math.round(x.length * k);
  const gap = Math.round(x.gap * k);
  const [r, g, b, a] = x.rgba;
  const fill = `rgba(${r},${g},${b},${(a ?? 255) / 255})`;
  const o = x.outline > 0 ? Math.max(1, Math.round(k / 2)) : 0;
  const c = size / 2;
  const off = th / 2 + gap;
  const rects: [number, number, number, number][] = [];
  if (len > 0) {
    if (!x.t) rects.push([c - th / 2, c - off - len, th, len]);
    rects.push([c - th / 2, c + off, th, len], [c - off - len, c - th / 2, len, th], [c + off, c - th / 2, len, th]);
  }
  if (x.dot || x.style === 6) rects.push([c - th / 2, c - th / 2, th, th]);
  return (
    <svg className="xprev" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label={`${p.player} crosshair preview`} shapeRendering="crispEdges">
      {o ? rects.map(([rx, ry, w, h], i) => <rect key={`o${i}`} x={rx - o} y={ry - o} width={w + 2 * o} height={h + 2 * o} fill="#000" />) : null}
      {rects.map(([rx, ry, w, h], i) => <rect key={i} x={rx} y={ry} width={w} height={h} fill={fill} />)}
    </svg>
  );
}

export function ConfigClient({ initialSens, dpi, fromTest }: { initialSens: number; dpi?: number; fromTest: boolean }) {
  const [sens, setSens] = useState(initialSens);
  const [xhair, setXhair] = useState<ProXhair | null>(null);
  const [vm, setVm] = useState<Viewmodel>(VIEWMODEL_DEFAULT);
  const [audio, setAudio] = useState<AudioOpts>(AUDIO_DEFAULT);

  const all = useMemo(
    () => [...sensCommands(sens), ...crosshairCommands(xhair), ...viewmodelCommands(vm), ...audioCommands(audio)],
    [sens, xhair, vm, audio],
  );
  const file = useMemo(() => autoexec({ sens, xhair, vm, audio, dpi }), [sens, xhair, vm, audio, dpi]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([file], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "autoexec.cfg";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="setup">
      <p className="kicker">Your config</p>
      <h1 className="big">Here are your settings. Please stop changing them.</h1>
      <p className="lead">{CONFIG_LINES.intro}</p>

      <div className="card">
        <b className="h">Sensitivity</b>
        <p className="note">{fromTest ? "From your setup test." : "Not tested yet. Run the setup test to find yours."}</p>
        <Num label="sensitivity" value={sens} min={0.1} max={6} step={0.01} onChange={setSens} />
        {dpi ? <p className="note">eDPI {Math.round(sens * dpi)} at {dpi} DPI</p> : null}
      </div>

      <div className="card">
        <b className="h">Crosshair</b>
        <p className="note">{CONFIG_LINES.crosshair}</p>
        <div className="xpick" role="radiogroup" aria-label="Pro crosshairs">
          {PRO_XHAIRS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={xhair?.id === p.id}
              className={`xcard${xhair?.id === p.id ? " on" : ""}`}
              onClick={() => setXhair(p)}
            >
              <XhairPreview p={p} />
              <b>{p.player}</b>
              <span>{p.team}</span>
            </button>
          ))}
        </div>
        {xhair ? (
          <div className="xchosen">
            <XhairPreview p={xhair} zoom={4} size={160} />
            <div>
              <b className="h">{xhair.player}</b>
              <p className="note small">
                {xhair.describe}. {xhair.kind === "posted" ? `Share code posted by ${xhair.sourceLabel.replace(/ on X$/, "")}, ${xhair.date}.` : `Built from their listed settings, checked ${xhair.date}.`}
              </p>
              <p className="note">Exact copy: CS2 → Settings → Game → Crosshair → Share or import → Import, paste:</p>
              <pre className="code">{xhair.code}</pre>
              <Copy text={xhair.code} label="Copy share code" />
            </div>
          </div>
        ) : (
          <p className="note">Pick one. Your console line below gets it too.</p>
        )}
        <p className="note small">Preview at 2× size on a 1080p screen. The share code is exact; the console lines draw it at your screen height.</p>
      </div>

      <div className="card">
        <b className="h">Viewmodel</b>
        <p className="note">{CONFIG_LINES.viewmodel}</p>
        <div className="vmlist" role="radiogroup" aria-label="Viewmodel">
          <button type="button" role="radio" aria-checked={sameVm(vm, VIEWMODEL_DEFAULT)} className={`vmrow${sameVm(vm, VIEWMODEL_DEFAULT) ? " on" : ""}`} onClick={() => setVm(VIEWMODEL_DEFAULT)}>
            <b>CS2 default</b>
            <code>fov 60 · x 1 · y 1 · z -1</code>
            <span>What you have if you never touched it.</span>
          </button>
          {PRO_VIEWMODELS.filter((g) => !sameVm(g.v, VIEWMODEL_DEFAULT)).map((g) => (
            <button key={`${g.v.fov}${g.v.x}${g.v.y}${g.v.z}`} type="button" role="radio" aria-checked={sameVm(vm, g.v)} className={`vmrow${sameVm(vm, g.v) ? " on" : ""}`} onClick={() => setVm(g.v)}>
              <b>{g.players.length} {g.players.length === 1 ? "pro" : "pros"}</b>
              <code>fov {g.v.fov} · x {g.v.x} · y {g.v.y} · z {g.v.z}</code>
              <span>{g.players.join(", ")}</span>
            </button>
          ))}
        </div>
        {PRO_VIEWMODELS.some((g) => sameVm(g.v, VIEWMODEL_DEFAULT)) ? (
          <p className="note small">Pros on the CS2 default: {PRO_VIEWMODELS.find((g) => sameVm(g.v, VIEWMODEL_DEFAULT))?.players.join(", ")}.</p>
        ) : null}
      </div>

      <div className="card">
        <b className="h">Audio</b>
        <p className="note">{CONFIG_LINES.audio}</p>
        <div className="toggles col">
          <label><input type="checkbox" checked={audio.muteMenuMusic} onChange={(e) => setAudio({ ...audio, muteMenuMusic: e.target.checked })} /> Menu music off</label>
          <label><input type="checkbox" checked={audio.muteRoundSounds} onChange={(e) => setAudio({ ...audio, muteRoundSounds: e.target.checked })} /> Round start / end / death-cam music off</label>
          <label><input type="checkbox" checked={audio.muteMvp} onChange={(e) => setAudio({ ...audio, muteMvp: e.target.checked })} /> MVP music off (you won&apos;t miss it)</label>
          <label><input type="checkbox" checked={audio.quietTenSec} onChange={(e) => setAudio({ ...audio, quietTenSec: e.target.checked })} /> Bomb 10-second warning quieter</label>
        </div>
        <p className="note small">In the CS2 menu, also pick an EQ profile you like and use headphones. Footsteps matter more than music.</p>
      </div>

      <div className="card">
        <b className="h">Video (set these in the CS2 menu)</b>
        <p className="note">{CONFIG_LINES.video}</p>
        <ul className="plain">
          <li><b>Resolution:</b> native 16:9 (e.g. 1920×1080) is sharpest and shows the most. 4:3 stretched (1280×960) makes players look wider but shows less at the sides. Both are fine. Pick the one you see enemies best on.</li>
          <li><b>Boost Player Contrast:</b> Enabled. Players stand out more from the walls.</li>
          <li><b>Wait for Vertical Sync:</b> Disabled. NVIDIA Reflex: Enabled if you have it.</li>
          <li><b>Shadows:</b> not off. Shadows can show a player before you see the player.</li>
        </ul>
      </div>

      <div className="card out">
        <b className="h">1. Paste into the console</b>
        <p className="note">Open the console with ~ (turn on the developer console in Settings → Game first). Paste. Press Enter.</p>
        <pre className="code">{oneLine(all)}</pre>
        <Copy text={oneLine(all)} label="Copy console line" />

        <b className="h">2. Or keep it forever: autoexec.cfg</b>
        <p className="note">{CONFIG_LINES.autoexec}</p>
        <ol className="plain">
          <li>Download the file.</li>
          <li>Put it in <code>Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\cfg\</code></li>
          <li>In Steam: CS2 → Properties → Launch options, add <code>+exec autoexec</code></li>
        </ol>
        <div className="row">
          <button className="steam-btn" type="button" onClick={download}>
            Download autoexec.cfg
          </button>
          <Copy text={file} label="Copy file text" />
        </div>
        <p className="note small">If CS2 says &quot;unknown command&quot; on one line, Valve renamed it. The other lines still work.</p>
      </div>
    </section>
  );
}
