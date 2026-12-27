/**
 * Night-sky mode (Effects → Night sky): the range floats on an island in a stylised Y2K night — candy gradient sky,
 * twinkling four-point sparkles, shooting stars, a big glowing crescent moon with halo rings, a ringed pastel
 * planet, soft nebula clouds, a sea of clouds far below, floating rocks with glowing crystals and chrome orbs.
 * Not realistic on purpose. Purely cosmetic; only the platform top is solid (bullet impacts land on it).
 */
import * as THREE from "three";

/** Fog colour in this mode: the haze matches the pink/lavender band near the horizon. */
export const Y2K_FOG = new THREE.Color("#b25fae");
/** The island: a disc that covers every mode's play area (rooms, Range, Arena spawns). */
export const PLATFORM = { x: 0, z: -4, r: 31 };

type Bob = { obj: THREE.Object3D; y: number; amp: number; speed: number; phase: number; spin: number };
type Twinkle = { s: THREE.Sprite; base: number; speed: number; phase: number; alpha: number };
type Shooter = { head: THREE.Sprite[]; pos: THREE.Vector3; vel: THREE.Vector3; t: number; life: number };

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, srgb = true) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Four-point sparkle ✦ with a soft glow. */
function sparkleTex() {
  return canvasTex(128, (g, s) => {
    const c = s / 2;
    const glow = g.createRadialGradient(c, c, 0, c, c, c);
    glow.addColorStop(0, "rgba(255,255,255,0.9)");
    glow.addColorStop(0.12, "rgba(255,255,255,0.35)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, s, s);
    g.fillStyle = "#fff";
    for (const [w, h] of [[0.06, 0.5], [0.5, 0.06]]) {
      g.beginPath();
      g.moveTo(c, c - h * c);
      g.quadraticCurveTo(c + w * c * 0.4, c - w * c * 0.4, c + w * c, c);
      g.quadraticCurveTo(c + w * c * 0.4, c + w * c * 0.4, c, c + h * c);
      g.quadraticCurveTo(c - w * c * 0.4, c + w * c * 0.4, c - w * c, c);
      g.quadraticCurveTo(c - w * c * 0.4, c - w * c * 0.4, c, c - h * c);
      g.fill();
    }
    // Long thin rays.
    g.globalAlpha = 0.9;
    g.beginPath();
    g.moveTo(c, 2);
    g.lineTo(c + 2, c);
    g.lineTo(c, s - 2);
    g.lineTo(c - 2, c);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(2, c);
    g.lineTo(c, c - 2);
    g.lineTo(s - 2, c);
    g.lineTo(c, c + 2);
    g.closePath();
    g.fill();
  });
}

function softBlob(inner: string, outer: string) {
  return canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, inner);
    gr.addColorStop(1, outer);
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  });
}

/** Big crescent moon: candy gradient, glow, two halo rings. */
function moonTex() {
  return canvasTex(512, (g, s) => {
    const c = s / 2;
    const glow = g.createRadialGradient(c, c, 60, c, c, c);
    glow.addColorStop(0, "rgba(190,170,255,0.55)");
    glow.addColorStop(0.45, "rgba(120,220,255,0.18)");
    glow.addColorStop(1, "rgba(255,120,220,0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, s, s);
    for (const [r, col, w] of [[196, "rgba(140,240,255,0.45)", 2], [222, "rgba(255,150,230,0.3)", 1.5], [240, "rgba(255,255,255,0.12)", 1]] as const) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.arc(c, c, r, 0, Math.PI * 2);
      g.stroke();
    }
    // Crescent, drawn on its own layer then composited.
    const l = document.createElement("canvas");
    l.width = l.height = s;
    const m = l.getContext("2d")!;
    const body = m.createLinearGradient(c - 150, c - 150, c + 150, c + 150);
    body.addColorStop(0, "#fff7ff");
    body.addColorStop(0.45, "#ffd2f4");
    body.addColorStop(0.75, "#c3b2ff");
    body.addColorStop(1, "#8fe9ff");
    m.fillStyle = body;
    m.beginPath();
    m.arc(c, c, 150, 0, Math.PI * 2);
    m.fill();
    m.globalCompositeOperation = "destination-out";
    m.beginPath();
    m.arc(c + 78, c - 46, 138, 0, Math.PI * 2);
    m.fill();
    g.drawImage(l, 0, 0);
  });
}

/** Chrome matcap: bright highlight, a cyan and a pink band, dark rim — the Y2K chrome look without an env map. */
function chromeMatcap() {
  return canvasTex(256, (g, s) => {
    const lin = g.createLinearGradient(0, 0, 0, s);
    lin.addColorStop(0, "#f6f8ff");
    lin.addColorStop(0.38, "#9fb4d8");
    lin.addColorStop(0.5, "#3a3f63");
    lin.addColorStop(0.56, "#ffb3ec");
    lin.addColorStop(0.7, "#7fe6ff");
    lin.addColorStop(1, "#1a1736");
    g.fillStyle = lin;
    g.fillRect(0, 0, s, s);
    const hl = g.createRadialGradient(s * 0.36, s * 0.3, 0, s * 0.36, s * 0.3, s * 0.3);
    hl.addColorStop(0, "rgba(255,255,255,1)");
    hl.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = hl;
    g.fillRect(0, 0, s, s);
    // Fade to dark at the rim so spheres read round.
    const rim = g.createRadialGradient(s / 2, s / 2, s * 0.32, s / 2, s / 2, s / 2);
    rim.addColorStop(0, "rgba(10,8,30,0)");
    rim.addColorStop(1, "rgba(10,8,30,0.85)");
    g.fillStyle = rim;
    g.fillRect(0, 0, s, s);
  });
}

function cloudTex() {
  const t = canvasTex(512, (g, s) => {
    g.fillStyle = "rgba(0,0,0,0)";
    g.fillRect(0, 0, s, s);
    const rnd = mulberry(7);
    for (let i = 0; i < 260; i++) {
      const x = rnd() * s, y = rnd() * s, r = 20 + rnd() * 70;
      const pink = rnd() < 0.45;
      for (const ox of [-s, 0, s])
        for (const oy of [-s, 0, s]) {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          gr.addColorStop(0, pink ? "rgba(255,190,235,0.22)" : "rgba(200,190,255,0.2)");
          gr.addColorStop(1, "rgba(200,190,255,0)");
          g.fillStyle = gr;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function mulberry(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Y2KSky {
  /** Follows the camera (reads as infinitely far): dome, stars, moon, planet, nebulae. */
  far = new THREE.Group();
  /** Fixed in the world: the floating island, rocks, orbs, cloud sea. */
  world = new THREE.Group();
  private disposables: { dispose(): void }[] = [];
  private bobs: Bob[] = [];
  private twinkles: Twinkle[] = [];
  private shooters: Shooter[] = [];
  private nextShooter = 2;
  private clouds: THREE.Texture[] = [];
  private t = 0;
  private sparkle: THREE.Texture;
  private rnd = mulberry(1337);

  constructor(private scene: THREE.Scene, floorTex: THREE.Texture, private dotTex: THREE.Texture) {
    this.sparkle = sparkleTex();
    this.keep(this.sparkle);
    this.buildDome();
    this.buildStars();
    this.buildMoonAndPlanet();
    this.buildIsland(floorTex);
    this.buildSurroundings();
    this.far.traverse((o) => {
      o.userData.fx = true;
      o.renderOrder = -2;
    });
    scene.add(this.far, this.world);
  }

  private keep<T extends { dispose(): void }>(x: T) {
    this.disposables.push(x);
    return x;
  }

  set visible(v: boolean) {
    this.far.visible = this.world.visible = v;
  }
  get visible() {
    return this.far.visible;
  }

  private buildDome() {
    const geo = this.keep(new THREE.SphereGeometry(150, 48, 32));
    const mat = this.keep(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec3 vP;
          void main(){
            float h = vP.y;
            vec3 top = vec3(0.04,0.025,0.19), upper = vec3(0.14,0.06,0.36), mid = vec3(0.38,0.13,0.6), low = vec3(0.78,0.32,0.72), hor = vec3(1.0,0.62,0.85);
            vec3 below = vec3(0.16,0.06,0.32);
            vec3 c;
            if (h >= 0.0) {
              c = mix(hor, low, smoothstep(0.0, 0.07, h));
              c = mix(c, mid, smoothstep(0.07, 0.22, h));
              c = mix(c, upper, smoothstep(0.22, 0.5, h));
              c = mix(c, top, smoothstep(0.5, 0.95, h));
              // thin cyan glow riding just above the horizon
              c += vec3(0.25, 0.75, 0.9) * exp(-abs(h - 0.035) * 70.0) * 0.32;
            } else {
              c = mix(hor, below, smoothstep(0.0, 0.4, -h));
            }
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.far.add(new THREE.Mesh(geo, mat));
    // Nebula clouds: big soft additive blobs high in the sky.
    const neb: [string, number, number, number, number][] = [
      ["#ff4fd0", -60, 70, -90, 95],
      ["#6a5cff", 40, 85, -70, 110],
      ["#39d6ff", 90, 40, -40, 80],
      ["#ff7ab0", -100, 40, 30, 90],
      ["#8a5cff", 10, 95, 80, 120],
      ["#3fe0ff", -40, 60, 100, 85],
    ];
    for (const [col, x, y, z, s] of neb) {
      const tex = this.keep(softBlob(col, "rgba(0,0,0,0)"));
      const m = this.keep(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      const sp = new THREE.Sprite(m);
      sp.position.set(x, y, z).setLength(140);
      sp.scale.setScalar(s);
      this.far.add(sp);
    }
  }

  private buildStars() {
    const R = 144;
    const rnd = this.rnd;
    for (const [count, size, alpha] of [[1500, 1.4, 0.6], [420, 2.3, 0.85], [90, 3.4, 1]] as const) {
      const pos = new Float32Array(count * 3);
      const col = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const th = rnd() * Math.PI * 2;
        const y = 0.06 + Math.pow(rnd(), 0.7) * 0.94;
        const r = Math.sqrt(1 - y * y);
        pos.set([Math.cos(th) * r * R, y * R, Math.sin(th) * r * R], i * 3);
        const t = rnd();
        col.set(t < 0.25 ? [0.6, 0.95, 1] : t < 0.45 ? [1, 0.7, 0.95] : [1, 1, 1], i * 3);
      }
      const geo = this.keep(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      const mat = this.keep(new THREE.PointsMaterial({ size, sizeAttenuation: false, map: this.dotTex, vertexColors: true, transparent: true, opacity: alpha, depthWrite: false, fog: false }));
      this.far.add(new THREE.Points(geo, mat));
    }
    // Twinkling sparkles.
    const cols = ["#ffffff", "#9ff3ff", "#ffc2f0", "#d8c8ff"];
    for (let i = 0; i < 44; i++) {
      const m = this.keep(new THREE.SpriteMaterial({ map: this.sparkle, color: cols[i % cols.length], transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      const s = new THREE.Sprite(m);
      const th = rnd() * Math.PI * 2;
      const y = 0.12 + rnd() * 0.85;
      const r = Math.sqrt(1 - y * y);
      s.position.set(Math.cos(th) * r * 140, y * 140, Math.sin(th) * r * 140);
      const base = 2 + rnd() * 4.5;
      s.scale.setScalar(base);
      this.far.add(s);
      this.twinkles.push({ s, base, speed: 1 + rnd() * 2.5, phase: rnd() * 10, alpha: 0.6 + rnd() * 0.4 });
    }
  }

  private buildMoonAndPlanet() {
    const mt = this.keep(moonTex());
    const mm = this.keep(new THREE.SpriteMaterial({ map: mt, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    const moon = new THREE.Sprite(mm);
    moon.position.set(-40, 50, -110);
    moon.scale.setScalar(64);
    this.far.add(moon);
    // A few sparkles around the moon.
    for (const [dx, dy, s] of [[-18, 14, 4.5], [22, -16, 3.2], [14, 22, 2.6]]) {
      const m = this.keep(new THREE.SpriteMaterial({ map: this.sparkle, color: "#ffffff", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      const sp = new THREE.Sprite(m);
      sp.position.set(-40 + dx, 50 + dy, -108);
      sp.scale.setScalar(s);
      this.far.add(sp);
      this.twinkles.push({ s: sp, base: s, speed: 1.6, phase: dx, alpha: 1 });
    }
    // Ringed pastel planet.
    const bands = this.keep(
      canvasTex(256, (g, s) => {
        const cols = ["#ffc1e8", "#c7b6ff", "#9ff0ff", "#ffd9a8", "#ff9fd8", "#b7a6ff"];
        for (let i = 0; i < 16; i++) {
          g.fillStyle = cols[i % cols.length];
          g.fillRect(0, (i / 16) * s, s, s / 16 + 1);
        }
        const shade = g.createLinearGradient(0, 0, s, 0);
        shade.addColorStop(0, "rgba(255,255,255,0.15)");
        shade.addColorStop(1, "rgba(40,20,80,0.35)");
        g.fillStyle = shade;
        g.fillRect(0, 0, s, s);
      }),
    );
    const pg = this.keep(new THREE.SphereGeometry(7, 40, 28));
    const pm = this.keep(new THREE.MeshBasicMaterial({ map: bands, fog: false }));
    const planet = new THREE.Mesh(pg, pm);
    const ringTex = this.keep(
      canvasTex(256, (g, s) => {
        const gr = g.createRadialGradient(s / 2, s / 2, s * 0.33, s / 2, s / 2, s / 2);
        gr.addColorStop(0, "rgba(255,255,255,0)");
        gr.addColorStop(0.2, "rgba(160,240,255,0.75)");
        gr.addColorStop(0.5, "rgba(255,170,235,0.55)");
        gr.addColorStop(0.75, "rgba(200,180,255,0.6)");
        gr.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = gr;
        g.fillRect(0, 0, s, s);
      }),
    );
    const rg = this.keep(new THREE.RingGeometry(9, 15, 72));
    // Planar UVs: remap so the radial gradient follows the ring.
    const uv = rg.attributes.uv as THREE.BufferAttribute;
    const pos = rg.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 30 + 0.5, pos.getY(i) / 30 + 0.5);
    const rm = this.keep(new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    const ring = new THREE.Mesh(rg, rm);
    ring.rotation.set(-1.15, 0.25, 0.3);
    const pl = new THREE.Group();
    pl.add(planet, ring);
    pl.position.set(78, 34, -92);
    pl.rotation.z = 0.2;
    this.far.add(pl);
  }

  /** The floating island: tiled top (same floor as the room), glowing rim, rocky underside with crystals. */
  private buildIsland(floorTex: THREE.Texture) {
    const { x, z, r } = PLATFORM;
    const island = new THREE.Group();
    island.position.set(x, 0, z);
    const topTex = this.keep(floorTex.clone());
    topTex.repeat.set(r, r);
    topTex.needsUpdate = true;
    const topGeo = this.keep(new THREE.CircleGeometry(r, 128));
    const topMat = this.keep(new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.82, metalness: 0.08 }));
    const top = new THREE.Mesh(topGeo, topMat);
    top.rotation.x = -Math.PI / 2;
    island.add(top);
    // Slab edge.
    const sideGeo = this.keep(new THREE.CylinderGeometry(r, r - 0.6, 1.6, 128, 1, true));
    const sideMat = this.keep(new THREE.MeshStandardMaterial({ color: "#241a3d", roughness: 0.5, metalness: 0.4 }));
    const side = new THREE.Mesh(sideGeo, sideMat);
    side.position.y = -0.8;
    island.add(side);
    // Neon rim: cyan on top, magenta below, plus an inset line on the floor.
    const rimCyan = this.keep(new THREE.MeshBasicMaterial({ color: "#5ff2ff", toneMapped: false }));
    const rimPink = this.keep(new THREE.MeshBasicMaterial({ color: "#ff5fd8", toneMapped: false }));
    for (const [rad, y, t, m] of [[r, -0.02, 0.07, rimCyan], [r - 0.6, -1.6, 0.06, rimPink]] as const) {
      const tg = this.keep(new THREE.TorusGeometry(rad, t, 8, 160));
      const tm = new THREE.Mesh(tg, m);
      tm.rotation.x = Math.PI / 2;
      tm.position.y = y;
      tm.userData.fx = true;
      island.add(tm);
    }
    const lineGeo = this.keep(new THREE.RingGeometry(r - 0.75, r - 0.68, 160));
    const line = new THREE.Mesh(lineGeo, this.keep(new THREE.MeshBasicMaterial({ color: "#5ff2ff", transparent: true, opacity: 0.55, toneMapped: false })));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.006;
    line.userData.fx = true;
    island.add(line);
    // Rocky underside: a jagged inverted cone, low-poly and flat shaded.
    const rock = this.keep(new THREE.MeshStandardMaterial({ color: "#3b2766", roughness: 0.9, flatShading: true, emissive: "#1c0d3a", emissiveIntensity: 0.7 }));
    const coneGeo = this.keep(new THREE.ConeGeometry(r - 0.6, 24, 22, 5, true));
    const p = coneGeo.attributes.position as THREE.BufferAttribute;
    const rnd = mulberry(99);
    for (let i = 0; i < p.count; i++) {
      const vy = p.getY(i);
      if (vy > 11.9) continue; // keep the top ring round (it meets the slab)
      const k = 1 + (rnd() - 0.5) * 0.35;
      p.setXYZ(i, p.getX(i) * k, vy + (rnd() - 0.5) * 1.6, p.getZ(i) * k);
    }
    coneGeo.computeVertexNormals();
    const cone = new THREE.Mesh(coneGeo, rock);
    cone.rotation.x = Math.PI;
    cone.position.y = -1.6 - 12;
    cone.userData.fx = true;
    island.add(cone);
    // Hanging crystals.
    const crystalGeo = this.keep(new THREE.OctahedronGeometry(1, 0));
    const cMats = [rimCyan, rimPink, this.keep(new THREE.MeshBasicMaterial({ color: "#b48cff", toneMapped: false }))];
    for (let i = 0; i < 14; i++) {
      const a = rnd() * Math.PI * 2;
      const dr = 4 + rnd() * (r - 9);
      const depth = (1 - dr / r) * 22 + 2;
      const c = new THREE.Mesh(crystalGeo, cMats[i % 3]);
      c.position.set(Math.cos(a) * dr, -1.6 - depth * 0.9, Math.sin(a) * dr);
      c.scale.set(0.5 + rnd() * 0.6, 2 + rnd() * 3.5, 0.5 + rnd() * 0.6);
      c.rotation.set((rnd() - 0.5) * 0.5, rnd() * 3, (rnd() - 0.5) * 0.5);
      c.userData.fx = true;
      island.add(c);
    }
    // Glow under the tip.
    const glowTex = this.keep(softBlob("rgba(120,230,255,0.9)", "rgba(255,90,220,0)"));
    const glow = new THREE.Sprite(this.keep(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
    glow.position.y = -26;
    glow.scale.setScalar(26);
    glow.userData.fx = true;
    island.add(glow);
    this.world.add(island);
  }

  /** Cloud sea far below, floating rocks with crystals, chrome orbs. */
  private buildSurroundings() {
    const rnd = mulberry(4242);
    for (const [y, op, rep] of [[-58, 0.95, 3], [-46, 0.45, 2.2]] as const) {
      const tex = this.keep(cloudTex());
      tex.repeat.set(rep, rep);
      this.clouds.push(tex);
      const geo = this.keep(new THREE.CircleGeometry(190, 64));
      const mat = this.keep(new THREE.MeshBasicMaterial({ map: tex, color: "#ffd6f2", transparent: true, opacity: op, depthWrite: false }));
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(PLATFORM.x, y, PLATFORM.z);
      m.userData.fx = true;
      this.world.add(m);
    }
    const rock = this.keep(new THREE.MeshStandardMaterial({ color: "#45307a", roughness: 0.85, flatShading: true, emissive: "#1c0d3a", emissiveIntensity: 0.6 }));
    const crystalGeo = this.keep(new THREE.OctahedronGeometry(1, 0));
    const crystalMats = [
      this.keep(new THREE.MeshBasicMaterial({ color: "#5ff2ff", toneMapped: false })),
      this.keep(new THREE.MeshBasicMaterial({ color: "#ff5fd8", toneMapped: false })),
    ];
    for (let i = 0; i < 12; i++) {
      const size = 1.5 + rnd() * 4;
      const geo = this.keep(new THREE.IcosahedronGeometry(size, 0));
      const pa = geo.attributes.position as THREE.BufferAttribute;
      for (let j = 0; j < pa.count; j++) pa.setY(j, pa.getY(j) * (pa.getY(j) < 0 ? 1.6 : 0.6));
      geo.computeVertexNormals();
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo, rock));
      if (rnd() < 0.7) {
        const c = new THREE.Mesh(crystalGeo, crystalMats[i % 2]);
        c.scale.set(size * 0.25, size * 0.8, size * 0.25);
        c.position.y = size * 0.6;
        g.add(c);
      }
      const a = (i / 12) * Math.PI * 2 + rnd() * 0.4;
      const d = 46 + rnd() * 55;
      const y = -22 + rnd() * 34;
      g.position.set(PLATFORM.x + Math.cos(a) * d, y, PLATFORM.z + Math.sin(a) * d);
      g.rotation.y = rnd() * 6;
      g.traverse((o) => (o.userData.fx = true));
      this.world.add(g);
      this.bobs.push({ obj: g, y, amp: 0.6 + rnd() * 1.4, speed: 0.25 + rnd() * 0.35, phase: rnd() * 10, spin: (rnd() - 0.5) * 0.1 });
    }
    const chrome = this.keep(chromeMatcap());
    const orbMat = this.keep(new THREE.MeshMatcapMaterial({ matcap: chrome }));
    const orbGeo = this.keep(new THREE.SphereGeometry(1, 40, 28));
    for (let i = 0; i < 6; i++) {
      const s = 1.1 + rnd() * 2.2;
      const m = new THREE.Mesh(orbGeo, orbMat);
      m.scale.setScalar(s);
      const a = rnd() * Math.PI * 2;
      const d = 38 + rnd() * 30;
      const y = 3 + rnd() * 16;
      m.position.set(PLATFORM.x + Math.cos(a) * d, y, PLATFORM.z + Math.sin(a) * d);
      m.userData.fx = true;
      this.world.add(m);
      this.bobs.push({ obj: m, y, amp: 0.8 + rnd(), speed: 0.4 + rnd() * 0.4, phase: rnd() * 10, spin: 0 });
    }
  }

  private spawnShooter() {
    const rnd = Math.random;
    const th = rnd() * Math.PI * 2;
    const pos = new THREE.Vector3(Math.cos(th) * 120, 60 + rnd() * 50, Math.sin(th) * 120);
    const dir = new THREE.Vector3(-Math.sin(th), -0.35 - rnd() * 0.3, Math.cos(th)).normalize();
    if (rnd() < 0.5) dir.x *= -1;
    const head: THREE.Sprite[] = [];
    for (let i = 0; i < 14; i++) {
      const m = new THREE.SpriteMaterial({ map: i === 0 ? this.sparkle : this.dotTex, color: i < 3 ? "#ffffff" : i % 2 ? "#9ff3ff" : "#ffc2f0", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const s = new THREE.Sprite(m);
      s.scale.setScalar(i === 0 ? 5 : Math.max(0.6, 2.4 - i * 0.14));
      s.userData.fx = true;
      this.far.add(s);
      head.push(s);
    }
    this.shooters.push({ head, pos, vel: dir.multiplyScalar(70), t: 0, life: 1.4 });
  }

  update(dt: number, cam: THREE.Vector3) {
    this.t += dt;
    this.far.position.set(cam.x, 0, cam.z);
    for (const w of this.twinkles) {
      const k = 0.5 + 0.5 * Math.sin(this.t * w.speed + w.phase);
      w.s.scale.setScalar(w.base * (0.55 + 0.6 * k));
      (w.s.material as THREE.SpriteMaterial).opacity = w.alpha * (0.35 + 0.65 * k);
    }
    for (const b of this.bobs) {
      b.obj.position.y = b.y + Math.sin(this.t * b.speed + b.phase) * b.amp;
      b.obj.rotation.y += b.spin * dt;
    }
    this.clouds.forEach((c, i) => c.offset.set(this.t * (0.004 + i * 0.003), this.t * 0.002));
    this.nextShooter -= dt;
    if (this.nextShooter <= 0) {
      this.spawnShooter();
      this.nextShooter = 3 + Math.random() * 6;
    }
    for (let i = this.shooters.length - 1; i >= 0; i--) {
      const s = this.shooters[i];
      s.t += dt;
      const fade = Math.min(1, s.t / 0.15) * Math.max(0, 1 - s.t / s.life);
      s.head.forEach((sp, j) => {
        sp.position.copy(s.pos).addScaledVector(s.vel, s.t - j * 0.012);
        (sp.material as THREE.SpriteMaterial).opacity = fade * (1 - j / s.head.length);
      });
      if (s.t >= s.life) {
        s.head.forEach((sp) => {
          this.far.remove(sp);
          sp.material.dispose();
        });
        this.shooters.splice(i, 1);
      }
    }
  }

  dispose() {
    this.scene.remove(this.far, this.world);
    for (const s of this.shooters) s.head.forEach((sp) => sp.material.dispose());
    this.disposables.forEach((d) => d.dispose());
  }
}
