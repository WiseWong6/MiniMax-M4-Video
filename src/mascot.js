// The mascot: a small frosted-glass sound sprite with headphones.
// Built entirely from implicit surfaces (see lib/sdf.js) and procedural primitives,
// then rigged with a tiny parametric pose system so every scene can animate it from time alone.
import * as THREE from 'three';
import { polygonize, smin, smax, sdRoundCone, sdCapsule, sdEllipsoid, raySurface } from './lib/sdf.js';
import { makeGlass, makeNeon, makeNeonVC, makeVisor, colorize, COL } from './lib/materials.js';
import { clamp, lerp, sat, TAU } from './lib/util.js';

// ---- proportions (head half-width = 1 unit; feet at y = 0) -----------------------------------
const HEAD_R = [1.0, 0.8, 0.93], HEAD_N = 2.7;
const EAR = { bx: 0.44, by: 0.44, bz: -0.02, tx: 0.34, ty: 1.08, tz: -0.02, r1: 0.52, r2: 0.09, k: 0.3 };
const FACE = { cy: -0.03, a: 0.75, b: 0.6, n: 3.0 };
const VIS = [0.96, 0.77, 0.875];
const NECK_Y = 1.43;
export const HEAD_Y = NECK_Y + 0.77;
export const MASCOT_HEIGHT = HEAD_Y + 1.16;
const EYE_X = 0.27, EYE_Y = 0.03;
const SHOULDER = [0.42, 1.18, 0];
const EQ_Y = 1.02, EQ_DX = 0.092;
const EQ_BASE = [0.1, 0.2, 0.34, 0.2, 0.1];

const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

// ---- implicit models ---------------------------------------------------------------------------
function headShell(x, y, z) {
  const d = Math.pow(
    Math.pow(Math.abs(x / HEAD_R[0]), HEAD_N) + Math.pow(Math.abs(y / HEAD_R[1]), HEAD_N) + Math.pow(Math.abs(z / HEAD_R[2]), HEAD_N),
    1 / HEAD_N,
  );
  let s = (d - 1) * 0.8;
  const eL = sdRoundCone(x, y, z, -EAR.bx, EAR.by, EAR.bz, -EAR.tx, EAR.ty, EAR.tz, EAR.r1, EAR.r2);
  const eR = sdRoundCone(x, y, z, EAR.bx, EAR.by, EAR.bz, EAR.tx, EAR.ty, EAR.tz, EAR.r1, EAR.r2);
  return smin(s, Math.min(eL, eR), EAR.k);
}
function faceOpen(x, y, z) {
  const d = Math.pow(Math.pow(Math.abs(x / FACE.a), FACE.n) + Math.pow(Math.abs((y - FACE.cy) / FACE.b), FACE.n), 1 / FACE.n);
  return Math.max((d - 1) * 0.6, 0.3 - z);
}
const headSDF = (x, y, z) => smax(headShell(x, y, z), -faceOpen(x, y, z), 0.035);

function visZ(x, y) {
  const q = 1 - Math.pow(Math.abs(x / VIS[0]), HEAD_N) - Math.pow(Math.abs(y / VIS[1]), HEAD_N);
  return VIS[2] * Math.pow(Math.max(q, 0), 1 / HEAD_N);
}
function visPoint(x, y, off, out) {
  const z = visZ(x, y);
  const nx = spow(x / VIS[0], HEAD_N - 1) / VIS[0], ny = spow(y / VIS[1], HEAD_N - 1) / VIS[1], nz = spow(z / VIS[2], HEAD_N - 1) / VIS[2];
  const l = Math.hypot(nx, ny, nz) || 1;
  return out.set(x + (nx / l) * off, y + (ny / l) * off, z + (nz / l) * off);
}
const faceBoundary = (th, a, b, out) => {
  const c = Math.cos(th), s = Math.sin(th);
  return out.set(a * spow(c, 2 / FACE.n), FACE.cy + b * spow(s, 2 / FACE.n));
};

function bodySDF(x, y, z) {
  z *= 1.08;
  let d = sdRoundCone(x, y, z, 0, 0.98, 0, 0, 0.72, 0, 0.47, 0.6);
  d = smax(d, 0.52 - y, 0.05);
  const l = sdCapsule(x, y, z, -0.275, 0.66, 0, -0.275, 0.27, 0, 0.25);
  const r = sdCapsule(x, y, z, 0.275, 0.66, 0, 0.275, 0.27, 0, 0.25);
  return smin(d, Math.min(l, r), 0.06);
}
function bootSDF(x, y, z) {
  const d = sdEllipsoid(x, y - 0.15, z - 0.05, 0.285, 0.16, 0.375);
  return smax(d, 0.012 - y, 0.035);
}
function handSDF(x, y, z) {
  let d = sdEllipsoid(x, y + 0.14, z, 0.125, 0.13, 0.078);
  const fan = [-0.42, -0.14, 0.14, 0.42], bx = [-0.082, -0.028, 0.028, 0.082];
  for (let i = 0; i < 4; i++) {
    const sx = Math.sin(fan[i]), cy = -Math.cos(fan[i]);
    d = smin(d, sdCapsule(x, y, z, bx[i], -0.215, 0, bx[i] + sx * 0.125, -0.215 + cy * 0.125, 0, 0.041), 0.03);
  }
  return smin(d, sdCapsule(x, y, z, 0.105, -0.11, 0, 0.195, -0.17, 0, 0.043), 0.035);
}

// ---- geometry builders -------------------------------------------------------------------------
function tube(points, radius, closed = false, segs = 160, radial = 10) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed, 'centripetal'), segs, radius, radial, closed);
}

function buildVisor() {
  const rings = 26, segs = 120, pos = [], nor = [], idx = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let r = 0; r <= rings; r++) {
    const s = Math.pow(r / rings, 0.75);
    for (let q = 0; q < segs; q++) {
      faceBoundary((q / segs) * TAU, FACE.a + 0.03, FACE.b + 0.03, p);
      visPoint(p.x * s, FACE.cy + (p.y - FACE.cy) * s, 0, n);
      pos.push(n.x, n.y, n.z);
      const nx = spow(n.x / VIS[0], HEAD_N - 1) / VIS[0], ny = spow(n.y / VIS[1], HEAD_N - 1) / VIS[1], nz = spow(n.z / VIS[2], HEAD_N - 1) / VIS[2];
      const l = Math.hypot(nx, ny, nz) || 1;
      nor.push(nx / l, ny / l, nz / l);
    }
  }
  for (let r = 0; r < rings; r++) for (let q = 0; q < segs; q++) {
    const a = r * segs + q, b = r * segs + ((q + 1) % segs), c = (r + 1) * segs + q, d = (r + 1) * segs + ((q + 1) % segs);
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// A patch lying on the visor surface, described in polar form around (cx, cy): r(theta).
function visorPatch(cx, cy, rOf, rings, segs, off) {
  const pos = [], idx = [];
  const p = new THREE.Vector3();
  for (let r = 0; r <= rings; r++) {
    const s = Math.pow(r / rings, 0.7);
    for (let q = 0; q < segs; q++) {
      const th = (q / segs) * TAU, rr = rOf(th) * s;
      visPoint(cx + Math.cos(th) * rr, cy + Math.sin(th) * rr, off, p);
      pos.push(p.x - cx, p.y - cy, p.z);
    }
  }
  for (let r = 0; r < rings; r++) for (let q = 0; q < segs; q++) {
    const a = r * segs + q, b = r * segs + ((q + 1) % segs), c = (r + 1) * segs + q, d = (r + 1) * segs + ((q + 1) % segs);
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// The "happy" eye: a thick arc strip on the visor surface.
function visorArc(cx, cy, R, span, hw, off) {
  const nu = 40, nv = 6, pos = [], idx = [];
  const p = new THREE.Vector3();
  for (let i = 0; i <= nu; i++) {
    const u = i / nu, phi = lerp(-span, span, u);
    const w = hw * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(2 * u - 1), 2.6)));
    for (let j = 0; j <= nv; j++) {
      const v = lerp(-1, 1, j / nv), rr = R + v * w;
      visPoint(cx + rr * Math.sin(phi), cy - R + rr * Math.cos(phi), off, p);
      pos.push(p.x - cx, p.y - cy, p.z);
    }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a = i * (nv + 1) + j, b = a + 1, c = a + nv + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const stadium = (w, h) => (th) => {
  const c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th)), L = h - w;
  if (L <= 0) return w;
  const rs = w / Math.max(c, 1e-6);
  if (rs * s <= L) return rs;
  return L * s + Math.sqrt(Math.max(0, w * w - L * L * c * c));
};

function buildCup(sign) {
  const prof = [[0.0, 0.0], [0.39, 0.0], [0.43, 0.02], [0.445, 0.08], [0.445, 0.16], [0.43, 0.21], [0.39, 0.245], [0.34, 0.256], [0.3, 0.246], [0.2, 0.236], [0.0, 0.23]];
  const curve = new THREE.SplineCurve(prof.map(([r, h]) => new THREE.Vector2(r, h)));
  const g = new THREE.LatheGeometry(curve.getPoints(48), 72);
  g.rotateZ((-sign * Math.PI) / 2);
  return g;
}

// ---- geometry cache (shared by every mascot instance in the film) ------------------------------
let GEO = null;
function geometries() {
  if (GEO) return GEO;
  const solePts = [], p2 = new THREE.Vector3();
  for (let i = 0; i < 48; i++) {
    const th = (i / 48) * TAU;
    const rr = raySurface(bootSDF, 0, 0.05, 0.05, Math.cos(th), 0, Math.sin(th), 0.05, 0.7);
    solePts.push(new THREE.Vector3(Math.cos(th) * rr, 0.05, 0.05 + Math.sin(th) * rr));
  }
  const lipPts = [];
  for (let i = 0; i < 96; i++) {
    faceBoundary((i / 96) * TAU, FACE.a * 1.012, FACE.b * 1.012, p2);
    const z = raySurface(headShell, p2.x, p2.y, 0, 0, 0, 1, 0.3, 1.2);
    lipPts.push(new THREE.Vector3(p2.x, p2.y, z - 0.012));
  }
  const pink = new THREE.Color(COL.pink), orange = new THREE.Color(COL.orange);
  const crestPts = [];
  for (let i = 0; i <= 120; i++) {
    const phi = lerp((24 * Math.PI) / 180, (156 * Math.PI) / 180, i / 120);
    const rr = raySurface(headShell, 0, 0, 0, Math.cos(phi), Math.sin(phi), 0, 0.3, 2) + 0.012;
    crestPts.push(new THREE.Vector3(Math.cos(phi) * rr, Math.sin(phi) * rr, -0.02));
  }
  const seamPts = [];
  for (let i = 0; i <= 40; i++) {
    const psi = lerp(0.08, 1.75, i / 40);
    const rr = raySurface(headShell, 0, 0, 0, 0, Math.cos(psi), -Math.sin(psi), 0.3, 2) + 0.004;
    seamPts.push(new THREE.Vector3(0, Math.cos(psi) * rr, -Math.sin(psi) * rr));
  }
  const pillR = stadium(0.066, 0.172);
  GEO = {
    body: polygonize(bodySDF, [-0.72, -0.02, -0.62], [0.72, 1.52, 0.62], 0.022),
    boot: polygonize(bootSDF, [-0.33, -0.02, -0.37], [0.33, 0.35, 0.47], 0.017),
    sole: tube(solePts, 0.021, true, 120, 8),
    bar: new THREE.CapsuleGeometry(0.033, 1, 6, 16),
    neck: new THREE.TorusGeometry(0.31, 0.028, 12, 72),
    up: new THREE.CapsuleGeometry(0.128, 0.22, 8, 24).translate(0, -0.11, 0),
    fore: new THREE.CapsuleGeometry(0.118, 0.22, 8, 24).translate(0, -0.11, 0),
    cuff: new THREE.TorusGeometry(0.122, 0.024, 10, 40).rotateX(Math.PI / 2),
    hand: polygonize(handSDF, [-0.24, -0.42, -0.12], [0.26, 0.03, 0.12], 0.014),
    head: polygonize(headSDF, [-1.1, -0.9, -1.0], [1.1, 1.3, 1.0], 0.024),
    visor: buildVisor(),
    lip: tube(lipPts, 0.013, true, 200, 8),
    pill: [-1, 1].map((sg) => visorPatch(sg * EYE_X, EYE_Y, pillR, 6, 40, 0.006)),
    arc: [-1, 1].map((sg) => visorArc(sg * EYE_X, EYE_Y - 0.02, 0.125, 1.0, 0.05, 0.006)),
    cup: [-1, 1].map((sg) => buildCup(sg)),
    ring: new THREE.TorusGeometry(0.325, 0.026, 14, 72).rotateY(Math.PI / 2),
    crest: colorize(tube(crestPts, 0.04, false, 260, 10), (x, y, z, c) => c.copy(pink).lerp(orange, sat(x / 0.9 + 0.5))),
    seam: tube(seamPts, 0.011, false, 80, 6),
  };
  return GEO;
}

// ---- the rig -----------------------------------------------------------------------------------
export class Mascot {
  constructor() {
    const pink = new THREE.Color(COL.pink), orange = new THREE.Color(COL.orange);
    this.colors = { pink, orange };
    this.root = new THREE.Group();
    this.squash = new THREE.Group();
    this.root.add(this.squash);
    this.torso = new THREE.Group(); // pivots at the hips
    this.torso.position.y = 0.55;
    this.squash.add(this.torso);
    const body = new THREE.Group(); // body-local coords with feet at y = 0
    body.position.y = -0.55;
    this.torso.add(body);
    this.neon = []; // every emissive material, so scenes can pulse the whole character

    // materials
    this.mat = {
      head: makeGlass({ transmission: 0.62, roughness: 0.42, attenuation: '#ffe0ec', attenuationDistance: 4, tintAmount: 0.75, tintRange: [0.4, 0.95], grid: 0.05, gridScale: 28, rimStrength: 0.8, glow: 0.05 }),
      body: makeGlass({ transmission: 0.6, roughness: 0.42, attenuation: '#ffe0ec', attenuationDistance: 4, grid: 0.045, gridScale: 20, gridCenter: [0, 0.75, 0], rimStrength: 0.75, glow: 0.05 }),
      limb: makeGlass({ transmission: 0.6, roughness: 0.42, attenuation: '#ffe0ec', attenuationDistance: 4, rimStrength: 0.75, glow: 0.05 }),
      pink: makeGlass({ color: '#ffc8de', transmission: 0.55, roughness: 0.34, attenuation: '#ff6aa6', attenuationDistance: 0.6, rimStrength: 1.0, glow: 0.08, glowColor: COL.pink }),
      visor: makeVisor(),
      eye: makeNeon('#ff5fa6', 1.9),
      lip: makeNeon(COL.pink, 2.6),
      crest: makeNeonVC(2.4),
      ringL: makeNeon(COL.pink, 2.4),
      ringR: makeNeon(COL.orange, 2.4),
      neck: makeNeon(COL.pink, 1.9),
      cuff: makeNeon('#ff7fb0', 1.8),
      seam: makeNeon('#ff9cc4', 1.0),
    };
    this.neon.push(this.mat.eye, this.mat.lip, this.mat.crest, this.mat.ringL, this.mat.ringR, this.mat.neck, this.mat.cuff, this.mat.seam);

    const G = geometries();
    // torso + legs (one sculpted piece)
    const bodyMesh = new THREE.Mesh(G.body, this.mat.body);
    body.add(bodyMesh);

    // boots
    const bootGeo = G.boot, soleGeo = G.sole;
    this.feet = [];
    for (const sign of [-1, 1]) {
      const foot = new THREE.Group();
      foot.position.set(sign * 0.275, 0, 0);
      const m = new THREE.Mesh(bootGeo, this.mat.pink);
      const soleMat = makeNeon(sign < 0 ? COL.pink : '#ff6f5e', 2.2);
      this.neon.push(soleMat);
      const sole = new THREE.Mesh(soleGeo, soleMat);
      foot.add(m, sole);
      body.add(foot);
      this.feet.push(foot);
    }

    // equaliser on the chest
    this.eq = [];
    const barGeo = G.bar;
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * EQ_DX;
      const z = raySurface(bodySDF, x, EQ_Y, 0, 0, 0, 1, 0.05, 1.2);
      const mat = makeNeon('#ffffff', 2.3);
      mat.color.copy(pink).lerp(orange, i / 4).multiplyScalar(2.3);
      this.neon.push(mat);
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(x, EQ_Y, z + 0.012);
      bar.userData.base = EQ_BASE[i];
      body.add(bar);
      this.eq.push(bar);
    }

    // neck ring
    const neck = new THREE.Mesh(G.neck, this.mat.neck);
    neck.rotation.x = Math.PI / 2;
    neck.position.y = NECK_Y;
    body.add(neck);

    // arms
    this.arms = [];
    const upGeo = G.up, foreGeo = G.fore, cuffGeo = G.cuff, handGeo = G.hand;
    for (const sign of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(sign * SHOULDER[0], SHOULDER[1], SHOULDER[2]);
      const elbow = new THREE.Group();
      elbow.position.y = -0.22;
      const wrist = new THREE.Group();
      wrist.position.y = -0.22;
      const hand = new THREE.Mesh(handGeo, this.mat.pink);
      hand.scale.set(sign * 1.32, 1.32, 1.32); // thumb towards the body
      const cuff = new THREE.Mesh(cuffGeo, this.mat.cuff);
      cuff.position.y = -0.185;
      shoulder.add(new THREE.Mesh(upGeo, this.mat.limb), elbow);
      elbow.add(new THREE.Mesh(foreGeo, this.mat.limb), wrist);
      wrist.add(hand, cuff);
      body.add(shoulder);
      this.arms.push({ sign, shoulder, elbow, wrist, hand });
    }

    // head
    this.head = new THREE.Group();
    this.head.position.y = NECK_Y;
    this.head.rotation.order = 'YXZ';
    body.add(this.head);
    const hc = new THREE.Group(); // head-local coords: centre of the head at the origin
    hc.position.y = HEAD_Y - NECK_Y;
    this.head.add(hc);
    this.headCenter = hc;

    hc.add(new THREE.Mesh(G.head, this.mat.head));
    hc.add(new THREE.Mesh(G.visor, this.mat.visor));

    // glowing lip around the face opening
    hc.add(new THREE.Mesh(G.lip, this.mat.lip));

    // eyes
    this.eyes = [];
    for (const sign of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(sign * EYE_X, EYE_Y, 0);
      const pill = new THREE.Mesh(G.pill[sign < 0 ? 0 : 1], this.mat.eye);
      const arc = new THREE.Mesh(G.arc[sign < 0 ? 0 : 1], this.mat.eye);
      arc.scale.setScalar(0.001);
      g.add(pill, arc);
      hc.add(g);
      this.eyes.push({ g, pill, arc, sign });
    }

    // headphone cups
    const ringGeo = G.ring;
    for (const sign of [-1, 1]) {
      const cup = new THREE.Mesh(G.cup[sign < 0 ? 0 : 1], this.mat.pink);
      cup.position.set(sign * 0.93, -0.03, -0.02);
      const ring = new THREE.Mesh(ringGeo, sign < 0 ? this.mat.ringL : this.mat.ringR);
      ring.position.set(sign * (0.93 + 0.252), -0.03, -0.02);
      hc.add(cup, ring);
    }

    // neon "M" crest: the headphone band, following the hood over both ears
    const crest = new THREE.Mesh(G.crest, this.mat.crest);
    hc.add(crest);
    this.crest = crest;

    // seam down the back of the hood
    hc.add(new THREE.Mesh(G.seam, this.mat.seam));

    this.glowBase = this.neon.map((m) => m.color.clone());
    this.setPose({});
  }

  // Scale every neon emitter at once (1 = designed level).
  setGlow(k) {
    for (let i = 0; i < this.neon.length; i++) this.neon[i].color.copy(this.glowBase[i]).multiplyScalar(k);
  }

  // Pose fields (all optional):
  //   squash, pitch/yaw/roll (torso about the hips), headPitch/headYaw/headRoll,
  //   armL/armR: { raise, swing, twist, elbow, elbowX, wristZ }, eyeOpen, eyeHappy, eyeLookX/Y, eq: [5 x 0..1]
  setPose(p) {
    const sq = p.squash ?? 1;
    const inv = 1 / Math.sqrt(sq);
    this.squash.scale.set(inv, sq, inv);
    this.torso.rotation.set(p.pitch ?? 0, p.yaw ?? 0, p.roll ?? 0);
    this.head.rotation.set(p.headPitch ?? 0, p.headYaw ?? 0, p.headRoll ?? 0);
    this._arm(this.arms[0], p.armL);
    this._arm(this.arms[1], p.armR);
    const open = p.eyeOpen ?? 1, happy = p.eyeHappy ?? 0;
    const lx = (p.eyeLookX ?? 0) * 0.07, ly = (p.eyeLookY ?? 0) * 0.045;
    for (const e of this.eyes) {
      e.g.position.x = e.sign * EYE_X + lx;
      e.g.position.y = EYE_Y + ly;
      const pillS = Math.max(0.001, open * (1 - happy));
      e.pill.scale.set(1 - 0.25 * happy, Math.max(0.06, pillS), 1);
      e.arc.scale.setScalar(Math.max(0.001, happy));
    }
    const eq = p.eq || [0.4, 0.6, 0.8, 0.6, 0.4];
    for (let i = 0; i < 5; i++) {
      const h = this.eq[i].userData.base * (0.35 + 1.15 * eq[i]);
      this.eq[i].scale.y = h;
    }
  }

  _arm(arm, a = {}) {
    arm.shoulder.rotation.set(a.swing ?? 0, (a.twist ?? 0) * arm.sign, arm.sign * (a.raise ?? 0.13), 'ZXY');
    arm.elbow.rotation.set(a.elbowX ?? 0, 0, arm.sign * (a.elbow ?? 0.12));
    arm.wrist.rotation.set(0, 0, arm.sign * (a.wristZ ?? 0));
  }
}

// The reference-sheet pose: right hand raised in a wave.
export const POSE_WAVE = {
  armL: { raise: 1.45, elbow: 0.95 },
  armR: { raise: 0.16, elbow: 0.14 },
  headRoll: 0.06, headYaw: -0.1,
};
