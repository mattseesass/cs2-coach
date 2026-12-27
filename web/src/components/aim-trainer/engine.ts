import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Y2KSky, Y2K_FOG } from "./sky";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { WINDOWS_POINTER_MULT, hashSeed } from "./meta";
import { REAL_MAG, weaponStats, type WeaponId } from "./weapons";
import { Juice, type ToneFn } from "./juice";
import { DEFAULT_SETTINGS } from "./types";
import type { Difficulty, LiveStats, Mode, RangeConfig, TrainerResult, TrainerSettings, TrainerState } from "./types";

/* ------------------------------------------------------------------ */
/* Constants — world is in metres, derived from CS2 units (1u = 0.0254m) */
/* ------------------------------------------------------------------ */

const U = 0.0254;
const TICK = 1 / 128; // fixed sim step, deterministic per seed
const TICKS_PER_SEC = 128;
const EYE_HEIGHT = 64 * U; // CS2 standing eye height
const M_YAW = 0.022; // CS2 default m_yaw / m_pitch
/** CS2 uses 90° horizontal at 4:3 (Hor+), so vertical FOV is constant: 2*atan(0.75). */
const VFOV = (2 * Math.atan(0.75) * 180) / Math.PI;
/** Headshot camera kick: length (s) and depth (degrees of FOV). Kept small and slow so it's felt, not seen. */
const KICK_LEN = 0.45;
const KICK_DEG = 0.45;
const GRAVITY = 800 * U;
const JUMP_V = 301.993 * U;
const DEG = Math.PI / 180;

const HEAD_R = 0.147; // +5% (easier to hit, matches the wider model)
const BODY_R = 0.231; // +5%
const BODY_TOP = 1.5;
const HEAD_Y = 1.66;

const C_ORANGE = "#ff810a";
const C_GREEN = "#2fff00";
const C_GOLD = "#ffc23d";

/* ------------------------------------------------------------------ */
/* Seeded RNG                                                          */
/* ------------------------------------------------------------------ */

type Rng = () => number;

function mulberry32(a: number): Rng {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const range = (rng: Rng, a: number, b: number) => a + (b - a) * rng();

/* ------------------------------------------------------------------ */
/* Hit testing (analytic sphere + capsule)                             */
/* ------------------------------------------------------------------ */

const _L = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _u = new THREE.Vector3();

/** Distance along the ray to the sphere's closest approach, or -1 if missed. */
function raySphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number) {
  _L.subVectors(c, o);
  const tca = _L.dot(d);
  if (tca < 0) return -1;
  return _L.lengthSq() - tca * tca <= r * r ? tca : -1;
}

/** Closest distance² between ray (o + t*d, t>=0) and segment p0-p1. */
function raySegmentDistSq(o: THREE.Vector3, d: THREE.Vector3, p0: THREE.Vector3, p1: THREE.Vector3) {
  const v = _v.subVectors(p1, p0);
  const w = _w.subVectors(o, p0);
  const a = d.dot(d), b = d.dot(v), c = v.dot(v), dd = d.dot(w), e = v.dot(w);
  const D = a * c - b * b;
  let sN: number, sD = D, tN: number, tD = D;
  if (D < 1e-9) {
    sN = 0; sD = 1; tN = e; tD = c;
  } else {
    sN = b * e - c * dd;
    tN = a * e - b * dd;
    if (sN < 0) { sN = 0; tN = e; tD = c; }
  }
  if (tN < 0) {
    tN = 0;
    sN = -dd < 0 ? 0 : -dd; sD = a;
  } else if (tN > tD) {
    tN = tD;
    sN = -dd + b < 0 ? 0 : -dd + b; sD = a;
  }
  const sc = Math.abs(sN) < 1e-9 ? 0 : sN / sD;
  const tc = Math.abs(tN) < 1e-9 ? 0 : tN / tD;
  return w.add(_u.copy(d).multiplyScalar(sc)).sub(v.multiplyScalar(tc)).lengthSq();
}

const _head = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

const CROUCH_DROP = 0.46;

/** Tests a bot whose feet are at (x, y, z); `crouch` 0..1 lowers head and shortens the body. */
function hitBot(o: THREE.Vector3, d: THREE.Vector3, x: number, y: number, z: number, crouch = 0): "head" | "body" | null {
  const drop = CROUCH_DROP * crouch;
  _head.set(x, y + HEAD_Y - drop, z);
  if (raySphere(o, d, _head, HEAD_R) >= 0) return "head";
  _a.set(x, y + BODY_R, z);
  _b.set(x, y + BODY_TOP - drop - BODY_R, z);
  return raySegmentDistSq(o, d, _a, _b) <= BODY_R * BODY_R ? "body" : null;
}

/* ---------- the dummy's aiming pose (local space: feet at the origin, facing +z = toward the player) ---------- */
const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const POSE = {
  // Athletic stance: left foot forward, knees a little bent.
  hip: [P(-0.11, 0.9, 0), P(0.11, 0.9, 0)],
  knee: [P(-0.14, 0.5, 0.1), P(0.15, 0.5, 0.0)],
  ankle: [P(-0.15, 0.1, 0.08), P(0.16, 0.1, -0.06)],
  // Rifle up at eye level on the right shoulder, pointed at the camera: right elbow out, right hand on the
  // grip, left hand forward on the handguard, head down on the stock.
  shoulder: [P(-0.24, 1.42, 0), P(0.24, 1.42, 0)],
  elbow: [P(-0.13, 1.3, 0.3), P(0.35, 1.35, 0.05)],
  wrist: [P(0.05, 1.45, 0.45), P(0.12, 1.42, 0.17)],
  rifleY: 1.5,
  rifleX: 0.085,
};

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

interface StrafeProfile {
  bound: number;
  maxSpeed: number;
  accel: number;
  minInterval: number;
  maxInterval: number;
  stopChance: number;
  jumpChance: number;
}

/** CS-style ADAD strafer: accelerates, counter-strafes, stops, occasionally jumps. */
class StrafeBot {
  x = 0;
  prevX = 0;
  y = 0;
  prevY = 0;
  private vx = 0;
  private vy = 0;
  private dir = 0;
  private t = 0;
  private nextDecision = 0;

  constructor(private p: StrafeProfile, private rng: Rng, private center = 0) {
    this.x = this.prevX = center;
  }

  private decide() {
    const { p, rng } = this;
    let dur: number;
    if (rng() < p.stopChance && this.dir !== 0) {
      this.dir = 0;
      dur = range(rng, 0.1, 0.3);
    } else {
      if (this.dir === 0) this.dir = rng() < 0.5 ? -1 : 1;
      else if (rng() < 0.8) this.dir = -this.dir;
      dur = range(rng, p.minInterval, p.maxInterval);
    }
    if (p.jumpChance > 0 && this.y === 0 && rng() < p.jumpChance) this.vy = JUMP_V;
    this.nextDecision = this.t + dur;
  }

  tick(dt: number) {
    const p = this.p;
    this.prevX = this.x;
    this.prevY = this.y;
    this.t += dt;
    if (this.t >= this.nextDecision) this.decide();
    const rel = this.x - this.center;
    if ((rel > p.bound && this.dir > 0) || (rel < -p.bound && this.dir < 0)) {
      this.dir = -this.dir;
      this.nextDecision = this.t + range(this.rng, p.minInterval, p.maxInterval);
    }
    const grounded = this.y === 0 && this.vy === 0;
    if (grounded) {
      const dv = this.dir * p.maxSpeed - this.vx;
      const max = p.accel * dt;
      this.vx += Math.max(-max, Math.min(max, dv));
    }
    this.x += this.vx * dt;
    if (!grounded || this.vy > 0) {
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
      }
    }
  }
}

function gridTexture(base: string, minor: string, major: string, majorEvery: number) {
  const s = 256;
  const c = document.createElement("canvas");
  c.width = c.height = s * majorEvery;
  const g = c.getContext("2d")!;
  g.fillStyle = base;
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i <= majorEvery; i++) {
    g.fillStyle = i % majorEvery === 0 ? major : minor;
    const w = i % majorEvery === 0 ? 6 : 3;
    g.fillRect(i * s - w / 2, 0, w, c.height);
    g.fillRect(0, i * s - w / 2, c.width, w);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Matte panel tile (2 m square): faint seams + fine grain. Subtle by design. */
function panelTexture(base: string, seam: string, highlight: string, grain: number) {
  const n = 512;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  g.fillStyle = base;
  g.fillRect(0, 0, n, n);
  // Grain
  const img = g.getImageData(0, 0, n, n);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (Math.random() - 0.5) * grain;
    img.data[i] += v;
    img.data[i + 1] += v;
    img.data[i + 2] += v;
  }
  g.putImageData(img, 0, 0);
  // Seams on two edges (tile repeats into a grid of panels)
  g.fillStyle = seam;
  g.fillRect(0, 0, 3, n);
  g.fillRect(0, 0, n, 3);
  g.fillStyle = highlight;
  g.fillRect(3, 0, 1, n);
  g.fillRect(0, 3, n, 1);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function blobTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(0,0,0,0.55)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** Shared geometry/materials, created once per engine. */
class Assets {
  // Training-dummy parts (see BotMesh). Everything sits inside the hitboxes in hitBot.
  thighGeo = new THREE.CylinderGeometry(0.1, 0.08, 0.4, 14);
  shinGeo = new THREE.CylinderGeometry(0.076, 0.058, 0.4, 14);
  upperArmGeo = new THREE.CylinderGeometry(0.066, 0.056, 0.27, 12);
  foreArmGeo = new THREE.CylinderGeometry(0.056, 0.046, 0.22, 12);
  jointGeo = new THREE.SphereGeometry(1, 16, 12);
  padGeo = new RoundedBoxGeometry(0.1, 0.1, 0.06, 2, 0.025);
  footGeo = new RoundedBoxGeometry(0.12, 0.08, 0.23, 2, 0.03);
  hipsGeo = new RoundedBoxGeometry(0.38, 0.2, 0.25, 3, 0.07);
  beltGeo = new RoundedBoxGeometry(0.4, 0.06, 0.27, 2, 0.02);
  torsoGeo = new RoundedBoxGeometry(0.42, 0.44, 0.25, 3, 0.09);
  vestGeo = new RoundedBoxGeometry(0.44, 0.3, 0.285, 3, 0.07);
  neckGeo = new THREE.CylinderGeometry(0.055, 0.065, 0.1, 14);
  // Wrap-around visor: an open cylinder band covering the front ~150°.
  visorGeo = new THREE.CylinderGeometry(HEAD_R * 1.03, HEAD_R * 1.03, 0.07, 28, 1, true, -Math.PI * 0.42, Math.PI * 0.84);
  rifleBodyGeo = new RoundedBoxGeometry(0.055, 0.085, 0.46, 2, 0.015);
  rifleBarrelGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.28, 10);
  rifleMagGeo = new RoundedBoxGeometry(0.04, 0.15, 0.07, 2, 0.012);
  rifleStockGeo = new RoundedBoxGeometry(0.05, 0.09, 0.2, 2, 0.015);
  rifleMuzzleGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.05, 12);
  rifleSightGeo = new RoundedBoxGeometry(0.035, 0.04, 0.08, 1, 0.008);
  headGeo = new THREE.SphereGeometry(HEAD_R, 28, 20);
  gearMat = new THREE.MeshStandardMaterial({ color: "#2b2e34", roughness: 0.85, metalness: 0.1 });
  blobGeo = new THREE.PlaneGeometry(1.1, 1.1);
  blobTex = blobTexture();
  blobMat = new THREE.MeshBasicMaterial({ map: this.blobTex, transparent: true, depthWrite: false });
  sphereGeo = new THREE.SphereGeometry(1, 32, 24);
  /** Which model the bots use (Effects → Anime girls); BotMesh checks it every frame. */
  botStyle: "dummy" | "anime" = "dummy";
  private animeKit: AnimeKit | null = null;
  anime() {
    return (this.animeKit ??= new AnimeKit());
  }
  dispose() {
    this.animeKit?.dispose();
    [this.thighGeo, this.shinGeo, this.upperArmGeo, this.foreArmGeo, this.jointGeo, this.padGeo, this.footGeo, this.hipsGeo, this.beltGeo,
      this.torsoGeo, this.vestGeo, this.neckGeo, this.visorGeo, this.rifleBodyGeo, this.rifleBarrelGeo, this.rifleMagGeo, this.rifleStockGeo,
      this.rifleMuzzleGeo, this.rifleSightGeo].forEach((g) => g.dispose());
    this.gearMat.dispose();
    this.headGeo.dispose(); this.blobGeo.dispose();
    this.blobTex.dispose(); this.blobMat.dispose(); this.sphereGeo.dispose();
  }
}

const BOT_BODY = "#cfc7b4";
const BOT_HEAD = "#e6dfcf";
const BOT_GEAR = "#2b2e34";

type VoxPart = 0 | 1 | 2; // body, head, gear
/** The dummy as a voxel grid (feet at the origin), built once: what a killed bot crumbles into. */
const VOX = 0.085;
const BOT_VOXELS: { x: number; y: number; z: number; part: VoxPart }[] = (() => {
  const out: { x: number; y: number; z: number; part: VoxPart }[] = [];
  const q = new THREE.Vector3();
  const segDist = (pt: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => {
    const ab = q.copy(b).sub(a);
    const t = Math.max(0, Math.min(1, pt.clone().sub(a).dot(ab) / ab.lengthSq()));
    return pt.distanceTo(a.clone().addScaledVector(ab, t));
  };
  const box = (pt: THREE.Vector3, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) =>
    Math.abs(pt.x - cx) <= hx && Math.abs(pt.y - cy) <= hy && Math.abs(pt.z - cz) <= hz;
  const pt = new THREE.Vector3();
  for (let ix = -5; ix <= 5; ix++)
    for (let iy = 0; iy <= 22; iy++)
      for (let iz = -3; iz <= 9; iz++) {
        pt.set(ix * VOX, iy * VOX + VOX / 2, iz * VOX);
        let part: VoxPart | -1 = -1;
        if (pt.distanceTo(P(0, HEAD_Y, 0.02)) <= HEAD_R + 0.015) part = pt.z > 0.07 && Math.abs(pt.y - HEAD_Y) < 0.05 ? 2 : 1;
        else if (box(pt, POSE.rifleX, POSE.rifleY, 0.3, 0.04, 0.06, 0.42)) part = 2;
        else if (box(pt, 0, 1.28, 0, 0.22, 0.15, 0.145)) part = 2; // vest
        else if (box(pt, 0, 1.26, 0, 0.21, 0.22, 0.13) || box(pt, 0, 0.93, 0, 0.19, 0.12, 0.13)) part = 0;
        else {
          for (let sd = 0; sd < 2 && part < 0; sd++) {
            if (segDist(pt, POSE.hip[sd], POSE.knee[sd]) <= 0.1 || segDist(pt, POSE.knee[sd], POSE.ankle[sd]) <= 0.08) part = pt.y < 0.1 ? 2 : 0;
            else if (segDist(pt, POSE.shoulder[sd], POSE.elbow[sd]) <= 0.075 || segDist(pt, POSE.elbow[sd], POSE.wrist[sd]) <= 0.065) part = 0;
          }
        }
        if (part >= 0) out.push({ x: pt.x, y: pt.y, z: pt.z, part: part as VoxPart });
      }
  return out;
})();
/** The head on its own at a finer grid: it's the only part that bursts, so it gets more, smaller pieces. */
const HEAD_VOX = 0.048;
const HEAD_VOXELS: { x: number; y: number; z: number; part: VoxPart }[] = (() => {
  const out: { x: number; y: number; z: number; part: VoxPart }[] = [];
  const r = HEAD_R + 0.01;
  for (let x = -r; x <= r + 1e-6; x += HEAD_VOX)
    for (let y = -r; y <= r + 1e-6; y += HEAD_VOX)
      for (let z = -r; z <= r + 1e-6; z += HEAD_VOX) {
        if (Math.hypot(x, y, z) > r) continue;
        out.push({ x: x + 0.02, y: y + HEAD_Y - 0.01, z: z + 0.04, part: z > 0.06 && Math.abs(y) < 0.04 ? 2 : 1 });
      }
  return out;
})();

/** Unit-sphere voxels for balls (scaled by radius). */
const BALL_VOXELS: { x: number; y: number; z: number }[] = (() => {
  const out: { x: number; y: number; z: number }[] = [];
  const st = 0.3;
  for (let x = -1; x <= 1.001; x += st)
    for (let y = -1; y <= 1.001; y += st)
      for (let z = -1; z <= 1.001; z += st) if (Math.hypot(x, y, z) <= 1) out.push({ x, y, z });
  return out;
})();

const _up = new THREE.Vector3(0, 1, 0);
const _seg = new THREE.Vector3();
const _hip = new THREE.Vector3();
const _ank = new THREE.Vector3();
const _knee = new THREE.Vector3();
const _d = new THREE.Vector3();
const _bend = new THREE.Vector3();
/** Places a unit-length cylinder mesh between joints a and b. */
function limb(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
  m.position.copy(a).add(b).multiplyScalar(0.5);
  _seg.copy(b).sub(a);
  const g = m.geometry as THREE.CylinderGeometry;
  m.scale.y = _seg.length() / g.parameters.height;
  m.quaternion.setFromUnitVectors(_up, _seg.normalize());
  return m;
}

/**
 * A bot model: a jointed training dummy (default) or an original anime-style girl (Effects → Anime girls), both in
 * a CS-style aiming pose, facing the player, rifle shouldered. Both share one skeleton (hips, knees, ankles,
 * shoulders…) and the same leg animation; the hitboxes (head sphere + body capsule) are rotation-free and never move.
 * Suit / outfit uses `bodyMat` (glows on hit), the head `headMat`.
 */
type BotStyle = "dummy" | "anime";
interface LegRig { thigh: THREE.Mesh; shin: THREE.Mesh; knee: THREE.Mesh; foot: THREE.Mesh; l1: number; l2: number }
interface Rig { root: THREE.Group; upper: THREE.Group; head: THREE.Group; leg: LegRig[]; mats: THREE.Material[] }

/** Bones a bit longer than the rest pose's straight-ish legs: knees stay bent and steps can reach without dragging. */
const LEG_SLACK = 1.075;
const ANIME_HAIR = ["#ff8fbc", "#b8a2ff", "#e9e7f2", "#2c2333", "#ffae4a", "#7fd3ff", "#ff6b6b"];
const ANIME_EYES = ["#3fa9ff", "#ff5c9a", "#9b6bff", "#2fd08a", "#ffb03a", "#e0404a"];
const ANIME_OUTFIT = "#232848";
const ANIME_SKIN = "#f8dccb";
const ANIME_SKIN_GLOW = 0.22;

/** Shared geometry for the anime model (built on first use). */
class AnimeKit {
  geos: THREE.BufferGeometry[] = [];
  mats: THREE.Material[] = [];
  private g<T extends THREE.BufferGeometry>(x: T) {
    this.geos.push(x);
    return x;
  }
  private m<T extends THREE.Material>(x: T) {
    this.mats.push(x);
    return x;
  }
  head = this.g(new THREE.SphereGeometry(0.146, 32, 24));
  // Hair cap: the top 58% of a sphere, tilted back so it frames the face and covers the back of the head low.
  cap = this.g(new THREE.SphereGeometry(0.16, 32, 18, 0, Math.PI * 2, 0, Math.PI * 0.6));
  bang = this.g(new THREE.ConeGeometry(0.034, 0.115, 6));
  lock = this.g(new THREE.CapsuleGeometry(0.022, 0.14, 4, 8));
  backShort = this.g(new THREE.CapsuleGeometry(0.12, 0.1, 6, 14));
  backMid = this.g(new THREE.CapsuleGeometry(0.12, 0.2, 6, 14));
  backLong = this.g(new THREE.CapsuleGeometry(0.12, 0.46, 6, 14));
  tail = this.g(new THREE.CapsuleGeometry(0.048, 0.34, 6, 12));
  ahoge = this.g(new THREE.ConeGeometry(0.014, 0.1, 5));
  ribbon = this.g(new RoundedBoxGeometry(0.06, 0.04, 0.02, 1, 0.008));
  disc = this.g(new THREE.CircleGeometry(1, 24));
  lash = this.g(new RoundedBoxGeometry(1, 1, 1, 1, 0.25));
  neck = this.g(new THREE.CylinderGeometry(0.038, 0.044, 0.1, 12));
  torso = this.g(new RoundedBoxGeometry(0.31, 0.4, 0.2, 3, 0.085));
  bow = this.g(new RoundedBoxGeometry(0.075, 0.045, 0.025, 2, 0.012));
  belt = this.g(new RoundedBoxGeometry(0.3, 0.04, 0.21, 2, 0.015));
  hips = this.g(new RoundedBoxGeometry(0.27, 0.16, 0.19, 2, 0.06));
  skirt = this.g(new THREE.CylinderGeometry(0.16, 0.255, 0.25, 14, 1, true));
  trim = this.g(new THREE.CylinderGeometry(0.257, 0.257, 0.022, 14, 1, true));
  thigh = this.g(new THREE.CylinderGeometry(0.074, 0.058, 0.4, 14));
  shin = this.g(new THREE.CylinderGeometry(0.06, 0.046, 0.4, 14));
  boot = this.g(new RoundedBoxGeometry(0.1, 0.08, 0.21, 2, 0.03));
  upperArm = this.g(new THREE.CylinderGeometry(0.05, 0.044, 0.27, 12));
  foreArm = this.g(new THREE.CylinderGeometry(0.046, 0.038, 0.22, 12));
  cuff = this.g(new THREE.CylinderGeometry(0.048, 0.048, 0.03, 12));
  /** Cel shading: three flat light bands (lit, mid, shade), never too dark. */
  ramp = (() => {
    const t = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255, 205, 205, 205, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  })();
  toon(color: string, extra: THREE.MeshToonMaterialParameters = {}) {
    return this.m(new THREE.MeshToonMaterial({ color, gradientMap: this.ramp, ...extra }));
  }
  white = this.toon("#f3f2f7");
  tights = this.toon("#24222c");
  boots = this.toon("#33282e");
  skirtMat = this.toon("#2d335c", { side: THREE.DoubleSide });
  orange = this.toon(C_ORANGE);
  strip = this.g(new RoundedBoxGeometry(0.022, 1, 0.012, 1, 0.005));
  dark = this.m(new THREE.MeshBasicMaterial({ color: "#1a1420" }));
  eyeWhite = this.m(new THREE.MeshBasicMaterial({ color: "#ffffff" }));
  shine = this.m(new THREE.MeshBasicMaterial({ color: "#ffffff" }));
  mouth = this.m(new THREE.MeshBasicMaterial({ color: "#c2546a" }));
  blush = this.m(new THREE.MeshBasicMaterial({ color: "#ff8fa8", transparent: true, opacity: 0.45, depthWrite: false }));
  private irisMats = new Map<string, THREE.Material>();
  iris(color: string) {
    let mat = this.irisMats.get(color);
    if (!mat) {
      mat = this.m(new THREE.MeshBasicMaterial({ color }));
      this.irisMats.set(color, mat);
    }
    return mat;
  }
  dispose() {
    this.geos.forEach((x) => x.dispose());
    this.mats.forEach((x) => x.dispose());
    this.ramp.dispose();
  }
}

class BotMesh {
  group = new THREE.Group();
  bodyMat = new THREE.MeshStandardMaterial({ color: BOT_BODY, roughness: 0.7, emissive: C_GREEN, emissiveIntensity: 0 });
  headMat = new THREE.MeshStandardMaterial({ color: BOT_HEAD, roughness: 0.6, emissive: C_GREEN, emissiveIntensity: 0 });
  blob: THREE.Mesh;
  private body = new THREE.Group();
  private rigs: Partial<Record<BotStyle, Rig>> = {};
  private rig: Rig;
  private style: BotStyle = "dummy";
  /** Anime style: outfit / skin / hair (own materials, so they can glow per bot). */
  private aOutfit: THREE.MeshToonMaterial | null = null;
  private aSkin: THREE.MeshToonMaterial | null = null;
  private aHair: THREE.MeshToonMaterial | null = null;
  private hairColor = "";
  /* ---- gait (cosmetic: driven by how the bot actually moves on screen) ---- */
  private last = new THREE.Vector3();
  private lastT = -1;
  /** Smoothed horizontal speed (m/s), vertical speed, direction of travel in the bot's own frame. */
  private spd = 0;
  private vy = 0;
  private dirX = 1;
  private dirZ = 0;
  /** Smoothed velocity / acceleration in the bot's frame (for leaning into starts and counter-strafes). */
  private lvx = 0;
  private lvz = 0;
  private leanX = 0;
  private leanZ = 0;
  /** Stride amount 0..1. */
  private amp = 0;
  /** Gait cycle position 0..1 (left foot: 0 = touch-down; right foot half a cycle later). */
  private cyc = 0;
  private air = 0;
  private crouchAmt = 0;
  /** Hit reactions: the head snaps back on a headshot, the torso rocks on a body hit (decay to 0). */
  private flinchHead = 0;
  private flinchBody = 0;
  /** A non-lethal headshot marks the head gold until the bot dies: "one more". */
  private cracked = false;

  constructor(private scene: THREE.Scene, private a: Assets) {
    this.rig = this.buildDummy();
    this.rigs.dummy = this.rig;
    this.body.add(this.rig.root);
    this.group.add(this.body);
    this.blob = new THREE.Mesh(a.blobGeo, a.blobMat);
    this.blob.rotation.x = -Math.PI / 2;
    scene.add(this.group, this.blob);
    this.setStyle(a.botStyle);
    this.pose(0);
  }

  private static at(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    return m;
  }

  private static joint(geo: THREE.BufferGeometry, mat: THREE.Material, r: number, p: THREE.Vector3) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.setScalar(r);
    m.position.copy(p);
    return m;
  }

  /** The rifle, shouldered on the right along +z (shared by both styles). */
  private rifle(upper: THREE.Group) {
    const a = this.a, at = BotMesh.at;
    const rx = POSE.rifleX, ry = POSE.rifleY;
    const barrel = at(a.rifleBarrelGeo, a.gearMat, rx, ry + 0.012, 0.66);
    barrel.rotation.x = Math.PI / 2;
    const mag = at(a.rifleMagGeo, a.gearMat, rx, ry - 0.1, 0.3);
    mag.rotation.x = 0.25;
    const muzzle = at(a.rifleMuzzleGeo, a.gearMat, rx, ry + 0.012, 0.81);
    muzzle.rotation.x = Math.PI / 2;
    upper.add(at(a.rifleBodyGeo, a.gearMat, rx, ry, 0.3), barrel, muzzle, mag, at(a.rifleStockGeo, a.gearMat, rx, ry - 0.02, -0.02), at(a.rifleSightGeo, a.gearMat, rx, ry + 0.06, 0.2));
  }

  private buildDummy(): Rig {
    const a = this.a, at = BotMesh.at, joint = BotMesh.joint;
    const root = new THREE.Group(), legs = new THREE.Group(), upper = new THREE.Group();
    const leg: LegRig[] = [];
    for (let sd = 0; sd < 2; sd++) {
      const hip = POSE.hip[sd], knee = POSE.knee[sd], ankle = POSE.ankle[sd];
      const pad = new THREE.Mesh(a.padGeo, a.gearMat);
      const foot = at(a.footGeo, a.gearMat, ankle.x, 0.04, ankle.z + 0.035);
      const thigh = limb(new THREE.Mesh(a.thighGeo, this.bodyMat), hip, knee);
      const shin = limb(new THREE.Mesh(a.shinGeo, this.bodyMat), knee, ankle);
      legs.add(thigh, shin, pad, foot);
      leg.push({ thigh, shin, knee: pad, foot, l1: hip.distanceTo(knee) * LEG_SLACK, l2: knee.distanceTo(ankle) * LEG_SLACK });
      const sh = POSE.shoulder[sd], el = POSE.elbow[sd], wr = POSE.wrist[sd];
      upper.add(
        joint(a.jointGeo, this.bodyMat, 0.078, sh),
        limb(new THREE.Mesh(a.upperArmGeo, this.bodyMat), sh, el),
        joint(a.jointGeo, a.gearMat, 0.048, el),
        limb(new THREE.Mesh(a.foreArmGeo, this.bodyMat), el, wr),
        joint(a.jointGeo, a.gearMat, 0.05, wr),
      );
    }
    this.rifle(upper);
    upper.add(
      at(a.hipsGeo, this.bodyMat, 0, 0.93, 0),
      at(a.beltGeo, a.gearMat, 0, 1.03, 0),
      at(a.torsoGeo, this.bodyMat, 0, 1.26, 0),
      at(a.vestGeo, a.gearMat, 0, 1.28, 0),
      at(a.neckGeo, this.headMat, 0, 1.52, 0),
    );
    // Head tipped slightly toward the sights, visor wrapping the front.
    const head = new THREE.Group();
    head.add(new THREE.Mesh(a.headGeo, this.headMat));
    const visor = new THREE.Mesh(a.visorGeo, a.gearMat);
    visor.position.y = -0.004;
    head.add(visor);
    head.position.set(0.02, HEAD_Y - 0.01, 0.04);
    upper.add(head);
    root.add(legs, upper);
    return { root, upper, head, leg, mats: [] };
  }

  /** Original anime-style girl: big eyes, twin tails / ponytail / long / bob hair, sailor-style tactical outfit. */
  private buildAnime(): Rig {
    const a = this.a, k = a.anime(), at = BotMesh.at, joint = BotMesh.joint;
    const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
    this.hairColor = pick(ANIME_HAIR);
    const eyeColor = pick(ANIME_EYES);
    // Own (per-bot) cel-shaded materials so they can glow on hits. Skin has a warm self-light so it never reads grey.
    const outfit = (this.aOutfit = new THREE.MeshToonMaterial({ color: ANIME_OUTFIT, gradientMap: k.ramp, emissive: C_GREEN, emissiveIntensity: 0 }));
    const skin = (this.aSkin = new THREE.MeshToonMaterial({ color: ANIME_SKIN, gradientMap: k.ramp, emissive: "#ffb69a", emissiveIntensity: ANIME_SKIN_GLOW }));
    const hair = (this.aHair = new THREE.MeshToonMaterial({ color: this.hairColor, gradientMap: k.ramp, emissive: C_GREEN, emissiveIntensity: 0 }));
    const root = new THREE.Group(), legs = new THREE.Group(), upper = new THREE.Group();
    const leg: LegRig[] = [];
    for (let sd = 0; sd < 2; sd++) {
      const hip = POSE.hip[sd], knee = POSE.knee[sd], ankle = POSE.ankle[sd];
      const kneeBall = joint(a.jointGeo, k.tights, 0.058, knee);
      const foot = at(k.boot, k.boots, ankle.x, 0.04, ankle.z + 0.035);
      const thigh = limb(new THREE.Mesh(k.thigh, k.tights), hip, knee);
      const shin = limb(new THREE.Mesh(k.shin, k.boots), knee, ankle);
      legs.add(thigh, shin, kneeBall, foot);
      leg.push({ thigh, shin, knee: kneeBall, foot, l1: hip.distanceTo(knee) * LEG_SLACK, l2: knee.distanceTo(ankle) * LEG_SLACK });
      const sh = POSE.shoulder[sd], el = POSE.elbow[sd], wr = POSE.wrist[sd];
      const shIn = sh.clone().lerp(new THREE.Vector3(0, sh.y, 0), 0.12);
      const cuff = limb(new THREE.Mesh(k.cuff, k.white), wr.clone().lerp(el, 0.12), wr.clone().lerp(el, 0.02));
      upper.add(
        joint(a.jointGeo, outfit, 0.06, shIn),
        limb(new THREE.Mesh(k.upperArm, outfit), shIn, el),
        joint(a.jointGeo, outfit, 0.044, el),
        limb(new THREE.Mesh(k.foreArm, outfit), el, wr),
        cuff,
        joint(a.jointGeo, skin, 0.038, wr),
      );
    }
    this.rifle(upper);
    // Body: jacket, sailor collar with an orange bow, belt, pleated skirt with an orange hem.
    const skirt = at(k.skirt, k.skirtMat, 0, 0.9, 0);
    const trim = at(k.trim, k.orange, 0, 0.786, 0);
    upper.add(
      at(k.hips, k.tights, 0, 0.9, 0),
      skirt,
      trim,
      at(k.belt, k.boots, 0, 1.035, 0),
      at(k.torso, outfit, 0, 1.25, 0),
      at(k.neck, skin, 0, 1.51, 0.005),
    );
    const strip = (a: THREE.Vector3, b: THREE.Vector3) => {
      const m = new THREE.Mesh(k.strip, k.white);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      _seg.copy(b).sub(a);
      m.scale.y = _seg.length();
      m.quaternion.setFromUnitVectors(_up, _seg.normalize());
      upper.add(m);
    };
    // Sailor collar: white stripes running down to the bow.
    for (const s of [-1, 1]) {
      strip(new THREE.Vector3(s * 0.11, 1.46, 0.07), new THREE.Vector3(s * 0.012, 1.37, 0.108));
      const b = at(k.bow, k.orange, s * 0.035, 1.39, 0.108);
      b.rotation.z = s * 0.35;
      upper.add(b);
    }
    upper.add(at(k.ribbon, k.orange, 0, 1.385, 0.112));

    // Head: skin sphere, then the face drawn on its front (+z), then hair.
    const head = new THREE.Group();
    const R = 0.146;
    const skull = new THREE.Mesh(k.head, skin);
    skull.scale.set(1, 1.02, 0.97);
    head.add(skull);
    /** A flat shape lying on the face, at yaw / pitch (radians) from straight ahead. */
    const onFace = (mat: THREE.Material, yaw: number, pitch: number, w: number, h: number, lift: number, roll = 0, geo: THREE.BufferGeometry = k.disc) => {
      const m = new THREE.Mesh(geo, mat);
      const d = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      m.position.copy(d).multiplyScalar(R * 0.975 + lift);
      m.lookAt(d.multiplyScalar(2));
      m.rotateZ(roll);
      m.scale.set(w, h, geo === k.disc ? 1 : 0.004);
      head.add(m);
      return m;
    };
    for (const s of [-1, 1]) {
      const yaw = s * 0.37, pitch = -0.1;
      onFace(k.eyeWhite, yaw, pitch, 0.03, 0.04, 0.003);
      onFace(k.iris(eyeColor), yaw - s * 0.015, pitch - 0.01, 0.022, 0.031, 0.0045);
      onFace(k.dark, yaw - s * 0.015, pitch - 0.014, 0.011, 0.017, 0.0055);
      onFace(k.shine, yaw + s * 0.02, pitch + 0.08, 0.008, 0.008, 0.0065);
      // Upper lash line and brow.
      onFace(k.dark, yaw, pitch + 0.25, 0.072, 0.012, 0.004, -s * 0.12, k.lash);
      onFace(k.dark, yaw + s * 0.02, pitch + 0.52, 0.06, 0.008, 0.003, -s * 0.08, k.lash);
      onFace(k.blush, s * 0.62, -0.33, 0.03, 0.016, 0.004);
    }
    onFace(k.mouth, 0, -0.45, 0.014, 0.006, 0.003);
    // Hair cap, tilted back so the face shows.
    const cap = new THREE.Mesh(k.cap, hair);
    cap.rotation.x = -0.5;
    cap.position.set(0, 0.008, -0.004);
    head.add(cap);
    // Bangs: a fan of pointed strands over the forehead, ending just above the eyes.
    for (let i = 0; i < 7; i++) {
      const yaw = -0.95 + (i / 6) * 1.9;
      const bang = new THREE.Mesh(k.bang, hair);
      const r = 0.152;
      bang.position.set(Math.sin(yaw) * r * 0.97, 0.062 - Math.abs(yaw) * 0.02, Math.cos(yaw) * r * 0.95);
      bang.rotation.set(Math.PI + 0.3, yaw, (i % 2 ? 1 : -1) * 0.08);
      bang.scale.set(1, 0.9 + (i % 3) * 0.12, 0.7);
      head.add(bang);
    }
    // Side locks framing the face.
    for (const s of [-1, 1]) {
      const l = at(k.lock, hair, s * 0.128, -0.07, 0.055);
      l.rotation.z = s * 0.12;
      head.add(l);
    }
    // Ahoge: the single strand sticking up.
    const ah = at(k.ahoge, hair, 0.02, 0.18, 0.02);
    ah.rotation.set(-0.5, 0, -0.35);
    head.add(ah);
    const variant = Math.floor(Math.random() * 4);
    if (variant === 0) {
      // Twin tails with orange ribbons.
      head.add(at(k.backMid, hair, 0, -0.1, -0.06));
      for (const s of [-1, 1]) {
        const t = at(k.tail, hair, s * 0.19, -0.13, -0.06);
        t.rotation.z = s * 0.32;
        head.add(t, at(k.ribbon, k.orange, s * 0.145, 0.07, -0.05));
      }
    } else if (variant === 1) {
      // High ponytail.
      head.add(at(k.backShort, hair, 0, -0.06, -0.07));
      const t = at(k.tail, hair, 0, -0.1, -0.2);
      t.rotation.x = 0.4;
      head.add(t, at(k.ribbon, k.orange, 0, 0.08, -0.15));
    } else if (variant === 2) {
      // Long straight hair down the back.
      head.add(at(k.backLong, hair, 0, -0.24, -0.075));
    } else {
      // Short bob.
      const b = at(k.backShort, hair, 0, -0.05, -0.04);
      b.scale.set(1.25, 1, 0.95);
      head.add(b);
    }
    // Squash the back hair pieces a little front-to-back so they hug the head.
    head.children.forEach((c) => {
      const m = c as THREE.Mesh;
      if (m.geometry === k.backShort || m.geometry === k.backMid || m.geometry === k.backLong) {
        m.scale.z *= 0.68;
        m.scale.x *= 1.15;
      }
    });
    head.position.set(0.02, HEAD_Y - 0.01, 0.04);
    upper.add(head);
    root.add(legs, upper);
    return { root, upper, head, leg, mats: [outfit, skin, hair] };
  }

  private setStyle(style: BotStyle) {
    if (style === this.style && this.rigs[style]) return;
    if (!this.rigs[style]) {
      const r = style === "anime" ? this.buildAnime() : this.buildDummy();
      this.rigs[style] = r;
      this.body.add(r.root);
    }
    this.style = style;
    for (const s of Object.keys(this.rigs) as BotStyle[]) this.rigs[s]!.root.visible = s === style;
    this.rig = this.rigs[style]!;
    const was = this.cracked;
    this.cracked = !was;
    this.setCracked(was);
    this.pose(0);
  }

  /** Feet at (x, y, z), turned to face (tx, tz): the player (the origin unless given). */
  place(x: number, y: number, z: number, tx = 0, tz = 0) {
    if (this.a.botStyle !== this.style) this.setStyle(this.a.botStyle);
    this.group.position.set(x, y, z);
    this.blob.position.set(x, 0.01, z);
    this.blob.scale.setScalar(1 - Math.min(0.5, y * 0.4));
    // Face the player: the rifle points at the camera.
    const yaw = Math.atan2(tx - x, tz - z);
    this.body.rotation.y = yaw;
    this.stride(x, y, z, yaw);
  }

  /** Measures how the bot moved since last frame (in its own facing frame) and advances the leg cycle. */
  private stride(x: number, y: number, z: number, yaw: number) {
    const now = performance.now() / 1000;
    const dt = this.lastT < 0 ? 0 : Math.min(0.1, now - this.lastT);
    this.lastT = now;
    const dx = x - this.last.x, dy = y - this.last.y, dz = z - this.last.z;
    this.last.set(x, y, z);
    // Teleports (respawns, pop-up bots, first frame): no step.
    if (dt <= 0 || Math.hypot(dx, dz) > 1.2 || Math.abs(dy) > 1) {
      if (dt > 0) this.spd = this.lvx = this.lvz = this.leanX = this.leanZ = 0;
      this.pose(0);
      return;
    }
    const vx = dx / dt, vz = dz / dt;
    const sp = Math.hypot(vx, vz);
    const k = 1 - Math.exp(-dt * 16);
    this.spd += (sp - this.spd) * k;
    this.vy += (dy / dt - this.vy) * k;
    // Into the bot's frame: local +x = its right side, local +z = toward the player.
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = vx * c - vz * s, lz = vx * s + vz * c;
    const kv = 1 - Math.exp(-dt * 10);
    const plx = this.lvx, plz = this.lvz;
    this.lvx += (lx - this.lvx) * kv;
    this.lvz += (lz - this.lvz) * kv;
    // Lean: a little into the direction of travel, more into acceleration (starts, counter-strafes).
    const ax = (this.lvx - plx) / dt, az = (this.lvz - plz) / dt;
    const tX = Math.max(-0.05, Math.min(0.05, this.lvx * 0.004 + ax * 0.0035));
    const tZ = Math.max(-0.05, Math.min(0.05, this.lvz * 0.006 + az * 0.0035));
    const kl = 1 - Math.exp(-dt * 8);
    this.leanX += (tX - this.leanX) * kl;
    this.leanZ += (tZ - this.leanZ) * kl;
    if (sp > 0.3) {
      const kd = 1 - Math.exp(-dt * 12);
      this.dirX += (lx / sp - this.dirX) * kd;
      this.dirZ += (lz / sp - this.dirZ) * kd;
      const n = Math.hypot(this.dirX, this.dirZ) || 1;
      this.dirX /= n;
      this.dirZ /= n;
    }
    this.pose(dt);
  }

  /**
   * Leg pose. Each foot alternates a stance phase (planted: slides back under the body at exactly the ground
   * speed, so it never skates) and a swing phase (lifts in an arc, heel first, and reaches forward). Side
   * steps cross in front; the pelvis sways and twists, the body bobs on each footfall and leans into
   * acceleration. Knees are solved with two-bone IK, so crouching is a real squat.
   */
  private pose(dt: number) {
    const R = this.rig;
    const crouch = this.crouchAmt;
    const drop = CROUCH_DROP * crouch;
    const target = Math.min(1, this.spd / 1.1);
    this.amp += (target - this.amp) * (1 - Math.exp(-dt * (target > this.amp ? 12 : 7)));
    if (this.amp < 0.01 && target === 0) this.amp = 0;
    const sideW = Math.abs(this.dirX), fwdW = Math.abs(this.dirZ);
    const run = Math.max(0, Math.min(1, (this.spd - 1.8) / 3));
    // Cadence (cycles per second): side steps are quicker and shorter than running forward.
    const freq = (1.3 + 0.2 * this.spd + (0.5 + 0.18 * this.spd) * sideW) * (1 + 0.2 * crouch);
    this.cyc = (this.cyc + freq * dt) % 1;
    // Running: feet spend less of the cycle on the ground.
    const duty = 0.62 - 0.2 * run;
    // Half the distance a planted foot travels (ground-locked), capped so huge speeds don't over-stretch.
    const half = Math.min(0.32 - 0.05 * sideW, (this.spd * duty) / (2 * freq)) * (1 - 0.3 * crouch);
    const liftH = this.amp * (0.075 + 0.1 * run) * (1 - 0.35 * sideW) * (1 - 0.4 * crouch);
    const airTarget = Math.abs(this.vy) > 0.5 ? 1 : 0;
    this.air += (airTarget - this.air) * (1 - Math.exp(-dt * 12));

    // Body: bob down on each footfall (twice per cycle), lean, hit flinch.
    const footfall = 0.5 + 0.5 * Math.cos(Math.PI * 4 * (this.cyc - duty / 2));
    // Running sits a touch lower (bent knees), then bobs on each footfall.
    const bob = -this.amp * (0.012 + 0.028 * run) * footfall - 0.02 * run * this.amp;
    R.upper.position.y = -drop + bob;
    this.flinchHead = Math.max(0, this.flinchHead - dt * 4.5);
    this.flinchBody = Math.max(0, this.flinchBody - dt * 6);
    const fh = this.flinchHead * this.flinchHead * (3 - 2 * this.flinchHead);
    const fb = this.flinchBody * this.flinchBody * (3 - 2 * this.flinchBody);
    R.head.rotation.x = 0.14 - 0.75 * fh;
    R.head.rotation.z = -0.1 + 0.25 * fh;
    R.upper.rotation.x = this.leanZ * this.amp - 0.07 * fh - 0.05 * fb;
    R.upper.rotation.z = -this.leanX * this.amp;
    // Pelvis twist and side-to-side shift over the planted foot (mostly when running forward/back).
    const twist = 0.16 * this.amp * fwdW * Math.sin(Math.PI * 2 * this.cyc);
    const sway = 0.022 * this.amp * Math.cos(Math.PI * 2 * this.cyc);

    for (let i = 0; i < 2; i++) {
      const L = R.leg[i];
      const out = i === 0 ? -1 : 1;
      const p = (this.cyc + i * 0.5) % 1;
      let along: number, lift: number, pitch: number, cross = 0;
      if (p < duty) {
        // Stance: planted, moving back under the body. Heel strike, then roll onto the toes.
        const t = p / duty;
        along = half * (1 - 2 * t);
        lift = 0;
        pitch = fwdW * (t < 0.18 ? -0.28 * (1 - t / 0.18) : t > 0.75 ? 0.45 * ((t - 0.75) / 0.25) : 0);
      } else {
        // Swing: heel kicks up behind first, then the foot reaches forward and settles.
        const t = (p - duty) / (1 - duty);
        const e = Math.pow(t, 1.25);
        along = half * (-1 + 2 * e * e * (3 - 2 * e));
        lift = liftH * Math.sin(Math.PI * Math.pow(t, 0.75));
        pitch = fwdW * (0.45 * (1 - t) - 0.2 * Math.max(0, t - 0.7) / 0.3);
        // Side steps: the swinging foot passes in front of the planted one.
        cross = sideW * 0.13 * Math.sin(Math.PI * t) * this.amp;
      }
      // Hip joint: pelvis twist around the spine, sway, then the upper body's bob and lean.
      const hip = POSE.hip[i];
      const ct = Math.cos(twist), st = Math.sin(twist);
      _hip.set(hip.x * ct + hip.z * st + sway, hip.y, -hip.x * st + hip.z * ct);
      _hip.applyEuler(R.upper.rotation).add(R.upper.position);
      _ank.copy(POSE.ankle[i]);
      // Crouched: feet a bit wider; side steps keep the feet a touch wider too.
      _ank.x += out * (0.05 * crouch + 0.3 * half * sideW);
      _ank.x += this.dirX * along;
      _ank.z += this.dirZ * along + cross;
      _ank.y += lift;
      // In the air: legs tuck up.
      _ank.y += 0.2 * this.air;
      _ank.z += 0.06 * this.air;
      // Knee: law of cosines, bent forward (and slightly outward).
      _d.copy(_ank).sub(_hip);
      const dist = Math.min(L.l1 + L.l2 - 1e-3, Math.max(0.05, _d.length()));
      _d.normalize();
      const a = (L.l1 * L.l1 - L.l2 * L.l2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, L.l1 * L.l1 - a * a));
      _bend.set(out * 0.25, 0, 1);
      _bend.addScaledVector(_d, -_bend.dot(_d)).normalize();
      _knee.copy(_hip).addScaledVector(_d, a).addScaledVector(_bend, h);
      _ank.copy(_hip).addScaledVector(_d, dist);
      limb(L.thigh, _hip, _knee);
      limb(L.shin, _knee, _ank);
      if (this.style === "dummy") L.knee.position.copy(_knee).addScaledVector(_bend, 0.075);
      else L.knee.position.copy(_knee);
      L.foot.position.set(_ank.x, _ank.y - 0.06, _ank.z + 0.035);
      L.foot.rotation.x = pitch * this.amp + 0.25 * this.air;
    }
  }

  set visible(v: boolean) {
    this.group.visible = this.blob.visible = v;
  }

  setCrouch(c: number) {
    if (c === this.crouchAmt) return;
    this.crouchAmt = c;
    // Hips drop and the knees bend to match (the leg pose is solved, not squashed).
    this.pose(0);
  }

  flinch(head: boolean) {
    if (head) this.flinchHead = 1;
    else this.flinchBody = 1;
  }

  setCracked(on: boolean) {
    if (on === this.cracked) return;
    this.cracked = on;
    // Dummy: tint the helmet (an emissive glow alone washes out to white on the light helmet).
    this.headMat.color.set(on ? "#e9a62c" : BOT_HEAD);
    this.headMat.emissive.set(on ? C_GOLD : C_GREEN);
    if (!on) this.headMat.emissiveIntensity = 0;
    // Anime: the hair turns gold.
    if (this.aHair) {
      this.aHair.color.set(on ? "#ffc23d" : this.hairColor);
      this.aHair.emissive.set(on ? C_GOLD : C_GREEN);
      if (!on) this.aHair.emissiveIntensity = 0;
    }
  }

  glow(body: number, head: number) {
    const base = this.cracked ? 0.28 + 0.14 * Math.sin(performance.now() / 110) : 0;
    const h = Math.max(head, base);
    this.bodyMat.emissiveIntensity += (body - this.bodyMat.emissiveIntensity) * 0.5;
    this.headMat.emissiveIntensity += (h - this.headMat.emissiveIntensity) * 0.5;
    if (this.aOutfit && this.aSkin && this.aHair) {
      this.aOutfit.emissiveIntensity += (body * 0.8 - this.aOutfit.emissiveIntensity) * 0.5;
      this.aSkin.emissiveIntensity += (ANIME_SKIN_GLOW + head * 0.3 - this.aSkin.emissiveIntensity) * 0.5;
      this.aHair.emissiveIntensity += (h - this.aHair.emissiveIntensity) * 0.5;
    }
  }

  dispose() {
    this.scene.remove(this.group, this.blob);
    this.bodyMat.dispose();
    this.headMat.dispose();
    for (const r of Object.values(this.rigs)) r?.mats.forEach((m) => m.dispose());
  }
}

/* ------------------------------------------------------------------ */
/* Player movement (CS-style: friction, ground accel, air strafing)    */
/* ------------------------------------------------------------------ */

const PLAYER_HALF = 16 * U;
const STAND_H = 72 * U;
const CROUCH_H = 54 * U;
const EYE_STAND = 64 * U;
const EYE_CROUCH = 46 * U;
const STAMINA_MAX = 80;
const STAMINA_RECOVER = 60;
const STAMINA_JUMP_COST = 0.08;
const STAMINA_LAND_COST = 0.05;
const DUCK_SPEED = 8; // full crouch in ~0.125 s
/** Feet tuck when crouching in the air; tuned so crouch-jumps clear ~65u like CS (vs ~56u standing). */
const AIR_DUCK_TUCK = 9 * U;

const CLIMB = [0, 0.9, 1.3, 1.5, 1.5, 1.35, 1.15, 0.95, 0.8, 0.6];
const RECOIL_RECOVER = 14; // spray-pattern steps recovered per second once you stop firing
// Aim punch recovery (CS-style): the punch shrinks straight back toward the centre,
// exponentially plus a small linear term, instead of retracing the spray pattern.
const PUNCH_DECAY_EXP = 6;
const PUNCH_DECAY_LIN = 2; // degrees per second
const VIEW_PUNCH_SCALE = 0.45; // the view shows ~45% of where bullets go

function dotTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.45, "rgba(255,255,255,1)");
  grd.addColorStop(0.55, "rgba(0,0,0,0.9)");
  grd.addColorStop(0.75, "rgba(0,0,0,0.5)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Hollow ring sprite for the real pattern's dots, so your bullet holes stay visible inside them. */
function ringTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.strokeStyle = "#fff";
  g.lineWidth = 7;
  g.beginPath();
  g.arc(32, 32, 26, 0, Math.PI * 2);
  g.stroke();
  return new THREE.CanvasTexture(c);
}

interface ShotFx {
  obj: THREE.Sprite | THREE.Line;
  t: number;
  life: number;
}

/**
 * Real CS2 AK-47 spray pattern: where bullet 1..30 lands when you hold still, [right, up], before AK_PATTERN_SCALE.
 * Shape: measured from a CS2 wall spray (CSGODOT, reference/spray_patterns/ak47.csv, stored with a 16° climb).
 * Size: the real climb is 11.73°, from the Artanis-RCS in-game compensation table (2.45 counts per unit × 0.022°
 * per count). The two sources agree bullet by bullet once scaled (bullet 10: 1.60°/9.69° vs 1.54°/9.63°).
 */
const AK_PATTERN: [number, number][] = [
  [0, 0], [0.2542, 0.5055], [0.0026, 1.9531], [0.1631, 4.1515], [0.2486, 6.6113],
  [-0.6829, 8.7215], [-1.2827, 10.7515], [-2.2181, 12.1975], [-1.1087, 13.6378], [2.1886, 13.2109],
  [3.723, 13.6369], [2.7059, 14.2266], [3.8886, 14.3145], [5.9126, 14.1398], [6.1727, 14.3118],
  [3.3799, 14.6579], [1.5985, 14.9092], [-1.2866, 15.6732], [0.5849, 15.3154], [-2.3846, 14.9888],
  [-3.9969, 14.8236], [-2.7158, 14.9087], [-2.1334, 15.3312], [-1.619, 16.0], [-3.0688, 15.6754],
  [-3.3915, 15.7553], [-1.8675, 15.7581], [0.4809, 15.5221], [3.8084, 14.6595], [5.0675, 14.398],
];
const AK_PATTERN_SCALE = 11.73 / 16;

/** Spray offset in degrees [pitch up, yaw] for shot index i (fractional allowed). First shot is always 0. */
function recoilAt(i: number, w: string): [number, number] {
  if (w === "ak") {
    const last = AK_PATTERN.length - 1;
    const pt = (n: number): [number, number] => {
      const [x, y] = AK_PATTERN[Math.min(last, Math.max(0, n))];
      return [y * AK_PATTERN_SCALE, x * AK_PATTERN_SCALE];
    };
    const a = Math.floor(i), k = i - a;
    const [p0, y0] = pt(a);
    if (k === 0) return [p0, y0];
    const [p1, y1] = pt(a + 1);
    return [p0 + (p1 - p0) * k, y0 + (y1 - y0) * k];
  }
  const f = weaponStats(w);
  const at = (n: number): [number, number] => {
    let p = 0;
    for (let k = 0; k < Math.min(n, CLIMB.length); k++) p += CLIMB[k];
    if (n > CLIMB.length) p += (n - CLIMB.length) * 0.15;
    const y = n >= 4 ? f.h * Math.sin((n - 4) * 0.55) * Math.min(1, (n - 3) / 4) : 0;
    return [p * f.v, y];
  };
  const a = Math.floor(i), b = a + 1, k = i - a;
  const [p0, y0] = at(a);
  if (k === 0) return [p0, y0];
  const [p1, y1] = at(b);
  return [p0 + (p1 - p0) * k, y0 + (y1 - y0) * k];
}

const STEP_H = 18 * U;
const STOP_SPEED = 80 * U;
const FRICTION = 5.2;
const ACCEL = 5.5;
const AIR_ACCEL = 12;
const AIR_CAP = 30 * U;

export interface MoveInput {
  f: boolean;
  b: boolean;
  l: boolean;
  r: boolean;
  jump: boolean;
  crouch: boolean;
  walk: boolean;
  /** Weapon run speed in m/s. */
  maxSpeed: number;
  /** Overwatch-style movement instead of CS. */
  ow?: boolean;
}

/* Overwatch-style movement: one base speed for everyone, near-instant start and stop, real air control. */
const OW_SPEED = 5.5;
const OW_CROUCH_SPEED = 3;
const OW_ACCEL = 110; // m/s²: full speed in ~0.05 s
const OW_AIR_ACCEL = 34;
const OW_GRAVITY = 17.5;
const OW_JUMP_V = 6.1; // ~1.06 m hop

interface MoveSpec {
  spawn: [number, number, number];
  bounds: { x: [number, number]; z: [number, number] };
  colliders: () => THREE.Box3[];
}

class Player {
  pos = new THREE.Vector3();
  prevEye = new THREE.Vector3();
  eye = new THREE.Vector3();
  vel = new THREE.Vector3();
  onGround = true;
  crouch = 0;
  stamina = 0;
  private wish = new THREE.Vector3();

  reset(spawn: [number, number, number]) {
    this.pos.set(...spawn);
    this.vel.set(0, 0, 0);
    this.onGround = true;
    this.crouch = 0;
    this.stamina = 0;
    this.updateEye();
    this.prevEye.copy(this.eye);
  }

  private height() {
    return STAND_H + (CROUCH_H - STAND_H) * this.crouch;
  }

  private updateEye() {
    this.eye.set(this.pos.x, this.pos.y + EYE_STAND + (EYE_CROUCH - EYE_STAND) * this.crouch, this.pos.z);
  }

  private overlaps(b: THREE.Box3, y = this.pos.y) {
    const p = this.pos;
    return (
      p.x + PLAYER_HALF > b.min.x && p.x - PLAYER_HALF < b.max.x &&
      p.z + PLAYER_HALF > b.min.z && p.z - PLAYER_HALF < b.max.z &&
      y + this.height() > b.min.y && y < b.max.y
    );
  }

  private supported(boxes: THREE.Box3[]) {
    if (this.pos.y <= 1e-4) return true;
    const p = this.pos;
    return boxes.some(
      (b) =>
        Math.abs(b.max.y - p.y) < 0.02 &&
        p.x + PLAYER_HALF > b.min.x && p.x - PLAYER_HALF < b.max.x &&
        p.z + PLAYER_HALF > b.min.z && p.z - PLAYER_HALF < b.max.z,
    );
  }

  private accelerate(wishSpeed: number, accel: number, cap: number, dt: number) {
    const cur = this.vel.x * this.wish.x + this.vel.z * this.wish.z;
    const add = Math.min(wishSpeed, cap) - cur;
    if (add <= 0) return;
    const a = Math.min(accel * dt * wishSpeed, add);
    this.vel.x += this.wish.x * a;
    this.vel.z += this.wish.z * a;
  }

  private moveAxis(axis: "x" | "z", delta: number, boxes: THREE.Box3[]) {
    if (!delta) return;
    this.pos[axis] += delta;
    for (const b of boxes) {
      if (!this.overlaps(b)) continue;
      // Step up onto low ledges (CS stepsize 18u), if there's headroom.
      const rise = b.max.y - this.pos.y;
      if (this.onGround && rise > 0 && rise <= STEP_H && !boxes.some((o) => o !== b && this.overlaps(o, b.max.y))) {
        this.pos.y = b.max.y;
        continue;
      }
      this.pos[axis] = delta > 0 ? b.min[axis] - PLAYER_HALF - 1e-4 : b.max[axis] + PLAYER_HALF + 1e-4;
      this.vel[axis] = 0;
    }
  }

  tick(dt: number, input: MoveInput, yaw: number, spec: MoveSpec) {
    const boxes = spec.colliders();
    this.prevEye.copy(this.eye);
    const wasGround = this.onGround;

    // Stamina recovers at sv_staminarecoveryrate (60/s).
    this.stamina = Math.max(0, this.stamina - STAMINA_RECOVER * dt);

    // Crouch in/out. On the ground the head drops; in the air the feet tuck up (crouch-jump).
    const target = input.crouch ? 1 : 0;
    const step = dt * DUCK_SPEED;
    const before = this.crouch;
    // Only move when the target differs (the old version nudged up every tick at rest, making the view bob).
    if (target > before) this.crouch = Math.min(1, before + step);
    else if (target < before) this.crouch = Math.max(0, before - step);
    const dCrouch = this.crouch - before;
    if (dCrouch !== 0 && !this.onGround) this.pos.y += dCrouch * AIR_DUCK_TUCK;
    if (dCrouch < 0 && boxes.some((b) => this.overlaps(b))) {
      // No headroom to stand up: stay crouched.
      if (!this.onGround) this.pos.y -= dCrouch * AIR_DUCK_TUCK;
      this.crouch = before;
    }
    if (this.pos.y < 0) this.pos.y = 0;

    this.onGround = this.vel.y <= 0 && this.supported(boxes);

    // Wish direction from WASD relative to view yaw.
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const fwd = (input.f ? 1 : 0) - (input.b ? 1 : 0);
    const side = (input.r ? 1 : 0) - (input.l ? 1 : 0);
    this.wish.set(fx * fwd + rx * side, 0, fz * fwd + rz * side);
    const hasWish = this.wish.lengthSq() > 0;
    if (hasWish) this.wish.normalize();
    if (input.ow) return this.tickOw(dt, input, hasWish, boxes, spec);
    const staminaScale = (100 - this.stamina) / 100;
    const maxSpeed = input.maxSpeed * (this.crouch > 0.5 ? 0.34 : input.walk ? 0.52 : 1) * (this.onGround ? staminaScale : 1);

    if (this.onGround) {
      if (input.jump) {
        // Jumping while tired gives a lower hop, then costs more stamina.
        this.vel.y = JUMP_V * staminaScale;
        this.stamina = Math.min(STAMINA_MAX, this.stamina + STAMINA_JUMP_COST * (JUMP_V / U));
        this.onGround = false;
      } else {
        const speed = Math.hypot(this.vel.x, this.vel.z);
        if (speed > 0) {
          const drop = Math.max(speed, STOP_SPEED) * FRICTION * dt;
          const k = Math.max(0, speed - drop) / speed;
          this.vel.x *= k;
          this.vel.z *= k;
        }
        if (hasWish) this.accelerate(maxSpeed, ACCEL, maxSpeed, dt);
      }
    }
    if (!this.onGround) {
      if (hasWish) this.accelerate(maxSpeed, AIR_ACCEL, AIR_CAP, dt);
      this.vel.y -= GRAVITY * dt;
    }

    this.moveAxis("x", this.vel.x * dt, boxes);
    this.moveAxis("z", this.vel.z * dt, boxes);

    // Vertical: land on floor / box tops, bonk on ceilings.
    const prevY = this.pos.y;
    const fallSpeed = -this.vel.y;
    this.pos.y += this.vel.y * dt;
    let landed = false;
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      landed = this.vel.y < 0;
      this.vel.y = 0;
    }
    for (const b of boxes) {
      if (!this.overlaps(b)) continue;
      if (this.vel.y <= 0 && prevY >= b.max.y - 0.05) {
        this.pos.y = b.max.y;
        landed = landed || this.vel.y < 0;
        this.vel.y = 0;
      } else if (this.vel.y > 0) {
        this.pos.y = b.min.y - this.height() - 1e-4;
        this.vel.y = 0;
      }
    }
    if (landed && !wasGround) {
      // Landing costs stamina proportional to fall speed (sv_staminalandcost).
      this.stamina = Math.min(STAMINA_MAX, this.stamina + STAMINA_LAND_COST * (fallSpeed / U));
    }

    this.clampBounds(spec);
  }

  private clampBounds(spec: MoveSpec) {
    const { x, z } = spec.bounds;
    this.pos.x = Math.max(x[0] + PLAYER_HALF, Math.min(x[1] - PLAYER_HALF, this.pos.x));
    this.pos.z = Math.max(z[0] + PLAYER_HALF, Math.min(z[1] - PLAYER_HALF, this.pos.z));
    this.updateEye();
  }

  /** Overwatch-style: velocity snaps to where you want to go (no sliding, no counter-strafe needed). */
  private tickOw(dt: number, input: MoveInput, hasWish: boolean, boxes: THREE.Box3[], spec: MoveSpec) {
    this.stamina = 0;
    const speed = this.crouch > 0.5 ? OW_CROUCH_SPEED : input.walk ? OW_SPEED * 0.52 : OW_SPEED;
    const tx = hasWish ? this.wish.x * speed : 0;
    const tz = hasWish ? this.wish.z * speed : 0;
    const steer = (accel: number) => {
      const dx = tx - this.vel.x, dz = tz - this.vel.z;
      const d = Math.hypot(dx, dz);
      const step = accel * dt;
      if (d <= step) {
        this.vel.x = tx;
        this.vel.z = tz;
      } else {
        this.vel.x += (dx / d) * step;
        this.vel.z += (dz / d) * step;
      }
    };
    if (this.onGround) {
      steer(OW_ACCEL);
      if (input.jump) {
        this.vel.y = OW_JUMP_V;
        this.onGround = false;
      }
    } else if (hasWish) steer(OW_AIR_ACCEL);
    if (!this.onGround) this.vel.y -= OW_GRAVITY * dt;

    this.moveAxis("x", this.vel.x * dt, boxes);
    this.moveAxis("z", this.vel.z * dt, boxes);
    const prevY = this.pos.y;
    this.pos.y += this.vel.y * dt;
    if (this.pos.y <= 0) {
      this.pos.y = 0;
      this.vel.y = 0;
    }
    for (const b of boxes) {
      if (!this.overlaps(b)) continue;
      if (this.vel.y <= 0 && prevY >= b.max.y - 0.05) {
        this.pos.y = b.max.y;
        this.vel.y = 0;
      } else if (this.vel.y > 0) {
        this.pos.y = b.min.y - this.height() - 1e-4;
        this.vel.y = 0;
      }
    }
    this.clampBounds(spec);
  }
}

/** Small walkable square for the fixed-position drills (centred on the original spot). */
const DRILL_ZONE = 1.25;
function drillZone(): MoveSpec {
  return { spawn: [0, 0, 0], bounds: { x: [-DRILL_ZONE, DRILL_ZONE], z: [-DRILL_ZONE, DRILL_ZONE] }, colliders: () => [] };
}

/* ------------------------------------------------------------------ */
/* Scenarios                                                           */
/* ------------------------------------------------------------------ */

type Sfx = "track" | "trackHead" | "hit" | "head" | "body" | "shot" | "ui" | "headHit" | "bodyHit";

interface CrumbleSpec {
  kind: "bot" | "ball";
  /** Bot: feet position. Ball: centre. */
  x: number;
  y: number;
  z: number;
  crouch?: number;
  /** Headshot kill: the head bursts gold, the body collapses. */
  head?: boolean;
  /** Ball radius. */
  radius?: number;
  /** Bot body colour or ball colour. */
  color: string;
}

interface ScenarioCtx {
  scene: THREE.Scene;
  assets: Assets;
  rng: Rng;
  difficulty: Difficulty;
  sfx: (k: Sfx) => void;
  pop: (pos: THREE.Vector3, color: string, size: number) => void;
  /** Kill effect: the target freezes white for a beat (hit stop), then crumbles into voxels. */
  crumble: (c: CrumbleSpec) => void;
  /** Range config (Range mode only). */
  range?: RangeConfig;
  /** Report a kill (for the kill feed). */
  kill?: (head: boolean, distance: number) => void;
  /** In-world panel button pressed (Range). */
  rangeAction?: (action: string) => void;
  /** Movement feel the bots copy (Strafe). */
  feel?: "cs" | "ow";
  /** The gun right now: speed and max speed (u/s), and whether a shot would be accurate (Counter-strafe). */
  gun?: () => { speed: number; max: number; accurate: boolean };
  /** A small burst of sparks (non-lethal headshots). */
  spark?: (x: number, y: number, z: number, color: string, n: number) => void;
}

interface Scenario {
  readonly clickToShoot: boolean;
  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3): void;
  shoot(o: THREE.Vector3, d: THREE.Vector3): void;
  render(alpha: number, live: boolean): void;
  /** Called once per simulated second; returns that second's timeline value. */
  sampleSecond(): number;
  live(): {
    score: number;
    accuracy: number;
    hits: number;
    onTarget: boolean;
    headshots?: number;
    lives?: number;
    /** A short verdict on the last shot or spray, shown under the crosshair. */
    callout?: { id: number; ok: boolean; text: string };
  };
  result(): Partial<TrainerResult>;
  dispose(): void;
  /** Present when the player can walk around (WASD). */
  readonly movement?: MoveSpec;
  /** Real weapon behaviour: fire rate, auto/semi, recoil, moving inaccuracy (Arena, Range). */
  readonly weapons?: boolean;
  /** The drill's own gun, whatever the player picked (Spray, Counter-strafe: AK-47). */
  readonly forceWeapon?: WeaponId;
  /** CS2 gun feel on, whatever the settings say: recoil, moving inaccuracy, CS movement. */
  readonly forceGunFeel?: boolean;
  /** The drill draws its own bullet holes, so the engine's impact dots stay off (Spray). */
  readonly ownBulletHoles?: boolean;
  /** Half-size of the small walkable zone drawn on the floor (fixed-position drills). */
  readonly zoneHalf?: number;
  /** Ends the run early when true (e.g. a kill challenge is cleared). */
  done?(): boolean;
  configure?(cfg: RangeConfig): void;
  setDifficulty?(d: Difficulty): void;
  respawnAll?(): void;
  /** Hide the room walls and pull the fog in (open field). */
  readonly openWorld?: boolean;
  /** Clicks on in-world UI (checked before inaccuracy is applied; returns true if consumed). */
  ui?(o: THREE.Vector3, d: THREE.Vector3): boolean;
  /** Bot positions relative to the player's view, for the HUD radar (units of 24 m). */
  radar?(px: number, pz: number, yaw: number): { x: number; y: number }[];
  /** Night sky on/off (scenarios with their own walls hide them). */
  setSky?(on: boolean): void;
}

/* ---------- Tracking ---------- */

const TRACKING: Record<Difficulty, StrafeProfile & { distance: number }> = {
  easy: { distance: 8, bound: 2.2, maxSpeed: 130 * U, accel: 14, minInterval: 0.45, maxInterval: 1.2, stopChance: 0.12, jumpChance: 0 },
  medium: { distance: 10, bound: 2.8, maxSpeed: 215 * U, accel: 26, minInterval: 0.25, maxInterval: 0.85, stopChance: 0.15, jumpChance: 0 },
  hard: { distance: 11, bound: 3.2, maxSpeed: 250 * U, accel: 38, minInterval: 0.12, maxInterval: 0.6, stopChance: 0.18, jumpChance: 0.12 },
};

class TrackingScenario implements Scenario {
  readonly clickToShoot = false;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: StrafeProfile & { distance: number };
  private bot: StrafeBot;
  private mesh: BotMesh;
  private time = 0;
  private onTime = 0;
  private headTime = 0;
  private streak = 0;
  private longest = 0;
  private secTicks = 0;
  private secHits = 0;
  private onTarget = false;
  private onHead = false;

  constructor(private c: ScenarioCtx) {
    this.p = TRACKING[c.difficulty];
    this.bot = new StrafeBot(this.p, c.rng);
    this.mesh = new BotMesh(c.scene, c.assets);
    this.mesh.place(0, 0, -this.p.distance);
  }

  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3) {
    this.bot.tick(dt);
    this.time += dt;
    const hit = hitBot(o, d, this.bot.x, this.bot.y, -this.p.distance);
    this.onHead = hit === "head";
    this.onTarget = hit !== null;
    this.secTicks++;
    if (this.onTarget) {
      this.onTime += dt;
      this.streak += dt;
      this.longest = Math.max(this.longest, this.streak);
      this.secHits++;
    } else this.streak = 0;
    if (this.onHead) this.headTime += dt;
  }

  shoot() {}

  render(alpha: number, live: boolean) {
    const b = this.bot;
    this.mesh.place(b.prevX + (b.x - b.prevX) * alpha, b.prevY + (b.y - b.prevY) * alpha, -this.p.distance);
    const body = live && this.onTarget ? 0.35 : 0;
    this.mesh.glow(body, live && this.onHead ? 0.9 : body);
    if (live && this.onTarget) this.c.sfx(this.onHead ? "trackHead" : "track");
  }

  sampleSecond() {
    const v = this.secTicks ? this.secHits / this.secTicks : 0;
    this.secTicks = this.secHits = 0;
    return Math.round(v * 1000) / 1000;
  }

  private score() {
    // 100 pts/s on body, 4x on head (CS headshot multiplier).
    return (this.onTime - this.headTime + this.headTime * 4) * 100;
  }

  live() {
    return { score: Math.round(this.score()), accuracy: this.time ? this.onTime / this.time : 0, hits: 0, onTarget: this.onTarget };
  }

  result(): Partial<TrainerResult> {
    return {
      score: Math.round(this.score()),
      accuracy: this.time ? this.onTime / this.time : 0,
      headAccuracy: this.time ? this.headTime / this.time : 0,
      onTargetMs: Math.round(this.onTime * 1000),
      headMs: Math.round(this.headTime * 1000),
      longestStreakMs: Math.round(this.longest * 1000),
    };
  }

  dispose() {
    this.mesh.dispose();
  }
}

/* ---------- Flicks (static grid, 3 live targets) ---------- */

const FLICKS: Record<Difficulty, { radius: number; distance: number; cols: number; rows: number }> = {
  easy: { radius: 0.32, distance: 8, cols: 4, rows: 3 },
  medium: { radius: 0.24, distance: 9, cols: 5, rows: 3 },
  hard: { radius: 0.17, distance: 10, cols: 6, rows: 4 },
};

class FlicksScenario implements Scenario {
  readonly clickToShoot = true;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: { radius: number; distance: number; cols: number; rows: number };
  private cells: THREE.Vector3[] = [];
  private active: number[] = [];
  private meshes: THREE.Mesh[] = [];
  private mat = new THREE.MeshStandardMaterial({ color: C_ORANGE, emissive: C_ORANGE, emissiveIntensity: 0.25, roughness: 0.35 });
  private hits = 0;
  private shots = 0;
  private secHits = 0;
  private lastKillAt = 0;
  private killGaps: number[] = [];
  private time = 0;
  private lastCell = -1;

  constructor(private c: ScenarioCtx) {
    this.p = FLICKS[c.difficulty];
    const { radius, distance, cols, rows } = this.p;
    const sp = radius * 4.2;
    for (let r = 0; r < rows; r++)
      for (let q = 0; q < cols; q++)
        this.cells.push(new THREE.Vector3((q - (cols - 1) / 2) * sp, EYE_HEIGHT + ((rows - 1) / 2 - r) * sp, -distance));
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(c.assets.sphereGeo, this.mat);
      m.scale.setScalar(radius);
      c.scene.add(m);
      this.meshes.push(m);
      this.active.push(this.pickCell());
      m.position.copy(this.cells[this.active[i]]);
    }
  }

  private pickCell() {
    const free = this.cells.map((_, i) => i).filter((i) => !this.active.includes(i) && i !== this.lastCell);
    return free[Math.floor(this.c.rng() * free.length)];
  }

  tick(dt: number) {
    this.time += dt;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    let best = -1;
    let bestT = Infinity;
    this.active.forEach((cell, i) => {
      const t = raySphere(o, d, this.cells[cell], this.p.radius);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = i;
      }
    });
    if (best < 0) {
      this.c.sfx("shot");
      return;
    }
    this.hits++;
    this.secHits++;
    if (this.hits > 1) this.killGaps.push(this.time - this.lastKillAt);
    this.lastKillAt = this.time;
    this.c.sfx("hit");
    const cell = this.cells[this.active[best]];
    this.c.crumble({ kind: "ball", x: cell.x, y: cell.y, z: cell.z, radius: this.p.radius, color: C_ORANGE });
    this.lastCell = this.active[best];
    this.active[best] = this.pickCell();
    this.meshes[best].position.copy(this.cells[this.active[best]]);
    this.meshes[best].scale.setScalar(this.p.radius * 0.4);
  }

  render() {
    // Grow-in animation on respawn (visual only; hitbox is full size immediately).
    for (const m of this.meshes) m.scale.setScalar(m.scale.x + (this.p.radius - m.scale.x) * 0.35);
  }

  sampleSecond() {
    const v = this.secHits;
    this.secHits = 0;
    return v;
  }

  private score() {
    const acc = this.shots ? this.hits / this.shots : 1;
    return Math.round(this.hits * 100 * acc);
  }

  live() {
    return { score: this.score(), accuracy: this.shots ? this.hits / this.shots : 0, hits: this.hits, onTarget: false };
  }

  result(): Partial<TrainerResult> {
    const avg = this.killGaps.length ? this.killGaps.reduce((a, b) => a + b, 0) / this.killGaps.length : 0;
    return {
      score: this.score(),
      accuracy: this.shots ? this.hits / this.shots : 0,
      hits: this.hits,
      shots: this.shots,
      targets: this.hits,
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.meshes.forEach((m) => this.c.scene.remove(m));
    this.mat.dispose();
  }
}

/* ---------- Headshots (bots pop up, one-tap the head) ---------- */

interface HeadshotProfile {
  timeout: number;
  maxAngle: number;
  minD: number;
  maxD: number;
  gap: [number, number];
  strafe: StrafeProfile | null;
}

const HEADSHOTS: Record<Difficulty, HeadshotProfile> = {
  easy: { timeout: 2.0, maxAngle: 15, minD: 7, maxD: 11, gap: [0.35, 0.7], strafe: null },
  medium: { timeout: 1.4, maxAngle: 25, minD: 8, maxD: 15, gap: [0.25, 0.6], strafe: null },
  hard: {
    timeout: 1.0, maxAngle: 35, minD: 9, maxD: 18, gap: [0.2, 0.5],
    strafe: { bound: 1.2, maxSpeed: 215 * U, accel: 26, minInterval: 0.2, maxInterval: 0.6, stopChance: 0.2, jumpChance: 0 },
  },
};

class HeadshotsScenario implements Scenario {
  readonly clickToShoot = true;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: HeadshotProfile;
  private mesh: BotMesh;
  private up = false;
  private wait = 0.4;
  private age = 0;
  private x = 0;
  private z = -10;
  private bot: StrafeBot | null = null;
  private shots = 0;
  private headshots = 0;
  private bodyHits = 0;
  private targets = 0;
  private ttks: number[] = [];
  private points = 0;
  private secKills = 0;
  private flash = 0;

  constructor(private c: ScenarioCtx) {
    this.p = HEADSHOTS[c.difficulty];
    this.mesh = new BotMesh(c.scene, c.assets);
    this.mesh.visible = false;
  }

  private spawn() {
    const { rng } = this.c;
    const ang = range(rng, -this.p.maxAngle, this.p.maxAngle) * DEG;
    const d = range(rng, this.p.minD, this.p.maxD);
    this.x = Math.sin(ang) * d;
    this.z = -Math.cos(ang) * d;
    this.bot = this.p.strafe ? new StrafeBot(this.p.strafe, rng, this.x) : null;
    this.up = true;
    this.age = 0;
    this.targets++;
    this.flash = 0;
    this.mesh.place(this.x, 0, this.z);
    this.mesh.visible = true;
  }

  private despawn() {
    this.up = false;
    this.mesh.visible = false;
    this.wait = range(this.c.rng, this.p.gap[0], this.p.gap[1]);
  }

  tick(dt: number) {
    if (!this.up) {
      this.wait -= dt;
      if (this.wait <= 0) this.spawn();
      return;
    }
    this.age += dt;
    this.bot?.tick(dt);
    if (this.age >= this.p.timeout) this.despawn();
  }

  private bx() {
    return this.bot ? this.bot.x : this.x;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    if (!this.up) return this.c.sfx("shot");
    const hit = hitBot(o, d, this.bx(), 0, this.z);
    if (hit === "head") {
      this.headshots++;
      this.secKills++;
      this.ttks.push(this.age);
      // 100 per headshot + up to 50 speed bonus.
      this.points += 100 + Math.round(50 * Math.max(0, 1 - this.age / this.p.timeout));
      this.c.sfx("head");
      this.c.crumble({ kind: "bot", x: this.bx(), y: 0, z: this.z, head: true, color: BOT_BODY });
      this.despawn();
    } else if (hit === "body") {
      this.bodyHits++;
      this.points += 10;
      this.flash = 1;
      this.c.sfx("body");
    } else {
      this.c.sfx("shot");
    }
  }

  render(alpha: number) {
    if (!this.up) return;
    const x = this.bot ? this.bot.prevX + (this.bot.x - this.bot.prevX) * alpha : this.x;
    this.mesh.place(x, 0, this.z);
    this.flash *= 0.85;
    this.mesh.glow(this.flash * 0.6, this.flash * 0.6);
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  live() {
    return { score: this.points, accuracy: this.shots ? this.headshots / this.shots : 0, hits: this.headshots, onTarget: false };
  }

  result(): Partial<TrainerResult> {
    const avg = this.ttks.length ? this.ttks.reduce((a, b) => a + b, 0) / this.ttks.length : 0;
    return {
      score: this.points,
      accuracy: this.shots ? this.headshots / this.shots : 0,
      hits: this.headshots + this.bodyHits,
      shots: this.shots,
      headshots: this.headshots,
      targets: this.targets,
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.mesh.dispose();
  }
}

/* ---------- Shared floating target (smooth 3D wander) ---------- */

interface Box {
  x: [number, number];
  y: [number, number];
  z: [number, number];
}

/** A point that steers toward random waypoints inside a box: smooth, curvy, deterministic. */
class Floater {
  pos = new THREE.Vector3();
  prev = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private goal = new THREE.Vector3();
  private retarget = 0;
  private _d = new THREE.Vector3();

  constructor(private rng: Rng, private box: Box, private speed: number, private steer: number, private minHold = 0.35, private maxHold = 1.1) {
    this.spawn();
  }

  private rand(t: THREE.Vector3) {
    const b = this.box;
    return t.set(range(this.rng, b.x[0], b.x[1]), range(this.rng, b.y[0], b.y[1]), range(this.rng, b.z[0], b.z[1]));
  }

  spawn() {
    this.rand(this.pos);
    this.prev.copy(this.pos);
    this.vel.set(0, 0, 0);
    this.rand(this.goal);
    this.retarget = range(this.rng, this.minHold, this.maxHold);
  }

  tick(dt: number) {
    this.prev.copy(this.pos);
    this.retarget -= dt;
    if (this.retarget <= 0 || this.pos.distanceToSquared(this.goal) < 0.25) {
      this.rand(this.goal);
      this.retarget = range(this.rng, this.minHold, this.maxHold);
    }
    const desired = this._d.subVectors(this.goal, this.pos).normalize().multiplyScalar(this.speed);
    this.vel.lerp(desired, Math.min(1, this.steer * dt));
    this.pos.addScaledVector(this.vel, dt);
    const b = this.box;
    this.pos.set(
      Math.max(b.x[0], Math.min(b.x[1], this.pos.x)),
      Math.max(b.y[0], Math.min(b.y[1], this.pos.y)),
      Math.max(b.z[0], Math.min(b.z[1], this.pos.z)),
    );
  }

  lerped(alpha: number, out: THREE.Vector3) {
    return out.lerpVectors(this.prev, this.pos, alpha);
  }
}

const _rp = new THREE.Vector3();

/* ---------- Air Track (smooth 3D tracking of a floating sphere) ---------- */

interface AirProfile {
  radius: number;
  speed: number;
  steer: number;
  distance: number;
}

const AIR: Record<Difficulty, AirProfile> = {
  easy: { radius: 0.45, speed: 2.4, steer: 2.5, distance: 9 },
  medium: { radius: 0.34, speed: 3.4, steer: 3.5, distance: 10 },
  hard: { radius: 0.25, speed: 4.6, steer: 5, distance: 11 },
};

class AirTrackScenario implements Scenario {
  readonly clickToShoot = false;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: AirProfile;
  private f: Floater;
  private mesh: THREE.Mesh;
  private mat = new THREE.MeshStandardMaterial({ color: C_GOLD, emissive: C_GREEN, emissiveIntensity: 0, roughness: 0.4 });
  private time = 0;
  private onTime = 0;
  private streak = 0;
  private longest = 0;
  private secTicks = 0;
  private secHits = 0;
  private onTarget = false;

  constructor(private c: ScenarioCtx) {
    this.p = AIR[c.difficulty];
    const d = this.p.distance;
    this.f = new Floater(c.rng, { x: [-3.2, 3.2], y: [1.2, 3.5], z: [-d - 1.5, -d + 1.5] }, this.p.speed, this.p.steer);
    this.f.pos.set(0, EYE_HEIGHT, -d);
    this.f.prev.copy(this.f.pos);
    this.mesh = new THREE.Mesh(c.assets.sphereGeo, this.mat);
    this.mesh.scale.setScalar(this.p.radius);
    this.mesh.position.copy(this.f.pos);
    c.scene.add(this.mesh);
  }

  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3) {
    this.f.tick(dt);
    this.time += dt;
    this.onTarget = raySphere(o, d, this.f.pos, this.p.radius) >= 0;
    this.secTicks++;
    if (this.onTarget) {
      this.onTime += dt;
      this.streak += dt;
      this.longest = Math.max(this.longest, this.streak);
      this.secHits++;
    } else this.streak = 0;
  }

  shoot() {}

  render(alpha: number, live: boolean) {
    this.mesh.position.copy(this.f.lerped(alpha, _rp));
    const g = live && this.onTarget ? 0.6 : 0;
    this.mat.emissiveIntensity += (g - this.mat.emissiveIntensity) * 0.5;
    if (live && this.onTarget) this.c.sfx("track");
  }

  sampleSecond() {
    const v = this.secTicks ? this.secHits / this.secTicks : 0;
    this.secTicks = this.secHits = 0;
    return Math.round(v * 1000) / 1000;
  }

  live() {
    return { score: Math.round(this.onTime * 100), accuracy: this.time ? this.onTime / this.time : 0, hits: 0, onTarget: this.onTarget };
  }

  result(): Partial<TrainerResult> {
    return {
      score: Math.round(this.onTime * 100),
      accuracy: this.time ? this.onTime / this.time : 0,
      onTargetMs: Math.round(this.onTime * 1000),
      longestStreakMs: Math.round(this.longest * 1000),
    };
  }

  dispose() {
    this.c.scene.remove(this.mesh);
    this.mat.dispose();
  }
}

/* ---------- Switching (3 moving targets with HP; burn one down, switch) ---------- */

interface SwitchProfile {
  radius: number;
  speed: number;
  hp: number;
  distance: number;
}

const SWITCH: Record<Difficulty, SwitchProfile> = {
  easy: { radius: 0.42, speed: 1.6, hp: 0.45, distance: 9 },
  medium: { radius: 0.34, speed: 2.4, hp: 0.6, distance: 10 },
  hard: { radius: 0.27, speed: 3.2, hp: 0.75, distance: 11 },
};

const C_RED3 = new THREE.Color("#ff5c5c");
const C_DEAD3 = new THREE.Color("#3a1414");

interface SwitchTarget {
  f: Floater;
  hp: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  born: number;
}

class SwitchingScenario implements Scenario {
  readonly clickToShoot = false;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: SwitchProfile;
  private targets: SwitchTarget[] = [];
  private time = 0;
  private onTime = 0;
  private kills = 0;
  /** Time of the previous kill: "time to kill" is the gap between kills (switch + burn down). */
  private lastKillAt = 0;
  private killTimes: number[] = [];
  private secKills = 0;
  private onTarget = false;
  private hitIdx = -1;

  constructor(private c: ScenarioCtx) {
    this.p = SWITCH[c.difficulty];
    const d = this.p.distance;
    // Kept clear of the floor: ball centres between 1.25 m and 3.3 m (eye level is 1.63 m).
    const box: Box = { x: [-4.2, 4.2], y: [1.25, 3.3], z: [-d - 1, -d + 1] };
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: C_RED3.clone(), emissive: C_GREEN, emissiveIntensity: 0, roughness: 0.4 });
      const mesh = new THREE.Mesh(c.assets.sphereGeo, mat);
      mesh.scale.setScalar(this.p.radius);
      c.scene.add(mesh);
      const f = new Floater(c.rng, box, this.p.speed, 3, 0.4, 1.4);
      mesh.position.copy(f.pos);
      this.targets.push({ f, hp: this.p.hp, mesh, mat, born: 0 });
    }
  }

  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3) {
    this.time += dt;
    let best = -1;
    let bestT = Infinity;
    this.targets.forEach((t, i) => {
      t.f.tick(dt);
      const hit = raySphere(o, d, t.f.pos, this.p.radius);
      if (hit >= 0 && hit < bestT) {
        bestT = hit;
        best = i;
      }
    });
    this.hitIdx = best;
    this.onTarget = best >= 0;
    if (best < 0) return;
    this.onTime += dt;
    const t = this.targets[best];
    t.hp -= dt;
    if (t.hp <= 0) {
      this.kills++;
      this.secKills++;
      // Measured from the previous kill, not from spawn: three targets are up at once, so spawn time
      // would count the time spent on the other two (≈3× too high).
      this.killTimes.push(this.time - this.lastKillAt);
      this.lastKillAt = this.time;
      this.c.sfx("hit");
      this.c.crumble({ kind: "ball", x: t.f.pos.x, y: t.f.pos.y, z: t.f.pos.z, radius: this.p.radius, color: "#ff5c5c" });
      t.f.spawn();
      t.hp = this.p.hp;
      t.born = this.time;
      t.mesh.scale.setScalar(this.p.radius * 0.4);
    }
  }

  shoot() {}

  render(alpha: number, live: boolean) {
    this.targets.forEach((t, i) => {
      t.mesh.position.copy(t.f.lerped(alpha, _rp));
      t.mat.color.copy(C_DEAD3).lerp(C_RED3, Math.max(0, t.hp / this.p.hp));
      t.mesh.scale.setScalar(t.mesh.scale.x + (this.p.radius - t.mesh.scale.x) * 0.3);
      const g = live && i === this.hitIdx ? 0.45 : 0;
      t.mat.emissiveIntensity += (g - t.mat.emissiveIntensity) * 0.5;
    });
    if (live && this.onTarget) this.c.sfx("track");
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  live() {
    return { score: this.kills * 100, accuracy: this.time ? this.onTime / this.time : 0, hits: this.kills, onTarget: this.onTarget };
  }

  result(): Partial<TrainerResult> {
    const avg = this.killTimes.length ? this.killTimes.reduce((a, b) => a + b, 0) / this.killTimes.length : 0;
    return {
      score: this.kills * 100,
      accuracy: this.time ? this.onTime / this.time : 0,
      hits: this.kills,
      targets: this.kills,
      onTargetMs: Math.round(this.onTime * 1000),
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.targets.forEach((t) => {
      this.c.scene.remove(t.mesh);
      t.mat.dispose();
    });
  }
}

/* ---------- Precision (one tiny target at a time, misses hurt a lot) ---------- */

interface PrecisionProfile {
  radius: number;
  distance: number;
  spread: number;
}

const PRECISION: Record<Difficulty, PrecisionProfile> = {
  easy: { radius: 0.1, distance: 8, spread: 10 },
  medium: { radius: 0.075, distance: 9, spread: 12 },
  hard: { radius: 0.055, distance: 10, spread: 15 },
};

const C_TEAL = "#3ee0c8";

class PrecisionScenario implements Scenario {
  readonly clickToShoot = true;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: PrecisionProfile;
  private pos = new THREE.Vector3();
  private mesh: THREE.Mesh;
  private mat = new THREE.MeshStandardMaterial({ color: C_TEAL, emissive: C_TEAL, emissiveIntensity: 0.35, roughness: 0.3 });
  private yaw = 0;
  private pitch = 0;
  private hits = 0;
  private shots = 0;
  private time = 0;
  private lastHitAt = 0;
  private gaps: number[] = [];
  private secHits = 0;

  constructor(private c: ScenarioCtx) {
    this.p = PRECISION[c.difficulty];
    this.mesh = new THREE.Mesh(c.assets.sphereGeo, this.mat);
    c.scene.add(this.mesh);
    this.next();
  }

  /** Next target lands 2°..spread/2 away from the last one, inside the spread window. */
  private next() {
    const { spread } = this.p;
    let y = 0;
    let pi = 0;
    for (let tries = 0; tries < 20; tries++) {
      const a = this.c.rng() * Math.PI * 2;
      const r = range(this.c.rng, 2, spread / 2);
      y = this.yaw + Math.cos(a) * r;
      pi = this.pitch + Math.sin(a) * r * 0.6;
      if (Math.abs(y) <= spread && Math.abs(pi) <= spread * 0.5) break;
    }
    this.yaw = Math.max(-spread, Math.min(spread, y));
    this.pitch = Math.max(-spread * 0.5, Math.min(spread * 0.5, pi));
    const d = this.p.distance;
    this.pos.set(
      -Math.sin(this.yaw * DEG) * Math.cos(this.pitch * DEG) * d,
      EYE_HEIGHT + Math.sin(this.pitch * DEG) * d,
      -Math.cos(this.yaw * DEG) * Math.cos(this.pitch * DEG) * d,
    );
    this.mesh.position.copy(this.pos);
    this.mesh.scale.setScalar(this.p.radius * 0.4);
  }

  tick(dt: number) {
    this.time += dt;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    if (raySphere(o, d, this.pos, this.p.radius) < 0) return this.c.sfx("shot");
    this.hits++;
    this.secHits++;
    if (this.hits > 1) this.gaps.push(this.time - this.lastHitAt);
    this.lastHitAt = this.time;
    this.c.sfx("hit");
    this.c.crumble({ kind: "ball", x: this.pos.x, y: this.pos.y, z: this.pos.z, radius: this.p.radius, color: C_TEAL });
    this.next();
  }

  render() {
    this.mesh.scale.setScalar(this.mesh.scale.x + (this.p.radius - this.mesh.scale.x) * 0.35);
  }

  sampleSecond() {
    const v = this.secHits;
    this.secHits = 0;
    return v;
  }

  private score() {
    // Accuracy is squared: precision drills punish misses hard.
    const acc = this.shots ? this.hits / this.shots : 1;
    return Math.round(this.hits * 100 * acc * acc);
  }

  live() {
    return { score: this.score(), accuracy: this.shots ? this.hits / this.shots : 0, hits: this.hits, onTarget: false };
  }

  result(): Partial<TrainerResult> {
    const avg = this.gaps.length ? this.gaps.reduce((a, b) => a + b, 0) / this.gaps.length : 0;
    return {
      score: this.score(),
      accuracy: this.shots ? this.hits / this.shots : 0,
      hits: this.hits,
      shots: this.shots,
      targets: this.hits,
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.c.scene.remove(this.mesh);
    this.mat.dispose();
  }
}

/* ---------- Peeks (hold angles on a small map: low / mid / high ground) ---------- */

type Level = "low" | "mid" | "high";

interface CoverBox {
  /** Center x, y, z and size w, h, d (metres). */
  c: [number, number, number];
  s: [number, number, number];
  kind: "concrete" | "crate" | "trim";
}

interface SpawnPoint {
  level: Level;
  /** Feet position while fully visible. */
  x: number;
  y: number;
  z: number;
  /** "peek" slides out sideways from behind cover; "rise" stands up from behind cover. */
  kind: "peek" | "rise";
  /** Peek direction (+1 = to the right). */
  dir?: 1 | -1;
}

// Player stands at the origin looking down -z. The arena's back wall is at z = -22.
const PEEK_MAP: CoverBox[] = [
  // Low ground (floor level, close)
  { c: [-3.6, 0.5, -7], s: [1.1, 1, 1.1], kind: "crate" },
  { c: [4, 1.3, -8.5], s: [1, 2.6, 1], kind: "concrete" },
  { c: [0.6, 0.6, -11], s: [1.3, 1.2, 1.3], kind: "crate" },
  { c: [-7.5, 1.3, -9.5], s: [1, 2.6, 1], kind: "concrete" },
  // Mid ground (1.2 m platforms)
  { c: [-6.2, 0.6, -14], s: [5, 1.2, 4], kind: "concrete" },
  { c: [-5, 2.3, -12.6], s: [0.9, 2.2, 0.9], kind: "concrete" },
  { c: [6.6, 0.6, -13.5], s: [4.4, 1.2, 4], kind: "concrete" },
  { c: [7.4, 1.75, -12.2], s: [1.1, 1.1, 1.1], kind: "crate" },
  { c: [-0.2, 0.6, -15.5], s: [4, 1.2, 2.4], kind: "concrete" },
  { c: [0.6, 2.3, -15], s: [0.9, 2.2, 0.9], kind: "concrete" },
  // High ground (balcony along the back wall, 3.4 m)
  { c: [0, 3.2, -20], s: [22, 0.4, 3.6], kind: "concrete" },
  { c: [0, 3.75, -18.25], s: [22, 0.7, 0.15], kind: "concrete" },
  { c: [0, 4.12, -18.25], s: [22, 0.04, 0.17], kind: "trim" },
  { c: [-6.5, 4.6, -19.2], s: [1, 2.4, 1], kind: "concrete" },
  { c: [0.5, 4.6, -19.2], s: [1, 2.4, 1], kind: "concrete" },
  { c: [6.5, 4.6, -19.2], s: [1, 2.4, 1], kind: "concrete" },
  { c: [-3, 4.6, -19.2], s: [1, 2.4, 1], kind: "concrete" },
  { c: [3.6, 4.6, -19.2], s: [1, 2.4, 1], kind: "concrete" },
  // Balcony supports (decor, also cover the mid platforms' back)
  { c: [-9, 1.5, -18.6], s: [0.6, 3, 0.6], kind: "concrete" },
  { c: [9, 1.5, -18.6], s: [0.6, 3, 0.6], kind: "concrete" },
];

const PEEK_SPAWNS: SpawnPoint[] = [
  { level: "low", x: -3.6, y: 0, z: -7.85, kind: "rise" },
  { level: "low", x: 4, y: 0, z: -9.3, kind: "peek", dir: 1 },
  { level: "low", x: 4, y: 0, z: -9.3, kind: "peek", dir: -1 },
  { level: "low", x: 0.6, y: 0, z: -11.95, kind: "rise" },
  { level: "low", x: -7.5, y: 0, z: -10.3, kind: "peek", dir: 1 },
  { level: "mid", x: -5, y: 1.2, z: -13.4, kind: "peek", dir: 1 },
  { level: "mid", x: -5, y: 1.2, z: -13.4, kind: "peek", dir: -1 },
  { level: "mid", x: 7.4, y: 1.2, z: -13.05, kind: "rise" },
  { level: "mid", x: 0.6, y: 1.2, z: -15.8, kind: "peek", dir: -1 },
  { level: "mid", x: 0.6, y: 1.2, z: -15.8, kind: "peek", dir: 1 },
  { level: "high", x: -6.5, y: 3.4, z: -20, kind: "peek", dir: 1 },
  { level: "high", x: 0.5, y: 3.4, z: -20, kind: "peek", dir: -1 },
  { level: "high", x: 0.5, y: 3.4, z: -20, kind: "peek", dir: 1 },
  { level: "high", x: 6.5, y: 3.4, z: -20, kind: "peek", dir: -1 },
  { level: "high", x: -3, y: 3.4, z: -20, kind: "peek", dir: -1 },
  { level: "high", x: 3.6, y: 3.4, z: -20, kind: "peek", dir: 1 },
];

interface PeekProfile {
  visible: number;
  move: number;
  gap: [number, number];
}

const PEEKS: Record<Difficulty, PeekProfile> = {
  easy: { visible: 1.7, move: 0.2, gap: [0.35, 0.75] },
  medium: { visible: 1.15, move: 0.14, gap: [0.25, 0.6] },
  hard: { visible: 0.75, move: 0.09, gap: [0.15, 0.45] },
};

const _ray = new THREE.Ray();
const _hitPt = new THREE.Vector3();

class PeeksScenario implements Scenario {
  readonly clickToShoot = true;
  readonly movement = drillZone();
  readonly zoneHalf = DRILL_ZONE;
  private p: PeekProfile;
  private group = new THREE.Group();
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private covers: THREE.Box3[] = [];
  private mesh: BotMesh;
  private phase: "gap" | "out" | "up" | "in" = "gap";
  private t = 0.5;
  private spawn: SpawnPoint = PEEK_SPAWNS[0];
  private last = -1;
  private lastLevel: Level | null = null;
  private x = 0;
  private y = 0;
  private prevX = 0;
  private prevY = 0;
  private age = 0;
  private shots = 0;
  private kills = 0;
  private headshots = 0;
  private targets = 0;
  private points = 0;
  private reactions: number[] = [];
  private secKills = 0;
  private byLevel: Record<Level, [number, number]> = { low: [0, 0], mid: [0, 0], high: [0, 0] };
  /** Per-spawn peek-out x, solved from the player's line of sight (perspective makes cover hide more than its width). */
  private shownX: number[] = [];

  constructor(private c: ScenarioCtx) {
    this.p = PEEKS[c.difficulty];
    this.buildMap();
    this.solvePeekOffsets();
    this.mesh = new BotMesh(c.scene, c.assets);
    this.mesh.visible = false;
  }

  private buildMap() {
    const concrete = new THREE.MeshStandardMaterial({ color: "#26262d", roughness: 0.9 });
    const crate = new THREE.MeshLambertMaterial({ color: "#5c4b33" });
    const trim = new THREE.MeshBasicMaterial({ color: C_ORANGE });
    const edge = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 });
    this.mats.push(concrete, crate, trim, edge);
    for (const b of PEEK_MAP) {
      const geo = new THREE.BoxGeometry(...b.s);
      const m = new THREE.Mesh(geo, b.kind === "crate" ? crate : b.kind === "trim" ? trim : concrete);
      m.position.set(...b.c);
      this.group.add(m);
      this.geos.push(geo);
      if (b.kind !== "trim") {
        const eg = new THREE.EdgesGeometry(geo);
        const lines = new THREE.LineSegments(eg, edge);
        lines.position.copy(m.position);
        this.group.add(lines);
        this.geos.push(eg);
        const half = new THREE.Vector3(...b.s).multiplyScalar(0.5);
        const ctr = new THREE.Vector3(...b.c);
        this.covers.push(new THREE.Box3(ctr.clone().sub(half), ctr.clone().add(half)));
      }
    }
    this.c.scene.add(this.group);
  }

  private solvePeekOffsets() {
    const eye = new THREE.Vector3(0, EYE_HEIGHT, 0);
    const dir = new THREE.Vector3();
    const visible = (x: number, y: number, z: number) => {
      _hitPt.set(x, y, z);
      const dist = _hitPt.distanceTo(eye);
      dir.subVectors(_hitPt, eye).normalize();
      return !this.blocked(eye, dir, dist);
    };
    this.shownX = PEEK_SPAWNS.map((sp) => {
      if (sp.kind === "rise") return sp.x;
      const k = sp.dir ?? 1;
      let off = 0.3;
      // Step out until head and chest are both in clear view, then add a shoulder's worth.
      while (off < 3 && !(visible(sp.x + k * off, sp.y + HEAD_Y, sp.z) && visible(sp.x + k * off, sp.y + 1.25, sp.z))) off += 0.05;
      return sp.x + k * Math.max(0.55, off + 0.15);
    });
  }

  private hiddenPos(): [number, number] {
    const s = this.spawn;
    return s.kind === "rise" ? [s.x, s.y - 1.95] : [s.x, s.y];
  }

  private shownPos(): [number, number] {
    const s = this.spawn;
    return [this.shownX[this.last] ?? s.x, s.y];
  }

  private pickSpawn() {
    const { rng } = this.c;
    let i = 0;
    for (let tries = 0; tries < 12; tries++) {
      i = Math.floor(rng() * PEEK_SPAWNS.length);
      const sp = PEEK_SPAWNS[i];
      // Never the same spot twice, and usually a different height.
      if (i !== this.last && (sp.level !== this.lastLevel || rng() < 0.3)) break;
    }
    this.last = i;
    this.spawn = PEEK_SPAWNS[i];
    this.lastLevel = this.spawn.level;
  }

  tick(dt: number) {
    this.prevX = this.x;
    this.prevY = this.y;
    this.t -= dt;
    if (this.phase !== "gap") this.age += dt;
    if (this.t <= 0) {
      if (this.phase === "gap") {
        this.pickSpawn();
        this.phase = "out";
        this.t = this.p.move;
        this.age = 0;
        this.targets++;
        this.byLevel[this.spawn.level][1]++;
        [this.x, this.y] = this.hiddenPos();
        this.prevX = this.x;
        this.prevY = this.y;
        this.mesh.visible = true;
        this.mesh.glow(0, 0);
      } else if (this.phase === "out") {
        this.phase = "up";
        this.t = this.p.visible;
      } else if (this.phase === "up") {
        this.phase = "in";
        this.t = this.p.move;
      } else {
        this.hide();
        return;
      }
    }
    const [hx, hy] = this.hiddenPos();
    const [sx, sy] = this.shownPos();
    const k = this.phase === "out" ? 1 - this.t / this.p.move : this.phase === "in" ? this.t / this.p.move : this.phase === "up" ? 1 : 0;
    const e = k * k * (3 - 2 * k); // smoothstep
    this.x = hx + (sx - hx) * e;
    this.y = hy + (sy - hy) * e;
  }

  private hide() {
    this.phase = "gap";
    this.t = range(this.c.rng, this.p.gap[0], this.p.gap[1]);
    this.mesh.visible = false;
  }

  /** True if any cover box is hit before distance `dist` along the ray. */
  private blocked(o: THREE.Vector3, d: THREE.Vector3, dist: number) {
    _ray.set(o, d);
    for (const b of this.covers) {
      if (_ray.intersectBox(b, _hitPt) && _hitPt.distanceTo(o) < dist - 0.05) return true;
    }
    return false;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    if (this.phase === "gap") return this.c.sfx("shot");
    const z = this.spawn.z;
    const hit = hitBot(o, d, this.x, this.y, z);
    const dist = _L.set(this.x - o.x, this.y + 1.2 - o.y, z - o.z).length();
    if (!hit || this.blocked(o, d, dist)) return this.c.sfx("shot");
    this.kills++;
    this.secKills++;
    this.byLevel[this.spawn.level][0]++;
    this.reactions.push(this.age);
    const window = this.p.visible + this.p.move * 2;
    this.points += 100 + Math.round(50 * Math.max(0, 1 - this.age / window));
    if (hit === "head") {
      this.headshots++;
      this.points += 50;
      this.c.sfx("head");
      this.c.crumble({ kind: "bot", x: this.x, y: this.y, z, head: true, color: BOT_BODY });
    } else {
      this.c.sfx("hit");
      this.c.crumble({ kind: "bot", x: this.x, y: this.y, z, color: BOT_BODY });
    }
    this.hide();
  }

  render(alpha: number) {
    if (this.phase === "gap") return;
    this.mesh.place(this.prevX + (this.x - this.prevX) * alpha, this.prevY + (this.y - this.prevY) * alpha, this.spawn.z);
    // Blob shadow only makes sense on the ground the bot stands on.
    this.mesh.blob.position.y = this.spawn.y + 0.01;
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  live() {
    return { score: this.points, accuracy: this.shots ? this.kills / this.shots : 0, hits: this.kills, onTarget: false };
  }

  result(): Partial<TrainerResult> {
    const avg = this.reactions.length ? this.reactions.reduce((a, b) => a + b, 0) / this.reactions.length : 0;
    return {
      score: this.points,
      accuracy: this.shots ? this.kills / this.shots : 0,
      hits: this.kills,
      shots: this.shots,
      headshots: this.headshots,
      targets: this.targets,
      avgTimeToKillMs: Math.round(avg * 1000),
      killsByLevel: { low: this.byLevel.low[0], mid: this.byLevel.mid[0], high: this.byLevel.high[0] },
      targetsByLevel: { low: this.byLevel.low[1], mid: this.byLevel.mid[1], high: this.byLevel.high[1] },
    };
  }

  dispose() {
    this.mesh.dispose();
    this.c.scene.remove(this.group);
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
  }
}

/* ---------- Range (free-roam bot range: platforms, peek walls, challenges) ---------- */

const RANGE_FIELD = { x: [-11, 11] as [number, number], z: [-19.5, -7] as [number, number] };
/* ---------- Range: barrier + shootable control panel ---------- */

const _pq = new THREE.Vector3();

// Barrier = a low wall (BARRIER_H, 40% lower than the first version) with a sloped console face toward the player.
const BARRIER_Z = -5.5;
const BARRIER_H = 0.72;
const BARRIER_D = 0.3;
const CONSOLE_TILT = 35 * DEG; // console face angle from horizontal
const PANEL_PX_W = 4000;
const PANEL_PX_H = 256;
const PANEL_W = 15.6;
const PANEL_H = (PANEL_W * PANEL_PX_H) / PANEL_PX_W; // ~1.0 m along the slope
const CONSOLE_RUN = PANEL_H * Math.cos(CONSOLE_TILT);
const CONSOLE_RISE = PANEL_H * Math.sin(CONSOLE_TILT);
const CONSOLE_BACK_Z = BARRIER_Z + BARRIER_D / 2; // where the slope meets the wall top
const CONSOLE_FRONT_Z = CONSOLE_BACK_Z + CONSOLE_RUN;
const PANEL_N = new THREE.Vector3(0, Math.cos(CONSOLE_TILT), Math.sin(CONSOLE_TILT));
const PANEL_UP = new THREE.Vector3(0, Math.sin(CONSOLE_TILT), -Math.cos(CONSOLE_TILT));
const PANEL_C = new THREE.Vector3(0, BARRIER_H - CONSOLE_RISE / 2, CONSOLE_BACK_Z + CONSOLE_RUN / 2).addScaledVector(PANEL_N, 0.012);
const PANEL_FONT = '"Chakra Petch", system-ui, sans-serif';

interface PanelButton {
  id: string;
  label: string;
  x: number;
  w: number;
  hotkey?: string;
}

interface PanelSection {
  title: string;
  x: number;
  buttons: PanelButton[];
}

const BTN_Y = 92;
const BTN_H = 124;

function panelLayout(): PanelSection[] {
  const sec: PanelSection[] = [];
  // Bots
  const bots: PanelButton[] = [
    { id: "bots-", label: "−", x: 24, w: 90, hotkey: "[" },
    { id: "bots+", label: "+", x: 244, w: 90, hotkey: "]" },
  ];
  [5, 10, 15, 20, 30].forEach((n, i) => bots.push({ id: `bots:${n}`, label: String(n), x: 354 + i * 88, w: 80 }));
  sec.push({ title: "BOTS", x: 24, buttons: bots });
  sec.push({
    title: "DIFFICULTY",
    x: 830,
    buttons: [
      { id: "diff:easy", label: "EASY", x: 830, w: 120 },
      { id: "diff:medium", label: "MED", x: 958, w: 120 },
      { id: "diff:hard", label: "HARD", x: 1086, w: 120 },
    ],
  });
  // Toggles
  const toggles: [string, string, string][] = [
    ["platforms", "PLATFORMS", "1"],
    ["peekWalls", "PEEK WALLS", "2"],
    ["botMove", "BOT MOVE", "3"],
    ["botCrouch", "BOT CROUCH", "4"],
    ["headshotOnly", "HS ONLY", "H"],
    ["killFeed", "KILL FEED", "K"],
    ["impacts", "IMPACTS", "I"],
  ];
  sec.push({ title: "OPTIONS", x: 1240, buttons: toggles.map(([k, l, h], i) => ({ id: `toggle:${k}`, label: l, x: 1240 + i * 214, w: 206, hotkey: h })) });
  sec.push({ title: "TEAM", x: 2766, buttons: [{ id: "team:ct", label: "CT", x: 2766, w: 92 }, { id: "team:t", label: "T", x: 2866, w: 92, hotkey: "T" }] });
  const ch: PanelButton[] = [{ id: "challenge:0", label: "FREE", x: 2992, w: 110 }];
  [50, 100, 150, 200, 250].forEach((n, i) => ch.push({ id: `challenge:${n}`, label: String(n), x: 3110 + i * 92, w: 86 }));
  ch.push({ id: "start", label: "START", x: 3578, w: 150 });
  sec.push({ title: "CHALLENGE", x: 2992, buttons: ch });
  sec.push({ title: "BOTS", x: 3762, buttons: [{ id: "respawn", label: "RESPAWN", x: 3762, w: 214, hotkey: "R" }] });
  return sec;
}

class RangePanel3D {
  mesh: THREE.Mesh;
  private canvas = document.createElement("canvas");
  private g: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private geo = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
  private mat: THREE.MeshBasicMaterial;
  private layout = panelLayout();
  private hover: string | null = null;
  private pressed: string | null = null;
  private pressedT = 0;
  private lastKey = "";
  private diff: Difficulty = "medium";

  constructor(private scene: THREE.Scene) {
    this.canvas.width = PANEL_PX_W;
    this.canvas.height = PANEL_PX_H;
    this.g = this.canvas.getContext("2d")!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 16; // sharper text on the sloped console (clamped to the GPU max)
    // polygonOffset keeps the panel from z-fighting (flickering) with the console face behind it.
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.position.copy(PANEL_C);
    this.mesh.rotation.x = -(Math.PI / 2 - CONSOLE_TILT);
    scene.add(this.mesh);
  }

  /** Button under a ray, or null. */
  hit(o: THREE.Vector3, d: THREE.Vector3): { id: string; dist: number } | null {
    const denom = d.dot(PANEL_N);
    if (denom >= -1e-6) return null;
    const t = _pq.subVectors(PANEL_C, o).dot(PANEL_N) / denom;
    if (t <= 0) return null;
    _pq.copy(o).addScaledVector(d, t).sub(PANEL_C);
    const u = _pq.x / PANEL_W + 0.5;
    const v = 0.5 - _pq.dot(PANEL_UP) / PANEL_H;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const cx = u * PANEL_PX_W;
    const cy = v * PANEL_PX_H;
    if (cy < BTN_Y || cy > BTN_Y + BTN_H) return null;
    for (const s of this.layout) for (const b of s.buttons) if (cx >= b.x && cx <= b.x + b.w) return { id: b.id, dist: t };
    return null;
  }

  setHover(id: string | null) {
    this.hover = id;
  }

  press(id: string) {
    this.pressed = id;
    this.pressedT = 0.15;
  }

  update(dt: number, cfg: RangeConfig, runningChallenge: number, diff: Difficulty) {
    this.diff = diff;
    if (this.pressedT > 0) {
      this.pressedT -= dt;
      if (this.pressedT <= 0) this.pressed = null;
    }
    const key = JSON.stringify([cfg, runningChallenge, diff, this.hover, this.pressed]);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.draw(cfg, runningChallenge);
    }
  }

  private isOn(id: string, cfg: RangeConfig) {
    if (id.startsWith("bots:")) return cfg.bots === Number(id.slice(5));
    if (id.startsWith("diff:")) return this.diff === id.slice(5);
    if (id.startsWith("toggle:")) return !!cfg[id.slice(7) as keyof RangeConfig];
    if (id.startsWith("team:")) return cfg.team === id.slice(5);
    if (id.startsWith("challenge:")) return cfg.challenge === Number(id.slice(10));
    return false;
  }

  private draw(cfg: RangeConfig, runningChallenge: number) {
    const g = this.g;
    g.fillStyle = "#16161b";
    g.fillRect(0, 0, PANEL_PX_W, PANEL_PX_H);
    g.fillStyle = C_ORANGE;
    g.fillRect(0, PANEL_PX_H - 8, PANEL_PX_W, 8);
    g.strokeStyle = "rgba(255,255,255,.12)";
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, PANEL_PX_W - 3, PANEL_PX_H - 11);
    g.textBaseline = "middle";

    for (const s of this.layout) {
      g.fillStyle = "rgba(255,255,255,.58)";
      g.font = `600 26px ${PANEL_FONT}`;
      g.textAlign = "left";
      g.fillText(s.title.split("").join(String.fromCharCode(8202)), s.x, 52);
      for (const b of s.buttons) {
        const on = this.isOn(b.id, cfg);
        const hov = this.hover === b.id;
        const prs = this.pressed === b.id;
        const start = b.id === "start";
        const armed = start && cfg.challenge !== runningChallenge;
        if (start) g.fillStyle = armed ? "#9cff2e" : "rgba(156,255,46,.14)";
        else g.fillStyle = prs ? "rgba(255,255,255,.3)" : on ? "rgba(47,255,0,.16)" : hov ? "rgba(255,255,255,.1)" : "rgba(0,0,0,.35)";
        g.fillRect(b.x, BTN_Y, b.w, BTN_H);
        g.strokeStyle = hov ? "#ffffff" : on || start ? "rgba(47,255,0,.8)" : "rgba(255,255,255,.2)";
        g.lineWidth = hov ? 5 : 3;
        g.strokeRect(b.x + 6, BTN_Y + 6, b.w - 12, BTN_H - 12);
        g.fillStyle = start ? (armed ? "#0a090c" : "#9cff2e") : on ? "#2fff00" : "#ffffff";
        g.font = `700 ${b.label.length > 6 ? 30 : 40}px ${PANEL_FONT}`;
        g.textAlign = "center";
        g.fillText(start && !armed ? (cfg.challenge ? "RESTART" : "RESET") : b.label, b.x + b.w / 2, BTN_Y + BTN_H / 2 + 2);
        if (b.hotkey) {
          g.font = `700 20px ${PANEL_FONT}`;
          g.fillStyle = "rgba(255,255,255,.45)";
          g.textAlign = "right";
          g.fillText(b.hotkey, b.x + b.w - 14, BTN_Y + 24);
        }
      }
    }
    // Bot count readout between − and +.
    g.fillStyle = "#ffffff";
    g.font = `700 56px ${PANEL_FONT}`;
    g.textAlign = "center";
    g.fillText(String(cfg.bots), 179, BTN_Y + BTN_H / 2 + 2);
    this.tex.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}

// Player side of the barrier only.
const RANGE_BOUNDS = { x: [-14, 14] as [number, number], z: [CONSOLE_FRONT_Z + 0.2, 10] as [number, number] };

// [x, z, height, width, depth]
const RANGE_PLATFORMS: [number, number, number, number, number][] = [
  [-8, -10, 1.2, 3, 3],
  [-3, -13.5, 2.4, 3, 3],
  [2.5, -9.5, 0.8, 3.5, 3],
  [7.5, -12.5, 1.8, 3, 3],
  [-6.5, -17.5, 3.2, 3.5, 3],
  [1, -18, 2.0, 4, 3],
  [8, -18.5, 3.6, 3, 3],
];
// [x, width]
const RANGE_PEEK_WALLS: [number, number][] = [[-9, 3.2], [-3, 3.2], [3, 3.2], [9, 3.2]];
const PEEK_WALL_Z = -2.5;
const PEEK_WALL_H = 3;

const TEAM_COLORS = {
  ct: { body: "#7d8ba3", head: "#a9b5c9" },
  t: { body: "#cfc7b4", head: "#e6dfcf" },
};

const BOT_STRAFE: Record<Difficulty, StrafeProfile> = {
  easy: { bound: 1.2, maxSpeed: 150 * U, accel: 18, minInterval: 0.45, maxInterval: 1.2, stopChance: 0.25, jumpChance: 0 },
  medium: { bound: 1.2, maxSpeed: 215 * U, accel: 26, minInterval: 0.25, maxInterval: 0.9, stopChance: 0.2, jumpChance: 0 },
  hard: { bound: 1.2, maxSpeed: 250 * U, accel: 36, minInterval: 0.12, maxInterval: 0.6, stopChance: 0.15, jumpChance: 0 },
};
const RANGE_RESPAWN: Record<Difficulty, number> = { easy: 0.6, medium: 0.35, hard: 0.2 };
const RANGE_CROUCH_GAP: Record<Difficulty, [number, number]> = { easy: [1.2, 3], medium: [0.8, 2.6], hard: [0.5, 1.6] };

interface RangeBot {
  mesh: BotMesh;
  baseX: number;
  z: number;
  groundY: number;
  strafe: StrafeBot | null;
  bound: number;
  crouch: number;
  crouchTarget: number;
  crouchTimer: number;
  dead: boolean;
  respawn: number;
  flash: number;
}

interface Decal {
  mesh: THREE.Mesh;
  age: number;
}

const _rn = new THREE.Vector3();
const _rq = new THREE.Vector3();

class RangeScenario implements Scenario {
  readonly clickToShoot = true;
  readonly weapons = true;
  readonly movement: MoveSpec;
  private cfg: RangeConfig;
  private challenge: number;
  private mapGroup = new THREE.Group();
  private mapGeos: THREE.BufferGeometry[] = [];
  private mapMats: THREE.Material[];
  private platformBoxes: THREE.Box3[] = [];
  private colliderBoxes: THREE.Box3[] = [];
  private bots: RangeBot[] = [];
  private decals: Decal[] = [];
  private decalGeo = new THREE.CircleGeometry(0.05, 12);
  private decalMat = new THREE.MeshBasicMaterial({ color: "#050506", transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  private shots = 0;
  private kills = 0;
  private headshots = 0;
  private secKills = 0;
  private time = 0;
  private ray = new THREE.Ray();
  private panel: RangePanel3D;
  private diff: Difficulty;
  private barrierBox: THREE.Box3 | null = null;
  private barrierOccluders: THREE.Box3[] = [];

  constructor(private c: ScenarioCtx) {
    this.diff = c.difficulty;
    this.panel = new RangePanel3D(c.scene);
    this.cfg = { ...(c.range ?? DEFAULT_SETTINGS.range) };
    this.challenge = this.cfg.challenge;
    const concrete = new THREE.MeshStandardMaterial({ color: "#26262d", roughness: 0.9 });
    const edge = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 });
    const trim = new THREE.MeshBasicMaterial({ color: C_ORANGE });
    const front = new THREE.MeshLambertMaterial({ color: "#18181d" });
    this.mapMats = [concrete, edge, trim, front, this.decalMat];
    c.scene.add(this.mapGroup);
    this.buildMap();
    this.movement = {
      spawn: [0, 0, 1.5],
      bounds: RANGE_BOUNDS,
      colliders: () => this.colliderBoxes,
    };
    this.syncBots(true);
  }

  /* ---------- map ---------- */

  private addBox(cx: number, cy: number, cz: number, w: number, h: number, d: number, mat: THREE.Material, collide = true, outline = true) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(cx, cy, cz);
    this.mapGroup.add(m);
    this.mapGeos.push(geo);
    if (outline) {
      const eg = new THREE.EdgesGeometry(geo);
      const l = new THREE.LineSegments(eg, this.mapMats[1]);
      l.position.copy(m.position);
      this.mapGroup.add(l);
      this.mapGeos.push(eg);
    }
    const box = new THREE.Box3(new THREE.Vector3(cx - w / 2, cy - h / 2, cz - d / 2), new THREE.Vector3(cx + w / 2, cy + h / 2, cz + d / 2));
    if (collide) this.colliderBoxes.push(box);
    return box;
  }

  /** Low wall with a sloped console face (cross-section extruded across the room). */
  private addBarrier(mat: THREE.Material) {
    const back = BARRIER_D;
    const shape = new THREE.Shape([
      new THREE.Vector2(-back, 0),
      new THREE.Vector2(CONSOLE_RUN, 0),
      new THREE.Vector2(CONSOLE_RUN, BARRIER_H - CONSOLE_RISE),
      new THREE.Vector2(0, BARRIER_H),
      new THREE.Vector2(-back, BARRIER_H),
    ]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 28, bevelEnabled: false });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.y = -Math.PI / 2;
    m.position.set(14, 0, CONSOLE_BACK_Z);
    this.mapGroup.add(m);
    const eg = new THREE.EdgesGeometry(geo);
    const l = new THREE.LineSegments(eg, this.mapMats[1]);
    l.rotation.copy(m.rotation);
    l.position.copy(m.position);
    this.mapGroup.add(l);
    this.mapGeos.push(geo, eg);
    // Player collision uses the full wedge footprint; shots use the wall + the low front lip, so the slope stays shootable.
    this.barrierBox = new THREE.Box3(new THREE.Vector3(-14, 0, CONSOLE_BACK_Z - back), new THREE.Vector3(14, BARRIER_H, CONSOLE_FRONT_Z));
    this.colliderBoxes.push(this.barrierBox);
    this.barrierOccluders = [
      new THREE.Box3(new THREE.Vector3(-14, 0, CONSOLE_BACK_Z - back), new THREE.Vector3(14, BARRIER_H, CONSOLE_BACK_Z)),
      new THREE.Box3(new THREE.Vector3(-14, 0, CONSOLE_BACK_Z), new THREE.Vector3(14, BARRIER_H - CONSOLE_RISE, CONSOLE_FRONT_Z)),
    ];
  }

  private buildMap() {
    this.mapGroup.clear();
    this.mapGeos.forEach((g) => g.dispose());
    this.mapGeos = [];
    this.platformBoxes = [];
    this.colliderBoxes = [];
    const [concrete, , trim, front] = this.mapMats;
    // Close the room behind the player.
    this.addBox(0, 4, 10.2, 28, 8, 0.4, front, true, false);
    // Waist-high barrier between the player and the bot field; the control panel sits on its face.
    this.addBarrier(concrete);
    this.addBox(0, BARRIER_H + 0.01, BARRIER_Z, 28, 0.02, BARRIER_D + 0.02, trim, false, false);
    if (this.cfg.platforms) {
      for (const [x, z, h, w, d] of RANGE_PLATFORMS) {
        this.platformBoxes.push(this.addBox(x, h / 2, z, w, h, d, concrete));
        this.addBox(x, h + 0.01, z + d / 2 - 0.02, w, 0.02, 0.04, trim, false, false);
      }
    }
    if (this.cfg.peekWalls) {
      for (const [x, w] of RANGE_PEEK_WALLS) {
        this.addBox(x, PEEK_WALL_H / 2, PEEK_WALL_Z, w, PEEK_WALL_H, 0.4, concrete);
        this.addBox(x, PEEK_WALL_H + 0.01, PEEK_WALL_Z, w, 0.02, 0.42, trim, false, false);
      }
    }
  }

  /* ---------- bots ---------- */

  private placeBot(b: RangeBot) {
    const { rng } = this.c;
    const others = this.bots.filter((o) => o !== b && !o.dead);
    const move = this.cfg.botMove;
    for (let tries = 0; tries < 40; tries++) {
      if (this.platformBoxes.length && rng() < 0.5) {
        const p = this.platformBoxes[Math.floor(rng() * this.platformBoxes.length)];
        const halfW = (p.max.x - p.min.x) / 2;
        const bound = move ? Math.max(0, Math.min(1.2, halfW - 0.5)) : 0;
        const x = range(rng, p.min.x + 0.45 + bound, p.max.x - 0.45 - bound);
        const z = range(rng, p.min.z + 0.5, p.max.z - 0.5);
        if (others.some((o) => Math.hypot(o.baseX - x, o.z - z) < 1)) continue;
        Object.assign(b, { baseX: x, z, groundY: p.max.y, bound });
        return;
      }
      const bound = move ? 1.2 : 0;
      const x = range(rng, RANGE_FIELD.x[0], RANGE_FIELD.x[1]);
      const z = range(rng, RANGE_FIELD.z[0], RANGE_FIELD.z[1]);
      const clear = 0.5 + bound;
      if (this.platformBoxes.some((p) => x + clear > p.min.x && x - clear < p.max.x && z + 0.6 > p.min.z && z - 0.6 < p.max.z)) continue;
      if (others.some((o) => Math.hypot(o.baseX - x, o.z - z) < 1.1)) continue;
      Object.assign(b, { baseX: x, z, groundY: 0, bound });
      return;
    }
  }

  private spawnBot(b: RangeBot) {
    this.placeBot(b);
    b.strafe = this.cfg.botMove && b.bound > 0 ? new StrafeBot({ ...BOT_STRAFE[this.diff], bound: b.bound }, this.c.rng, b.baseX) : null;
    b.dead = false;
    b.flash = 0;
    b.crouch = b.crouchTarget = 0;
    b.crouchTimer = range(this.c.rng, 0.5, 2.5);
    b.mesh.visible = true;
  }

  private newBot(): RangeBot {
    const mesh = new BotMesh(this.c.scene, this.c.assets);
    const colors = TEAM_COLORS[this.cfg.team];
    mesh.bodyMat.color.set(colors.body);
    mesh.headMat.color.set(colors.head);
    const b: RangeBot = { mesh, baseX: 0, z: -12, groundY: 0, strafe: null, bound: 0, crouch: 0, crouchTarget: 0, crouchTimer: 1, dead: false, respawn: 0, flash: 0 };
    this.bots.push(b);
    this.spawnBot(b);
    return b;
  }

  /** Match the bot list to the config (count, colours); `respawnAll` re-places everyone. */
  private syncBots(respawnAll: boolean) {
    while (this.bots.length > this.cfg.bots) this.bots.pop()!.mesh.dispose();
    if (respawnAll) this.bots.forEach((b) => this.spawnBot(b));
    while (this.bots.length < this.cfg.bots) this.newBot();
    const colors = TEAM_COLORS[this.cfg.team];
    for (const b of this.bots) {
      b.mesh.bodyMat.color.set(colors.body);
      b.mesh.headMat.color.set(colors.head);
    }
  }

  configure(next: RangeConfig) {
    const prev = this.cfg;
    this.cfg = { ...next };
    const layout = prev.platforms !== next.platforms || prev.peekWalls !== next.peekWalls;
    if (layout) this.buildMap();
    this.syncBots(layout || prev.botMove !== next.botMove);
  }

  setDifficulty(d: Difficulty) {
    if (d === this.diff) return;
    this.diff = d;
    this.syncBots(true);
  }

  /** Hotkey: re-place every bot. */
  respawnAll() {
    this.syncBots(true);
  }

  private botX(b: RangeBot) {
    return b.strafe ? b.strafe.x : b.baseX;
  }

  /* ---------- sim ---------- */

  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3) {
    this.panel.setHover(this.panelButton(o, d));
    this.panel.update(dt, this.cfg, this.challenge, this.diff);
    this.time += dt;
    for (const b of this.bots) {
      if (b.dead) {
        b.respawn -= dt;
        if (b.respawn <= 0) this.spawnBot(b);
        continue;
      }
      b.strafe?.tick(dt);
      if (this.cfg.botCrouch) {
        b.crouchTimer -= dt;
        if (b.crouchTimer <= 0) {
          b.crouchTarget = b.crouchTarget ? 0 : 1;
          b.crouchTimer = b.crouchTarget ? range(this.c.rng, 0.35, 0.9) : range(this.c.rng, ...RANGE_CROUCH_GAP[this.diff]);
        }
      } else b.crouchTarget = 0;
      b.crouch += Math.max(-dt * 8, Math.min(dt * 8, b.crouchTarget - b.crouch));
    }
    this.updateDecals(dt);
  }

  private blockedBefore(o: THREE.Vector3, d: THREE.Vector3, dist: number) {
    this.ray.set(o, d);
    for (const b of this.colliderBoxes) {
      if (b === this.barrierBox) continue;
      if (this.ray.intersectBox(b, _rq) && _rq.distanceTo(o) < dist - 0.05) return true;
    }
    for (const b of this.barrierOccluders) {
      if (this.ray.intersectBox(b, _rq) && _rq.distanceTo(o) < dist - 0.05) return true;
    }
    return false;
  }

  /** The panel button the ray points at, unless something solid is in the way. */
  private panelButton(o: THREE.Vector3, d: THREE.Vector3) {
    const h = this.panel.hit(o, d);
    if (!h || this.blockedBefore(o, d, h.dist)) return null;
    return h.id;
  }

  ui(o: THREE.Vector3, d: THREE.Vector3) {
    const id = this.panelButton(o, d);
    if (!id) return false;
    this.panel.press(id);
    this.c.sfx("ui");
    this.c.rangeAction?.(id);
    return true;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    let best: RangeBot | null = null;
    let bestDist = Infinity;
    let bestPart: "head" | "body" = "body";
    for (const b of this.bots) {
      if (b.dead) continue;
      const x = this.botX(b);
      const part = hitBot(o, d, x, b.groundY, b.z, b.crouch);
      if (!part) continue;
      const dist = _rq.set(x - o.x, b.groundY + 1.1 - o.y, b.z - o.z).dot(d);
      if (dist < bestDist) {
        bestDist = dist;
        best = b;
        bestPart = part;
      }
    }
    if (best && !this.blockedBefore(o, d, bestDist)) {
      if (bestPart === "body" && this.cfg.headshotOnly) {
        best.flash = 1;
        this.c.sfx("body");
        return;
      }
      this.kills++;
      this.secKills++;
      const head = bestPart === "head";
      if (head) this.headshots++;
      const x = this.botX(best);
      this.c.sfx(head ? "head" : "hit");
      this.c.crumble({ kind: "bot", x, y: best.groundY, z: best.z, crouch: best.crouch, head, color: TEAM_COLORS[this.cfg.team].body });
      this.c.kill?.(head, bestDist);
      best.dead = true;
      best.respawn = RANGE_RESPAWN[this.diff];
      best.mesh.visible = false;
      return;
    }
    this.c.sfx("shot");
    if (this.cfg.impacts) this.impact(o, d);
  }

  /* ---------- bullet impacts ---------- */

  private impact(o: THREE.Vector3, d: THREE.Vector3) {
    let t = Infinity;
    _rn.set(0, 0, 0);
    const consider = (tt: number, nx: number, ny: number, nz: number) => {
      if (tt > 0.05 && tt < t) {
        t = tt;
        _rn.set(nx, ny, nz);
      }
    };
    if (d.y < 0) consider(-o.y / d.y, 0, 1, 0);
    if (d.z < 0) consider((-22 - o.z) / d.z, 0, 0, 1);
    if (d.x > 0) consider((14 - o.x) / d.x, -1, 0, 0);
    if (d.x < 0) consider((-14 - o.x) / d.x, 1, 0, 0);
    this.ray.set(o, d);
    for (const b of this.colliderBoxes) {
      if (!this.ray.intersectBox(b, _rq)) continue;
      const tt = _rq.distanceTo(o);
      if (tt >= t) continue;
      const e = 1e-3;
      const nx = Math.abs(_rq.x - b.min.x) < e ? -1 : Math.abs(_rq.x - b.max.x) < e ? 1 : 0;
      const ny = !nx && Math.abs(_rq.y - b.min.y) < e ? -1 : !nx && Math.abs(_rq.y - b.max.y) < e ? 1 : 0;
      const nz = !nx && !ny ? (Math.abs(_rq.z - b.min.z) < e ? -1 : 1) : 0;
      consider(tt, nx, ny, nz);
    }
    if (!isFinite(t) || t > 80) return;
    const p = o.clone().addScaledVector(d, t).addScaledVector(_rn, 0.004);
    const mat = this.decalMat.clone();
    const mesh = new THREE.Mesh(this.decalGeo, mat);
    mesh.position.copy(p);
    mesh.lookAt(p.clone().add(_rn));
    this.c.scene.add(mesh);
    this.decals.push({ mesh, age: 0 });
    if (this.decals.length > 40) this.removeDecal(0);
  }

  private removeDecal(i: number) {
    const dcl = this.decals[i];
    this.c.scene.remove(dcl.mesh);
    (dcl.mesh.material as THREE.Material).dispose();
    this.decals.splice(i, 1);
  }

  private updateDecals(dt: number) {
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const dcl = this.decals[i];
      dcl.age += dt;
      if (dcl.age > 5) this.removeDecal(i);
      else (dcl.mesh.material as THREE.MeshBasicMaterial).opacity = dcl.age < 4 ? 0.9 : 0.9 * (5 - dcl.age);
    }
  }

  /* ---------- render / stats ---------- */

  render(alpha: number) {
    for (const b of this.bots) {
      if (b.dead) continue;
      const x = b.strafe ? b.strafe.prevX + (b.strafe.x - b.strafe.prevX) * alpha : b.baseX;
      b.mesh.place(x, b.groundY, b.z);
      b.mesh.blob.position.y = b.groundY + 0.01;
      b.mesh.setCrouch(b.crouch);
      b.flash *= 0.85;
      b.mesh.glow(b.flash * 0.6, b.flash * 0.6);
    }
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  done() {
    return this.challenge > 0 && this.kills >= this.challenge;
  }

  private score() {
    // Challenge score: kills per minute x 100 (so faster clears score higher).
    return this.time > 0 ? Math.round((this.kills * 6000) / this.time) : 0;
  }

  live() {
    return {
      score: this.challenge ? this.score() : this.kills * 100,
      accuracy: this.shots ? this.kills / this.shots : 0,
      hits: this.kills,
      headshots: this.headshots,
      onTarget: false,
    };
  }

  result(): Partial<TrainerResult> {
    return {
      score: this.score(),
      accuracy: this.shots ? this.kills / this.shots : 0,
      hits: this.kills,
      shots: this.shots,
      headshots: this.headshots,
      targets: this.challenge,
      avgTimeToKillMs: this.kills ? Math.round((this.time / this.kills) * 1000) : 0,
      range: { ...this.cfg },
    };
  }

  dispose() {
    this.bots.forEach((b) => b.mesh.dispose());
    while (this.decals.length) this.removeDecal(0);
    this.c.scene.remove(this.mapGroup);
    this.mapGeos.forEach((g) => g.dispose());
    this.mapMats.forEach((m) => m.dispose());
    this.decalGeo.dispose();
    this.panel.dispose();
  }
}

/* ---------- Arena (hold the middle; bots push in from every side) ---------- */

interface ArenaProfile {
  /** Seconds between spawns at the start and at the end of the ramp. */
  interval: [number, number];
  maxAlive: number;
  /** Forward run speed as a fraction of rifle speed (215u/s). */
  speed: number;
  /** Strafe speed as a fraction of rifle speed. */
  lateral: number;
  stopChance: number;
  lives: number;
}

const ARENA: Record<Difficulty, ArenaProfile> = {
  easy: { interval: [1.7, 0.9], maxAlive: 4, speed: 0.55, lateral: 0.5, stopChance: 0.35, lives: 5 },
  medium: { interval: [1.25, 0.6], maxAlive: 6, speed: 0.7, lateral: 0.7, stopChance: 0.3, lives: 3 },
  hard: { interval: [0.95, 0.42], maxAlive: 8, speed: 0.9, lateral: 0.9, stopChance: 0.25, lives: 3 },
};

const ZONE_HALF = 2;
const BREACH_HALF = 2.55;
const RIFLE = 215 * U;

interface ArenaBot {
  mesh: BotMesh;
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  vx: number;
  vz: number;
  lat: number;
  latTimer: number;
  moving: boolean;
  modeTimer: number;
  speedMul: number;
  crouch: number;
  crouchTarget: number;
  born: number;
}

class ArenaScenario implements Scenario {
  readonly clickToShoot = true;
  readonly weapons = true;
  readonly openWorld = true;
  readonly movement: MoveSpec = { spawn: [0, 0, 0], bounds: { x: [-ZONE_HALF, ZONE_HALF], z: [-ZONE_HALF, ZONE_HALF] }, colliders: () => [] };
  private p: ArenaProfile;
  private bots: ArenaBot[] = [];
  private pool: BotMesh[] = [];
  private zone = new THREE.Group();
  private zoneGeos: THREE.BufferGeometry[] = [];
  private zoneMats: THREE.Material[] = [];
  private time = 0;
  private spawnT = 1.2;
  private lives: number;
  private breaches = 0;
  private shots = 0;
  private kills = 0;
  private headshots = 0;
  private spawned = 0;
  private points = 0;
  private ttks: number[] = [];
  private secKills = 0;
  private px = 0;
  private pz = 0;

  constructor(private c: ScenarioCtx) {
    this.p = ARENA[c.difficulty];
    this.lives = this.p.lives;
    this.buildZone();
  }

  private buildZone() {
    const edge = new THREE.MeshBasicMaterial({ color: C_ORANGE });
    const fill = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.06, depthWrite: false });
    const glow = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.18, depthWrite: false });
    this.zoneMats.push(edge, fill, glow);
    const s = ZONE_HALF * 2 + 0.2;
    const bar = new THREE.BoxGeometry(s, 0.05, 0.06);
    const barGlow = new THREE.PlaneGeometry(s, 0.5);
    const plate = new THREE.PlaneGeometry(s, s);
    this.zoneGeos.push(bar, barGlow, plate);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const m = new THREE.Mesh(bar, edge);
      m.position.set(Math.sin(a) * (s / 2), 0.025, Math.cos(a) * (s / 2));
      m.rotation.y = a;
      this.zone.add(m);
      const g = new THREE.Mesh(barGlow, glow);
      g.position.set(Math.sin(a) * (s / 2), 0.25, Math.cos(a) * (s / 2));
      g.rotation.y = a;
      this.zone.add(g);
    }
    const f = new THREE.Mesh(plate, fill);
    f.rotation.x = -Math.PI / 2;
    f.position.y = 0.012;
    this.zone.add(f);
    this.c.scene.add(this.zone);
  }

  private interval() {
    // Ramp spawn rate over the first 45 s.
    const k = Math.min(1, this.time / 45);
    return this.p.interval[0] + (this.p.interval[1] - this.p.interval[0]) * k;
  }

  private spawn() {
    const { rng } = this.c;
    const a = rng() * Math.PI * 2;
    const r = range(rng, 18, 24);
    const mesh = this.pool.pop() ?? new BotMesh(this.c.scene, this.c.assets);
    mesh.visible = true;
    mesh.glow(0, 0);
    const x = this.px + Math.sin(a) * r;
    const z = this.pz + Math.cos(a) * r;
    this.bots.push({
      mesh, x, z, prevX: x, prevZ: z, vx: 0, vz: 0,
      lat: rng() < 0.5 ? -1 : 1, latTimer: range(rng, 0.2, 0.6),
      moving: true, modeTimer: range(rng, 0.6, 1.6), speedMul: 1,
      crouch: 0, crouchTarget: 0, born: this.time,
    });
    this.spawned++;
  }

  private remove(i: number) {
    const b = this.bots[i];
    b.mesh.visible = false;
    this.pool.push(b.mesh);
    this.bots.splice(i, 1);
  }

  tick(dt: number, o: THREE.Vector3) {
    this.time += dt;
    this.px = o.x;
    this.pz = o.z;
    const { rng } = this.c;
    const p = this.p;

    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      if (this.bots.length < p.maxAlive) this.spawn();
      this.spawnT = this.interval();
    }

    for (let i = this.bots.length - 1; i >= 0; i--) {
      const b = this.bots[i];
      b.prevX = b.x;
      b.prevZ = b.z;
      const dx = this.px - b.x;
      const dz = this.pz - b.z;
      const dist = Math.hypot(dx, dz) || 1;
      const fx = dx / dist, fz = dz / dist;

      // Human-ish rhythm: move segments (run or walk) broken by stop-and-shoot pauses.
      b.modeTimer -= dt;
      if (b.modeTimer <= 0) {
        if (b.moving && rng() < p.stopChance && dist > 5) {
          b.moving = false;
          b.modeTimer = range(rng, 0.25, 0.6);
          b.crouchTarget = rng() < 0.35 ? 1 : 0;
        } else {
          b.moving = true;
          b.modeTimer = range(rng, 0.6, 1.6);
          b.speedMul = rng() < 0.25 ? 0.52 : 1;
          b.crouchTarget = 0;
        }
      }
      // ADAD strafing while advancing.
      b.latTimer -= dt;
      if (b.latTimer <= 0) {
        const r = rng();
        b.lat = r < 0.15 ? 0 : b.lat === 0 ? (rng() < 0.5 ? -1 : 1) : r < 0.8 ? -b.lat : b.lat;
        b.latTimer = range(rng, 0.2, 0.75);
      }

      let tx = 0, tz = 0;
      if (b.moving) {
        const fwd = RIFLE * p.speed * b.speedMul;
        const side = RIFLE * p.lateral * b.speedMul * b.lat;
        tx = fx * fwd - fz * side;
        tz = fz * fwd + fx * side;
        const mag = Math.hypot(tx, tz);
        const cap = 250 * U * b.speedMul;
        if (mag > cap) {
          tx *= cap / mag;
          tz *= cap / mag;
        }
      }
      const max = 26 * dt;
      b.vx += Math.max(-max, Math.min(max, tx - b.vx));
      b.vz += Math.max(-max, Math.min(max, tz - b.vz));
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.crouch += Math.max(-dt * 8, Math.min(dt * 8, b.crouchTarget - b.crouch));

      // Keep bots from stacking on each other.
      for (const o2 of this.bots) {
        if (o2 === b) continue;
        const sx = b.x - o2.x, sz = b.z - o2.z;
        const d2 = sx * sx + sz * sz;
        if (d2 < 0.49 && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (0.7 - d) / 2;
          b.x += (sx / d) * push;
          b.z += (sz / d) * push;
        }
      }

      if (Math.abs(b.x) < BREACH_HALF && Math.abs(b.z) < BREACH_HALF) {
        this.lives--;
        this.breaches++;
        this.c.sfx("body");
        this.c.pop(new THREE.Vector3(b.x, 1, b.z), "#ff5c5c", 0.8);
        this.remove(i);
      }
    }
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    let best = -1;
    let bestDist = Infinity;
    let part = "body" as "head" | "body";
    this.bots.forEach((b, i) => {
      const h = hitBot(o, d, b.x, 0, b.z, b.crouch);
      if (!h) return;
      const dist = (b.x - o.x) * d.x + (b.z - o.z) * d.z;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        part = h;
      }
    });
    if (best < 0) return this.c.sfx("shot");
    const b = this.bots[best];
    const head = part === "head";
    this.kills++;
    this.secKills++;
    if (head) this.headshots++;
    this.points += 100 + (head ? 50 : 0);
    this.ttks.push(this.time - b.born);
    this.c.sfx(head ? "head" : "hit");
    this.c.crumble({ kind: "bot", x: b.x, y: 0, z: b.z, crouch: b.crouch, head, color: BOT_BODY });
    this.c.kill?.(head, bestDist);
    this.remove(best);
  }

  render(alpha: number) {
    for (const b of this.bots) {
      b.mesh.place(b.prevX + (b.x - b.prevX) * alpha, 0, b.prevZ + (b.z - b.prevZ) * alpha);
      b.mesh.setCrouch(b.crouch);
    }
  }

  radar(px: number, pz: number, yaw: number) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    return this.bots.map((b) => {
      const dx = b.x - px, dz = b.z - pz;
      return { x: (dx * rx + dz * rz) / 24, y: (dx * fx + dz * fz) / 24 };
    });
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  done() {
    return this.lives <= 0;
  }

  live() {
    return { score: this.points, accuracy: this.shots ? this.kills / this.shots : 0, hits: this.kills, headshots: this.headshots, onTarget: false, lives: this.lives };
  }

  result(): Partial<TrainerResult> {
    const avg = this.ttks.length ? this.ttks.reduce((a, b) => a + b, 0) / this.ttks.length : 0;
    return {
      score: this.points,
      accuracy: this.shots ? this.kills / this.shots : 0,
      hits: this.kills,
      shots: this.shots,
      headshots: this.headshots,
      targets: this.spawned,
      avgTimeToKillMs: Math.round(avg * 1000),
      livesLeft: Math.max(0, this.lives),
      breaches: this.breaches,
    };
  }

  dispose() {
    this.bots.forEach((b) => b.mesh.dispose());
    this.pool.forEach((m) => m.dispose());
    this.c.scene.remove(this.zone);
    this.zoneGeos.forEach((g) => g.dispose());
    this.zoneMats.forEach((m) => m.dispose());
  }
}

/* ---------- Strafe: walk the whole chamber, up to 5 bots ADAD around you ---------- */

interface StrafeDuelProfile {
  /** Run speed (m/s) and ground acceleration (m/s²): high accel = snappy CS counter-strafes. */
  speed: number;
  accel: number;
  /** Seconds between direction changes. */
  interval: [number, number];
  /** Chance a decision is a stop (counter-strafe and hold) instead of a direction change. */
  stopChance: number;
  /** Chance a decision starts a burst of quick jiggle taps. */
  jiggleChance: number;
  jumpChance: number;
  crouchChance: number;
}

const STRAFE_DUEL: Record<Difficulty, StrafeDuelProfile> = {
  easy: { speed: 170 * U, accel: 16, interval: [0.5, 1.2], stopChance: 0.2, jiggleChance: 0.08, jumpChance: 0, crouchChance: 0.1 },
  medium: { speed: 225 * U, accel: 30, interval: [0.28, 0.85], stopChance: 0.18, jiggleChance: 0.16, jumpChance: 0.04, crouchChance: 0.14 },
  hard: { speed: 250 * U, accel: 48, interval: [0.16, 0.6], stopChance: 0.15, jiggleChance: 0.24, jumpChance: 0.09, crouchChance: 0.18 },
};
const STRAFE_MAX_ALIVE = 5;
const STRAFE_HP = 100;
const STRAFE_HEAD_DMG = 50; // 2 headshots
const STRAFE_BODY_DMG = 25; // 4 body shots
const STRAFE_KILL_BONUS = 50;
/** Walkable chamber: the room's walls, plus a wall this mode adds behind the spawn. */
const CHAMBER = { x: [-13.4, 13.4] as [number, number], z: [-21.4, 9.4] as [number, number], front: 10 };

interface DuelBot {
  mesh: BotMesh;
  x: number;
  z: number;
  y: number;
  prevX: number;
  prevZ: number;
  prevY: number;
  vx: number;
  vz: number;
  vy: number;
  /** -1 = A, 1 = D, 0 = stopped (relative to the player). */
  lat: number;
  timer: number;
  /** Remaining quick taps in a jiggle burst. */
  jiggle: number;
  /** Distance this bot likes to keep from the player. */
  pref: number;
  /** Slow forward/back drift (W/S), changes now and then. */
  radial: number;
  crouch: number;
  crouchTarget: number;
  hp: number;
  flash: number;
  headFlash: number;
  firstHit: number;
}

class StrafeDuelScenario implements Scenario {
  readonly clickToShoot = true;
  readonly weapons = true;
  readonly movement: MoveSpec = { spawn: [0, 0, 2], bounds: { x: CHAMBER.x, z: CHAMBER.z }, colliders: () => [] };
  private p: StrafeDuelProfile;
  private bots: DuelBot[] = [];
  private pool: BotMesh[] = [];
  /** Times (sim seconds) at which a new bot appears. */
  private queue: number[] = [];
  private wall = new THREE.Group();
  private outline = new THREE.Group();
  private wallGeos: THREE.BufferGeometry[] = [];
  private wallMats: THREE.Material[] = [];
  private time = 0;
  private shots = 0;
  private hitShots = 0;
  private headHits = 0;
  private bodyHits = 0;
  private kills = 0;
  private headKills = 0;
  private points = 0;
  private ttks: number[] = [];
  private secKills = 0;
  private px = 0;
  private pz = 2;
  private fx = 0;
  private fz = -1;

  private ow: boolean;

  constructor(private c: ScenarioCtx) {
    this.ow = c.feel === "ow";
    const base = STRAFE_DUEL[c.difficulty];
    // Overwatch players: one speed (slower on easy), instant direction changes, fewer holds, lots more jumps.
    this.p = this.ow
      ? { ...base, speed: OW_SPEED * (c.difficulty === "easy" ? 0.8 : 1), accel: OW_ACCEL * (c.difficulty === "easy" ? 0.4 : 1),
          stopChance: base.stopChance * 0.6, jumpChance: base.jumpChance + 0.08, crouchChance: base.crouchChance * 0.7 }
      : base;
    // Three right away, the rest shortly after.
    this.queue = [0, 0, 0, 0.7, 1.4];
    this.buildWall();
  }

  /** Night sky: no walls, so the walkable area is outlined on the floor instead. */
  setSky(on: boolean) {
    this.wall.visible = !on;
    this.outline.visible = on;
  }

  /** Closes the open end of the chamber behind the spawn (the drills never look that way). */
  private buildWall() {
    const [x0, x1] = CHAMBER.x, [z0, z1] = CHAMBER.z;
    const lineMat = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.55, toneMapped: false });
    this.wallMats.push(lineMat);
    const edges: [number, number, number, number][] = [[x0, z0, x1, z0], [x0, z1, x1, z1], [x0, z0, x0, z1], [x1, z0, x1, z1]];
    for (const [ax, az, bx, bz] of edges) {
      const len = Math.hypot(bx - ax, bz - az);
      const g = new THREE.BoxGeometry(ax === bx ? 0.05 : len, 0.02, ax === bx ? len : 0.05);
      this.wallGeos.push(g);
      const m = new THREE.Mesh(g, lineMat);
      m.position.set((ax + bx) / 2, 0.012, (az + bz) / 2);
      m.userData.fx = true;
      this.outline.add(m);
    }
    this.outline.visible = false;
    this.c.scene.add(this.outline);
    const geo = new THREE.PlaneGeometry(28, 8);
    const mat = new THREE.MeshStandardMaterial({ color: "#1b1b21", roughness: 0.92 });
    const ledGeo = new THREE.BoxGeometry(28, 0.022, 0.02);
    const ledMat = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.75, toneMapped: false });
    this.wallGeos.push(geo, ledGeo);
    this.wallMats.push(mat, ledMat);
    const w = new THREE.Mesh(geo, mat);
    w.position.set(0, 4, CHAMBER.front);
    w.rotation.y = Math.PI;
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0, 0.06, CHAMBER.front - 0.01);
    this.wall.add(w, led);
    this.c.scene.add(this.wall);
  }

  private spawn() {
    const { rng } = this.c;
    const view = Math.atan2(this.fx, this.fz);
    let x = 0, z = -8;
    for (let k = 0; k < 40; k++) {
      // Mostly in front of you; widen the search if the room is in the way.
      const spread = k < 20 ? 1.2 : Math.PI;
      const a = view + (rng() * 2 - 1) * spread;
      const r = range(rng, 7, 13);
      const cx = this.px + Math.sin(a) * r;
      const cz = this.pz + Math.cos(a) * r;
      if (cx < CHAMBER.x[0] + 1 || cx > CHAMBER.x[1] - 1 || cz < CHAMBER.z[0] + 1 || cz > CHAMBER.z[1] - 1) continue;
      if (this.bots.some((b) => Math.hypot(b.x - cx, b.z - cz) < 2)) continue;
      x = cx;
      z = cz;
      break;
    }
    const mesh = this.pool.pop() ?? new BotMesh(this.c.scene, this.c.assets);
    mesh.visible = true;
    mesh.setCracked(false);
    mesh.glow(0, 0);
    this.bots.push({
      mesh, x, z, y: 0, prevX: x, prevZ: z, prevY: 0, vx: 0, vz: 0, vy: 0,
      lat: rng() < 0.5 ? -1 : 1, timer: range(rng, ...this.p.interval), jiggle: 0,
      pref: range(rng, 6, 12), radial: 0, crouch: 0, crouchTarget: 0,
      hp: STRAFE_HP, flash: 0, headFlash: 0, firstHit: -1,
    });
  }

  private remove(i: number) {
    const b = this.bots[i];
    b.mesh.visible = false;
    this.pool.push(b.mesh);
    this.bots.splice(i, 1);
  }

  /** Next ADAD decision: swap, keep going, stop (counter-strafe), or a burst of quick jiggles. */
  private decide(b: DuelBot) {
    const { rng } = this.c;
    const p = this.p;
    if (b.jiggle > 0) {
      b.jiggle--;
      b.lat = b.lat === 0 ? (rng() < 0.5 ? -1 : 1) : -b.lat;
      b.timer = range(rng, 0.11, 0.2);
      return;
    }
    const r = rng();
    if (b.lat !== 0 && r < p.stopChance) {
      b.lat = 0;
      b.timer = range(rng, 0.15, 0.45);
      b.crouchTarget = rng() < p.crouchChance ? 1 : 0;
      return;
    }
    b.crouchTarget = 0;
    if (r < p.stopChance + p.jiggleChance) {
      b.jiggle = 2 + Math.floor(rng() * 4);
      b.lat = b.lat === 0 ? (rng() < 0.5 ? -1 : 1) : -b.lat;
      b.timer = range(rng, 0.11, 0.2);
      return;
    }
    b.lat = b.lat === 0 ? (rng() < 0.5 ? -1 : 1) : rng() < 0.78 ? -b.lat : b.lat;
    b.timer = range(rng, ...p.interval);
    // Now and then drift a little forward or back while strafing.
    if (rng() < 0.3) b.radial = rng() < 0.5 ? (rng() * 2 - 1) * 0.35 : 0;
    if (p.jumpChance > 0 && b.y === 0 && rng() < p.jumpChance) b.vy = this.ow ? OW_JUMP_V : JUMP_V;
  }

  tick(dt: number, o: THREE.Vector3, d: THREE.Vector3) {
    this.time += dt;
    this.px = o.x;
    this.pz = o.z;
    const fl = Math.hypot(d.x, d.z);
    if (fl > 1e-4) {
      this.fx = d.x / fl;
      this.fz = d.z / fl;
    }
    const p = this.p;

    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i] > this.time || this.bots.length >= STRAFE_MAX_ALIVE) continue;
      this.queue.splice(i, 1);
      this.spawn();
    }

    for (const b of this.bots) {
      b.prevX = b.x;
      b.prevZ = b.z;
      b.prevY = b.y;
      b.flash = Math.max(0, b.flash - dt * 7);
      b.headFlash = Math.max(0, b.headFlash - dt * 7);
      b.timer -= dt;
      if (b.timer <= 0) this.decide(b);

      const dx = this.px - b.x;
      const dz = this.pz - b.z;
      const dist = Math.hypot(dx, dz) || 1;
      const ux = dx / dist, uz = dz / dist; // toward the player
      const rx = -uz, rz = ux; // sideways (A/D)

      // Walls: turn around instead of strafing into them.
      const nx = b.x + rx * b.lat * 1.2, nz = b.z + rz * b.lat * 1.2;
      if (b.lat !== 0 && (nx < CHAMBER.x[0] + 0.5 || nx > CHAMBER.x[1] - 0.5 || nz < CHAMBER.z[0] + 0.5 || nz > CHAMBER.z[1] - 0.5)) {
        b.lat = -b.lat;
        b.jiggle = 0;
        b.timer = range(this.c.rng, ...p.interval);
      }

      // Keep a fighting distance: close in when far, back off when you walk up on them.
      const close = dist < 3.5;
      const rad = close ? -0.9 : Math.max(-0.45, Math.min(0.45, (dist - b.pref) * 0.12)) + b.radial;
      let tx = 0, tz = 0;
      if (b.lat !== 0 || close) {
        tx = (rx * b.lat + ux * rad) * p.speed;
        tz = (rz * b.lat + uz * rad) * p.speed;
        const mag = Math.hypot(tx, tz);
        if (mag > p.speed) {
          tx *= p.speed / mag;
          tz *= p.speed / mag;
        }
      }
      const grounded = b.y === 0 && b.vy === 0;
      // CS: no control in the air. Overwatch: strong air control.
      if (grounded || this.ow) {
        const crouchMul = b.crouch > 0.5 ? (this.ow ? OW_CROUCH_SPEED / OW_SPEED : 0.34) : 1;
        const max = (grounded ? p.accel : OW_AIR_ACCEL) * dt;
        b.vx += Math.max(-max, Math.min(max, tx * crouchMul - b.vx));
        b.vz += Math.max(-max, Math.min(max, tz * crouchMul - b.vz));
      }
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      if (!grounded || b.vy > 0) {
        b.vy -= (this.ow ? OW_GRAVITY : GRAVITY) * dt;
        b.y += b.vy * dt;
        if (b.y <= 0) {
          b.y = 0;
          b.vy = 0;
        }
      }
      b.crouch += Math.max(-dt * 8, Math.min(dt * 8, b.crouchTarget - b.crouch));

      // Stay inside the chamber and off each other.
      for (const o2 of this.bots) {
        if (o2 === b) continue;
        const sx = b.x - o2.x, sz = b.z - o2.z;
        const d2 = sx * sx + sz * sz;
        if (d2 < 0.64 && d2 > 1e-6) {
          const dd = Math.sqrt(d2);
          const push = (0.8 - dd) / 2;
          b.x += (sx / dd) * push;
          b.z += (sz / dd) * push;
        }
      }
      if (b.x < CHAMBER.x[0] || b.x > CHAMBER.x[1]) {
        b.x = Math.max(CHAMBER.x[0], Math.min(CHAMBER.x[1], b.x));
        b.vx = 0;
      }
      if (b.z < CHAMBER.z[0] || b.z > CHAMBER.z[1]) {
        b.z = Math.max(CHAMBER.z[0], Math.min(CHAMBER.z[1], b.z));
        b.vz = 0;
      }
    }
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    let best = -1;
    let bestDist = Infinity;
    let part = "body" as "head" | "body";
    this.bots.forEach((b, i) => {
      const h = hitBot(o, d, b.x, b.y, b.z, b.crouch);
      if (!h) return;
      const dist = (b.x - o.x) * d.x + (b.z - o.z) * d.z;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        part = h;
      }
    });
    if (best < 0) return this.c.sfx("shot");
    const b = this.bots[best];
    const head = part === "head";
    const dmg = head ? STRAFE_HEAD_DMG : STRAFE_BODY_DMG;
    this.hitShots++;
    if (head) this.headHits++;
    else this.bodyHits++;
    this.points += dmg;
    if (b.firstHit < 0) b.firstHit = this.time;
    b.hp -= dmg;
    if (b.hp > 0) {
      b.mesh.flinch(head);
      if (head) {
        b.headFlash = 1;
        b.mesh.setCracked(true);
        this.c.spark?.(b.x, b.y + HEAD_Y - CROUCH_DROP * b.crouch, b.z, C_GOLD, 14);
        this.c.sfx("headHit");
      } else {
        b.flash = 1;
        this.c.sfx("bodyHit");
      }
      return;
    }
    this.kills++;
    this.secKills++;
    if (head) this.headKills++;
    this.points += STRAFE_KILL_BONUS;
    this.ttks.push(this.time - b.firstHit);
    this.c.sfx(head ? "head" : "hit");
    this.c.crumble({ kind: "bot", x: b.x, y: b.y, z: b.z, crouch: b.crouch, head, color: BOT_BODY });
    this.c.kill?.(head, bestDist);
    b.mesh.setCracked(false);
    this.remove(best);
    this.queue.push(this.time + range(this.c.rng, 0.45, 0.9));
  }

  render(alpha: number) {
    for (const b of this.bots) {
      b.mesh.place(b.prevX + (b.x - b.prevX) * alpha, b.prevY + (b.y - b.prevY) * alpha, b.prevZ + (b.z - b.prevZ) * alpha, this.px, this.pz);
      b.mesh.setCrouch(b.crouch);
      b.mesh.glow(b.flash * 1.4, b.headFlash * 1.6);
    }
  }

  radar(px: number, pz: number, yaw: number) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    return this.bots.map((b) => {
      const dx = b.x - px, dz = b.z - pz;
      return { x: (dx * rx + dz * rz) / 24, y: (dx * fx + dz * fz) / 24 };
    });
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  live() {
    return { score: this.points, accuracy: this.shots ? this.hitShots / this.shots : 0, hits: this.kills, headshots: this.headKills, onTarget: false };
  }

  result(): Partial<TrainerResult> {
    const avg = this.ttks.length ? this.ttks.reduce((a, b) => a + b, 0) / this.ttks.length : 0;
    return {
      score: this.points,
      accuracy: this.shots ? this.hitShots / this.shots : 0,
      hits: this.kills,
      shots: this.shots,
      headshots: this.headKills,
      headHits: this.headHits,
      bodyHits: this.bodyHits,
      targets: this.kills + this.bots.length,
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.bots.forEach((b) => b.mesh.dispose());
    this.pool.forEach((m) => m.dispose());
    this.c.scene.remove(this.wall, this.outline);
    this.wallGeos.forEach((g) => g.dispose());
    this.wallMats.forEach((m) => m.dispose());
  }
}

/* ---------- Spray control (CS2 Coach: the "Spray control" problem) ---------- */

/**
 * The wall drill: a target dot on a wall, the real AK-47 pattern drawn in gray from that dot (where bullets go
 * if you do not pull), and your own bullet holes in colour. Goal: all 30 bullets on the dot.
 */
interface SprayProfile {
  /** Radius around the dot that counts as on target, in degrees (a head is about 1° at 10 m). */
  ring: number;
}

const SPRAY: Record<Difficulty, SprayProfile> = {
  easy: { ring: 1.5 },
  medium: { ring: 1.0 },
  hard: { ring: 0.6 },
};
const SPRAY_WALL = 10; // m: distance to the wall
/** The match check counts the hit rate of bullet 6 and later, so those bullets count most here too. */
const LATE_BULLET = 6;

type Callout = { id: number; ok: boolean; text: string };

class SprayScenario implements Scenario {
  readonly clickToShoot = true;
  readonly weapons = true;
  readonly forceWeapon = "ak" as const;
  readonly forceGunFeel = true;
  readonly ownBulletHoles = true;
  private p: SprayProfile;
  private wall: THREE.Mesh;
  private dotTex = dotTexture();
  private ringTex = ringTexture();
  private ghost: THREE.Sprite[] = [];
  private ringMesh: THREE.Mesh;
  private centre: THREE.Mesh;
  private holes: THREE.Sprite[] = [];
  private target = new THREE.Vector3(0, EYE_HEIGHT, -SPRAY_WALL);
  private phase: "ready" | "spray" | "review" = "ready";
  private idle = 0;
  private n = 0;
  private sHits = 0;
  private sLate = 0;
  private sLateHits = 0;
  private sPoints = 0;
  private shots = 0;
  private hits = 0;
  private late = 0;
  private lateHits = 0;
  private sprays = 0;
  private fullSprays = 0;
  private points = 0;
  private secHits = 0;
  private call: Callout | null = null;

  constructor(private c: ScenarioCtx) {
    this.p = SPRAY[c.difficulty];
    const wz = -SPRAY_WALL;
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(8, 5.5), new THREE.MeshStandardMaterial({ color: "#3b3b44", roughness: 0.95 }));
    this.wall.position.set(0, 2.75, wz);
    c.scene.add(this.wall);
    // Target: a ring the size of the on-target zone, and a bright dot in the middle.
    const r = Math.tan(this.p.ring * DEG) * SPRAY_WALL;
    this.ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(r - 0.012, r + 0.012, 48),
      new THREE.MeshBasicMaterial({ color: C_GREEN, transparent: true, opacity: 0.8, depthWrite: false }),
    );
    this.ringMesh.position.set(0, EYE_HEIGHT, wz + 0.004);
    this.ringMesh.userData.fx = true;
    c.scene.add(this.ringMesh);
    this.centre = new THREE.Mesh(new THREE.CircleGeometry(0.03, 20), new THREE.MeshBasicMaterial({ color: C_GREEN, depthWrite: false }));
    this.centre.position.set(0, EYE_HEIGHT, wz + 0.005);
    this.centre.userData.fx = true;
    c.scene.add(this.centre);
    // The real AK-47 pattern from the dot: bullet i lands here when you hold still.
    for (let i = 0; i < AK_PATTERN.length; i++) {
      const [x, y] = AK_PATTERN[i];
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.ringTex, color: "#c9c9d6", transparent: true, opacity: 0.85, depthWrite: false }));
      s.position.set(Math.tan(x * AK_PATTERN_SCALE * DEG) * SPRAY_WALL, EYE_HEIGHT + Math.tan(y * AK_PATTERN_SCALE * DEG) * SPRAY_WALL, wz + 0.006);
      s.scale.setScalar(0.16);
      this.c.scene.add(s);
      this.ghost.push(s);
    }
  }

  private say(ok: boolean, text: string) {
    this.call = { id: (this.call?.id ?? 0) + 1, ok, text };
  }

  private clearHoles() {
    for (const h of this.holes) {
      this.c.scene.remove(h);
      h.material.dispose();
    }
    this.holes = [];
  }

  private endSpray() {
    this.sprays++;
    this.phase = "review";
    this.idle = 0;
    if (this.n >= AK_PATTERN.length) this.fullSprays++;
    this.points += this.sPoints;
    const late = this.sLate ? Math.round((100 * this.sLateHits) / this.sLate) : 0;
    this.say(
      this.sLate > 0 && late >= 50,
      `${this.sHits}/${this.n} on target${this.sLate ? ` · bullet ${LATE_BULLET}+ ${late}%` : ""}`,
    );
  }

  tick(dt: number) {
    if (this.phase === "spray") {
      this.idle += dt;
      // A spray ends when you let go of the trigger (or the magazine is empty).
      if (this.idle > 0.25) this.endSpray();
    } else if (this.phase === "review") this.idle += dt;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    if (this.phase !== "spray") {
      // Your holes stay on the wall until you start the next spray.
      if (this.phase === "review" && this.idle < 0.3) return;
      this.clearHoles();
      this.phase = "spray";
      this.n = this.sHits = this.sLate = this.sLateHits = this.sPoints = 0;
    }
    this.idle = 0;
    this.n++;
    this.shots++;
    const isLate = this.n >= LATE_BULLET;
    if (isLate) {
      this.sLate++;
      this.late++;
    }
    if (d.z > -1e-4) return;
    const wz = -SPRAY_WALL + 0.008;
    const t = (wz - o.z) / d.z;
    const x = o.x + d.x * t;
    const y = o.y + d.y * t;
    const err = Math.atan(Math.hypot(x - this.target.x, y - this.target.y) / SPRAY_WALL) / DEG;
    const hit = err <= this.p.ring;
    if (hit) {
      this.sHits++;
      this.hits++;
      this.secHits++;
      if (isLate) {
        this.sLateHits++;
        this.lateHits++;
      }
      this.sPoints += isLate ? 15 : 10;
      this.c.sfx("bodyHit");
    } else this.c.sfx("shot");
    const color = hit ? C_GREEN : isLate ? "#ff5c5c" : "#ffffff";
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.dotTex, color, depthWrite: false }));
    s.position.set(x, y, wz);
    s.scale.setScalar(0.1);
    this.c.scene.add(s);
    this.holes.push(s);
  }

  render() {}

  sampleSecond() {
    const v = this.secHits;
    this.secHits = 0;
    return v;
  }

  live() {
    return {
      score: this.points + (this.phase === "spray" ? this.sPoints : 0),
      accuracy: this.late ? this.lateHits / this.late : 0,
      hits: this.hits,
      onTarget: false,
      callout: this.call ?? undefined,
    };
  }

  result(): Partial<TrainerResult> {
    if (this.phase === "spray") this.endSpray();
    return {
      score: this.points,
      accuracy: this.late ? this.lateHits / this.late : 0,
      hits: this.hits,
      shots: this.shots,
      targets: this.sprays,
      sprays: this.fullSprays,
      earlyHitRate: this.shots - this.late ? (this.hits - this.lateHits) / (this.shots - this.late) : 0,
    };
  }

  dispose() {
    this.clearHoles();
    for (const g of this.ghost) {
      this.c.scene.remove(g);
      g.material.dispose();
    }
    this.dotTex.dispose();
    this.ringTex.dispose();
    for (const m of [this.wall, this.ringMesh, this.centre]) {
      this.c.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}

/* ---------- Counter-strafe (CS2 Coach: the "Shooting while moving" problem) ---------- */

interface CounterProfile {
  timeout: number;
  dist: [number, number];
  maxAngle: number;
  strafe: StrafeProfile | null;
}

const COUNTER: Record<Difficulty, CounterProfile> = {
  easy: { timeout: 2.4, dist: [8, 11], maxAngle: 15, strafe: null },
  medium: { timeout: 1.6, dist: [9, 14], maxAngle: 22, strafe: null },
  hard: {
    timeout: 1.15,
    dist: [10, 16],
    maxAngle: 28,
    strafe: { bound: 1, maxSpeed: 215 * U, accel: 26, minInterval: 0.25, maxInterval: 0.7, stopChance: 0.25, jumpChance: 0 },
  },
};
const LANE = 3.2;

class CounterScenario implements Scenario {
  readonly clickToShoot = true;
  readonly weapons = true;
  readonly forceWeapon = "ak" as const;
  readonly forceGunFeel = true;
  readonly movement: MoveSpec = { spawn: [0, 0, 0], bounds: { x: [-LANE, LANE], z: [-0.35, 0.35] }, colliders: () => [] };
  private p: CounterProfile;
  private mesh: BotMesh;
  private lane: THREE.Mesh;
  private up = false;
  private wait = 0.6;
  private age = 0;
  private x = 0;
  private z = -10;
  private bot: StrafeBot | null = null;
  private shots = 0;
  private stopped = 0;
  private kills = 0;
  private heads = 0;
  private targets = 0;
  private ttks: number[] = [];
  private points = 0;
  private secKills = 0;
  private flash = 0;
  private call: Callout | null = null;

  constructor(private c: ScenarioCtx) {
    this.p = COUNTER[c.difficulty];
    this.mesh = new BotMesh(c.scene, c.assets);
    this.mesh.visible = false;
    this.lane = new THREE.Mesh(
      new THREE.PlaneGeometry(LANE * 2 + 0.6, 0.9),
      new THREE.MeshBasicMaterial({ color: "#4fffb0", transparent: true, opacity: 0.12, depthWrite: false }),
    );
    this.lane.rotation.x = -Math.PI / 2;
    this.lane.position.set(0, 0.012, 0);
    c.scene.add(this.lane);
  }

  private say(ok: boolean, text: string) {
    this.call = { id: (this.call?.id ?? 0) + 1, ok, text };
  }

  private spawn() {
    const { rng } = this.c;
    const ang = range(rng, -this.p.maxAngle, this.p.maxAngle) * DEG;
    const d = range(rng, this.p.dist[0], this.p.dist[1]);
    this.x = Math.sin(ang) * d;
    this.z = -Math.cos(ang) * d;
    this.bot = this.p.strafe ? new StrafeBot(this.p.strafe, rng, this.x) : null;
    this.up = true;
    this.age = 0;
    this.targets++;
    this.mesh.place(this.x, 0, this.z);
    this.mesh.visible = true;
  }

  private despawn() {
    this.up = false;
    this.mesh.visible = false;
    this.wait = range(this.c.rng, 0.35, 0.8);
  }

  tick(dt: number) {
    if (!this.up) {
      this.wait -= dt;
      // A bot only shows up while you run: the drill is the stop, not the waiting.
      const g = this.c.gun?.();
      if (this.wait <= 0 && (!g || g.speed > g.max * 0.6)) this.spawn();
      return;
    }
    this.age += dt;
    this.bot?.tick(dt);
    if (this.age >= this.p.timeout) this.despawn();
  }

  private bx() {
    return this.bot ? this.bot.x : this.x;
  }

  shoot(o: THREE.Vector3, d: THREE.Vector3) {
    this.shots++;
    const g = this.c.gun?.();
    const ok = g ? g.accurate : true;
    const speed = Math.round(g?.speed ?? 0);
    if (ok) this.stopped++;
    const hit = this.up ? hitBot(o, d, this.bx(), 0, this.z) : null;
    if (!ok) {
      this.say(false, `Moving · ${speed} u/s`);
      if (hit) this.flash = 1;
      return this.c.sfx("shot");
    }
    if (!hit) {
      this.say(true, `Stopped · ${speed} u/s`);
      return this.c.sfx("shot");
    }
    this.kills++;
    this.secKills++;
    this.ttks.push(this.age);
    if (hit === "head") this.heads++;
    this.points += 100 + (hit === "head" ? 50 : 0) + Math.round(50 * Math.max(0, 1 - this.age / this.p.timeout));
    this.say(true, `Stopped · ${speed} u/s · ${hit === "head" ? "headshot" : "kill"}`);
    this.c.sfx(hit === "head" ? "head" : "hit");
    this.c.crumble({ kind: "bot", x: this.bx(), y: 0, z: this.z, head: hit === "head", color: BOT_BODY });
    this.despawn();
  }

  render(alpha: number) {
    if (!this.up) return;
    const x = this.bot ? this.bot.prevX + (this.bot.x - this.bot.prevX) * alpha : this.x;
    this.mesh.place(x, 0, this.z);
    this.flash *= 0.85;
    this.mesh.glow(this.flash * 0.6, this.flash * 0.2);
  }

  sampleSecond() {
    const v = this.secKills;
    this.secKills = 0;
    return v;
  }

  live() {
    return {
      score: this.points,
      accuracy: this.shots ? this.stopped / this.shots : 0,
      hits: this.kills,
      headshots: this.heads,
      onTarget: false,
      callout: this.call ?? undefined,
    };
  }

  result(): Partial<TrainerResult> {
    const avg = this.ttks.length ? this.ttks.reduce((a, b) => a + b, 0) / this.ttks.length : 0;
    return {
      score: this.points,
      accuracy: this.shots ? this.stopped / this.shots : 0,
      hits: this.kills,
      shots: this.shots,
      headshots: this.heads,
      targets: this.targets,
      movingShots: this.shots - this.stopped,
      avgTimeToKillMs: Math.round(avg * 1000),
    };
  }

  dispose() {
    this.mesh.dispose();
    this.c.scene.remove(this.lane);
    this.lane.geometry.dispose();
    (this.lane.material as THREE.Material).dispose();
  }
}

const SCENARIOS: Record<Mode, new (c: ScenarioCtx) => Scenario> = {
  tracking: TrackingScenario,
  flicks: FlicksScenario,
  headshots: HeadshotsScenario,
  airtrack: AirTrackScenario,
  switching: SwitchingScenario,
  precision: PrecisionScenario,
  peeks: PeeksScenario,
  range: RangeScenario,
  arena: ArenaScenario,
  strafe: StrafeDuelScenario,
  spray: SprayScenario,
  counter: CounterScenario,
};

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export interface RunConfig {
  mode: Mode;
  difficulty: Difficulty;
  seed: string;
  /** Infinity = no time limit (Range free play). */
  durationMs: number;
  range?: RangeConfig;
  /** Countdown before the run starts. Default 3000. */
  countdownMs?: number;
}

export interface EngineCallbacks {
  onState?: (state: TrainerState, countdown: number) => void;
  onStats?: (stats: LiveStats) => void;
  onComplete?: (result: Omit<TrainerResult, "daily" | "dailyKey">) => void;
  onLockError?: () => void;
  /** Reports whether the browser granted raw (unaccelerated) mouse input on the latest lock. */
  onRawInput?: (raw: boolean) => void;
  /** Fires on every kill in Range mode (kill feed). */
  onKill?: (e: { head: boolean; distance: number }) => void;
  /** In-world Range panel button (e.g. "toggle:platforms", "bots+", "start"). */
  onRangeAction?: (action: string) => void;
}

interface Pop {
  mesh: THREE.Mesh;
  t: number;
  size: number;
}

/** One crumble voxel. Cosmetic only (Math.random is fine: it never touches the deterministic sim). */
interface Vox {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; wx: number; wy: number;
  size: number;
  age: number;
  hold: number;
  life: number;
  floor: number;
  r: number; g: number; b: number;
}
const VOX_MAX = 5000;
const ROOM_BG = new THREE.Color("#09090c");
const _voxObj = new THREE.Object3D();
const HIT_STOP = 0.045;


/* ------------------------------------------------------------------ */
/* First-person weapon models (drawn in their own pass, on top)        */
/* Procedural, detailed models built after each real gun's shape:      */
/* side profiles are extruded with bevels, then small parts added.     */
/* ------------------------------------------------------------------ */

interface GunPose {
  /** Model origin in viewmodel camera space. */
  base: THREE.Vector3;
  rotY: number;
  muzzle: THREE.Vector3;
  kickBack: number;
  kickRot: number;
  flash: number;
  /** Muzzle-flash tint (default warm orange). */
  flashColor?: string;
  /** Y2K effects: glow accents pulse, a ring bursts at the muzzle, sparkles on reload. */
  y2k?: boolean;
  /** Animated parts for the reload. */
  slide?: THREE.Object3D;
  mag?: THREE.Object3D;
  /** Direction the magazine drops (down the grip). */
  magAxis?: THREE.Vector3;
  /** Slide top: [y, zFront, zBack] (for the glint that runs along it after a reload). */
  slideTop?: [number, number, number];
}

interface GunMats {
  metal: THREE.Material;
  steel: THREE.Material;
  polymer: THREE.Material;
  stipple: THREE.Material;
  rubber: THREE.Material;
  recess: THREE.Material;
  wood: THREE.Material;
  woodDark: THREE.Material;
  paint: THREE.Material;
  glass: THREE.Material;
  white: THREE.Material;
  orange: THREE.Material;
  green: THREE.Material;
  mark: THREE.Material;
  chrome: THREE.Material;
  satin: THREE.Material;
  cobalt: THREE.Material;
  gripRubber: THREE.Material;
  /** Unlit accent lines (Cobalt-S); brightness is driven per frame. */
  glow: THREE.MeshBasicMaterial;
}

/** Path command in side view: [z, y] = line to; ["q", cz, cy, z, y] = quadratic curve. */
type PC = [number, number] | ["q", number, number, number, number];

class GunKit {
  constructor(public g: THREE.Group, public geos: THREE.BufferGeometry[], public m: GunMats) {}

  add(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    this.geos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    this.g.add(mesh);
    return mesh;
  }

  private path(cmds: PC[], target: THREE.Shape | THREE.Path) {
    cmds.forEach((c, i) => {
      if (c[0] === "q") target.quadraticCurveTo(c[1], c[2], c[3], c[4]);
      else if (i === 0) target.moveTo(c[0] as number, c[1] as number);
      else target.lineTo(c[0] as number, c[1] as number);
    });
    return target;
  }

  /** Side-profile extrusion: outline in (z, y), extruded across the gun's width, centred on x. */
  ext(cmds: PC[], width: number, mat: THREE.Material, x = 0, bevel = 0.0016, holes: PC[][] = []) {
    const shape = this.path(cmds, new THREE.Shape()) as THREE.Shape;
    holes.forEach((h) => shape.holes.push(this.path(h, new THREE.Path()) as THREE.Path));
    const depth = Math.max(0.0005, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 14 });
    geo.rotateY(-Math.PI / 2);
    geo.translate(depth / 2, 0, 0);
    return this.add(geo, mat, x);
  }

  /** Front-profile extrusion: outline in (x, y), extruded along z from zFront back by len. */
  extZ(shape: THREE.Shape, len: number, mat: THREE.Material, y: number, zFront: number, bevel = 0.0012) {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 18 });
    return this.add(geo, mat, 0, y, zFront);
  }

  rb(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, r = Math.min(w, h, d) * 0.22) {
    return this.add(new RoundedBoxGeometry(w, h, d, 2, r), mat, x, y, z, rx);
  }
  bx(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
  }
  /** Cylinder along z (rBack at +z end, rFront at -z end). */
  cz(rFront: number, len: number, mat: THREE.Material, x: number, y: number, z: number, seg = 24, rBack = rFront) {
    return this.add(new THREE.CylinderGeometry(rBack, rFront, len, seg), mat, x, y, z, Math.PI / 2);
  }
  /** Cylinder along x. */
  cx(r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, seg = 16) {
    return this.add(new THREE.CylinderGeometry(r, r, len, seg), mat, x, y, z, 0, 0, Math.PI / 2);
  }
  /** Cylinder along y. */
  cy(r: number, len: number, mat: THREE.Material, x: number, y: number, z: number, seg = 18) {
    return this.add(new THREE.CylinderGeometry(r, r, len, seg), mat, x, y, z);
  }
  /** Ring around the z axis. */
  ring(r: number, t: number, mat: THREE.Material, x: number, y: number, z: number) {
    return this.add(new THREE.TorusGeometry(r, t, 8, 28), mat, x, y, z);
  }
  /** Pin/rivet heads on both sides. */
  pins(xs: number, y: number, z: number, r = 0.0022) {
    this.cx(r, xs * 2 + 0.0012, this.m.steel, 0, y, z, 10);
  }
  /** Row of rail teeth on top (Picatinny). */
  rail(y: number, zFrom: number, zTo: number, w = 0.022, axis: "top" | "side" | "bottom" = "top", x = 0) {
    const n = Math.floor((zTo - zFrom) / 0.0105);
    for (let i = 0; i <= n; i++) {
      const z = zFrom + i * 0.0105;
      if (axis === "top") this.bx(w, 0.004, 0.0055, this.m.metal, x, y, z);
      else if (axis === "bottom") this.bx(w, 0.004, 0.0055, this.m.metal, x, y, z);
      else this.bx(0.004, w, 0.0055, this.m.metal, x, y, z);
    }
  }
  /** Small CS2DLE mark on the right side. */
  mark(x: number, y: number, z: number, w = 0.05) {
    const mesh = this.add(new THREE.PlaneGeometry(w, w * 0.19), this.m.mark, x, y, z, 0, Math.PI / 2);
    mesh.renderOrder = 2;
  }
}

const GLOW_BASE = new THREE.Color("#3fc6ff");
const PISTOL_POSE = { base: new THREE.Vector3(0.165, -0.13, -0.4), rotY: 0.1, kickBack: 0.035, kickRot: 0.18, flash: 0.07 };
const RIFLE_POSE = { base: new THREE.Vector3(0.135, -0.15, -0.3), rotY: 0.05, kickBack: 0.018, kickRot: 0.06, flash: 0.1 };

/* ---------- pistols ---------- */

interface PistolSpec {
  w: number;
  h: number;
  l: number;
  slide: THREE.Material;
  frame: THREE.Material;
  glock?: boolean;
  hammer?: boolean;
  gripAngle?: number;
  gripH?: number;
  suppressor?: boolean;
  deagle?: boolean;
  frontSerrations?: boolean;
}

function buildPistol(k: GunKit, s: PistolSpec): GunPose {
  const { m } = k;
  const f = -s.l / 2, b = s.l / 2;
  const sy = 0.02, top = sy + s.h / 2, yB = sy - s.h / 2;
  const ga = s.gripAngle ?? 0.3, gh = s.gripH ?? 0.11;
  const zGf = b - 0.058, zTG = zGf - 0.05;

  // Slide: rounded top-front, chamfered bottom-front.
  k.ext(
    [
      [f, yB + 0.007], [f, top - 0.006], ["q", f, top, f + 0.008, top], [b - 0.006, top], ["q", b, top, b, top - 0.006],
      [b, yB], [f + 0.012, yB], [f, yB + 0.007],
    ],
    s.w, s.slide, 0, s.glock ? 0.0012 : 0.0022,
  );
  if (s.deagle) {
    // Full-length trapezoid barrel with a grooved top rib.
    const bs = new THREE.Shape();
    bs.moveTo(-s.w * 0.42, 0);
    bs.lineTo(s.w * 0.42, 0);
    bs.lineTo(s.w * 0.28, 0.018);
    bs.lineTo(-s.w * 0.28, 0.018);
    bs.closePath();
    k.extZ(bs, s.l * 0.97, s.slide, top - 0.004, f - 0.002);
    for (let i = 0; i < 18; i++) k.bx(s.w * 0.3, 0.0015, 0.004, m.recess, 0, top + 0.0145, f + 0.012 + i * 0.013);
    k.pins(s.w / 2, top + 0.004, f + 0.02, 0.002);
  }
  // Rear (and optional front) slide serrations on both sides.
  const ser = (z0: number, n: number) => {
    for (let i = 0; i < n; i++) k.bx(s.w + 0.0016, s.h * 0.62, 0.0022, m.recess, 0, sy - 0.001, z0 - i * 0.0048);
  };
  ser(b - 0.012, 8);
  if (s.frontSerrations) ser(f + 0.05, 5);
  // Ejection port with exposed barrel hood, extractor.
  k.bx(0.003, s.h * 0.42, s.l * 0.2, m.recess, s.w / 2 - 0.0008, sy + s.h * 0.16, -0.012);
  k.bx(0.0024, s.h * 0.34, s.l * 0.18, m.steel, s.w / 2 - 0.0012, sy + s.h * 0.16, -0.012);
  k.bx(0.0016, 0.004, 0.018, m.metal, s.w / 2 + 0.0004, sy + s.h * 0.2, 0.016);

  // Frame: dust cover, moulded trigger guard (with hole), grip with beavertail (and finger grooves on the Glock).
  const gF: [number, number] = [zGf + Math.sin(ga) * gh, yB - 0.04 - Math.cos(ga) * gh];
  const gR: [number, number] = [gF[0] + 0.046 * Math.cos(ga), gF[1] + 0.046 * Math.sin(ga)];
  const front: PC[] = [];
  if (s.glock) {
    for (let i = 1; i <= 3; i++) {
      const t0 = (i - 1) / 3, t1 = i / 3;
      const pz = zGf + (gF[0] - zGf) * t1, py = yB - 0.04 + (gF[1] - (yB - 0.04)) * t1;
      const mz = zGf + (gF[0] - zGf) * (t0 + t1) / 2 - 0.005, my = yB - 0.04 + (gF[1] - (yB - 0.04)) * (t0 + t1) / 2;
      front.push(["q", mz, my, pz, py]);
    }
  } else front.push(gF);
  k.ext(
    [
      [f + 0.004, yB], [f + 0.004, yB - 0.018], [zTG - 0.004, yB - 0.02], ["q", zTG, yB - 0.052, zTG + 0.014, yB - 0.054],
      [zGf - 0.004, yB - 0.054], [zGf, yB - 0.04], ...front, gR,
      ["q", gR[0] + 0.012, yB - 0.03, b + 0.008, yB - 0.012], ["q", b + 0.004, yB - 0.004, b - 0.006, yB],
    ],
    s.w * 0.9, s.frame, 0, 0.002,
    [[[zTG + 0.005, yB - 0.022], [zGf - 0.007, yB - 0.022], [zGf - 0.007, yB - 0.046], [zTG + 0.012, yB - 0.046], ["q", zTG + 0.005, yB - 0.046, zTG + 0.005, yB - 0.036]]],
  );
  // Accessory rail slots under the dust cover.
  for (let i = 0; i < 3; i++) k.bx(s.w * 0.92, 0.003, 0.004, m.recess, 0, yB - 0.016, f + 0.014 + i * 0.012);
  // Stippled grip panels on both sides.
  const gc: [number, number] = [(zGf + gR[0]) / 2 + 0.002, (yB - 0.04 + gF[1]) / 2];
  for (const side of [-1, 1]) {
    // Face outward (±x), then lean with the grip angle around x.
    k.add(new THREE.PlaneGeometry(0.032, gh * 0.76), m.stipple, side * (s.w * 0.45 + 0.0018), gc[1], gc[0], -ga, side * Math.PI / 2);
  }
  // Magazine baseplate, mag release, slide stop, takedown lever.
  k.ext([[gF[0] - 0.002, gF[1] + 0.004], [gR[0] + 0.004, gR[1] + 0.004], [gR[0] + 0.006, gR[1] - 0.004], [gF[0] - 0.004, gF[1] - 0.005]], s.w * 0.95, m.polymer, 0, 0.0014);
  k.rb(0.004, 0.008, 0.008, m.metal, s.w * 0.45 + 0.001, yB - 0.025, zGf + 0.002, 0, 0.0015);
  k.rb(0.003, 0.005, 0.026, m.metal, -(s.w * 0.45 + 0.0012), yB - 0.006, zTG + 0.01, 0, 0.0012);
  k.rb(0.003, 0.005, 0.008, m.metal, -(s.w * 0.45 + 0.0012), yB - 0.012, zTG - 0.012, 0, 0.0012);
  k.pins(s.w * 0.45, yB - 0.012, zTG + 0.022, 0.0015);
  // Trigger (curved blade).
  k.ext([[zTG + 0.026, yB - 0.022], ["q", zTG + 0.02, yB - 0.034, zTG + 0.026, yB - 0.044], [zTG + 0.03, yB - 0.043], ["q", zTG + 0.025, yB - 0.033, zTG + 0.031, yB - 0.022]], 0.0055, m.metal, 0, 0.0008);
  // Hammer with spur.
  if (s.hammer) k.ext([[b - 0.004, sy - 0.006], [b + 0.01, sy + 0.009], [b + 0.016, sy + 0.006], [b + 0.008, sy - 0.004], [b + 0.004, sy - 0.012]], 0.008, m.metal, 0, 0.0008);
  // Sights: front blade with orange dot, rear notch with white dots.
  const sTop = s.deagle ? top + 0.0145 : top;
  k.bx(0.0045, 0.006, 0.01, m.metal, 0, sTop + 0.003, f + 0.01);
  k.bx(0.0032, 0.0032, 0.0012, m.orange, 0, sTop + 0.004, f + 0.0048);
  for (const side of [-1, 1]) {
    k.bx(0.0075, 0.007, 0.009, m.metal, side * 0.006, sTop + 0.0035, b - 0.01);
    k.bx(0.0022, 0.0022, 0.0012, m.white, side * 0.006, sTop + 0.004, b - 0.0152);
  }
  // Barrel crown + bore, recoil spring guide under it.
  const by = s.deagle ? top + 0.005 : sy + 0.002;
  k.cz(s.deagle ? 0.0105 : 0.0078, 0.008, m.steel, 0, by, f - 0.002);
  k.cz(s.deagle ? 0.0052 : 0.0042, 0.009, m.recess, 0, by, f - 0.0025, 16);
  k.cz(0.0035, 0.006, m.recess, 0, yB + 0.006, f + 0.001, 12);
  let muzzleZ = f - 0.008;
  if (s.suppressor) {
    // Threaded collar, body with grip rings, chamfered front cap.
    k.cz(0.0092, 0.012, m.steel, 0, by, f - 0.008, 20);
    k.cz(0.0155, 0.14, m.polymer, 0, by, f - 0.085, 32);
    for (let i = 0; i < 4; i++) k.ring(0.0156, 0.0011, m.recess, 0, by, f - 0.035 - i * 0.03);
    k.cz(0.0105, 0.012, m.polymer, 0, by, f - 0.161, 32, 0.0155);
    k.cz(0.0045, 0.013, m.recess, 0, by, f - 0.161, 16);
    muzzleZ = f - 0.168;
  }
  k.mark(s.w / 2 + 0.0006, sy - 0.002, -0.004, Math.min(0.046, s.l * 0.24));
  return {
    ...PISTOL_POSE,
    muzzle: new THREE.Vector3(0, by, muzzleZ),
    ...(s.deagle ? { kickRot: 0.32, kickBack: 0.05 } : {}),
  };
}

/* ---------- AK-47 ---------- */

function buildAK(k: GunKit): GunPose {
  const { m } = k;
  // Stamped receiver with rear tang.
  k.ext([[-0.17, 0.02], [0.12, 0.02], [0.142, 0.002], [0.142, -0.018], [0.112, -0.03], [-0.17, -0.03]], 0.036, m.metal, 0, 0.0014);
  // Magwell indent + trunnion rivets.
  k.bx(0.0372, 0.004, 0.06, m.recess, 0, -0.024, -0.08);
  for (const z of [-0.158, -0.142, -0.05, -0.034, 0.075, 0.095]) k.pins(0.018, -0.018, z, 0.0021);
  for (const z of [-0.154, 0.085]) k.pins(0.018, 0.008, z, 0.0019);
  // Dust cover (rounded top) with stiffening ribs and rear button.
  const dc = new THREE.Shape();
  dc.moveTo(-0.0172, 0);
  dc.lineTo(0.0172, 0);
  dc.lineTo(0.0172, 0.006);
  dc.absarc(0, 0.006, 0.0172, 0, Math.PI, false);
  dc.closePath();
  k.extZ(dc, 0.25, m.metal, 0.02, -0.11);
  for (const z of [-0.07, 0.0, 0.07]) k.bx(0.024, 0.0025, 0.012, m.metal, 0, 0.0425, z);
  k.cz(0.004, 0.008, m.metal, 0, 0.03, 0.144, 12);
  // Selector lever (long plate, right side) + charging handle.
  k.bx(0.0028, 0.007, 0.095, m.metal, 0.0196, 0.004, 0.035, 0.12);
  k.bx(0.004, 0.012, 0.012, m.metal, 0.0198, -0.004, 0.08);
  k.cx(0.0045, 0.022, m.steel, 0.028, 0.012, -0.075, 12);
  k.add(new THREE.SphereGeometry(0.0058, 14, 10), m.steel, 0.04, 0.012, -0.075);
  // Rear sight block + leaf with slider.
  k.ext([[-0.165, 0.02], [-0.11, 0.02], [-0.11, 0.032], [-0.15, 0.04], [-0.165, 0.038]], 0.026, m.metal, 0, 0.001);
  k.bx(0.018, 0.0035, 0.05, m.metal, 0, 0.042, -0.135, -0.05);
  k.bx(0.021, 0.006, 0.008, m.metal, 0, 0.044, -0.128);
  // Wood lower handguard with finger grooves + steel retainers.
  k.ext([[-0.335, 0.01], [-0.17, 0.01], [-0.17, -0.022], ["q", -0.19, -0.034, -0.215, -0.028], ["q", -0.24, -0.036, -0.265, -0.028], ["q", -0.3, -0.034, -0.335, -0.022]], 0.043, m.wood, 0, 0.003);
  k.rb(0.046, 0.04, 0.008, m.metal, 0, -0.006, -0.168, 0, 0.003);
  k.rb(0.046, 0.04, 0.008, m.metal, 0, -0.006, -0.338, 0, 0.003);
  // Wood upper handguard (half-round) over the gas tube.
  k.add(new THREE.CylinderGeometry(0.0128, 0.0128, 0.15, 20, 1, false, -Math.PI / 2, Math.PI), m.wood, 0, 0.034, -0.252, Math.PI / 2);
  k.cz(0.009, 0.02, m.metal, 0, 0.034, -0.335, 16);
  // 45° gas block, barrel, cleaning rod.
  k.ext([[-0.33, 0.006], [-0.33, 0.045], [-0.352, 0.045], [-0.372, 0.018], [-0.372, 0.006]], 0.022, m.metal, 0, 0.0012);
  k.cz(0.0068, 0.25, m.metal, 0, 0.012, -0.47, 20, 0.0078);
  k.cz(0.0026, 0.2, m.steel, 0, -0.004, -0.46, 10);
  // Front sight base with protective ears, post, orange dot.
  k.ext([[-0.525, 0.002], [-0.555, 0.002], [-0.555, 0.03], [-0.525, 0.03]], 0.018, m.metal, 0, 0.0012);
  for (const side of [-1, 1]) k.ext([[-0.53, 0.03], [-0.55, 0.03], [-0.546, 0.054], [-0.534, 0.054]], 0.003, m.metal, side * 0.0085, 0.0005);
  k.bx(0.0025, 0.016, 0.003, m.metal, 0, 0.044, -0.54);
  k.bx(0.0025, 0.003, 0.002, m.orange, 0, 0.052, -0.5405);
  // Slant muzzle brake.
  k.cz(0.0098, 0.032, m.metal, 0, 0.012, -0.575, 20);
  k.bx(0.022, 0.012, 0.012, m.recess, 0, 0.022, -0.592, 0.6);
  k.cz(0.0045, 0.033, m.recess, 0, 0.012, -0.575, 12);
  // Curved banana magazine with ribs and floor plate.
  k.ext([[-0.105, -0.03], [-0.056, -0.03], ["q", -0.06, -0.12, -0.124, -0.186], [-0.17, -0.176], ["q", -0.11, -0.11, -0.105, -0.03]], 0.025, m.metal, 0, 0.0018);
  k.rb(0.028, 0.006, 0.052, m.metal, 0, -0.184, -0.147, 0.42, 0.0015);
  // Trigger guard (with hole), trigger, pistol grip.
  k.ext([[-0.036, -0.03], [-0.036, -0.05], ["q", -0.036, -0.06, -0.026, -0.06], [0.022, -0.06], [0.026, -0.03]], 0.008, m.metal, 0, 0.0008,
    [[[-0.031, -0.032], [0.02, -0.032], [0.018, -0.054], [-0.026, -0.054], ["q", -0.031, -0.054, -0.031, -0.046]]]);
  k.ext([[-0.012, -0.03], ["q", -0.018, -0.042, -0.011, -0.052], [-0.007, -0.051], ["q", -0.012, -0.041, -0.006, -0.03]], 0.005, m.metal, 0, 0.0007);
  k.ext([[0.022, -0.03], [0.052, -0.03], ["q", 0.058, -0.075, 0.078, -0.118], [0.048, -0.124], ["q", 0.038, -0.07, 0.022, -0.03]], 0.028, m.woodDark, 0, 0.003);
  // Wooden stock with steel butt plate, screws and sling swivel.
  k.ext([[0.138, 0.014], [0.4, -0.006], [0.404, -0.088], ["q", 0.25, -0.052, 0.14, -0.03]], 0.035, m.wood, 0, 0.004);
  k.ext([[0.4, -0.006], [0.409, -0.006], [0.413, -0.09], [0.404, -0.088]], 0.037, m.metal, 0, 0.0012);
  k.cx(0.0022, 0.0386, m.steel, 0, -0.02, 0.402, 10);
  k.ring(0.006, 0.0014, m.metal, 0, -0.07, 0.36);
  k.mark(0.0186, 0.0, -0.06, 0.06);
  return { ...RIFLE_POSE, muzzle: new THREE.Vector3(0, 0.012, -0.595) };
}

/* ---------- M4A4 / M4A1-S ---------- */

function buildM4(k: GunKit, silenced: boolean): GunPose {
  const { m } = k;
  // Upper receiver profile + top rail.
  k.ext([[-0.125, 0.0], [-0.125, 0.032], [0.122, 0.032], [0.132, 0.02], [0.132, 0.0]], 0.034, m.polymer, 0, 0.0016);
  k.bx(0.021, 0.006, 0.258, m.metal, 0, 0.0365, 0.004);
  k.rail(0.0405, -0.12, 0.125);
  // Forward assist, ejection port + open dust cover, brass deflector, charging handle.
  k.cz(0.0065, 0.03, m.metal, 0.021, 0.02, 0.098, 16);
  k.cz(0.0075, 0.006, m.recess, 0.021, 0.02, 0.083, 16);
  k.bx(0.003, 0.014, 0.05, m.recess, 0.0172, 0.017, -0.004);
  k.bx(0.0012, 0.004, 0.05, m.metal, 0.019, 0.006, -0.004);
  k.ext([[0.026, 0.004], [0.04, 0.004], [0.04, 0.026], [0.03, 0.026]], 0.006, m.polymer, 0.02, 0.001);
  k.ext([[0.13, 0.03], [0.146, 0.03], [0.146, 0.036], [0.13, 0.036]], 0.03, m.metal, 0, 0.0008);
  // Lower receiver with flared magwell, takedown pins, selector, mag release, bolt catch.
  k.ext([[-0.104, 0.0], [0.122, 0.0], [0.122, -0.022], [0.088, -0.032], [-0.04, -0.032], [-0.046, -0.052], [-0.106, -0.052], [-0.11, -0.03]], 0.032, m.polymer, 0, 0.0016);
  k.pins(0.016, -0.008, -0.1, 0.0024);
  k.pins(0.016, -0.008, 0.112, 0.0024);
  k.cx(0.0055, 0.004, m.metal, -0.0175, -0.012, 0.042, 16);
  k.bx(0.0025, 0.004, 0.018, m.metal, -0.0195, -0.012, 0.034, -0.3);
  k.cx(0.0045, 0.004, m.metal, 0.0172, -0.02, -0.036, 14);
  k.rb(0.003, 0.016, 0.01, m.metal, -0.0172, -0.012, -0.03, 0, 0.0012);
  // Trigger guard (with hole), trigger, pistol grip with finger groove.
  k.ext([[-0.036, -0.032], [-0.036, -0.05], [0.032, -0.05], [0.036, -0.032]], 0.007, m.polymer, 0, 0.0008, [[[-0.031, -0.034], [0.03, -0.034], [0.03, -0.045], [-0.031, -0.045]]]);
  k.ext([[0.0, -0.032], ["q", -0.006, -0.04, 0.0, -0.046], [0.004, -0.0455], ["q", 0.0, -0.04, 0.005, -0.032]], 0.0048, m.metal, 0, 0.0006);
  k.ext([[0.036, -0.03], [0.066, -0.03], ["q", 0.072, -0.07, 0.088, -0.112], [0.058, -0.118], ["q", 0.052, -0.095, 0.046, -0.082], ["q", 0.052, -0.06, 0.036, -0.03]], 0.028, m.polymer, 0, 0.0028);
  let muzzleZ: number;
  if (silenced) {
    // Slim round handguard with vent slots, then a long suppressor.
    k.cz(0.0205, 0.215, m.polymer, 0, 0.014, -0.234, 28);
    for (let i = 0; i < 6; i++) for (const side of [-1, 1]) k.bx(0.004, 0.006, 0.018, m.recess, side * 0.0195, 0.014, -0.16 - i * 0.03);
    k.ring(0.021, 0.0016, m.metal, 0, 0.014, -0.342);
    k.cz(0.0072, 0.035, m.metal, 0, 0.014, -0.36);
    k.cz(0.0175, 0.215, m.metal, 0, 0.014, -0.485, 32);
    for (let i = 0; i < 5; i++) k.ring(0.0176, 0.0012, m.recess, 0, 0.014, -0.4 - i * 0.04);
    k.cz(0.012, 0.012, m.metal, 0, 0.014, -0.598, 32, 0.0175);
    k.cz(0.0045, 0.013, m.recess, 0, 0.014, -0.598, 16);
    muzzleZ = -0.606;
  } else {
    // Quad-rail handguard, A-frame front sight, barrel, birdcage flash hider.
    k.rb(0.042, 0.044, 0.212, m.polymer, 0, 0.012, -0.235, 0, 0.004);
    k.bx(0.021, 0.006, 0.212, m.metal, 0, 0.037, -0.235);
    k.rail(0.0405, -0.335, -0.135);
    for (const side of [-1, 1]) {
      k.bx(0.006, 0.02, 0.212, m.metal, side * 0.023, 0.012, -0.235);
      k.rail(0.012, -0.335, -0.135, 0.022, "side", side * 0.0265);
    }
    k.bx(0.021, 0.006, 0.212, m.metal, 0, -0.013, -0.235);
    k.rail(-0.0165, -0.335, -0.135);
    k.ext([[-0.355, 0.004], [-0.388, 0.004], [-0.378, 0.058], [-0.365, 0.058]], 0.013, m.metal, 0, 0.001, [[[-0.36, 0.014], [-0.381, 0.014], [-0.376, 0.04], [-0.366, 0.04]]]);
    k.bx(0.0025, 0.012, 0.0025, m.metal, 0, 0.064, -0.371);
    k.bx(0.0025, 0.003, 0.0015, m.orange, 0, 0.0705, -0.3718);
    k.cz(0.0072, 0.19, m.metal, 0, 0.012, -0.44);
    k.cz(0.0102, 0.045, m.metal, 0, 0.012, -0.552, 20);
    for (let i = 0; i < 4; i++) k.bx(0.0215, 0.003, 0.03, m.recess, 0, 0.012, -0.552, 0, 0, (i * Math.PI) / 4);
    k.cz(0.0045, 0.046, m.recess, 0, 0.012, -0.552, 12);
    muzzleZ = -0.575;
  }
  // STANAG magazine (slight curve) with side ribs and floor plate.
  k.ext([[-0.104, -0.05], [-0.05, -0.05], ["q", -0.058, -0.105, -0.072, -0.168], [-0.118, -0.163], ["q", -0.104, -0.105, -0.104, -0.05]], 0.024, m.metal, 0, 0.0016);
  for (const dz of [0.012, 0.03]) k.bx(0.0252, 0.075, 0.0025, m.recess, 0, -0.1, -0.078 - dz, 0.15);
  k.rb(0.027, 0.006, 0.05, m.polymer, 0, -0.167, -0.095, 0.12, 0.0015);
  // Buffer tube with castle nut + collapsible stock with sling slot and butt pad.
  k.cz(0.0135, 0.16, m.polymer, 0, 0.006, 0.2, 20);
  k.ring(0.0145, 0.0022, m.metal, 0, 0.006, 0.128);
  k.ext([[0.205, 0.018], [0.33, 0.02], [0.334, -0.068], [0.3, -0.064], ["q", 0.27, -0.03, 0.205, -0.012]], 0.041, m.polymer, 0, 0.003);
  k.bx(0.043, 0.006, 0.02, m.recess, 0, -0.04, 0.315);
  k.ext([[0.33, 0.02], [0.342, 0.02], [0.346, -0.07], [0.334, -0.068]], 0.043, m.rubber, 0, 0.0015);
  // Folding rear sight.
  k.ext([[0.07, 0.04], [0.1, 0.04], [0.098, 0.064], [0.086, 0.064], [0.084, 0.056], [0.078, 0.056], [0.076, 0.064], [0.072, 0.064]], 0.018, m.metal, 0, 0.0008);
  k.mark(0.0176, -0.02, 0.02, 0.05);
  return { ...RIFLE_POSE, muzzle: new THREE.Vector3(0, silenced ? 0.014 : 0.012, muzzleZ) };
}

/* ---------- AWP ---------- */

function buildAWP(k: GunKit): GunPose {
  const { m } = k;
  // Green chassis: fore-end, body, comb, butt, with a real thumbhole.
  k.ext(
    [
      [-0.34, 0.004], [0.075, 0.004], [0.16, 0.004], ["q", 0.17, 0.03, 0.2, 0.034], [0.37, 0.038], [0.432, 0.032],
      [0.432, -0.104], [0.33, -0.098], ["q", 0.25, -0.066, 0.17, -0.09], [0.155, -0.118], [0.122, -0.112],
      ["q", 0.1, -0.062, 0.07, -0.036], [-0.34, -0.036],
    ],
    0.045, m.paint, 0, 0.004,
    [[[0.172, -0.004], [0.31, 0.002], [0.3, -0.058], ["q", 0.24, -0.044, 0.2, -0.062], [0.176, -0.05]]],
  );
  // Fore-end vents, bipod stud, butt pad spacers, sling cups.
  for (let i = 0; i < 5; i++) for (const side of [-1, 1]) k.bx(0.004, 0.01, 0.03, m.recess, side * 0.0226, -0.014, -0.29 + i * 0.045);
  k.cy(0.004, 0.012, m.metal, 0, -0.042, -0.31, 12);
  k.ext([[0.432, 0.032], [0.446, 0.032], [0.446, -0.104], [0.432, -0.104]], 0.046, m.rubber, 0, 0.0016);
  k.bx(0.0465, 0.135, 0.003, m.recess, 0, -0.036, 0.434);
  k.cx(0.006, 0.0472, m.metal, 0, -0.07, 0.4, 14);
  // Steel action: receiver, bolt shroud, bolt with angled handle + knob.
  k.cz(0.0165, 0.2, m.steel, 0, 0.024, 0.055, 28);
  k.cz(0.012, 0.024, m.steel, 0, 0.024, 0.165, 24);
  k.bx(0.0025, 0.012, 0.06, m.recess, 0.016, 0.028, 0.03);
  k.add(new THREE.CylinderGeometry(0.0042, 0.0042, 0.036, 12), m.steel, 0.032, 0.016, 0.112, 0, 0, Math.PI / 2 + 0.45);
  k.add(new THREE.SphereGeometry(0.0085, 18, 12), m.metal, 0.049, 0.008, 0.112);
  // Magazine, trigger guard, trigger.
  k.rb(0.03, 0.044, 0.07, m.polymer, 0, -0.052, -0.005, 0, 0.003);
  k.rb(0.032, 0.006, 0.074, m.metal, 0, -0.075, -0.005, 0, 0.0015);
  k.ext([[0.07, -0.036], [0.07, -0.056], [0.125, -0.056], [0.128, -0.036]], 0.008, m.polymer, 0, 0.0008, [[[0.075, -0.038], [0.122, -0.038], [0.122, -0.051], [0.075, -0.051]]]);
  k.ext([[0.095, -0.036], ["q", 0.089, -0.044, 0.095, -0.051], [0.099, -0.0505], ["q", 0.094, -0.044, 0.1, -0.036]], 0.005, m.metal, 0, 0.0006);
  // Long tapered barrel with fluting + ported muzzle brake.
  k.cz(0.0086, 0.6, m.steel, 0, 0.024, -0.345, 24, 0.0115);
  for (let i = 0; i < 4; i++) k.bx(0.0215, 0.0022, 0.26, m.recess, 0, 0.024, -0.3, 0, 0, (i * Math.PI) / 4);
  k.cz(0.0135, 0.06, m.metal, 0, 0.024, -0.675, 24);
  for (let i = 0; i < 3; i++) k.bx(0.0285, 0.006, 0.008, m.recess, 0, 0.024, -0.655 - i * 0.015);
  k.cz(0.005, 0.061, m.recess, 0, 0.024, -0.675, 14);
  // Scope: rings + bases with screws, tube, objective & ocular bells, turrets with knurling, lens.
  const sy = 0.078;
  for (const z of [-0.05, 0.08]) {
    k.ring(0.0148, 0.0028, m.metal, 0, sy, z);
    k.bx(0.022, 0.026, 0.016, m.metal, 0, 0.05, z);
    k.cx(0.0018, 0.031, m.steel, 0, sy - 0.012, z, 8);
  }
  k.cz(0.0135, 0.26, m.metal, 0, sy, 0.02, 32);
  k.cz(0.0235, 0.075, m.metal, 0, sy, -0.145, 36, 0.0135);
  k.ring(0.0236, 0.0018, m.recess, 0, sy, -0.178);
  k.cz(0.0215, 0.002, m.glass, 0, sy, -0.183, 36);
  k.cz(0.019, 0.055, m.metal, 0, sy, 0.175, 32, 0.0135);
  for (let i = 0; i < 4; i++) k.ring(0.0192, 0.0011, m.recess, 0, sy, 0.16 + i * 0.008);
  k.cz(0.016, 0.002, m.glass, 0, sy, 0.203, 32);
  // Elevation (top), windage (right), parallax (left) turrets.
  k.cy(0.0095, 0.024, m.metal, 0, sy + 0.022, 0.0, 24);
  for (let i = 0; i < 3; i++) k.add(new THREE.TorusGeometry(0.0096, 0.0009, 6, 24), m.recess, 0, sy + 0.016 + i * 0.006, 0.0, Math.PI / 2);
  k.cx(0.009, 0.022, m.metal, 0.024, sy, 0.0, 24);
  k.cx(0.0075, 0.016, m.metal, -0.02, sy, 0.0, 20);
  k.mark(0.0232, -0.008, -0.2, 0.07);
  return {
    base: new THREE.Vector3(0.15, -0.16, -0.32),
    rotY: 0.05,
    muzzle: new THREE.Vector3(0, 0.024, -0.708),
    kickBack: 0.07,
    kickRot: 0.22,
    flash: 0.14,
  };
}

/* ---------- Cobalt-S (original Y2K silenced pistol: chrome + cobalt blue, long satin suppressor, glow accents) ---------- */

function buildCobalt(k: GunKit): GunPose {
  const { m } = k;
  const w = 0.032, h = 0.036, l = 0.2;
  const f = -l / 2, b = l / 2;
  const sy = 0.02, top = sy + h / 2, yB = sy - h / 2;
  const ga = 0.3, gh = 0.115;
  const zGf = b - 0.058, zTG = zGf - 0.05;
  // Moving parts get their own groups (the reload animates them).
  const slideG = new THREE.Group();
  const magG = new THREE.Group();
  k.g.add(slideG, magG);
  const ks = new GunKit(slideG, k.geos, m);
  const km = new GunKit(magG, k.geos, m);

  /* Slide: chrome, with a swept fin rising at the front (the front sight) and a cobalt rear section. */
  ks.ext(
    [
      [f + 0.006, yB], [f, yB + 0.008], [f, top - 0.003], ["q", f, top, f + 0.006, top + 0.002],
      [f + 0.021, top + 0.014], ["q", f + 0.029, top + 0.0195, f + 0.04, top + 0.012], ["q", f + 0.058, top + 0.003, f + 0.085, top],
      [b - 0.006, top], ["q", b, top, b, top - 0.006], [b, yB], [f + 0.006, yB],
    ],
    w, m.chrome, 0, 0.0022,
  );
  // Fin edge highlight: a fine glow line along its crest.
  ks.bx(0.0014, 0.0012, 0.03, m.glow, 0, top + 0.0105, f + 0.043, 0.38);
  const zr = b - 0.068;
  ks.ext([[zr, yB + 0.0006], [zr, top + 0.0008], [b - 0.006, top + 0.0008], ["q", b + 0.0008, top + 0.0008, b + 0.0008, top - 0.006], [b + 0.0008, yB + 0.0006]], w + 0.0016, m.cobalt, 0, 0.0016);
  // Slanted gills cut into the cobalt rear.
  for (let i = 0; i < 5; i++) ks.bx(w + 0.0034, h * 0.56, 0.0026, m.recess, 0, sy + 0.004, zr + 0.027 + i * 0.0076, -0.42);
  // Two silver racing stripes across the blue (one thick at the seam, one thin near the back).
  ks.bx(w + 0.0044, h * 1.16, 0.0072, m.chrome, 0, sy, zr + 0.006, -0.42);
  ks.bx(w + 0.0044, h * 1.16, 0.003, m.chrome, 0, sy, zr + 0.017, -0.42);
  // Chrome flutes along the slide flanks, with a glow line under them.
  for (const side of [-1, 1]) {
    ks.cz(0.0022, 0.1, m.chrome, side * (w / 2 + 0.0004), sy + 0.006, f + 0.075, 10);
    ks.bx(0.0008, 0.0013, 0.1, m.glow, side * (w / 2 + 0.0007), sy - 0.004, f + 0.075);
  }
  // Ejection port (right), extractor, rear sight with white dots.
  ks.bx(0.003, h * 0.4, l * 0.18, m.recess, w / 2 - 0.0008, sy + h * 0.16, -0.01);
  ks.bx(0.0024, h * 0.32, l * 0.16, m.steel, w / 2 - 0.0012, sy + h * 0.16, -0.01);
  for (const side of [-1, 1]) {
    ks.bx(0.0075, 0.0065, 0.009, m.chrome, side * 0.006, top + 0.0033, b - 0.01);
    ks.bx(0.0022, 0.0022, 0.0012, m.white, side * 0.006, top + 0.004, b - 0.0152);
  }
  ks.bx(0.0032, 0.0032, 0.0012, m.glow, 0, top + 0.0165, f + 0.016);

  /* Frame: cobalt, trigger guard, grip with beavertail. */
  const gF: [number, number] = [zGf + Math.sin(ga) * gh, yB - 0.04 - Math.cos(ga) * gh];
  const gR: [number, number] = [gF[0] + 0.046 * Math.cos(ga), gF[1] + 0.046 * Math.sin(ga)];
  k.ext(
    [
      [f + 0.004, yB], [f + 0.004, yB - 0.018], [zTG - 0.004, yB - 0.02], ["q", zTG, yB - 0.052, zTG + 0.014, yB - 0.054],
      [zGf - 0.004, yB - 0.054], [zGf, yB - 0.04], gF, gR,
      ["q", gR[0] + 0.012, yB - 0.03, b + 0.008, yB - 0.012], ["q", b + 0.004, yB - 0.004, b - 0.006, yB],
    ],
    w * 0.9, m.cobalt, 0, 0.002,
    [[[zTG + 0.005, yB - 0.022], [zGf - 0.007, yB - 0.022], [zGf - 0.007, yB - 0.046], [zTG + 0.012, yB - 0.046], ["q", zTG + 0.005, yB - 0.046, zTG + 0.005, yB - 0.036]]],
  );
  // Ornamental chrome swoops along the dust cover, ending in a hooked spur under the muzzle.
  for (const side of [-1, 1]) {
    const x = side * (w * 0.45 + 0.0016);
    k.cz(0.0028, 0.085, m.chrome, x, yB - 0.006, f + 0.05, 12);
    k.cz(0.0024, 0.06, m.chrome, x, yB - 0.0125, f + 0.042, 12);
    k.add(new THREE.SphereGeometry(0.0031, 12, 8), m.chrome, x, yB - 0.006, f + 0.0075);
    k.add(new THREE.SphereGeometry(0.0027, 12, 8), m.chrome, x, yB - 0.0125, f + 0.012);
    // Pins / screws on the frame.
    k.cx(0.0024, 0.002, m.chrome, side * (w * 0.45 + 0.0012), yB - 0.012, zTG + 0.022, 12);
    k.cx(0.0024, 0.002, m.chrome, side * (w * 0.45 + 0.0012), yB - 0.006, f + 0.098, 12);
  }
  k.ext([[f + 0.008, yB - 0.004], [f - 0.008, yB - 0.01], ["q", f - 0.014, yB - 0.02, f - 0.002, yB - 0.021], [f + 0.03, yB - 0.018], [f + 0.03, yB - 0.006]], w * 0.55, m.chrome, 0, 0.0014);
  // Silver diagonal stripes across the top of the grip.
  for (const [dz, t] of [[0.0, 0.0062], [0.012, 0.0026]] as const) k.bx(w * 0.9 + 0.003, 0.05, t, m.chrome, 0, yB - 0.028, zGf + 0.002 + dz, 0.75);
  // Grip panels: black rubber with diagonal ribs and two chrome screws a side.
  const gc: [number, number] = [(zGf + gR[0]) / 2 + 0.004, (yB - 0.04 + gF[1]) / 2 - 0.002];
  const ax = new THREE.Vector2(Math.sin(ga), -Math.cos(ga)); // down the grip, in (z, y)
  for (const side of [-1, 1]) {
    const x = side * (w * 0.45 + 0.0022);
    k.add(new RoundedBoxGeometry(0.0042, gh * 0.82, 0.037, 2, 0.0016), m.gripRubber, x, gc[1], gc[0], -ga);
    for (let i = 0; i < 7; i++) {
      const t = (i - 3) * 0.0118;
      k.add(new RoundedBoxGeometry(0.0022, 0.0034, 0.03, 1, 0.001), m.gripRubber, x + side * 0.0026, gc[1] + ax.y * t, gc[0] + ax.x * t, -ga - 0.5);
    }
    for (const t of [-0.034, 0.034]) k.cx(0.003, 0.0018, m.chrome, x + side * 0.0028, gc[1] + ax.y * t, gc[0] + ax.x * t, 14);
  }
  // Controls: mag release, slide stop, trigger (chrome blade), hammer with spur.
  k.rb(0.004, 0.008, 0.008, m.chrome, w * 0.45 + 0.001, yB - 0.025, zGf + 0.002, 0, 0.0015);
  k.rb(0.003, 0.005, 0.026, m.chrome, -(w * 0.45 + 0.0012), yB - 0.006, zTG + 0.01, 0, 0.0012);
  k.ext([[zTG + 0.026, yB - 0.022], ["q", zTG + 0.019, yB - 0.034, zTG + 0.026, yB - 0.045], [zTG + 0.031, yB - 0.044], ["q", zTG + 0.025, yB - 0.033, zTG + 0.032, yB - 0.022]], 0.0055, m.chrome, 0, 0.0008);
  k.ext([[b - 0.004, sy - 0.006], [b + 0.011, sy + 0.01], [b + 0.017, sy + 0.007], [b + 0.008, sy - 0.004], [b + 0.004, sy - 0.012]], 0.008, m.chrome, 0, 0.0008);

  /* Magazine (drops out on reload): body hidden in the grip, cobalt baseplate, glow stripe on the side. */
  const mc: [number, number] = [gc[0] - 0.002, gc[1] + 0.004];
  km.add(new RoundedBoxGeometry(w * 0.66, gh * 0.98, 0.03, 2, 0.003), m.metal, 0, mc[1], mc[0], -ga);
  for (const side of [-1, 1]) km.add(new THREE.BoxGeometry(0.0008, gh * 0.7, 0.0018), m.glow, side * (w * 0.33 + 0.0004), mc[1], mc[0] - 0.004, -ga);
  km.ext([[gF[0] - 0.002, gF[1] + 0.004], [gR[0] + 0.004, gR[1] + 0.004], [gR[0] + 0.006, gR[1] - 0.005], [gF[0] - 0.004, gF[1] - 0.006]], w * 0.96, m.cobalt, 0, 0.0014);
  km.bx(w * 0.97, 0.0016, 0.03, m.chrome, 0, (gF[1] + gR[1]) / 2 - 0.006, (gF[0] + gR[0]) / 2 + 0.001, -ga + 0.04);

  /* Barrel + long satin suppressor: rounded-square body, engraved slashes near the front, glow strips. */
  const by = sy + 0.002;
  k.cz(0.0078, 0.008, m.chrome, 0, by, f - 0.002);
  k.cz(0.0094, 0.014, m.chrome, 0, by, f - 0.01, 20);
  const supL = 0.18, supZ = f - 0.017 - supL / 2;
  k.add(new RoundedBoxGeometry(0.03, 0.03, supL, 3, 0.0075), m.satin, 0, by, supZ);
  const fz = supZ - supL / 2;
  k.add(new RoundedBoxGeometry(0.026, 0.026, 0.01, 3, 0.006), m.chrome, 0, by, fz - 0.003);
  k.cz(0.0046, 0.012, m.recess, 0, by, fz - 0.005, 16);
  // Rear band where it threads on.
  k.add(new RoundedBoxGeometry(0.0318, 0.0318, 0.006, 2, 0.006), m.chrome, 0, by, supZ + supL / 2 - 0.004);
  for (let i = 0; i < 3; i++) {
    const z = fz + 0.024 + i * 0.006;
    for (const side of [-1, 1]) k.bx(0.0006, 0.024, 0.0018, m.recess, side * 0.0151, by, z, 0.5);
    k.bx(0.024, 0.0006, 0.0018, m.recess, 0, by + 0.0151, z, 0, -0.5);
  }
  // Index line + glow strips along the lower flanks.
  for (const side of [-1, 1]) {
    k.bx(0.0006, 0.0012, 0.022, m.recess, side * 0.0151, by + 0.008, supZ + supL / 2 - 0.022);
    k.bx(0.0008, 0.0014, supL * 0.62, m.glow, side * 0.0153, by - 0.0085, supZ + 0.012);
  }
  k.mark(w / 2 + 0.0006, sy - 0.004, -0.03, 0.04);
  return {
    ...PISTOL_POSE,
    base: new THREE.Vector3(0.16, -0.125, -0.37),
    muzzle: new THREE.Vector3(0, by, fz - 0.012),
    flash: 0.06,
    flashColor: "#7fdcff",
    y2k: true,
    slide: slideG,
    mag: magG,
    magAxis: new THREE.Vector3(0, -Math.cos(ga), Math.sin(ga)),
    slideTop: [top + 0.006, f, b],
  };
}

const GUN_BUILDERS: Record<string, (k: GunKit) => GunPose> = {
  glock: (k) => buildPistol(k, { w: 0.033, h: 0.034, l: 0.19, slide: k.m.polymer, frame: k.m.polymer, glock: true, gripAngle: 0.34 }),
  usp: (k) => buildPistol(k, { w: 0.034, h: 0.036, l: 0.2, slide: k.m.metal, frame: k.m.polymer, hammer: true, suppressor: true }),
  p2000: (k) => buildPistol(k, { w: 0.033, h: 0.035, l: 0.185, slide: k.m.metal, frame: k.m.polymer, hammer: true, frontSerrations: true }),
  p250: (k) => buildPistol(k, { w: 0.032, h: 0.034, l: 0.175, slide: k.m.metal, frame: k.m.polymer, hammer: true, gripH: 0.1 }),
  deagle: (k) => buildPistol(k, { w: 0.04, h: 0.04, l: 0.26, slide: k.m.steel, frame: k.m.steel, hammer: true, deagle: true, gripH: 0.12, gripAngle: 0.26 }),
  cobalt: buildCobalt,
  ak: buildAK,
  m4: (k) => buildM4(k, false),
  m4a1s: (k) => buildM4(k, true),
  awp: buildAWP,
};

function stippleTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#1a1a1f";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 128, y = Math.random() * 128, r = 0.8 + Math.random() * 1.2;
    g.fillStyle = Math.random() < 0.5 ? "#0e0e11" : "#26262c";
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Viewmodel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(68, 16 / 9, 0.01, 10); // CS-like viewmodel FOV
  private gun = new THREE.Group();
  private model = new THREE.Group();
  private muzzle = new THREE.Object3D();
  private flash: THREE.Sprite;
  private mats: GunMats;
  private allMats: THREE.Material[] = [];
  private modelGeos: THREE.BufferGeometry[] = [];
  private texs: THREE.Texture[] = [];
  private weaponId = "";
  private pose: GunPose = { ...PISTOL_POSE, muzzle: new THREE.Vector3() };
  private kick = 0;
  private flashT = 0;
  private swayX = 0;
  private swayY = 0;
  private bob = 0;
  private _v = new THREE.Vector3();
  /* Y2K effects (Cobalt-S) */
  private ring: THREE.Sprite;
  private ringT = 1;
  private glowPulse = 0;
  private sparkTex: THREE.Texture;
  private sparks: { s: THREE.Sprite; v: THREE.Vector3; t: number; life: number }[] = [];
  private glint: THREE.Sprite;
  private glintT = 1;
  /** Reload animation: seconds in (-1 = idle), length, and whether the insert burst has played. */
  private reloadT = -1;
  private reloadDur = 1;
  private reloadBurst = false;

  constructor(dotTex: THREE.Texture) {
    this.scene.add(new THREE.HemisphereLight(0xdfe3ff, 0x101014, 1.25));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(-1, 2, 1.5);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfc8ff, 0.6);
    fill.position.set(1.5, -0.5, 1);
    this.scene.add(fill);
    // Faint warm rim from behind-right (metal reflects coloured light strongly, so keep it weak and near-neutral).
    const rim = new THREE.DirectionalLight(0xe6ecff, 0.6);
    rim.position.set(2, 0.5, -2);
    this.scene.add(rim);

    // "CS2DLE" mark texture
    const tc = document.createElement("canvas");
    tc.width = 256;
    tc.height = 48;
    const tg = tc.getContext("2d")!;
    tg.font = '700 30px "Chakra Petch", system-ui, sans-serif';
    tg.textBaseline = "middle";
    tg.fillStyle = "rgba(255,255,255,0.5)";
    tg.fillText("CS2", 6, 25);
    const w3 = tg.measureText("CS2").width;
    tg.fillStyle = "#ff810a";
    tg.fillText("DLE", 6 + w3, 25);
    const markTex = new THREE.CanvasTexture(tc);
    markTex.colorSpace = THREE.SRGBColorSpace;
    markTex.anisotropy = 8;
    const stip = stippleTexture();
    this.texs.push(markTex, stip);

    this.mats = {
      metal: new THREE.MeshStandardMaterial({ color: "#2a2a31", roughness: 0.34, metalness: 0.78 }),
      steel: new THREE.MeshStandardMaterial({ color: "#8d9098", roughness: 0.26, metalness: 0.95 }),
      polymer: new THREE.MeshStandardMaterial({ color: "#16161a", roughness: 0.82, metalness: 0.05 }),
      stipple: new THREE.MeshStandardMaterial({ map: stip, roughness: 1, metalness: 0 }),
      rubber: new THREE.MeshStandardMaterial({ color: "#0e0e10", roughness: 1, metalness: 0 }),
      recess: new THREE.MeshStandardMaterial({ color: "#09090b", roughness: 0.6, metalness: 0.3 }),
      wood: new THREE.MeshStandardMaterial({ color: "#6b3f22", roughness: 0.55, metalness: 0.05 }),
      woodDark: new THREE.MeshStandardMaterial({ color: "#3e2615", roughness: 0.65, metalness: 0.05 }),
      paint: new THREE.MeshStandardMaterial({ color: "#3b4a35", roughness: 0.72, metalness: 0.08 }),
      glass: new THREE.MeshStandardMaterial({ color: "#1d3048", roughness: 0.04, metalness: 0.95, emissive: "#0b1626", emissiveIntensity: 0.6 }),
      white: new THREE.MeshBasicMaterial({ color: "#e8e8ea", toneMapped: false }),
      orange: new THREE.MeshBasicMaterial({ color: "#ff810a", toneMapped: false }),
      green: new THREE.MeshBasicMaterial({ color: "#2fff00", toneMapped: false }),
      mark: new THREE.MeshBasicMaterial({ map: markTex, transparent: true, depthWrite: false, toneMapped: false }),
      chrome: new THREE.MeshStandardMaterial({ color: "#eef1f7", roughness: 0.12, metalness: 1 }),
      satin: new THREE.MeshStandardMaterial({ color: "#e9ecf2", roughness: 0.34, metalness: 0.88 }),
      cobalt: new THREE.MeshPhysicalMaterial({ color: "#0b36d6", roughness: 0.3, metalness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.6 }),
      gripRubber: new THREE.MeshStandardMaterial({ color: "#1c1d22", roughness: 0.62, metalness: 0.1 }),
      glow: new THREE.MeshBasicMaterial({ color: GLOW_BASE.clone(), toneMapped: false }),
    };
    this.allMats.push(...Object.values(this.mats));

    this.gun.add(this.model);
    this.gun.add(this.muzzle);
    const fm = new THREE.SpriteMaterial({ map: dotTex, color: "#ffb347", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.allMats.push(fm);
    this.flash = new THREE.Sprite(fm);
    this.flash.visible = false;
    this.muzzle.add(this.flash);
    // Y2K muzzle ring + sparkle texture + the glint that runs along the slide after a reload.
    const ringTex = (() => {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const g = c.getContext("2d")!;
      const gr = g.createRadialGradient(64, 64, 34, 64, 64, 62);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(0.55, "rgba(160,240,255,0.95)");
      gr.addColorStop(0.75, "rgba(255,150,235,0.6)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })();
    this.sparkTex = (() => {
      const c = document.createElement("canvas");
      c.width = c.height = 64;
      const g = c.getContext("2d")!;
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, "rgba(255,255,255,1)");
      gr.addColorStop(0.2, "rgba(255,255,255,0.6)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = "#fff";
      g.fillRect(31, 2, 2, 60);
      g.fillRect(2, 31, 60, 2);
      return new THREE.CanvasTexture(c);
    })();
    this.texs.push(ringTex, this.sparkTex);
    const rm = new THREE.SpriteMaterial({ map: ringTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const gm = new THREE.SpriteMaterial({ map: this.sparkTex, color: "#e8fbff", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.allMats.push(rm, gm);
    this.ring = new THREE.Sprite(rm);
    this.ring.visible = false;
    this.muzzle.add(this.ring);
    this.glint = new THREE.Sprite(gm);
    this.glint.visible = false;
    this.gun.add(this.glint);
    this.scene.add(this.gun);
    this.setWeapon("ak");
  }

  private envTex: THREE.Texture | null = null;

  /** Neutral studio reflections so metal reads as metal (needs the renderer, so it's set after construction). */
  setEnvironment(renderer: THREE.WebGLRenderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.envTex = pmrem.fromScene(room, 0.04).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.55;
    room.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose?.();
    });
    pmrem.dispose();
  }

  /** Swap the model when the selected gun changes. */
  setWeapon(id: string) {
    const key = GUN_BUILDERS[id] ? id : "ak";
    if (key === this.weaponId) return;
    this.weaponId = key;
    this.model.clear();
    this.modelGeos.forEach((g) => g.dispose());
    this.modelGeos = [];
    this.pose = GUN_BUILDERS[key](new GunKit(this.model, this.modelGeos, this.mats));
    this.muzzle.position.copy(this.pose.muzzle);
    this.flash.scale.setScalar(this.pose.flash);
    (this.flash.material as THREE.SpriteMaterial).color.set(this.pose.flashColor ?? "#ffb347");
    this.reloadT = -1;
    this.ringT = this.glintT = 1;
    this.clearSparks();
    this.gun.position.copy(this.pose.base);
    this.gun.rotation.set(0, this.pose.rotY, 0);
  }

  setAspect(a: number) {
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }

  shoot() {
    this.kick = Math.min(1.6, this.kick + 1);
    this.flashT = 0.045;
    this.flash.material.rotation = Math.random() * Math.PI;
    if (this.pose.y2k) {
      this.ringT = 0;
      this.glowPulse = 1;
      this.burst(this.pose.muzzle, 5, 0.6);
    }
  }

  /** Start the reload animation (guns with animated parts only). */
  reload(dur: number) {
    if (!this.pose.mag) return;
    this.reloadT = 0;
    this.reloadDur = dur;
    this.reloadBurst = false;
  }

  cancelReload() {
    this.reloadT = -1;
  }

  /** Little additive sparkles flying out from a point (gun space). */
  private burst(at: THREE.Vector3, n: number, speed: number) {
    const cols = ["#9ff3ff", "#ffffff", "#ffb3ec", "#7fdcff"];
    for (let i = 0; i < n; i++) {
      const m = new THREE.SpriteMaterial({ map: this.sparkTex, color: cols[i % cols.length], transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const s = new THREE.Sprite(m);
      s.position.copy(at);
      s.scale.setScalar(0.008 + Math.random() * 0.01);
      this.gun.add(s);
      const v = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.4 - 0.2, (Math.random() - 0.5) * 2).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this.sparks.push({ s, v, t: 0, life: 0.25 + Math.random() * 0.25 });
    }
  }

  private clearSparks() {
    for (const p of this.sparks) {
      this.gun.remove(p.s);
      p.s.material.dispose();
    }
    this.sparks = [];
  }

  /** Lag behind mouse movement a little (counts). */
  look(dx: number, dy: number) {
    this.swayX = Math.max(-1, Math.min(1, this.swayX + dx * 0.004));
    this.swayY = Math.max(-1, Math.min(1, this.swayY + dy * 0.004));
  }

  update(dt: number, speedFrac: number, onGround: boolean) {
    const p = this.pose;
    this.kick *= Math.exp(-dt * 14);
    this.swayX *= Math.exp(-dt * 9);
    this.swayY *= Math.exp(-dt * 9);
    if (onGround && speedFrac > 0.05) this.bob += dt * (6 + speedFrac * 6);
    const bobAmt = onGround ? Math.min(1, speedFrac) : 0;
    this.gun.position.set(
      p.base.x - this.swayX * 0.02 + Math.cos(this.bob) * 0.006 * bobAmt,
      p.base.y + this.swayY * 0.015 - Math.abs(Math.sin(this.bob)) * 0.008 * bobAmt - this.kick * 0.006,
      p.base.z + this.kick * p.kickBack,
    );
    this.gun.rotation.set(this.kick * p.kickRot, p.rotY - this.swayX * 0.05, this.swayX * 0.03);
    this.flashT -= dt;
    this.flash.visible = this.flashT > 0;
    this.updateReload(dt);
    this.updateFx(dt);
  }

  /**
   * Reload: tilt the gun in, the mag drops out and a fresh one slides up (sparkle burst as it seats), the slide
   * racks, the gun swings back. The glow accents charge up through it and flash when it's ready.
   */
  private updateReload(dt: number) {
    const p = this.pose;
    if (this.reloadT < 0) {
      if (p.slide) p.slide.position.z = 0;
      if (p.mag) p.mag.position.set(0, 0, 0);
      return;
    }
    this.reloadT += dt;
    const r = Math.min(1, this.reloadT / this.reloadDur);
    const ss = (x: number) => {
      const t = Math.max(0, Math.min(1, x));
      return t * t * (3 - 2 * t);
    };
    const tilt = ss(r / 0.15) * (1 - ss((r - 0.86) / 0.14));
    this.gun.rotation.x += 0.22 * tilt;
    this.gun.rotation.z -= 0.55 * tilt;
    this.gun.position.x -= 0.03 * tilt;
    this.gun.position.y -= 0.018 * tilt;
    // Magazine: out (0.12–0.4), gone (–0.55), new one in (0.55–0.72).
    let out = 0;
    if (r < 0.4) out = ss((r - 0.12) / 0.28);
    else if (r < 0.55) out = 1;
    else out = 1 - ss((r - 0.55) / 0.17);
    if (p.mag && p.magAxis) p.mag.position.copy(p.magAxis).multiplyScalar(0.17 * out * out);
    if (r >= 0.72 && !this.reloadBurst) {
      this.reloadBurst = true;
      // Seated: sparkle burst at the magwell.
      if (p.magAxis) this.burst(new THREE.Vector3(0, -0.15, 0.085), 12, 0.5);
    }
    // Slide rack.
    const back = r < 0.76 ? 0 : r < 0.82 ? ss((r - 0.76) / 0.06) : 1 - ss((r - 0.82) / 0.07);
    if (p.slide) p.slide.position.z = 0.026 * back;
    // Accents charge while the new mag goes in, peak when ready.
    this.glowPulse = Math.max(this.glowPulse, 0.25 + 0.75 * ss((r - 0.55) / 0.4) * (0.75 + 0.25 * Math.sin(this.reloadT * 30)));
    if (r >= 1) {
      this.reloadT = -1;
      this.glintT = 0;
      this.glowPulse = 1.4;
    }
  }

  private updateFx(dt: number) {
    const p = this.pose;
    // Glow accents: base brightness plus the pulse (unlit, so values >1 bloom toward white-cyan).
    this.glowPulse *= Math.exp(-dt * 7);
    this.mats.glow.color.copy(GLOW_BASE).multiplyScalar(1 + 2.2 * this.glowPulse);
    // Muzzle ring.
    this.ringT += dt;
    const rt = this.ringT / 0.22;
    this.ring.visible = !!p.y2k && rt < 1;
    if (this.ring.visible) {
      this.ring.scale.setScalar(0.015 + 0.11 * (1 - Math.pow(1 - rt, 3)));
      (this.ring.material as THREE.SpriteMaterial).opacity = 1 - rt;
    }
    // Glint running along the slide top.
    this.glintT += dt;
    const gt = this.glintT / 0.3;
    this.glint.visible = !!p.slideTop && gt < 1;
    if (this.glint.visible && p.slideTop) {
      const [y, zf, zb] = p.slideTop;
      this.glint.position.set(0, y, zf + (zb - zf) * gt);
      this.glint.scale.setScalar(0.03 * Math.sin(Math.PI * gt) + 0.004);
    }
    // Sparkles.
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.t += dt;
      s.v.y -= dt * 0.8;
      s.s.position.addScaledVector(s.v, dt);
      (s.s.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - s.t / s.life);
      if (s.t >= s.life) {
        this.gun.remove(s.s);
        s.s.material.dispose();
        this.sparks.splice(i, 1);
      }
    }
  }

  /** Muzzle position mapped into the main camera's view (for tracers). */
  muzzleWorld(main: THREE.PerspectiveCamera, out: THREE.Vector3) {
    this.gun.updateMatrixWorld(true);
    this.muzzle.getWorldPosition(this._v).project(this.camera);
    out.set(this._v.x, this._v.y, 0.5).unproject(main).sub(main.position).normalize().multiplyScalar(0.6).add(main.position);
    return out;
  }

  dispose() {
    this.clearSparks();
    this.modelGeos.forEach((g) => g.dispose());
    this.allMats.forEach((m) => m.dispose());
    this.texs.forEach((t) => t.dispose());
    this.envTex?.dispose();
  }
}

export class AimEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private assets = new Assets();
  private disposables: { dispose(): void }[] = [];
  private ro: ResizeObserver;
  private raf = 0;
  private lastFrame = 0;

  private settings: TrainerSettings;
  private cfg: RunConfig;
  private scenario!: Scenario;
  private yaw = 0;
  private pitch = 0;
  private ignoreNextMove = false;
  private rawInput = false;
  private player = new Player();
  private keys = new Set<string>();
  private trigger = false;
  private lastShot = -1e9;
  /** Magazine (guns with `mag`): rounds left, seconds of reload left, auto-reload delay after the last round. */
  private ammo = 0;
  private reloadLeft = 0;
  private reloadPending = -1;
  private ammoWeapon = "";
  private recoilIdx = 0;
  /** Aim punch in degrees (where the next bullet goes relative to the crosshair). */
  private aimP = 0;
  private aimY = 0;
  private dotTex = dotTexture();
  private vm = new Viewmodel(this.dotTex);
  private shotFx: ShotFx[] = [];
  private raycaster = new THREE.Raycaster();
  private punchP = 0;
  private punchY = 0;
  private room = new THREE.Group();
  private sky: Y2KSky | null = null;
  private floor: THREE.Mesh | null = null;
  private floorTex: THREE.Texture | null = null;
  private zoneMarker = new THREE.Group();
  private jumpQueued = false;

  private state: TrainerState = "idle";
  private countdownEnd = 0;
  private lastCountdownSec = 0;
  private acc = 0;
  private simTime = 0;
  private secTicks = 0;
  private timeline: number[] = [];
  private pauseCount = 0;
  private startedAt = "";
  private lastStatsEmit = 0;

  private audio: AudioContext | null = null;
  private lastTrackSound = 0;
  private popGeo = new THREE.RingGeometry(0.7, 1, 40);
  private pops: Pop[] = [];
  private voxGeo = new THREE.BoxGeometry(1, 1, 1);
  private voxMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  private voxMesh = new THREE.InstancedMesh(this.voxGeo, this.voxMat, VOX_MAX);
  private voxels: Vox[] = [];
  private juice!: Juice;
  /** Headshot camera kick: seconds since the kick (Infinity = idle). */
  private kickT = Infinity;
  private kickAmp = 1;

  private readonly origin = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  constructor(private container: HTMLElement, settings: TrainerSettings, cfg: RunConfig, private cb: EngineCallbacks) {
    this.settings = settings;
    this.cfg = cfg;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.5;
    this.vm.setEnvironment(this.renderer);
    this.renderer.domElement.style.cssText = "display:block;width:100%;height:100%";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(VFOV, 16 / 9, 0.05, 200);
    this.camera.rotation.order = "YXZ";
    this.camera.position.set(0, EYE_HEIGHT, 0);

    this.juice = new Juice(container, this.playTone, () => ({
      fx: this.settings.hitEffects !== false,
      sounds: this.settings.sound && this.settings.streakSounds !== false,
    }));

    this.buildWorld();
    this.voxMesh.count = 0;
    this.voxMesh.frustumCulled = false;
    this.voxMesh.userData.fx = true;
    this.scene.add(this.voxMesh);
    this.resetRun();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    document.addEventListener("pointerlockchange", this.onLockChange);
    document.addEventListener("pointerlockerror", this.onLockErr);
    document.addEventListener("mousemove", this.onMouseMove);
    document.addEventListener("mousedown", this.onMouseDown);
    document.addEventListener("mouseup", this.onMouseUp);
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("keyup", this.onKeyUp);
    document.addEventListener("wheel", this.onWheel, { passive: false });
    window.addEventListener("blur", this.clearKeys);
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ---------- world ---------- */

  private buildWorld() {
    const bg = ROOM_BG.clone();
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 24, 50);

    // Soft, cool fill from above plus a gentle key; tone mapping (set on the renderer) keeps blacks rich.
    this.scene.add(new THREE.HemisphereLight(0xcfd4ff, 0x15151a, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(3, 12, 8);
    this.scene.add(key);

    const floorTex = panelTexture("#17171c", "rgba(0,0,0,0.5)", "rgba(255,255,255,0.05)", 7);
    // Big enough to reach the horizon under the night sky (fog hides the edge); same 2 m tiles.
    floorTex.repeat.set(200, 200);
    const floorGeo = new THREE.PlaneGeometry(400, 400);
    const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.82, metalness: 0.08 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    this.floor = floor;
    this.floorTex = floorTex;

    const wallTex = panelTexture("#1d1d23", "rgba(0,0,0,0.55)", "rgba(255,255,255,0.035)", 6);
    wallTex.repeat.set(30, 4);
    const wallGeo = new THREE.PlaneGeometry(60, 8);
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.92, metalness: 0 });
    const back = new THREE.Mesh(wallGeo, wallMat);
    back.position.set(0, 4, -22);
    this.room.add(back);
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(wallGeo, wallMat);
      w.position.set(side * 14, 4, -8);
      w.rotation.y = (-side * Math.PI) / 2;
      this.room.add(w);
    }

    // Dark ceiling with three soft overhead light strips.
    const ceilGeo = new THREE.PlaneGeometry(28, 60);
    const ceilMat = new THREE.MeshStandardMaterial({ color: "#121216", roughness: 1 });
    const ceil = new THREE.Mesh(ceilGeo, ceilMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, 8, -8);
    this.room.add(ceil);
    const stripGeo = new THREE.BoxGeometry(0.16, 0.03, 28);
    const stripMat = new THREE.MeshBasicMaterial({ color: "#dfe2f2", transparent: true, opacity: 0.55, toneMapped: false, fog: false });
    for (const x of [-7, 0, 7]) {
      const st = new THREE.Mesh(stripGeo, stripMat);
      st.position.set(x, 7.97, -8);
      st.userData.fx = true;
      this.room.add(st);
    }

    // Thin orange LED line along the base of the walls (the cs2dle accent, kept subtle).
    const ledBackGeo = new THREE.BoxGeometry(28, 0.022, 0.02);
    const ledSideGeo = new THREE.BoxGeometry(0.02, 0.022, 60);
    const ledMat = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.75, toneMapped: false });
    const ledBack = new THREE.Mesh(ledBackGeo, ledMat);
    ledBack.position.set(0, 0.06, -21.99);
    this.room.add(ledBack);
    for (const side of [-1, 1]) {
      const l = new THREE.Mesh(ledSideGeo, ledMat);
      l.position.set(side * 13.99, 0.06, -8);
      this.room.add(l);
    }
    this.scene.add(this.room);
    const stripeGeo = ledBackGeo, stripeMat = ledMat;
    this.disposables.push(ceilGeo, ceilMat, stripGeo, stripMat, ledSideGeo);

    // Outline of the small walkable zone used by the drills.
    const zs = DRILL_ZONE * 2 + 0.1;
    const zBar = new THREE.BoxGeometry(zs, 0.03, 0.05);
    const zMat = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.8 });
    const zFill = new THREE.PlaneGeometry(zs, zs);
    const zFillMat = new THREE.MeshBasicMaterial({ color: C_ORANGE, transparent: true, opacity: 0.04, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const m = new THREE.Mesh(zBar, zMat);
      m.position.set(Math.sin(a) * (zs / 2), 0.015, Math.cos(a) * (zs / 2));
      m.rotation.y = a;
      m.userData.fx = true;
      this.zoneMarker.add(m);
    }
    const zf = new THREE.Mesh(zFill, zFillMat);
    zf.rotation.x = -Math.PI / 2;
    zf.position.y = 0.01;
    zf.userData.fx = true;
    this.zoneMarker.add(zf);
    this.zoneMarker.visible = false;
    this.scene.add(this.zoneMarker);

    this.disposables.push(floorTex, floorGeo, floorMat, wallTex, wallGeo, wallMat, stripeGeo, stripeMat, this.popGeo, this.assets, zBar, zMat, zFill, zFillMat);
  }

  private resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vm.setAspect(w / h);
  }

  /* ---------- effects ---------- */

  private pop = (pos: THREE.Vector3, color: string, size: number) => {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.popGeo, mat);
    mesh.userData.fx = true;
    mesh.position.copy(pos);
    mesh.lookAt(this.camera.position);
    mesh.scale.setScalar(size);
    this.scene.add(mesh);
    this.pops.push({ mesh, t: 0, size });
  };

  /** Tiny gold chips off the helmet: quick, no hit stop. Off with Hit effects. */
  private spark = (x: number, y: number, z: number, color: string, n: number) => {
    if (this.settings.hitEffects === false) return;
    const col = new THREE.Color(color);
    // Fly back toward the shooter and up, spread wide.
    const tx = this.camera.position.x - x, tz = this.camera.position.z - z;
    const tl = Math.hypot(tx, tz) || 1;
    for (let i = 0; i < n && this.voxels.length < VOX_MAX; i++) {
      const sp = 1.2 + Math.random() * 2.6;
      const vx = (tx / tl) * sp * 0.6 + (Math.random() - 0.5) * 3.2;
      const vz = (tz / tl) * sp * 0.6 + (Math.random() - 0.5) * 3.2;
      const vy = 0.8 + Math.random() * 2.6;
      const v = this.makeVox(x + (Math.random() - 0.5) * 0.12, y + (Math.random() - 0.3) * 0.12, z + (Math.random() - 0.5) * 0.12,
        vx, vy, vz, HEAD_VOX * (0.45 + Math.random() * 0.45), 0, col, -HIT_STOP, 1.6);
      v.life = 0.22 + Math.random() * 0.3;
      this.voxels.push(v);
    }
  };

  private crumble = (c: CrumbleSpec) => {
    // Effects off: a plain ring, like before.
    if (this.settings.hitEffects === false) {
      const cy = c.kind === "ball" ? c.y : c.y + (c.head ? HEAD_Y : 1);
      this.pop(new THREE.Vector3(c.x, cy, c.z), c.head ? C_GOLD : c.color, c.kind === "ball" ? c.radius ?? 0.3 : 0.4);
      return;
    }
    this.debris(c.kind === "bot" ? 1 : 0.7);
    const body = new THREE.Color(c.color);
    // Every explosion is a little different: overall force, lift, spin and how much of the target breaks off.
    const force = 0.6 + Math.random() * 0.7;
    const lift = Math.random() * 0.9;
    const spin = 0.4 + Math.random() * 0.9;
    const keep = 0.42 + Math.random() * 0.2;
    const lean = (Math.random() - 0.5) * 1.2; // sideways drift for this one
    if (c.kind === "ball") {
      const r = c.radius ?? 0.3;
      const size = r * 0.34;
      for (const v of BALL_VOXELS) {
        if (this.voxels.length >= VOX_MAX) break;
        // 30% fewer pieces than before.
        if (Math.random() > keep * 0.7) continue;
        // Each piece blends its outward direction with a strong random one, with its own speed, size,
        // spin, lifetime and a tiny release delay, so the burst is irregular rather than a neat sphere.
        const l = Math.hypot(v.x, v.y, v.z) || 1;
        let dx = v.x / l + (Math.random() - 0.5) * 2.6;
        let dy = v.y / l + (Math.random() - 0.35) * 2.6;
        let dz = v.z / l + (Math.random() - 0.5) * 2.6;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl; dy /= dl; dz /= dl;
        const sp = (0.6 + Math.random() * 3.2) * force;
        const vox = this.makeVox(
          c.x + v.x * r, c.y + v.y * r, c.z + v.z * r,
          dx * sp + lean * 0.4, dy * sp + 0.4 + lift * Math.random(), dz * sp,
          size * (0.6 + Math.random() * 0.8), 0, body, Math.random() * 0.04, spin * (0.6 + Math.random() * 1.8),
        );
        vox.life = 0.3 + Math.random() * 0.6;
        this.voxels.push(vox);
      }
      return;
    }
    const drop = CROUCH_DROP * (c.crouch ?? 0);
    const anime = this.assets.botStyle === "anime";
    if (anime) body.set(ANIME_OUTFIT);
    const head = new THREE.Color(c.head ? C_GOLD : anime ? ANIME_SKIN : BOT_HEAD);
    const gear = new THREE.Color(BOT_GEAR);
    // The voxel copy faces the player like the model does.
    const yaw = Math.atan2(-c.x, -c.z);
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const rot = (x: number, z: number) => [x * cs + z * sn, -x * sn + z * cs];
    // Body: flashes white for the hit stop, then simply disappears (no pieces).
    for (const v of BOT_VOXELS) {
      if (this.voxels.length >= VOX_MAX) break;
      if (v.y > 1.52) continue; // the head is handled below
      const ly = v.y < 0.9 ? v.y * ((0.9 - drop) / 0.9) : v.y - drop;
      const [wx, wz] = rot(v.x, v.z);
      const vox = this.makeVox(c.x + wx, c.y + ly, c.z + wz, 0, 0, 0, VOX * 0.94, c.y, v.part === 2 ? gear : body);
      vox.life = 0.001;
      this.voxels.push(vox);
    }
    // Head: bursts into small pieces flying in random directions. Headshots throw a few more (and turn gold).
    const n = Math.round(HEAD_VOXELS.length * (c.head ? 0.66 : 0.47));
    for (let k = 0; k < n; k++) {
      if (this.voxels.length >= VOX_MAX) break;
      const v = HEAD_VOXELS[k % HEAD_VOXELS.length];
      const jitter = k >= HEAD_VOXELS.length ? HEAD_VOX * 0.5 : 0; // the extra 20%: offset copies
      const px = v.x + (Math.random() - 0.5) * jitter, py = v.y + (Math.random() - 0.5) * jitter, pz = v.z + (Math.random() - 0.5) * jitter;
      // Radial direction blended with a strong random one, so every piece takes its own path.
      const dx = px - 0.02, dy = py - HEAD_Y, dz = pz - 0.04;
      const l = Math.hypot(dx, dy, dz) || 1;
      let rx = dx / l + (Math.random() - 0.5) * 2.2;
      let ry = dy / l + (Math.random() - 0.3) * 2.2;
      let rz = dz / l + (Math.random() - 0.5) * 2.2;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl; ry /= rl; rz /= rl;
      const sp = (1.2 + Math.random() * 3.6) * force * (c.head ? 1.15 : 0.85);
      const ly = py - drop;
      const [wx, wz] = rot(px, pz);
      const [vx, vz] = rot(rx * sp + lean * 0.3, rz * sp);
      const vox = this.makeVox(c.x + wx, c.y + ly, c.z + wz, vx, ry * sp + 0.6 + lift * Math.random(), vz, HEAD_VOX * (0.8 + Math.random() * 0.5), c.y, v.part === 2 ? gear : head, Math.random() * 0.03, spin * (1 + Math.random() * 1.5));
      vox.life = 0.5 + Math.random() * 0.55;
      this.voxels.push(vox);
    }
  };

  private makeVox(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, floor: number, col: THREE.Color, lag = 0, spin = 1): Vox {
    return {
      x, y, z, vx, vy, vz,
      rx: 0, ry: 0, wx: (Math.random() - 0.5) * 12 * spin, wy: (Math.random() - 0.5) * 12 * spin,
      size, age: 0, hold: HIT_STOP + lag, life: 0.4 + Math.random() * 0.35, floor,
      r: col.r, g: col.g, b: col.b,
    };
  }

  private updateVoxels(dt: number) {
    const list = this.voxels;
    const m = this.voxMesh;
    const tmpC = new THREE.Color();
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      v.age += dt;
      const t = v.age - v.hold;
      if (t > v.life) {
        list[i] = list[list.length - 1];
        list.pop();
        continue;
      }
      let scale = v.size;
      if (t < 0) {
        // Hit stop: frozen, a soft white.
        tmpC.setRGB(1.5, 1.5, 1.5);
      } else {
        v.vy -= 9.8 * dt;
        v.x += v.vx * dt;
        v.y += v.vy * dt;
        v.z += v.vz * dt;
        if (v.y < v.floor + v.size / 2) {
          v.y = v.floor + v.size / 2;
          v.vy *= -0.25;
          v.vx *= 0.55;
          v.vz *= 0.55;
          v.wx *= 0.6;
          v.wy *= 0.6;
        }
        v.rx += v.wx * dt;
        v.ry += v.wy * dt;
        const k = Math.min(1, t / 0.1); // white → own colour
        tmpC.setRGB(1.5 + (v.r - 1.5) * k, 1.5 + (v.g - 1.5) * k, 1.5 + (v.b - 1.5) * k);
        const f = t / v.life;
        scale *= f < 0.6 ? 1 : 1 - (f - 0.6) / 0.4;
      }
      _voxObj.position.set(v.x, v.y, v.z);
      _voxObj.rotation.set(v.rx, v.ry, 0);
      _voxObj.scale.setScalar(Math.max(0.0001, scale));
      _voxObj.updateMatrix();
      m.setMatrixAt(n, _voxObj.matrix);
      m.setColorAt(n, tmpC);
      n++;
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }


  private updatePops(dt: number) {
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.t += dt / 0.22;
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      if (p.t >= 1) {
        this.scene.remove(p.mesh);
        mat.dispose();
        this.pops.splice(i, 1);
        continue;
      }
      p.mesh.scale.setScalar(p.size * (1 + p.t * 1.6));
      mat.opacity = 1 - p.t;
    }
  }

  private ensureAudio() {
    if (!this.settings.sound) return;
    try {
      this.audio ??= new AudioContext();
      if (this.audio.state === "suspended") this.audio.resume();
    } catch {
      this.audio = null;
    }
  }

  /** One enveloped oscillator note (used by the hit sounds and the streak ladder). */
  private playTone: ToneFn = (freq, peak, len, type = "triangle", delay = 0, attack = 0.004) => {
    const ac = this.audio;
    if (!this.settings.sound || !ac) return;
    const at = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * this.settings.volume), at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(len, attack + 0.02));
    osc.connect(gain).connect(ac.destination);
    osc.start(at);
    osc.stop(at + Math.max(len, attack + 0.02) + 0.02);
  };

  private noiseBuf: AudioBuffer | null = null;

  /** Filtered white-noise burst (gunshot layers). */
  private noise(len: number, o: { type: BiquadFilterType; freq: number; to?: number; q?: number; peak: number; attack?: number; at?: number }) {
    const ac = this.audio;
    if (!this.settings.sound || !ac) return;
    if (!this.noiseBuf) {
      this.noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t = ac.currentTime + (o.at ?? 0);
    const src = ac.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.9 + Math.random() * 0.2; // no two shots identical
    const f = ac.createBiquadFilter();
    f.type = o.type;
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + len);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.peak * this.settings.volume), t + (o.attack ?? 0.002));
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f).connect(g).connect(ac.destination);
    src.start(t, Math.random() * 0.5);
    src.stop(t + len + 0.02);
  }

  /** Crumbling voxels: a low crunch as the hit stop ends, then a patter of tiny bits. */
  private debris(k: number) {
    if (!this.settings.sound || !this.audio) return;
    this.noise(0.14, { type: "lowpass", freq: 650, peak: 0.07 * k, at: HIT_STOP });
    for (let i = 0; i < 6; i++) {
      this.noise(0.012, { type: "highpass", freq: 2600 + Math.random() * 3000, peak: (0.02 + Math.random() * 0.02) * k, at: HIT_STOP + 0.03 + Math.random() * 0.25 });
    }
  }

  /**
   * Soft, close-mic gunshot: a muffled low thump, a short filtered "puff" and a tiny crisp mechanical tick
   * on top. Deliberately quiet and rounded (ASMR rather than realistic). Suppressed guns are softer and
   * airier, the AWP deeper and longer, pistols lighter.
   */
  private gunshot() {
    if (!this.settings.sound || !this.audio) return;
    const id = this.weapon();
    if (id === "cobalt") {
      // Suppressed "thup" + airy hiss, with a soft glassy shimmer on top (the Y2K part).
      const v = 0.97 + Math.random() * 0.06;
      this.playTone(150 * v, 0.07, 0.07, "sine");
      this.noise(0.08, { type: "lowpass", freq: 3200, to: 500, q: 0.6, peak: 0.06 });
      this.noise(0.05, { type: "highpass", freq: 5200, peak: 0.03 });
      this.playTone(2960 * v, 0.018, 0.12, "sine", 0.004);
      this.playTone(4440 * v, 0.01, 0.09, "sine", 0.012);
      return;
    }
    const sup = id === "usp" || id === "m4a1s";
    const awp = id === "awp";
    const pistol = weaponStats(id).category === "Pistols";
    const k = awp ? 1.6 : pistol ? 0.85 : 1;
    // body: low thump that drops in pitch
    const ac = this.audio;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime((awp ? 95 : sup ? 140 : 120) * (0.96 + Math.random() * 0.08), t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.07 * k);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime((sup ? 0.07 : 0.13) * k * this.settings.volume, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09 * k);
    osc.connect(g).connect(ac.destination);
    osc.start(t);
    osc.stop(t + 0.1 * k + 0.02);
    // puff: the body of the shot, low-passed but open enough to sound present (not muffled)
    this.noise(0.075 * k, { type: "lowpass", freq: sup ? 3600 : 3000, to: 420, q: 0.6, peak: sup ? 0.065 : 0.085 });
    // crack: a short mid-range snap that gives the shot definition
    this.noise(0.03, { type: "bandpass", freq: sup ? 2600 : 1900, q: 1.1, peak: sup ? 0.03 : 0.045 });
    // tick: the crisp, close detail on top
    this.noise(0.012, { type: "highpass", freq: sup ? 6500 : 4500, peak: sup ? 0.035 : 0.025 });
    // air: a whisper of room tail
    this.noise(0.22 * k, { type: "bandpass", freq: 500, q: 0.8, peak: 0.012, attack: 0.02, at: 0.01 });
  }

  /** Scenario sound events also drive the cosmetic feedback (streaks, hitmarkers, headshot kick). */
  private scenarioSfx = (k: Sfx) => {
    this.sfx(k);
    if (this.state !== "running") return;
    this.juice.event(k, this.simTime);
    if ((k === "head" || k === "headHit") && this.settings.hitEffects !== false) {
      this.kickT = 0;
      this.kickAmp = k === "head" ? 1 : 0.6;
    }
  };

  private sfx = (k: Sfx) => {
    const ac = this.audio;
    if (!this.settings.sound || !ac) return;
    const now = ac.currentTime;
    if (k === "track" || k === "trackHead") {
      if (now - this.lastTrackSound < 1 / 12) return;
      this.lastTrackSound = now;
    }
    const tone = (freq: number, peak: number, len: number, type: OscillatorType = "triangle", at = now) =>
      this.playTone(freq, peak, len, type, at - now);
    switch (k) {
      case "track": return tone(1040, 0.07, 0.05);
      case "trackHead": return tone(1760, 0.1, 0.05);
      case "hit": {
        // Kill: a short, smooth glassy "tok" (two soft sines a fifth apart, no pitch sweep) with a tiny
        // filtered click for definition. Kept quieter than the streak notes so the build-up leads.
        const v = 0.97 + Math.random() * 0.06;
        tone(880 * v, 0.06, 0.09, "sine");
        tone(1320 * v, 0.03, 0.07, "sine", now + 0.004);
        this.noise(0.01, { type: "bandpass", freq: 4200, q: 1.5, peak: 0.02 });
        return;
      }
      case "headHit": {
        // Headshot that didn't kill (Strafe): a bright metallic helmet "dink" — inharmonic partials ringing
        // out fast over a sharp click, with a little thump underneath. Clearly not the kill sound.
        const v = 0.98 + Math.random() * 0.04;
        this.noise(0.015, { type: "highpass", freq: 5000, peak: 0.06 });
        tone(2350 * v, 0.075, 0.16, "sine");
        tone(3490 * v, 0.045, 0.11, "sine");
        tone(5210 * v, 0.022, 0.07, "sine");
        tone(330, 0.05, 0.06, "sine");
        return;
      }
      case "bodyHit": // body hit that didn't kill (Strafe)
      case "body": // non-lethal hit / bot reached you: a soft dull thup
        tone(196, 0.07, 0.09, "sine");
        this.noise(0.04, { type: "lowpass", freq: 900, peak: 0.03 });
        return;
      case "head": // headshot: crisp tick + bright two-tone ding (softer than before)
        this.noise(0.012, { type: "highpass", freq: 6000, peak: 0.035 });
        tone(1760, 0.07, 0.22, "sine");
        tone(2637, 0.035, 0.18, "sine", now + 0.01);
        return;
      case "shot": return; // misses are heard through the gunshot itself
      case "ui": return tone(900, 0.08, 0.05, "square");
    }
  };

  /* ---------- run lifecycle ---------- */

  private resetRun() {
    this.refillAmmo();
    this.scenario?.dispose();
    this.scenario = new SCENARIOS[this.cfg.mode]({
      scene: this.scene,
      assets: this.assets,
      rng: mulberry32(hashSeed(`${this.cfg.seed}:${this.cfg.mode}:${this.cfg.difficulty}`)),
      difficulty: this.cfg.difficulty,
      feel: this.settings.movement?.feel ?? "cs",
      spark: this.spark,
      gun: () => ({
        speed: Math.hypot(this.player.vel.x, this.player.vel.z) / U,
        max: this.maxSpeed() / U,
        accurate: this.spreadDeg() === 0,
      }),
      sfx: this.scenarioSfx,
      pop: this.pop,
      crumble: this.crumble,
      range: this.cfg.range,
      kill: (head, distance) => this.cb.onKill?.({ head, distance }),
      rangeAction: (a) => this.cb.onRangeAction?.(a),
    });
    this.zoneMarker.visible = !!this.scenario.zoneHalf;
    this.applyEnv();
    const mv = this.scenario.movement;
    if (mv) {
      this.player.reset(mv.spawn);
      this.camera.position.copy(this.player.eye);
    } else this.camera.position.set(0, EYE_HEIGHT, 0);
    this.clearKeys();
    this.acc = this.simTime = this.secTicks = 0;
    this.timeline = [];
    this.pauseCount = 0;
    this.yaw = this.pitch = 0;
    this.recoilIdx = this.punchP = this.punchY = this.aimP = this.aimY = 0;
    this.clearShotFx();
    this.lastShot = -1e9;
    this.trigger = false;
    this.lastStatsEmit = 0;
    this.juice.reset(this.cfg.mode);
    this.kickT = Infinity;
  }

  private setState(s: TrainerState) {
    this.state = s;
    this.juice.hide(s !== "running");
    this.cb.onState?.(s, Math.max(0, Math.ceil((this.countdownEnd - performance.now()) / 1000)));
  }

  /** Call from a click handler (pointer lock needs a user gesture). */
  begin() {
    if (this.state === "finished" || this.state === "idle") {
      this.resetRun();
      this.startedAt = new Date().toISOString();
    }
    this.ensureAudio();
    this.requestLock();
  }

  private lockPending = false;

  /**
   * Request pointer lock; if it fails (Chrome can refuse while the fullscreen switch from the same
   * click is still in progress), wait for fullscreen to settle and retry once before reporting an error.
   */
  private async requestLock() {
    this.lockPending = true;
    try {
      if (await this.tryLock()) return;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 450);
        document.addEventListener("fullscreenchange", () => {
          clearTimeout(t);
          setTimeout(resolve, 60);
        }, { once: true });
      });
      if (document.pointerLockElement === this.container) return;
      if (!(await this.tryLock())) this.cb.onLockError?.();
    } finally {
      this.lockPending = false;
    }
  }

  private async tryLock(): Promise<boolean> {
    const el = this.container as HTMLElement & {
      requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void;
    };
    try {
      await el.requestPointerLock({ unadjustedMovement: true });
      // Only Chromium honours unadjustedMovement; others accept the call but ignore the flag.
      const ua = navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } };
      this.setRaw(!!ua.userAgentData?.brands.some((b) => b.brand === "Chromium"));
      return true;
    } catch (e) {
      // Raw input unsupported (Firefox/Safari/Linux) — fall back to OS-scaled input.
      if ((e as DOMException)?.name !== "NotSupportedError") return false;
      try {
        await el.requestPointerLock();
        this.setRaw(false);
        return true;
      } catch {
        return false;
      }
    }
  }

  private setRaw(raw: boolean) {
    this.rawInput = raw;
    this.cb.onRawInput?.(raw);
  }

  // The promise path above handles errors (with a retry); this covers browsers without the promise API.
  private onLockErr = () => {
    if (!this.lockPending) this.cb.onLockError?.();
  };

  private onLockChange = () => {
    const locked = document.pointerLockElement === this.container;
    if (locked) {
      this.ignoreNextMove = true;
      if (this.state === "idle" || this.state === "paused" || this.state === "finished") {
        const cd = this.cfg.countdownMs ?? 3000;
        this.countdownEnd = performance.now() + (this.state === "paused" ? Math.min(2000, cd) : cd);
        this.lastCountdownSec = 0;
        this.setState("countdown");
      }
    } else if (this.state === "running" || this.state === "countdown") {
      this.clearKeys();
      if (this.state === "running") this.pauseCount++;
      this.setState("paused");
    }
  };

  private onMouseMove = (e: MouseEvent) => {
    if (document.pointerLockElement !== this.container) return;
    if (this.ignoreNextMove) {
      this.ignoreNextMove = false;
      return;
    }
    // Without raw input, the OS has already scaled movement by the Windows pointer speed: undo it.
    const osMult = this.rawInput ? 1 : WINDOWS_POINTER_MULT[this.settings.windowsPointerSpeed] || 1;
    const k = (this.settings.sensitivity * M_YAW * DEG) / osMult;
    this.yaw -= e.movementX * k;
    this.pitch = Math.max(-89 * DEG, Math.min(89 * DEG, this.pitch - e.movementY * k));
    this.vm.look(e.movementX, e.movementY);
  };

  private clearKeys = () => {
    this.keys.clear();
    this.jumpQueued = false;
    this.trigger = false;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    // With Keyboard Lock (fullscreen, Chromium) Esc reaches the page instead of leaving fullscreen:
    // treat it as "open the menu" by releasing the mouse, which pauses the run.
    // P is a pause key that never touches fullscreen (for browsers without Keyboard Lock).
    if ((e.code === "Escape" || e.code === "KeyP") && document.pointerLockElement === this.container) {
      e.preventDefault();
      document.exitPointerLock();
      return;
    }
    if (e.code === "KeyR" && !e.repeat && document.pointerLockElement === this.container && this.state === "running") this.startReload();
    if (document.pointerLockElement !== this.container || !this.scenario.movement) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) this.jumpQueued = true;
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  /** Mouse-wheel jump (a common CS bind). */
  private onWheel = (e: WheelEvent) => {
    if (document.pointerLockElement !== this.container || !this.scenario.movement) return;
    e.preventDefault();
    this.jumpQueued = true;
  };

  private ow() {
    if (this.scenario?.forceGunFeel) return false;
    return this.settings.movement?.feel === "ow";
  }

  private maxSpeed() {
    return this.ow() ? OW_SPEED : this.gunStats().speed * U;
  }

  /** CS-style moving inaccuracy: accurate below 34% of max speed on the ground, worst in the air. */
  private spreadDeg() {
    const m = this.settings.movement;
    // Overwatch: hitscan lands on the crosshair whether you move, jump or not.
    if (!this.scenario.weapons || !(m?.inaccuracy || this.scenario.forceGunFeel) || this.ow()) return 0;
    const max = this.maxSpeed();
    const sp = Math.hypot(this.player.vel.x, this.player.vel.z);
    const base = this.gunStats().spread;
    if (!this.player.onGround) return base * 2;
    const lim = max * 0.34;
    return sp <= lim ? 0 : base * Math.min(1, (sp - lim) / (max - lim));
  }

  private applySpread(deg: number) {
    if (deg <= 0) return;
    const r = Math.tan(deg * DEG * Math.sqrt(Math.random()));
    const phi = Math.random() * Math.PI * 2;
    const right = new THREE.Vector3(1, 0, 0).applyEuler(this.camera.rotation);
    const up = new THREE.Vector3(0, 1, 0).applyEuler(this.camera.rotation);
    this.dir.addScaledVector(right, Math.cos(phi) * r).addScaledVector(up, Math.sin(phi) * r).normalize();
  }

  private onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 || this.state !== "running" || document.pointerLockElement !== this.container) return;
    if (!this.scenario.clickToShoot) return;
    this.aimRay();
    if (this.scenario.ui?.(this.origin, this.dir)) return;
    if (!this.scenario.weapons) {
      if (this.reloadLeft > 0) return; // mid reload animation
      this.fireShot();
      return;
    }
    // Movement modes use real weapon behaviour: fire rate, auto/semi, recoil.
    this.trigger = true;
    this.tryFire(true);
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.trigger = false;
  };

  /** Gun stats; drills with the real gun feel also get the real CS2 magazine and reload. */
  private gunStats() {
    const f = weaponStats(this.weapon());
    const real = this.scenario?.forceGunFeel ? REAL_MAG[this.weapon() as WeaponId] : undefined;
    return real ? { ...f, ...real } : f;
  }

  private weapon() {
    return this.scenario?.forceWeapon ?? this.settings.movement?.weapon ?? "glock";
  }

  /** Full magazine for the current gun (on run start / gun change). */
  private refillAmmo() {
    const f = this.gunStats();
    this.ammo = f.mag ?? 0;
    this.reloadLeft = 0;
    this.reloadPending = -1;
    this.ammoWeapon = this.weapon();
    this.vm.cancelReload();
  }

  /** R, or automatically on an empty mag. In the click drills (no ammo) it just plays the animation. */
  private startReload() {
    const f = this.gunStats();
    if (!f.mag || this.reloadLeft > 0) return;
    if (this.scenario.weapons && this.ammo >= f.mag) return;
    this.reloadPending = -1;
    this.reloadLeft = f.reload ?? 1.5;
    this.vm.reload(this.reloadLeft);
    this.reloadSound(this.reloadLeft);
    this.emitStats(true);
  }

  private tickReload(dt: number) {
    if (this.weapon() !== this.ammoWeapon) this.refillAmmo();
    if (this.reloadPending >= 0) {
      this.reloadPending -= dt;
      if (this.reloadPending < 0) this.startReload();
    }
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) {
        this.reloadLeft = 0;
        this.ammo = this.gunStats().mag ?? 0;
        this.emitStats(true);
      }
    }
  }

  /** Mag out, mag in, slide rack, then a little Y2K chime when it's ready. */
  private reloadSound(dur: number) {
    if (!this.settings.sound || !this.audio) return;
    const tone = this.playTone;
    const at = (k: number) => k * dur;
    // mag release + drop
    this.noise(0.03, { type: "highpass", freq: 3500, peak: 0.05, at: at(0.1) });
    tone(820, 0.04, 0.05, "square", at(0.1));
    this.noise(0.06, { type: "bandpass", freq: 900, q: 1.2, peak: 0.03, at: at(0.32) });
    // new mag seats: clack
    tone(260, 0.06, 0.07, "triangle", at(0.71));
    this.noise(0.035, { type: "bandpass", freq: 2200, q: 1.4, peak: 0.07, at: at(0.71) });
    // slide back / forward
    this.noise(0.05, { type: "bandpass", freq: 1500, q: 1, peak: 0.05, at: at(0.77) });
    this.noise(0.03, { type: "highpass", freq: 3000, peak: 0.07, at: at(0.85) });
    tone(540, 0.05, 0.05, "triangle", at(0.85));
    // ready chime: a quick rising arpeggio
    [1046.5, 1318.5, 1568, 2093].forEach((fq, i) => tone(fq, 0.035, 0.18, "sine", at(0.93) + i * 0.045));
  }

  private tryFire(click: boolean) {
    const f = this.gunStats();
    const now = performance.now() / 1000;
    if (now - this.lastShot < f.interval - 1e-3) return;
    if (!click && !f.auto) return;
    if (f.mag) {
      if (this.reloadLeft > 0) return;
      if (this.ammo <= 0) {
        this.startReload();
        return;
      }
      this.ammo--;
      if (this.ammo <= 0) this.reloadPending = 0.18;
    }
    this.lastShot = now;
    this.aimRay();
    if ((this.settings.movement?.recoil || this.scenario.forceGunFeel) && !this.ow()) {
      // The bullet goes where the punch currently is...
      if (this.aimP || this.aimY) {
        const right = new THREE.Vector3(1, 0, 0).applyEuler(this.camera.rotation);
        const up = new THREE.Vector3(0, 1, 0).applyEuler(this.camera.rotation);
        this.dir.addScaledVector(up, Math.tan(this.aimP * DEG)).addScaledVector(right, Math.tan(this.aimY * DEG)).normalize();
      }
      // ...then the next step of the spray pattern is added to the punch.
      const i = Math.floor(this.recoilIdx);
      const [p0, y0] = recoilAt(i, this.weapon());
      const [p1, y1] = recoilAt(i + 1, this.weapon());
      this.aimP += p1 - p0;
      this.aimY += y1 - y0;
      this.recoilIdx = i + 1;
    }
    this.applySpread(this.spreadDeg());
    this.fireShot();
  }

  /** Shoot along this.dir and show where the bullet landed (if Bullets is on). */
  private fireShot() {
    this.vm.shoot();
    this.gunshot();
    const showBullets = this.settings.bullets !== false && !this.scenario.ownBulletHoles;
    // Raycast first, so the marker shows what the player actually shot at (targets can vanish on hit).
    const point = showBullets ? this.bulletPoint(this.origin, this.dir) : null;
    const before = this.scenario.live();
    this.scenario.shoot(this.origin, this.dir);
    this.emitStats(true);
    if (!point) return;
    const after = this.scenario.live();
    const head = (after.headshots ?? 0) > (before.headshots ?? 0);
    const hit = head || after.hits > before.hits || after.score > before.score;
    this.spawnBulletFx(point, head ? C_GOLD : hit ? C_GREEN : "#ffffff");
  }

  private bulletPoint(o: THREE.Vector3, d: THREE.Vector3) {
    this.raycaster.set(o, d);
    this.raycaster.far = 120;
    this.raycaster.camera = this.camera; // required for Sprite raycasts (impact dots are sprites)
    const hits = this.raycaster.intersectObjects(this.scene.children, true);
    for (const h of hits) {
      const obj = h.object;
      if (!(obj instanceof THREE.Mesh) || obj.userData.fx) continue;
      let vis = true;
      for (let p: THREE.Object3D | null = obj; p; p = p.parent) if (!p.visible) vis = false;
      if (!vis) continue;
      return h.point.clone();
    }
    return null;
  }

  private spawnBulletFx(point: THREE.Vector3, color: string) {
    const cam = this.camera;
    const dist = point.distanceTo(cam.position);
    // Impact dot (constant on-screen size, fades out).
    const mat = new THREE.SpriteMaterial({ map: this.dotTex, color, transparent: true, depthTest: true, depthWrite: false, fog: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(point).lerp(cam.position, 0.02 / Math.max(dist, 0.02));
    s.scale.setScalar(Math.max(0.04, dist * 0.011));
    s.userData.fx = true;
    s.renderOrder = 10;
    this.scene.add(s);
    this.shotFx.push({ obj: s, t: 0, life: 2.5 });
    // Tracer from just below/right of the view to the impact.
    const right = new THREE.Vector3(1, 0, 0).applyEuler(cam.rotation);
    const up = new THREE.Vector3(0, 1, 0).applyEuler(cam.rotation);
    const fwd = new THREE.Vector3(0, 0, -1).applyEuler(cam.rotation);
    const start = this.gunVisible()
      ? this.vm.muzzleWorld(cam, new THREE.Vector3())
      : cam.position.clone().addScaledVector(right, 0.16).addScaledVector(up, -0.12).addScaledVector(fwd, 0.45);
    const geo = new THREE.BufferGeometry().setFromPoints([start, point]);
    const lmat = new THREE.LineBasicMaterial({ color: "#ffe08a", transparent: true, opacity: 0.9, depthWrite: false, fog: false });
    const line = new THREE.Line(geo, lmat);
    line.userData.fx = true;
    this.scene.add(line);
    this.shotFx.push({ obj: line, t: 0, life: 0.09 });
    while (this.shotFx.length > 80) this.removeShotFx(0);
  }

  private removeShotFx(i: number) {
    const f = this.shotFx[i];
    this.scene.remove(f.obj);
    (f.obj.material as THREE.Material).dispose();
    if (f.obj instanceof THREE.Line) f.obj.geometry.dispose();
    this.shotFx.splice(i, 1);
  }

  private clearShotFx() {
    while (this.shotFx.length) this.removeShotFx(0);
  }

  private updateShotFx(dt: number) {
    for (let i = this.shotFx.length - 1; i >= 0; i--) {
      const f = this.shotFx[i];
      f.t += dt;
      if (f.t >= f.life) {
        this.removeShotFx(i);
        continue;
      }
      const k = f.t / f.life;
      (f.obj.material as THREE.SpriteMaterial | THREE.LineBasicMaterial).opacity = f.obj instanceof THREE.Line ? 0.9 * (1 - k) : k < 0.7 ? 1 : (1 - k) / 0.3;
    }
  }

  /** Spray recovery + visual view punch (the view kicks ~45% of the bullet offset, like CS). */
  private updateRecoil(dt: number) {
    if (!this.scenario.weapons) return;
    const f = this.gunStats();
    const now = performance.now() / 1000;
    if (this.state === "running" && this.trigger) this.tryFire(false);
    const spraying = now - this.lastShot < Math.min(f.interval, 0.12) * 1.15 + 0.02;
    if (!spraying) {
      // Punch springs straight back to centre (no retracing the pattern)...
      const mag = Math.hypot(this.aimP, this.aimY);
      if (mag > 0) {
        const next = Math.max(0, mag * Math.exp(-dt * PUNCH_DECAY_EXP) - PUNCH_DECAY_LIN * dt);
        const k = next / mag;
        this.aimP *= k;
        this.aimY *= k;
      }
      // ...while the spray pattern resets on its own timer, so a quick re-spray resumes mid-pattern.
      this.recoilIdx = Math.max(0, this.recoilIdx - dt * RECOIL_RECOVER);
    }
    const m = this.settings.movement;
    const show = (m?.recoil || this.scenario.forceGunFeel) && m?.viewPunch !== false;
    // Visual follow only (the aim punch itself is unchanged): softer so the camera glides instead of snapping.
    const k = 1 - Math.exp(-dt * 24);
    this.punchP += ((show ? this.aimP * VIEW_PUNCH_SCALE : 0) - this.punchP) * k;
    this.punchY += ((show ? this.aimY * VIEW_PUNCH_SCALE : 0) - this.punchY) * k;
  }

  private finish() {
    if (this.secTicks > 0) this.timeline.push(this.scenario.sampleSecond());
    this.setState("finished");
    if (document.pointerLockElement === this.container) document.exitPointerLock();
    const r = this.scenario.result();
    this.emitStats(true);
    this.cb.onComplete?.({
      mode: this.cfg.mode,
      version: 2,
      seed: this.cfg.seed,
      difficulty: this.cfg.difficulty,
      durationMs: Math.round(this.simTime * 1000),
      score: 0,
      accuracy: 0,
      ...r,
      ...(this.juice.kind.type !== "lock" ? { bestStreak: this.juice.best } : {}),
      timeline: this.timeline,
      pauseCount: this.pauseCount,
      sensitivity: this.settings.sensitivity,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
    });
  }

  private aimRay() {
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.origin.copy(this.camera.position);
    this.dir.set(0, 0, -1).applyEuler(this.camera.rotation);
  }

  private emitStats(force = false) {
    const now = performance.now();
    if (!force && now - this.lastStatsEmit < (this.scenario.radar || this.scenario.movement ? 33 : 100)) return;
    this.lastStatsEmit = now;
    this.cb.onStats?.({
      elapsedMs: this.simTime * 1000,
      remainingMs: Math.max(0, this.cfg.durationMs - this.simTime * 1000),
      ...this.scenario.live(),
      radar: this.scenario.radar?.(this.player.pos.x, this.player.pos.z, this.yaw),
      ...(this.scenario.weapons
        ? { speed: Math.hypot(this.player.vel.x, this.player.vel.z) / U, accurate: this.spreadDeg() === 0 }
        : {}),
      ...(this.scenario.weapons && this.gunStats().mag
        ? { ammo: { n: this.ammo, max: this.gunStats().mag!, reload: this.reloadLeft > 0 ? 1 - this.reloadLeft / (this.gunStats().reload ?? 1) : -1 } }
        : {}),
    });
  }

  /* ---------- frame loop ---------- */

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    this.aimRay();

    if (this.state === "countdown") {
      const left = this.countdownEnd - now;
      const sec = Math.ceil(left / 1000);
      if (left <= 0) this.setState("running");
      else if (sec !== this.lastCountdownSec) {
        this.lastCountdownSec = sec;
        this.cb.onState?.("countdown", sec);
      }
    }

    if (this.state === "running") {
      this.acc += dt;
      const durS = this.cfg.durationMs / 1000;
      const mv = this.scenario.movement;
      const k = this.keys;
      while (this.acc >= TICK && this.simTime < durS - 1e-9 && !this.scenario.done?.()) {
        this.acc -= TICK;
        if (mv) {
          this.player.tick(
            TICK,
            {
              f: k.has("KeyW"), b: k.has("KeyS"), l: k.has("KeyA"), r: k.has("KeyD"),
              jump: this.jumpQueued, crouch: k.has("KeyC") || k.has("ControlLeft"), walk: k.has("ShiftLeft") || k.has("ShiftRight"),
              maxSpeed: this.maxSpeed(),
              ow: this.ow(),
            },
            this.yaw,
            mv,
          );
          this.jumpQueued = false;
          this.origin.copy(this.player.eye);
        }
        this.scenario.tick(TICK, this.origin, this.dir);
        this.simTime += TICK;
        this.juice.tick(this.simTime);
        if (++this.secTicks >= TICKS_PER_SEC) {
          this.timeline.push(this.scenario.sampleSecond());
          this.secTicks = 0;
        }
      }
      this.emitStats();
      if (this.simTime >= durS - 1e-9 || this.scenario.done?.()) this.finish();
    }

    if (this.scenario.movement) {
      const a = this.state === "running" ? Math.min(1, this.acc / TICK) : 1;
      this.camera.position.lerpVectors(this.player.prevEye, this.player.eye, a);
    }

    const live = this.state === "running";
    this.scenario.render(live ? Math.min(1, this.acc / TICK) : 1, live);
    this.updatePops(dt);
    this.updateVoxels(dt);
    if (this.sky?.visible) this.sky.update(dt, this.camera.position);
    this.updateRecoil(dt);
    this.tickReload(dt);
    if (this.kickT < KICK_LEN || this.camera.fov !== VFOV) {
      // Smooth in, smooth out: an eased rise over the first 30% to ~0.45° tighter, then a long smoothstep settle.
      this.kickT += dt;
      const t = Math.min(1, this.kickT / KICK_LEN);
      const ss = (x: number) => x * x * (3 - 2 * x);
      const env = t < 0.3 ? ss(t / 0.3) : 1 - ss((t - 0.3) / 0.7);
      this.camera.fov = t >= 1 ? VFOV : VFOV - KICK_DEG * this.kickAmp * env;
      this.camera.updateProjectionMatrix();
    }
    this.updateShotFx(dt);
    if (this.scenario.weapons && (this.punchP || this.punchY)) this.camera.rotation.set(this.pitch + this.punchP * DEG, this.yaw - this.punchY * DEG, 0);
    const speedFrac = this.scenario.movement ? Math.hypot(this.player.vel.x, this.player.vel.z) / this.maxSpeed() : 0;
    this.vm.setWeapon(this.weapon());
    this.vm.update(dt, speedFrac, !this.scenario.movement || this.player.onGround);
    this.renderer.autoClear = false;
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.gunVisible()) {
      // Weapon drawn in its own pass on top, so it never clips into walls.
      this.renderer.clearDepth();
      this.renderer.render(this.vm.scene, this.vm.camera);
    }
  };

  private gunVisible() {
    return this.settings.showWeapon !== false && this.scenario.clickToShoot && this.state !== "idle" && this.state !== "finished";
  }

  /* ---------- public API ---------- */

  setSettings(s: TrainerSettings) {
    this.settings = s;
    if (this.scenario) this.applyEnv();
  }

  /** Walls + dark fog (default), or no walls under a night sky. Safe to call any time (settings change live). */
  private applyEnv() {
    this.assets.botStyle = this.settings.animeBots ? "anime" : "dummy";
    const sky = !!this.settings.nightSky;
    const open = !!this.scenario.openWorld;
    this.room.visible = !open && !sky;
    this.scenario.setSky?.(sky);
    const fog = this.scene.fog as THREE.Fog;
    if (sky) {
      // Built on first use: the floating island replaces the floor.
      this.sky ??= new Y2KSky(this.scene, this.floorTex!, this.dotTex);
      this.sky.visible = true;
      this.floor!.visible = false;
      this.scene.background = Y2K_FOG;
      fog.color.copy(Y2K_FOG);
      fog.near = 48;
      fog.far = 185;
    } else {
      if (this.sky) this.sky.visible = false;
      if (this.floor) this.floor.visible = true;
      this.scene.background = ROOM_BG;
      fog.color.copy(ROOM_BG);
      fog.near = open ? 12 : 30;
      fog.far = open ? 34 : 62;
    }
  }

  /** Switch mode / difficulty / seed / duration. Ignored mid-run. */
  configure(cfg: RunConfig) {
    if (this.state !== "idle" && this.state !== "finished") return;
    this.cfg = cfg;
    this.resetRun();
    this.setState("idle");
  }

  getState() {
    return this.state;
  }

  /** Live-update Range options (bots, platforms, walls…). */
  setRange(cfg: RangeConfig) {
    this.cfg = { ...this.cfg, range: cfg };
    this.scenario.configure?.(cfg);
  }

  /** Range: change difficulty live. */
  setDifficulty(d: Difficulty) {
    this.cfg = { ...this.cfg, difficulty: d };
    this.scenario.setDifficulty?.(d);
  }

  /** Range: re-place all bots. */
  /** Restart the current run in place (keeps the mouse locked), e.g. from the in-world Start button. */
  restart(countdownMs = this.cfg.countdownMs ?? 3000) {
    this.cfg = { ...this.cfg, countdownMs };
    this.resetRun();
    this.startedAt = new Date().toISOString();
    this.countdownEnd = performance.now() + countdownMs;
    this.lastCountdownSec = 0;
    this.setState("countdown");
  }

  respawnBots() {
    this.scenario.respawnAll?.();
  }

  /** Abort the current run and go back to idle (no onComplete). */
  reset() {
    this.state = "idle";
    if (document.pointerLockElement === this.container) document.exitPointerLock();
    this.resetRun();
    this.setState("idle");
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    document.removeEventListener("pointerlockchange", this.onLockChange);
    document.removeEventListener("pointerlockerror", this.onLockErr);
    document.removeEventListener("mousemove", this.onMouseMove);
    document.removeEventListener("mousedown", this.onMouseDown);
    document.removeEventListener("mouseup", this.onMouseUp);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("keyup", this.onKeyUp);
    document.removeEventListener("wheel", this.onWheel);
    window.removeEventListener("blur", this.clearKeys);
    if (document.pointerLockElement === this.container) document.exitPointerLock();
    this.scenario.dispose();
    this.pops.forEach((p) => {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    });
    this.clearShotFx();
    this.voxGeo.dispose();
    this.voxMat.dispose();
    this.voxMesh.dispose();
    this.juice.dispose();
    this.vm.dispose();
    this.dotTex.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
    this.sky?.dispose();
    this.renderer.domElement.remove();
    this.audio?.close().catch(() => {});
  }
}
