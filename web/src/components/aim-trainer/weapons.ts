/**
 * Weapon table for movement modes (Range, Arena).
 * Run speeds (u/s) and fire rates follow CS2; recoil scale (v = vertical climb, h = horizontal sway)
 * and moving spread (degrees at full run) are approximations tuned to feel right, not CS2's exact data.
 */
export type WeaponCategory = "Knife" | "Pistols" | "SMGs" | "Rifles" | "Snipers" | "Heavy";

export interface WeaponStats {
  name: string;
  category: WeaponCategory;
  /** Run speed in units/s. */
  speed: number;
  /** Seconds between shots. */
  interval: number;
  /** Fires while the mouse is held. */
  auto: boolean;
  /** Recoil: vertical climb scale. */
  v: number;
  /** Recoil: horizontal sway scale. */
  h: number;
  /** Max moving spread in degrees (full run); doubled in the air. */
  spread: number;
  /** Magazine size and reload time (s). Only guns that have them use ammo (Cobalt-S). */
  mag?: number;
  reload?: number;
}

const w = (name: string, category: WeaponCategory, speed: number, rpm: number, auto: boolean, v: number, h: number, spread: number): WeaponStats => ({
  name,
  category,
  speed,
  interval: 60 / rpm,
  auto,
  v,
  h,
  spread,
});

export const WEAPONS = {
  glock: w("Glock-18", "Pistols", 240, 400, false, 0.55, 0.4, 3),
  usp: w("USP-S", "Pistols", 240, 352, false, 0.75, 0.5, 3.5),
  p2000: w("P2000", "Pistols", 240, 352, false, 0.75, 0.5, 3.5),
  p250: w("P250", "Pistols", 240, 400, false, 0.85, 0.5, 3.5),
  deagle: w("Desert Eagle", "Pistols", 230, 267, false, 2.8, 0.6, 6),
  /** Original Y2K silenced pistol: 15 rounds, R to reload. */
  cobalt: { ...w("Cobalt-S", "Pistols", 240, 380, false, 0.5, 0.35, 2.8), mag: 15, reload: 1.55 },

  ak: w("AK-47", "Rifles", 215, 600, true, 1.0, 2.4, 7),
  m4: w("M4A4", "Rifles", 225, 666, true, 0.82, 1.7, 6),
  m4a1s: w("M4A1-S", "Rifles", 225, 600, true, 0.75, 1.4, 6),

  awp: w("AWP", "Snipers", 200, 41, false, 3.5, 0, 12),
} satisfies Record<string, WeaponStats>;

export type WeaponId = keyof typeof WEAPONS;

/**
 * Real CS2 magazines for the drills that copy the game exactly (Spray Control, Counter-Strafe).
 * AK-47: 30 rounds; reload 2.47 s (m_flDisallowAttackAfterReloadStartDuration 2.466667 in CS2's weapons.vdata).
 */
export const REAL_MAG: Partial<Record<WeaponId, { mag: number; reload: number }>> = {
  ak: { mag: 30, reload: 2.47 },
};

export const WEAPON_CATEGORIES: WeaponCategory[] = ["Pistols", "Rifles", "Snipers"];

export function weaponStats(id: string | undefined): WeaponStats {
  return (id && (WEAPONS as Record<string, WeaponStats>)[id]) || WEAPONS.glock;
}
