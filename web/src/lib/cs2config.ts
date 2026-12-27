/** Builds CS2 console commands and an autoexec.cfg. Only real console variables; video settings are menu-only. */

import PRO_DATA from "./pro-crosshairs.json";

/** Pro crosshairs, exported from public pro settings data (since the Sep 2026 crosshair rebuild: pixel sizes,
 *  share codes in the CS... format, console names from the game's own command list). Refresh: see VOICE/README. */
export type ProXhair = {
  id: string;
  player: string;
  team: string;
  kind: "posted" | "listed";
  code: string;
  convars: string[];
  describe: string;
  x: { style: number; rgba: number[]; thickness: number; length: number; gap: number; dot: boolean; t: boolean; outline: number; outlineColor: number[]; screenHeight: number };
  viewmodel: { fov: number; x: number; y: number; z: number; presetpos: number } | null;
  source: string | null;
  sourceLabel: string;
  date: string;
};
export const PRO_XHAIRS = PRO_DATA.pros as ProXhair[];

export type Viewmodel = { fov: number; x: number; y: number; z: number };
export const VIEWMODEL_DEFAULT: Viewmodel = { fov: 60, x: 1, y: 1, z: -1 };
const vmKey = (v: Viewmodel) => `${v.fov}/${v.x}/${v.y}/${v.z}`;
/** The pro viewmodels, grouped: one entry per setup, most used first. */
export const PRO_VIEWMODELS: { v: Viewmodel; players: string[] }[] = (() => {
  const by = new Map<string, { v: Viewmodel; players: string[] }>();
  for (const p of PRO_XHAIRS) {
    if (!p.viewmodel) continue;
    const v = { fov: p.viewmodel.fov, x: p.viewmodel.x, y: p.viewmodel.y, z: p.viewmodel.z };
    const e = by.get(vmKey(v)) ?? { v, players: [] };
    e.players.push(p.player);
    by.set(vmKey(v), e);
  }
  return [...by.values()].sort((a, b) => b.players.length - a.players.length);
})();
export const sameVm = (a: Viewmodel, b: Viewmodel) => vmKey(a) === vmKey(b);

export type AudioOpts = { muteMenuMusic: boolean; muteRoundSounds: boolean; muteMvp: boolean; quietTenSec: boolean };
export const AUDIO_DEFAULT: AudioOpts = { muteMenuMusic: true, muteRoundSounds: true, muteMvp: true, quietTenSec: true };

const n = (v: number, d = 2) => String(Math.round(v * 10 ** d) / 10 ** d);

export function sensCommands(sens: number) {
  return [`sensitivity ${n(sens, 3)}`];
}

/** The pro's crosshair as console lines (the share code is exact; these draw it at 1080p sizes). */
export function crosshairCommands(p: ProXhair | null) {
  return p ? p.convars : [];
}

export function viewmodelCommands(v: Viewmodel) {
  return [`viewmodel_fov ${n(v.fov, 0)}`, `viewmodel_offset_x ${n(v.x, 1)}`, `viewmodel_offset_y ${n(v.y, 1)}`, `viewmodel_offset_z ${n(v.z, 1)}`];
}

export function audioCommands(a: AudioOpts) {
  const out: string[] = [];
  if (a.muteMenuMusic) out.push("snd_menumusic_volume 0");
  if (a.muteRoundSounds) out.push("snd_roundstart_volume 0", "snd_roundend_volume 0", "snd_mapobjective_volume 0", "snd_deathcamera_volume 0");
  if (a.muteMvp) out.push("snd_mvp_volume 0");
  if (a.quietTenSec) out.push("snd_tensecondwarning_volume 0.2");
  return out;
}

export const oneLine = (cmds: string[]) => cmds.join("; ");

export function autoexec(o: { sens: number; xhair: ProXhair | null; vm: Viewmodel; audio: AudioOpts; dpi?: number }) {
  const block = (title: string, cmds: string[]) => (cmds.length ? [`// ${title}`, ...cmds, ""] : []);
  return [
    "// autoexec.cfg made by CS2 Coach",
    "// Goes in: Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\cfg\\",
    "// Then add +exec autoexec to CS2's launch options (Steam > CS2 > Properties > Launch options).",
    "",
    ...block(`Sensitivity${o.dpi ? ` (at ${o.dpi} DPI = eDPI ${Math.round(o.sens * o.dpi)})` : ""}`, sensCommands(o.sens)),
    ...block(o.xhair ? `Crosshair: ${o.xhair.player} (${o.xhair.team}). Exact copy: import share code ${o.xhair.code}` : "Crosshair", crosshairCommands(o.xhair)),
    ...block("Viewmodel", viewmodelCommands(o.vm)),
    ...block("Audio: quiet the useless sounds", audioCommands(o.audio)),
    'echo "CS2 Coach config loaded. It was never the settings, but now they are fine."',
    "host_writeconfig",
    "",
  ].join("\n");
}
