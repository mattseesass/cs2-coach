"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MapInfo } from "@/lib/mapgeo";

// 2D top-down replay of one round on the game's radar. Positions are 4 per second, drawn with interpolation.
// Auto-pause: playback stops on each `pauses` tick and shows that moment's note until the player continues.

type Frame = [number, (string | number)[][]];
type RoundData = {
  me: string;
  step: number;
  players: Record<string, { name: string | null }>;
  round: {
    number: number;
    frames: Frame[];
    deaths: { tick: number; victim: string | null; killer: string | null; weapon: string; headshot: boolean; pos: number[] }[];
    utility: { kind: string; tick: number; by: string | null; pos: number[] }[];
  };
  info: { start_tick: number; side: string | null; won: boolean | null } | undefined;
};
export type Pause = { tick: number; title: string; body: React.ReactNode };

const TICKRATE = 64;
const COLORS = { t: "#ff9a3c", ct: "#5ab0ff", me: "#2fff00", dead: "rgba(255,255,255,0.55)" };
const UTIL_LIFE: Record<string, number> = { smoke: 20, molotov: 7, flash: 0.6, he: 0.6 };

function toFrac(m: MapInfo, x: number, y: number) {
  return [((x - m.pos_x) / m.scale * m.k - m.crop.x) / m.crop.w, ((m.pos_y - y) / m.scale * m.k - m.crop.y) / m.crop.h];
}
const levelOf = (m: MapInfo, z: number) => (m.split != null && m.levels.includes("lower") && z < m.split ? "lower" : "upper");

export function Replay({
  matchId,
  map,
  rounds,
  round,
  onRound,
  pauses,
  startTick,
}: {
  matchId: string;
  map: MapInfo;
  rounds: number[];
  round: number;
  onRound: (n: number) => void;
  pauses: Pause[];
  /** Seek here when the round loads (e.g. a few seconds before the key moment). */
  startTick?: number;
}) {
  const [data, setData] = useState<RoundData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [level, setLevel] = useState<"upper" | "lower">("upper");
  const [paused, setPaused] = useState<Pause | null>(null);
  const passed = useRef(new Set<number>());
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const images = useRef<Record<string, HTMLImageElement>>({});
  const [imgReady, setImgReady] = useState(0);

  // radar images
  useEffect(() => {
    for (const lv of map.levels) {
      const img = new Image();
      img.onload = () => setImgReady((n) => n + 1);
      img.src = `/radar/${map.slug}${lv === "lower" ? "-lower" : ""}.webp`;
      images.current[lv] = img;
    }
  }, [map]);

  // load the round
  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setPlaying(false);
    setPaused(null);
    passed.current = new Set();
    fetch(`/api/matches/${matchId}/replay?round=${round}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: RoundData) => {
        if (!live) return;
        setData(d);
        const first = d.round.frames[0]?.[0] ?? 0;
        const t = Math.max(first, startTick ?? first);
        setTick(t);
        for (const p of pauses) if (p.tick < t) passed.current.add(p.tick);
        setPlaying(true);
      })
      .catch(() => live && setError("This round can't be loaded."));
    return () => {
      live = false;
    };
    // pauses are read once per load on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, round, startTick]);

  const first = data?.round.frames[0]?.[0] ?? 0;
  const last = data?.round.frames[data.round.frames.length - 1]?.[0] ?? 0;

  // playback clock. The tick lives in a ref so the pause check runs once per frame (state updaters may run twice).
  const tickRef = useRef(0);
  tickRef.current = tick;
  useEffect(() => {
    if (!playing || !data) return;
    let raf = 0;
    let prev = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      const t = tickRef.current;
      const next = t + dt * TICKRATE * speed;
      const hit = pauses.find((p) => p.tick >= t && p.tick <= next && !passed.current.has(p.tick));
      if (hit) {
        passed.current.add(hit.tick);
        tickRef.current = hit.tick;
        setTick(hit.tick);
        setPlaying(false);
        setPaused(hit);
        return;
      }
      if (next >= last) {
        tickRef.current = last;
        setTick(last);
        setPlaying(false);
        return;
      }
      tickRef.current = next;
      setTick(next);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, data, speed, pauses, last]);

  // follow my floor on two-level maps
  const meNow = useMemo(() => {
    if (!data) return null;
    const f = data.round.frames.findLast((fr) => fr[0] <= tick);
    return f?.[1].find((p) => p[0] === data.me) ?? null;
  }, [data, tick]);
  useEffect(() => {
    if (meNow && map.levels.length > 1) setLevel(levelOf(map, Number(meNow[5] ?? 0)));
  }, [meNow, map]);

  // draw
  const draw = useCallback(() => {
    const c = canvas.current;
    const w = wrap.current;
    if (!c || !w || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const W = w.clientWidth;
    const H = Math.round(W / map.aspect);
    if (c.width !== W * dpr || c.height !== H * dpr) {
      c.width = W * dpr;
      c.height = H * dpr;
      c.style.height = `${H}px`;
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#0c0c0f";
    g.fillRect(0, 0, W, H);
    const img = images.current[level];
    if (img?.complete) g.drawImage(img, 0, 0, W, H);
    const P = (x: number, y: number) => {
      const [fx, fy] = toFrac(map, x, y);
      return [fx * W, fy * H];
    };
    const onLevel = (z: number) => map.levels.length === 1 || levelOf(map, z) === level;
    const r = Math.max(4, W / 110);

    // utility
    for (const u of data.round.utility) {
      const age = (tick - u.tick) / TICKRATE;
      if (age < 0 || age > (UTIL_LIFE[u.kind] ?? 1) || !onLevel(u.pos[2] ?? 0)) continue;
      const [x, y] = P(u.pos[0], u.pos[1]);
      g.beginPath();
      if (u.kind === "smoke") {
        g.fillStyle = "rgba(200,200,210,0.45)";
        g.arc(x, y, (144 / map.scale) * map.k * (W / map.crop.w), 0, Math.PI * 2);
      } else if (u.kind === "molotov") {
        g.fillStyle = "rgba(255,90,30,0.45)";
        g.arc(x, y, (120 / map.scale) * map.k * (W / map.crop.w), 0, Math.PI * 2);
      } else {
        g.fillStyle = u.kind === "flash" ? "rgba(255,255,255,0.8)" : "rgba(255,210,60,0.8)";
        g.arc(x, y, r * 2.2 * (1 - age), 0, Math.PI * 2);
      }
      g.fill();
    }

    // deaths so far
    for (const d of data.round.deaths) {
      if (d.tick > tick || !onLevel(d.pos[2] ?? 0)) continue;
      const [x, y] = P(d.pos[0], d.pos[1]);
      g.strokeStyle = d.victim === data.me ? COLORS.me : COLORS.dead;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x - r, y - r);
      g.lineTo(x + r, y + r);
      g.moveTo(x + r, y - r);
      g.lineTo(x - r, y + r);
      g.stroke();
    }

    // players: interpolate between the two frames around `tick`
    const fr = data.round.frames;
    let i = 0;
    while (i + 1 < fr.length && fr[i + 1][0] <= tick) i++;
    const a = fr[i];
    const b = fr[i + 1] ?? a;
    const t = b[0] === a[0] ? 0 : (tick - a[0]) / (b[0] - a[0]);
    const nextById = new Map(b[1].map((p) => [p[0], p]));
    for (const p of a[1]) {
      const q = nextById.get(p[0]);
      if (!q) continue; // died between frames
      const x0 = Number(p[2]) + (Number(q[2]) - Number(p[2])) * t;
      const y0 = Number(p[3]) + (Number(q[3]) - Number(p[3])) * t;
      if (!onLevel(Number(p[5] ?? 0))) continue;
      let dyaw = Number(q[4]) - Number(p[4]);
      if (dyaw > 180) dyaw -= 360;
      if (dyaw < -180) dyaw += 360;
      const yaw = ((Number(p[4]) + dyaw * t) * Math.PI) / 180;
      const [x, y] = P(x0, y0);
      const mine = p[0] === data.me;
      const col = mine ? COLORS.me : p[1] === 2 ? COLORS.t : COLORS.ct;
      // view direction (radar y is flipped)
      g.strokeStyle = col;
      g.globalAlpha = 0.8;
      g.lineWidth = mine ? 2 : 1.5;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(yaw) * r * 3, y - Math.sin(yaw) * r * 3);
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.beginPath();
      g.arc(x, y, mine ? r * 1.25 : r, 0, Math.PI * 2);
      g.fill();
      if (mine) {
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.stroke();
      }
      g.font = `${Math.max(10, r * 1.9)}px "Chakra Petch", system-ui`;
      g.fillStyle = "rgba(255,255,255,0.85)";
      g.fillText(String(data.players[String(p[0])]?.name ?? "").slice(0, 12), x + r * 1.5, y - r * 1.2);
    }
  }, [data, tick, level, map]);

  useEffect(() => {
    draw();
  }, [draw, imgReady]);
  useEffect(() => {
    const ro = new ResizeObserver(() => draw());
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [draw]);

  const toggle = useCallback(() => {
    if (paused) setPaused(null);
    if (tick >= last) {
      setTick(first);
      passed.current = new Set();
    }
    setPlaying((p) => !p || !!paused);
  }, [paused, tick, last, first]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === "Space" && (e.target as HTMLElement)?.tagName !== "INPUT" && (e.target as HTMLElement)?.tagName !== "BUTTON") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [toggle]);

  const feed = data
    ? data.round.deaths
        .filter((d) => d.tick <= tick)
        .slice(-5)
        .map((d) => ({
          key: `${d.tick}-${d.victim}`,
          killer: data.players[d.killer ?? ""]?.name ?? "world",
          victim: data.players[d.victim ?? ""]?.name ?? "?",
          me: d.victim === data.me || d.killer === data.me,
          weapon: d.weapon,
          hs: d.headshot,
        }))
    : [];
  const secs = data?.info ? Math.max(0, Math.floor((tick - data.info.start_tick) / TICKRATE)) : 0;

  return (
    <div className="replay">
      <div className="rp-top">
        <label>
          Round{" "}
          <select value={round} onChange={(e) => onRound(Number(e.target.value))}>
            {rounds.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {data?.info ? (
          <span className="rp-meta">
            {data.info.side ?? ""} side · {data.info.won == null ? "" : data.info.won ? "won" : "lost"}
          </span>
        ) : null}
        {map.levels.length > 1 ? (
          <button type="button" className="chip" onClick={() => setLevel((l) => (l === "upper" ? "lower" : "upper"))}>
            {level === "upper" ? "Upper" : "Lower"} floor
          </button>
        ) : null}
      </div>
      <div className="rp-stage" ref={wrap}>
        <canvas ref={canvas} />
        {!data && !error ? <div className="rp-msg">Loading round…</div> : null}
        {error ? <div className="rp-msg">{error}</div> : null}
        {paused ? (
          <div className="rp-pause">
            <b>{paused.title}</b>
            <div>{paused.body}</div>
            <button type="button" className="steam-btn" onClick={toggle}>
              Continue
            </button>
          </div>
        ) : null}
        <ul className="rp-feed">
          {feed.map((f) => (
            <li key={f.key} className={f.me ? "me" : ""}>
              {f.killer} <i>{f.weapon}{f.hs ? " ◎" : ""}</i> {f.victim}
            </li>
          ))}
        </ul>
      </div>
      <div className="rp-bar">
        <button type="button" className="chip" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚" : "▶"}
        </button>
        <span className="rp-time">
          {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
        </span>
        <input
          type="range"
          min={first}
          max={last || 1}
          step={1}
          value={Math.round(tick)}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTick(t);
            setPaused(null);
            passed.current = new Set(pauses.filter((p) => p.tick < t).map((p) => p.tick));
          }}
          aria-label="Round time"
        />
        {[1, 2, 4].map((s) => (
          <button key={s} type="button" className={`chip${speed === s ? " on" : ""}`} onClick={() => setSpeed(s)}>
            {s}x
          </button>
        ))}
      </div>
      {data ? (
        <div className="rp-marks" aria-hidden>
          {pauses.map((p) => (
            <i key={p.tick} style={{ left: `${((p.tick - first) / Math.max(1, last - first)) * 100}%` }} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
