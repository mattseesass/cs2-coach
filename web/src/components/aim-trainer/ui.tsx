import type { CSSProperties } from "react";
import type { CrosshairSettings, Mode } from "./types";

const ico = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "square" as const, strokeLinejoin: "miter" as const };

// 8-tooth cog outline, generated once.
const GEAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    for (const [da, r] of [[-0.42, 7.2], [-0.2, 9.8], [0.2, 9.8], [0.42, 7.2]] as const) {
      pts.push(`${(12 + Math.cos(a + da) * r).toFixed(2)},${(12 + Math.sin(a + da) * r).toFixed(2)}`);
    }
  }
  return `M${pts.join("L")}Z`;
})();

export const Icon = {
  gear: () => (
    <svg viewBox="0 0 24 24" {...ico} strokeLinejoin="round" aria-hidden>
      <path d={GEAR} />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  sound: (on: boolean) => (
    <svg viewBox="0 0 24 24" {...ico} aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      {on ? <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /> : <path d="m17 9 5 6M22 9l-5 6" />}
    </svg>
  ),
  full: () => (
    <svg viewBox="0 0 24 24" {...ico} aria-hidden>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </svg>
  ),
  exitFull: () => (
    <svg viewBox="0 0 24 24" {...ico} aria-hidden>
      <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
    </svg>
  ),
  back: () => (
    <svg viewBox="0 0 24 24" {...ico} aria-hidden>
      <path d="M15 5 8 12l7 7" />
    </svg>
  ),
};

/** Tile illustrations, drawn in the mode's accent (--tc). */
export function ModeArt({ mode }: { mode: Mode }) {
  if (mode === "tracking")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <path d="M20 96h120" stroke="rgba(255,255,255,.15)" strokeWidth="2" strokeDasharray="4 6" />
        <ellipse cx="80" cy="96" rx="20" ry="4" fill="rgba(0,0,0,.5)" />
        <rect x="66" y="40" width="28" height="56" rx="14" fill="#cfc7b4" />
        <circle cx="80" cy="27" r="10" fill="#e6dfcf" />
        <path d="M40 66H22m0 0 8-7m-8 7 8 7M120 66h18m0 0-8-7m8 7-8 7" stroke="var(--tc)" strokeWidth="3" fill="none" />
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M80 44v8M80 64v8M66 58h8M86 58h8" />
        </g>
      </svg>
    );
  if (mode === "flicks")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        {Array.from({ length: 15 }, (_, i) => (
          <rect key={i} x={22 + (i % 5) * 24} y={20 + Math.floor(i / 5) * 24} width="20" height="20" fill="none" stroke="rgba(255,255,255,.12)" />
        ))}
        {[
          [1, 0],
          [4, 1],
          [2, 2],
        ].map(([c, r], i) => (
          <circle key={i} cx={32 + c * 24} cy={30 + r * 24} r="8" fill="#ff810a" />
        ))}
        <path d="M32 30 L128 54" stroke="var(--tc)" strokeWidth="1.5" strokeDasharray="3 4" />
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M128 44v5M128 59v5M118 54h5M133 54h5" />
        </g>
      </svg>
    );
  if (mode === "airtrack")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <path d="M14 82 C40 20, 70 96, 96 44 S140 30, 148 60" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2" strokeDasharray="4 6" />
        <circle cx="96" cy="44" r="13" fill="var(--tc)" />
        <circle cx="96" cy="44" r="21" fill="none" stroke="var(--c-green)" strokeWidth="1.5" opacity=".6" />
        <g stroke="var(--c-green)" strokeWidth="2.5">
          <path d="M96 26v6M96 56v6M78 44h6M108 44h6" />
        </g>
      </svg>
    );
  if (mode === "switching")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        {[
          [36, 66, 1, 0.3],
          [84, 40, 0.45, 1],
          [128, 72, 1, 0.3],
        ].map(([x, y, hp, o], i) => (
          <g key={i} opacity={o === 1 ? 1 : 0.75}>
            <circle cx={x} cy={y} r="12" fill="var(--tc)" opacity={o === 1 ? 1 : 0.7} />
            <rect x={x - 14} y={y - 22} width="28" height="4" fill="rgba(255,255,255,.15)" />
            <rect x={x - 14} y={y - 22} width={28 * hp} height="4" fill="var(--tc)" />
          </g>
        ))}
        <path d="M84 40 L128 72" stroke="rgba(255,255,255,.25)" strokeWidth="1.5" strokeDasharray="3 4" />
        <g stroke="var(--c-green)" strokeWidth="2.5">
          <path d="M84 24v6M84 50v6M68 40h6M94 40h6" />
        </g>
      </svg>
    );
  if (mode === "strafe")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <path d="M14 96 L146 96" stroke="rgba(255,255,255,.1)" />
        {[
          [34, 92, 0.6, 0.45],
          [126, 90, 0.62, 0.45],
        ].map(([bx, by, sc, o], i) => (
          <g key={i} transform={`translate(${bx} ${by}) scale(${sc})`} opacity={o}>
            <rect x="-5" y="-26" width="10" height="26" rx="5" fill="#cfc7b4" />
            <circle cx="0" cy="-31" r="4.5" fill="#e6dfcf" />
          </g>
        ))}
        <g transform="translate(80 92)">
          <rect x="-7" y="-36" width="14" height="36" rx="7" fill="#cfc7b4" opacity=".28" transform="translate(-16 0)" />
          <rect x="-7" y="-36" width="14" height="36" rx="7" fill="#cfc7b4" />
          <circle cx="0" cy="-43" r="6.5" fill="#e6dfcf" />
        </g>
        <g stroke="var(--tc)" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M52 66 H38 M44 60 L38 66 L44 72" />
          <path d="M108 66 H122 M116 60 L122 66 L116 72" />
        </g>
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M80 37v5M80 51v5M70 46.5h5M85 46.5h5" />
        </g>
      </svg>
    );
  if (mode === "spray")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <rect x="40" y="14" width="80" height="86" fill="rgba(255,255,255,.05)" />
        <g transform="translate(80 98)">
          <rect x="-8" y="-40" width="16" height="40" rx="8" fill="#cfc7b4" opacity=".8" />
          <circle cx="0" cy="-48" r="7" fill="#e6dfcf" opacity=".8" />
        </g>
        {[
          [80, 58], [79, 53], [81, 48], [80, 44], [77, 41], [74, 40], [72, 38], [76, 37], [82, 37], [88, 36], [92, 35], [89, 33],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.6" fill={i < 5 ? "#fff" : "var(--tc)"} />
        ))}
        <path d="M80 70 C80 60 74 48 72 40 S88 36 92 34" fill="none" stroke="var(--tc)" strokeWidth="1.2" strokeDasharray="2 3" opacity=".6" />
      </svg>
    );
  if (mode === "counter")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <rect x="20" y="86" width="120" height="12" rx="3" fill="var(--tc)" opacity=".12" />
        <g transform="translate(118 74)">
          <rect x="-6" y="-30" width="12" height="30" rx="6" fill="#cfc7b4" />
          <circle cx="0" cy="-36" r="5.5" fill="#e6dfcf" />
        </g>
        <g stroke="rgba(255,255,255,.35)" strokeWidth="2" fill="none" strokeLinecap="round">
          <path d="M34 92 H58 M52 88 L58 92 L52 96" />
        </g>
        <circle cx="70" cy="44" r="16" fill="none" stroke="var(--tc)" strokeWidth="2.5" />
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M70 34v5M70 49v5M60 44h5M75 44h5" />
        </g>
        <text x="70" y="78" textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--tc)">STOP</text>
      </svg>
    );
  if (mode === "arena")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <ellipse cx="80" cy="70" rx="72" ry="30" fill="none" stroke="rgba(255,255,255,.1)" strokeDasharray="4 6" />
        <rect x="66" y="62" width="28" height="16" fill="none" stroke="#ff810a" strokeWidth="2" transform="skewX(-20) translate(25 0)" />
        {[
          [20, 64, 0.7],
          [40, 96, 0.95],
          [126, 92, 0.9],
          [142, 62, 0.65],
          [100, 46, 0.55],
        ].map(([bx, by, sc], i) => (
          <g key={i} transform={`translate(${bx} ${by}) scale(${sc})`}>
            <rect x="-5" y="-26" width="10" height="26" rx="5" fill="#cfc7b4" />
            <circle cx="0" cy="-31" r="4.5" fill="#e6dfcf" />
          </g>
        ))}
        <g stroke="var(--tc)" strokeWidth="1.5" opacity=".7" fill="none">
          <path d="M28 58 L62 66M48 86 L68 76M118 84 L98 76M134 58 L104 66" strokeDasharray="3 4" />
        </g>
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M126 52v5M126 67v5M116 62h5M131 62h5" transform="translate(0 4)" />
        </g>
      </svg>
    );
  if (mode === "range")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <path d="M4 96h152" stroke="rgba(255,255,255,.15)" />
        <rect x="96" y="58" width="40" height="38" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        <rect x="8" y="70" width="12" height="26" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        {[
          [40, 96, 1],
          [58, 96, 0.8],
          [78, 96, 0.9],
          [108, 58, 0.75],
          [124, 58, 0.75],
        ].map(([x, y, s], i) => (
          <g key={i} transform={`translate(${x} ${y}) scale(${s})`}>
            <rect x="-5" y="-26" width="10" height="26" rx="5" fill="#cfc7b4" />
            <circle cx="0" cy="-31" r="4.5" fill="#e6dfcf" />
          </g>
        ))}
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M58 54v5M58 69v5M48 64h5M63 64h5" />
        </g>
        <g fill="var(--tc)" opacity=".85">
          <rect x="12" y="14" width="14" height="10" />
          <rect x="30" y="14" width="10" height="10" />
          <rect x="18" y="28" width="10" height="10" />
        </g>
        <text x="44" y="23" fontSize="9" fill="rgba(255,255,255,.55)" fontFamily="inherit" fontWeight="700">WASD</text>
      </svg>
    );
  if (mode === "peeks")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <rect x="8" y="30" width="144" height="6" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        <rect x="100" y="12" width="10" height="18" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        <rect x="14" y="62" width="44" height="12" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        <rect x="26" y="46" width="8" height="16" fill="#2e2e36" stroke="rgba(255,255,255,.15)" />
        <rect x="104" y="84" width="16" height="16" fill="#5c4b33" stroke="rgba(255,255,255,.15)" />
        <path d="M4 100h152" stroke="rgba(255,255,255,.15)" />
        <rect x="111" y="16" width="8" height="14" rx="4" fill="#cfc7b4" />
        <circle cx="115" cy="12" r="3.5" fill="#e6dfcf" />
        <rect x="36" y="48" width="8" height="14" rx="4" fill="#cfc7b4" opacity=".35" />
        <circle cx="40" cy="44" r="3.5" fill="#e6dfcf" opacity=".35" />
        <path d="M80 70 L115 14" stroke="var(--tc)" strokeWidth="1.5" strokeDasharray="3 4" />
        <g stroke="var(--tc)" strokeWidth="2.5">
          <path d="M115 2v5M115 17v5M105 12h5M120 12h5" />
        </g>
      </svg>
    );
  if (mode === "precision")
    return (
      <svg viewBox="0 0 160 110" aria-hidden>
        <circle cx="80" cy="55" r="34" fill="none" stroke="rgba(255,255,255,.12)" />
        <circle cx="80" cy="55" r="20" fill="none" stroke="rgba(255,255,255,.08)" />
        <circle cx="58" cy="40" r="2.5" fill="rgba(255,255,255,.25)" />
        <circle cx="104" cy="66" r="2.5" fill="rgba(255,255,255,.25)" />
        <circle cx="86" cy="50" r="4" fill="var(--tc)" />
        <g stroke="var(--tc)" strokeWidth="2">
          <path d="M86 38v6M86 56v6M74 50h6M92 50h6" />
        </g>
      </svg>
    );
  return (
    <svg viewBox="0 0 160 110" aria-hidden>
      <rect x="20" y="30" width="34" height="70" fill="#1c1c22" stroke="rgba(255,255,255,.12)" />
      <ellipse cx="96" cy="100" rx="18" ry="4" fill="rgba(0,0,0,.5)" />
      <rect x="83" y="48" width="26" height="52" rx="13" fill="#cfc7b4" />
      <circle cx="96" cy="36" r="10" fill="#e6dfcf" />
      <circle cx="96" cy="36" r="17" fill="none" stroke="var(--c-gold)" strokeWidth="2" strokeDasharray="3 5" />
      <g stroke="var(--tc)" strokeWidth="2.5">
        <path d="M96 22v6M96 44v6M82 36h6M104 36h6" />
      </g>
      <path d="M118 22l8-6M122 34h10M118 46l8 6" stroke="var(--c-gold)" strokeWidth="2.5" />
    </svg>
  );
}

/** CS-style crosshair drawn in SVG (lines, T-style, dot shapes, outline, circle). */
export function CrosshairView({ x, style }: { x: CrosshairSettings; style?: CSSProperties }) {
  const ol = x.outline ? x.outlineThickness : 0;
  const reach = Math.max(x.gap + x.size, x.circle ? x.circleRadius + x.thickness : 0, x.dot ? x.dotSize + 2 : 0) + ol + 2;
  const S = Math.ceil(reach) * 2 + 2;
  const c = S / 2;
  const t = x.thickness;
  // Snap odd thicknesses to the pixel grid so lines stay crisp.
  const o = t % 2 ? 0.5 : 0;
  const rects: [number, number, number, number][] = [];
  if (x.size > 0) {
    rects.push([c - x.gap - x.size, c - t / 2 + o, x.size, t]);
    rects.push([c + x.gap, c - t / 2 + o, x.size, t]);
    if (!x.tStyle) rects.push([c - t / 2 + o, c - x.gap - x.size, t, x.size]);
    rects.push([c - t / 2 + o, c + x.gap, t, x.size]);
  }
  const ds = x.dotSize;
  const dot = (fill: string, grow: number) => {
    if (!x.dot) return null;
    switch (x.dotShape) {
      case "circle":
        return <circle cx={c} cy={c} r={ds / 2 + grow} fill={fill} />;
      case "diamond": {
        const r = ds / 1.4 + grow * 1.4;
        return <polygon points={`${c},${c - r} ${c + r},${c} ${c},${c + r} ${c - r},${c}`} fill={fill} />;
      }
      case "ring":
        return <circle cx={c} cy={c} r={ds} fill="none" stroke={fill} strokeWidth={Math.max(1, t / 1.5) + grow * 2} />;
      default:
        return <rect x={c - ds / 2 - grow + o} y={c - ds / 2 - grow + o} width={ds + grow * 2} height={ds + grow * 2} fill={fill} />;
    }
  };
  const circle = (stroke: string, grow: number) =>
    x.circle ? <circle cx={c} cy={c} r={x.circleRadius} fill="none" stroke={stroke} strokeWidth={t + grow * 2} /> : null;
  return (
    <div className="cat-xhair" aria-hidden style={style}>
      <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} style={{ position: "absolute", left: -c, top: -c, opacity: x.alpha, overflow: "visible" }}>
        {ol > 0 && (
          <g fill={x.outlineColor} shapeRendering="crispEdges">
            {rects.map(([rx, ry, w, h], i) => (
              <rect key={i} x={rx - ol} y={ry - ol} width={w + ol * 2} height={h + ol * 2} />
            ))}
            <g shapeRendering="auto">
              {dot(x.outlineColor, ol)}
              {circle(x.outlineColor, ol)}
            </g>
          </g>
        )}
        <g fill={x.color} shapeRendering="crispEdges">
          {rects.map(([rx, ry, w, h], i) => (
            <rect key={i} x={rx} y={ry} width={w} height={h} />
          ))}
        </g>
        <g shapeRendering="auto">
          {dot(x.color, 0)}
          {circle(x.color, 0)}
        </g>
      </svg>
    </div>
  );
}

/** Per-second bar chart in the site's segmented style. */
/** Rank tier shield: 1–3 chevrons, plus a gem for the top three tiers. */
export function RankBadge({ index, color }: { index: number; color: string }) {
  const chevrons = (index % 3) + 1;
  return (
    <svg viewBox="0 0 40 44" aria-hidden>
      <path d="M20 2 37 8.5V22c0 10-7.5 17-17 20C10.5 39 3 32 3 22V8.5Z" fill={color} fillOpacity={0.14} stroke={color} strokeWidth={2} />
      {Array.from({ length: chevrons }, (_, i) => (
        <path key={i} d={`M12 ${27 - i * 6} 20 ${22 - i * 6} 28 ${27 - i * 6}`} fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="square" />
      ))}
      {index >= 3 && <path d="M20 31.5 23 34.5 20 37.5 17 34.5Z" fill={color} />}
    </svg>
  );
}

/** Per-second bars. `bare` drops the caption row (the caller renders its own header). */
export function Bars({ values, max, label, bare = false }: { values: number[]; max: number; label: string; bare?: boolean }) {
  if (!values.length) return null;
  const m = Math.max(max, 1e-6);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return (
    <div>
      <div className="cat-bars" role="img" aria-label={label}>
        {values.map((v, i) => (
          <i key={i} className={v < avg * 0.6 ? "lo" : undefined} style={{ height: `${Math.max(4, (v / m) * 100)}%`, ["--i" as string]: i } as React.CSSProperties} />
        ))}
      </div>
      {!bare && (
        <div className="cat-barlbl">
          <span className="cat-eyebrow">{label}</span>
          <span className="cat-eyebrow">{values.length}s</span>
        </div>
      )}
    </div>
  );
}
