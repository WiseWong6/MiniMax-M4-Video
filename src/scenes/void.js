// The void: a dark mirror floor, a flat line of sound, and the terminal world that grows out of it.
// Covers three parts of the film: the birth (0-6 s), the terminal hop (6-14 s) and the outro (48-60 s).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeEnv, makeSky, makeFloor, makeDust } from '../lib/stage.js';
import { Mascot, HEAD_Y } from '../mascot.js';
import { COL, makeNeon, colorize } from '../lib/materials.js';
import { Pills } from '../lib/pills.js';
import { clamp, lerp, sat, smoothstep, ease, bell, TAU, rng } from '../lib/util.js';
import { BEAT, pulse, bands } from '../lib/music.js';
import { blink, waveArm, breathe, hops } from '../lib/anim.js';

const KEY = 1.6, KEY_H = 0.5, NKEY = 17;
const RING = { x: 1.182, y: HEAD_Y - 0.03, z: -0.02, r: 0.325 };
const PALETTE = ['#ff3f8e', '#ff8a3d', '#b58cff', '#62d6ff', '#eef0ff'].map((h) => new THREE.Color(h));
const PINK = new THREE.Color(COL.pink), ORANGE = new THREE.Color(COL.orange);

function spring(t, freq, damp) { return t <= 0 ? 0 : 1 - Math.exp(-damp * t) * Math.cos(freq * TAU * t); }

// The birth is cut to the music: the line pulses on beats, the ring closes and the mascot pops on the
// bar's low hit (3.5 s), the eyes open on the next downbeat and the keycaps rise on the drop (6.0 s).
const PULSES = [0.5, 1.0, 1.5, 2.0], POP_T = 3.5;

// ---- keycaps -----------------------------------------------------------------------------------
function keyGeometry(w, h, d, r, taper) {
  const g = new RoundedBoxGeometry(w, h, d, 3, r);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = (p.getY(i) + h / 2) / h;
    p.setX(i, p.getX(i) * lerp(1, taper, f));
    p.setZ(i, p.getZ(i) * lerp(1, taper, f));
  }
  g.computeVertexNormals();
  return g;
}
function keyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uPink: { value: PINK }, uOrange: { value: ORANGE } },
    vertexShader: `
      attribute float aGlow; attribute vec3 aTint;
      varying vec3 vN; varying vec3 vW; varying vec3 vL; varying float vGlow; varying vec3 vTint;
      void main(){
        vL = position; vGlow = aGlow; vTint = aTint;
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0);
        vW = wp.xyz; vN = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uPink, uOrange;
      varying vec3 vN; varying vec3 vW; varying vec3 vL; varying float vGlow; varying vec3 vTint;
      void main(){
        vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
        float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 3.0);
        float top = smoothstep(0.15, 0.9, N.y);
        vec3 col = vec3(0.02, 0.024, 0.048) * (0.5 + 1.3 * top);
        vec2 q = abs(vL.xz) / 0.605;
        float edge = smoothstep(0.4, 1.0, max(q.x, q.y));
        float topMask = smoothstep(0.15, 0.24, vL.y);
        col += vTint * vGlow * (0.1 + 1.15 * edge * topMask + 0.4 * (1.0 - topMask) * top);
        col += mix(uPink, uOrange, smoothstep(-0.6, 0.6, N.x)) * fres * 0.1;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}
function keyField(geo, count) {
  const mesh = new THREE.InstancedMesh(geo, keyMaterial(), count);
  const glow = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
  const tint = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  geo.setAttribute('aGlow', glow);
  geo.setAttribute('aTint', tint);
  mesh.frustumCulled = false;
  return { mesh, glow, tint };
}

// ---- a wordless terminal window ---------------------------------------------------------------
function makeWindow({ w, h, accent, seed, rows, cols = 5 }) {
  const g = new THREE.Group();
  const pane = new THREE.Mesh(
    new RoundedBoxGeometry(w, h, 0.14, 3, 0.07),
    new THREE.MeshPhysicalMaterial({ color: '#060813', roughness: 0.14, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.1 }),
  );
  g.add(pane);
  const fm = makeNeon(accent, 1.3);
  const t = 0.035;
  for (const [bw, bh, x, y] of [[w - 0.1, t, 0, h / 2 - 0.05], [w - 0.1, t, 0, -h / 2 + 0.05], [t, h - 0.1, -w / 2 + 0.05, 0], [t, h - 0.1, w / 2 - 0.05, 0]]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.02), fm);
    bar.position.set(x, y, 0.075);
    g.add(bar);
  }
  const dots = ['#ff5a6e', '#ffb84a', '#4ade80'];
  for (let i = 0; i < 3; i++) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), makeNeon(dots[i], 1.5));
    d.position.set(-w / 2 + 0.32 + i * 0.24, h / 2 - 0.26, 0.08);
    g.add(d);
  }
  const lineH = (h - 0.85) / rows, barH = lineH * 0.46;
  const r = rng(seed), layout = [];
  for (let k = 0; k < rows; k++) {
    const y = h / 2 - 0.68 - k * lineH;
    let x = -w / 2 + 0.42 + (r() < 0.4 ? 0.34 * (1 + Math.floor(r() * 2)) : 0);
    const n = 1 + Math.floor(r() * cols);
    for (let j = 0; j < n; j++) {
      const len = 0.35 + r() * r() * (w * 0.28);
      if (x + len > w / 2 - 0.42) break;
      const ci = [0, 0, 1, 1, 2, 2, 3, 4, 4][Math.floor(r() * 9)];
      layout.push({ x, y, len, row: k, j, color: PALETTE[ci] });
      x += len + 0.15;
    }
  }
  const pills = new Pills(layout.length + 1);
  g.add(pills.mesh);
  const z = 0.085, k2 = 1.5;
  return {
    group: g, frame: fm, pills, base: fm.color.clone(),
    // rowFloat: how many rows have been "typed"; cursor: 0..1 blink; gain: brightness multiplier
    draw(rowFloat, cursor, gain = 1) {
      pills.begin();
      let lastX = -w / 2 + 0.42, lastY = h / 2 - 0.68;
      for (const b of layout) {
        const p = ease.outCubic(sat(rowFloat - b.row - b.j * 0.22));
        if (p <= 0) continue;
        const ww = Math.max(barH, b.len * p);
        pills.add(b.x + ww / 2, b.y, z, ww, barH, b.color, 1);
        if (b.row <= rowFloat) { lastX = b.x + ww + 0.14; lastY = b.y; }
      }
      if (rowFloat > 0 && cursor > 0) pills.add(Math.min(lastX + 0.09, w / 2 - 0.5), lastY, z, 0.2, barH * 1.25, PALETTE[4], cursor);
      pills.end();
      pills.mat.uniforms.uGain.value = k2 * gain;
      fm.color.copy(this.base).multiplyScalar(0.8 + 0.2 * gain);
    },
  };
}

// ---- scene -------------------------------------------------------------------------------------
export function buildVoid(ctx) {
  const { renderer } = ctx.stage;
  const scene = new THREE.Scene();
  scene.environment = makeEnv(renderer, {
    top: '#1b1d33', bottom: '#04050a',
    panels: [
      { w: 6, h: 3, pos: [0, 7, 4], color: '#ffffff', k: 3 },
      { w: 2, h: 8, pos: [-8, 2, -2], color: COL.pink, k: 9 },
      { w: 2, h: 8, pos: [8, 2, -2], color: COL.orange, k: 9 },
      { w: 5, h: 5, pos: [0, 1, 9], color: '#8b93c8', k: 0.5 },
    ],
  });
  scene.add(makeSky({ top: '#0c0e1d', horizon: '#161933', bottom: '#080912' }));
  const floor = makeFloor({ poolStrength: 0.2, grid: 0.14, gridColor: '#4a5790' });
  scene.add(floor);
  const key = new THREE.DirectionalLight('#fff0f6', 2.0);
  key.position.set(2, 6, 6);
  const rimL = new THREE.PointLight(COL.pink, 26, 0, 2);
  rimL.position.set(-4.5, 2.6, -2.5);
  const rimR = new THREE.PointLight(COL.orange, 26, 0, 2);
  rimR.position.set(4.5, 2.6, -2.5);
  scene.add(key, rimL, rimR);

  const mascot = new Mascot();
  scene.add(mascot.root);

  // keycap field
  const keys = keyField(keyGeometry(1.44, KEY_H, 1.44, 0.09, 0.84), NKEY * NKEY);
  scene.add(keys.mesh);
  const kIdx = (i, j) => (i + (NKEY - 1) / 2) + NKEY * (j + (NKEY - 1) / 2);
  const TINTS = [PINK, ORANGE, new THREE.Color('#b58cff'), new THREE.Color('#62d6ff')];
  for (let j = 0; j < NKEY; j++) for (let i = 0; i < NKEY; i++) {
    const c = TINTS[(i * 3 + j * 5) & 3];
    keys.tint.setXYZ(kIdx(i, j), c.r, c.g, c.b);
  }
  // floating stair keys + the big "enter" key (instances 0..2 = stairs, 3 = enter)
  const stairs = keyField(keyGeometry(1.44, KEY_H, 1.44, 0.09, 0.84), 4);
  scene.add(stairs.mesh);
  const STAIR = [{ p: [-1.6, 1.3, -1.6], s: 1.45, c: 0 }, { p: [-3.2, 2.6, -3.2], s: 1.6, c: 2 }, { p: [-1.6, 3.9, -4.8], s: 1.8, c: 3 }, { p: [0.8, 5.0, -6.4], s: 2.5, c: 1 }];
  STAIR.forEach((s, i) => stairs.tint.setXYZ(i, TINTS[s.c].r, TINTS[s.c].g, TINTS[s.c].b));

  // terminal windows
  const winMain = makeWindow({ w: 15, h: 8.4, accent: COL.pink, seed: 11, rows: 15, cols: 5 });
  winMain.group.position.set(0.8, 9.6, -12.5);
  scene.add(winMain.group);
  const sides = [
    { w: 7, h: 4.4, accent: COL.orange, seed: 21, rows: 9, pos: [-11.5, 5.2, -8], ry: 0.42 },
    { w: 6, h: 3.8, accent: '#b58cff', seed: 22, rows: 8, pos: [11.8, 4.2, -7], ry: -0.5 },
    { w: 5.4, h: 3.4, accent: '#62d6ff', seed: 23, rows: 7, pos: [-8.2, 10.6, -15], ry: 0.2 },
    { w: 6.4, h: 4, accent: COL.pink, seed: 24, rows: 8, pos: [12.6, 10.4, -15.5], ry: -0.24 },
    { w: 4.6, h: 3, accent: COL.orange, seed: 25, rows: 6, pos: [-14.5, 1.9, -3.2], ry: 0.75 },
    { w: 4.6, h: 3, accent: '#b58cff', seed: 26, rows: 6, pos: [14.6, 2.0, -3.6], ry: -0.8 },
  ].map((d, i) => {
    const w = makeWindow(d);
    w.group.position.set(...d.pos);
    w.group.rotation.y = d.ry;
    w.rows = d.rows;
    w.phase = i * 1.7;
    w.baseY = d.pos[1];
    scene.add(w.group);
    return w;
  });

  // launch tunnel: a column of light streaks
  const tunnel = new Pills(700);
  scene.add(tunnel.mesh);
  const tr = rng(99), streaks = [];
  for (let i = 0; i < 700; i++) {
    const a = tr() * TAU, rad = 2.2 + tr() * tr() * 11;
    streaks.push({ x: 0.8 + Math.cos(a) * rad, z: -6.4 + Math.sin(a) * rad, y: 7 + tr() * 100, w: 0.05 + tr() * 0.09, h: 0.8 + tr() * tr() * 4.5, c: PALETTE[Math.floor(tr() * 5)], rot: -a + Math.PI / 2, ph: tr() });
  }

  // the flat line / ring
  const lineMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.5, 1.5), vertexColors: true });
  const line = new THREE.Mesh(new THREE.BufferGeometry(), lineMat);
  line.frustumCulled = false;
  scene.add(line);
  const lp = [];
  for (let i = 0; i <= 240; i++) lp.push(new THREE.Vector3());
  // m1: the line contracts to a short segment; m2: the segment curls into the headphone ring.
  function linePoint(u, m1, m2, t, amp, out) {
    const L = lerp(16, Math.PI * RING.r, m1), k = Math.max(m2 / RING.r, 1e-5), sl = lerp(-L, L, u);
    let wave = 0;
    for (const tb of PULSES) {
      const zp = 15 - (t - tb) * 26;
      wave += amp * Math.exp(-((sl - zp) * (sl - zp)) / 2.2) * Math.exp(-Math.max(0, t - tb) * 0.9) * Math.sin(sl * 4.2 - t * 22);
    }
    wave += amp * 0.05 * Math.sin(sl * 2.6 - t * 11) * smoothstep(0.8, 1.6, t);
    const baseY = lerp(RING.y, RING.y - RING.r, m2);
    return out.set(RING.x, baseY + wave * (1 - m2) + (1 - Math.cos(k * sl)) / k, RING.z + Math.sin(k * sl) / k);
  }
  function drawLine(m1, m2, t, amp, gain, radius) {
    for (let i = 0; i <= 240; i++) linePoint(i / 240, m1, m2, t, amp, lp[i]);
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lp, false, 'centripetal'), 260, radius, 8, false);
    colorize(g, (x, y, z, c) => c.copy(PINK).lerp(ORANGE, smoothstep(-6, 6, -z)));
    line.geometry.dispose();
    line.geometry = g;
    lineMat.color.setScalar(1.5 * gain);
  }

  const dust = makeDust({ count: 260, spread: [18, 9, 14] });
  scene.add(dust);
  const camera = new THREE.PerspectiveCamera(30, 1920 / 1080, 0.1, 500);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();
  const orbit = (az, el, dist, tgt, out) => out.set(tgt.x + Math.sin(az) * Math.cos(el) * dist, tgt.y + Math.sin(el) * dist, tgt.z + Math.cos(az) * Math.cos(el) * dist);

  // landings of the terminal hop
  const LAND = [
    { t: 6.3, p: [0, 0.5, 0] },
    { t: 7.0, p: [0, 0.5, 0], h: 0.75 },
    { t: 7.5, p: [1.6, 0.5, 0] },
    { t: 8.0, p: [3.2, 0.5, -1.6] },
    { t: 8.5, p: [1.6, 0.5, -3.2] },
    { t: 9.0, p: [0, 0.5, -1.6] },
    { t: 9.5, p: [-1.6, 1.3, -1.6], h: 1.25 },
    { t: 10.0, p: [-3.2, 2.6, -3.2], h: 1.3 },
    { t: 10.5, p: [-1.6, 3.9, -4.8], h: 1.3 },
    { t: 11.0, p: [0.8, 5.0, -6.4], h: 1.3 },
  ];
  const T_LAUNCH = 11.5;

  function setKeys(t) {
    const n = NKEY, half = (n - 1) / 2;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const idx = kIdx(i, j), x = (i - half) * KEY, z = (j - half) * KEY;
      const d = Math.hypot(x, z);
      const rise = t < 5.5 ? 0 : ease.outBack(sat((t - 6.0 - d * 0.05) / 0.45));
      let press = 0, glow = 0;
      for (let k = 1; k <= 5; k++) {
        const dt = t - LAND[k].t;
        if (dt < 0) continue;
        if (Math.abs(LAND[k].p[0] - x) < 0.1 && Math.abs(LAND[k].p[2] - z) < 0.1) {
          press = 0.2 * Math.exp(-dt * 7) * Math.cos(dt * 19);
          glow = 0.2 + 0.8 * Math.exp(-dt * 2.4);
        }
      }
      const beatGlow = 0.05 * pulse(t, 5) * sat((t - 6.6) / 0.6) * (1 - sat((t - 11.4) / 0.2));
      keys.glow.setX(idx, glow + beatGlow);
      const sy = Math.max(0.001, rise);
      v3.set(x, KEY_H * 0.5 * sy - press, z);
      s3.set(1, sy, 1);
      m4.compose(v3, q.identity(), s3);
      keys.mesh.setMatrixAt(idx, m4);
    }
    keys.mesh.instanceMatrix.needsUpdate = true;
    keys.glow.needsUpdate = true;
    keys.mesh.visible = t > 5.5 && t < 20;
    for (let i = 0; i < 4; i++) {
      const st = STAIR[i];
      const appear = t < 5.5 ? 0 : ease.outBack(sat((t - 8.6 - i * 0.16) / 0.5));
      let press = 0, glow = 0;
      const tl = LAND[6 + i].t;
      if (t >= tl) { const dt = t - tl; press = 0.22 * Math.exp(-dt * 7) * Math.cos(dt * 19); glow = 0.3 + 0.7 * Math.exp(-dt * 2.2); }
      if (i === 3) {
        glow = Math.max(glow, 0.35 * sat((t - 10.2) / 0.8));
        if (t >= 11.0) press = 0.75 * ease.outCubic(sat((t - 11.0) / 0.3)) - (t >= T_LAUNCH ? 0.75 * ease.outElastic(sat((t - T_LAUNCH) / 0.7)) : 0);
        glow += 1.4 * sat((t - 11.0) / 0.5) * Math.exp(-Math.max(0, t - T_LAUNCH) * 1.5);
      }
      const sy = Math.max(0.001, appear);
      const h = KEY_H * sy * (i === 3 ? 2 : 1);
      v3.set(st.p[0], st.p[1] - h / 2 - press, st.p[2]);
      s3.set(st.s, sy * (i === 3 ? 2 : 1), st.s);
      m4.compose(v3, q.identity(), s3);
      stairs.mesh.setMatrixAt(i, m4);
      stairs.glow.setX(i, glow);
    }
    stairs.mesh.instanceMatrix.needsUpdate = true;
    stairs.glow.needsUpdate = true;
    stairs.mesh.visible = t > 5.5 && t < 20;
  }

  function windowsUpdate(t) {
    const live = t > 5.5 && t < 20;
    winMain.group.visible = live;
    for (const w of sides) w.group.visible = live;
    if (!live) return;
    let rows = 0;
    for (let k = 1; k <= 9; k++) rows += (k === 9 ? 1 : 2) * sat((t - LAND[k].t) / 0.28);
    const cur = t > 11.25 ? (Math.sin(t * 16) > 0 ? 1 : 0.15) : 0;
    const gain = 1 + (t >= T_LAUNCH ? 2.2 * Math.exp(-(t - T_LAUNCH) * 1.6) : 0) + 0.25 * pulse(t, 5);
    winMain.draw(rows, cur, gain);
    winMain.group.position.y = 9.6 + 0.12 * Math.sin(t * 0.9);
    for (const w of sides) {
      w.group.position.y = w.baseY + 0.16 * Math.sin(t * 0.8 + w.phase);
      w.draw(w.rows * sat((t - 6.3 - w.phase * 0.12) / 1.6), 0, 0.85 + 0.2 * pulse(t + w.phase * 0.1, 5));
    }
  }

  function tunnelUpdate(t) {
    const live = t > 11.3 && t < 14.5;
    tunnel.mesh.visible = live;
    if (!live) return;
    const a = smoothstep(11.3, 11.9, t);
    tunnel.begin();
    for (const s of streaks) tunnel.add(s.x, s.y, s.z, s.w, s.h, s.c, a * (0.45 + 0.55 * s.ph), s.rot);
    tunnel.end();
    tunnel.mat.uniforms.uGain.value = 2.4;
  }

  function update(t) {
    const A = t < 20;
    dust.material.uniforms.uTime.value = t;
    dust.material.uniforms.uScale.value = 1080 / (2 * Math.tan((30 * Math.PI) / 360));
    setKeys(t);
    windowsUpdate(t);
    tunnelUpdate(t);
    floor.material.uniforms.uPoolPos.value.set(mascot.root.position.x, mascot.root.position.z);

    if (A) updateBirth(t); else updateOutro(t);
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
    rimL.position.set(mascot.root.position.x - 4.5, mascot.root.position.y + 2.6, mascot.root.position.z - 2.5);
    rimR.position.set(mascot.root.position.x + 4.5, mascot.root.position.y + 2.6, mascot.root.position.z - 2.5);
    key.position.set(mascot.root.position.x + 2, mascot.root.position.y + 6, mascot.root.position.z + 6);
    key.target.position.copy(mascot.root.position);
    key.target.updateMatrixWorld();
  }

  // ---- 0-14 s ----------------------------------------------------------------------------------
  function updateBirth(t) {
    const m1 = ease.inOutCubic(sat((t - 2.0) / 0.8)), m2 = ease.inOutCubic(sat((t - 2.75) / 0.7));
    const amp = 0.55 * smoothstep(0.3, 0.5, t) * (1 - m1);
    const popT = POP_T;
    const showLine = t < popT + 0.12;
    line.visible = showLine;
    if (showLine) drawLine(m1, m2, t, amp, 1 + 0.5 * pulse(t, 4) * (1 - m1), lerp(0.018, 0.026, m2));

    const s = t < popT ? 0 : clamp(spring(t - popT, 1.5, 6.5), 0, 1.25);
    mascot.root.visible = t >= popT;
    mascot.root.position.set(RING.x * (1 - s), RING.y * (1 - s), RING.z * (1 - s));
    mascot.root.scale.setScalar(Math.max(s, 1e-4));
    const pop = Math.exp(-Math.max(0, t - popT) * 4);
    mascot.setGlow(1 + 1.6 * pop);

    // mascot performance
    const pose = { eq: bands(t).map((b) => b * sat((t - 4.0) / 0.5)), eyeOpen: 1 };
    pose.squash = breathe(t) * (1 + 0.22 * pop);
    pose.headYaw = lerp(0, 0.55, bell(t, 4.1, 4.9)) - 0.5 * bell(t, 4.85, 5.6) - 0.12 * smoothstep(5.45, 5.9, t);
    pose.headRoll = 0.13 * smoothstep(5.3, 5.7, t);
    pose.headPitch = 0.22 * bell(t, 5.5, 6.1); // looks down as the floor starts to hum on the pickup
    pose.eyeOpen = t < 4.0 ? 0 : Math.min(smoothstep(4.0, 4.15, t), blink(t, [4.7, 5.4, 5.85]));
    const wv = ease.outBack(sat((t - 4.8) / 0.35)) * (1 - ease.inOutCubic(sat((t - 5.4) / 0.25)));
    const wa = waveArm(t, 11);
    pose.armL = { raise: lerp(0.13, wa.raise, wv), elbow: lerp(0.12, wa.elbow, wv), wristZ: wa.wristZ * wv };
    pose.armR = { raise: 0.16, elbow: 0.14 };
    mascot.root.rotation.y = 0;

    if (t >= 6.0) {
      const h = hops(LAND, t, { height: 1.05, dwell: 0.14 });
      let y = h.p[1];
      if (t < 6.3) y = KEY_H * ease.outBack(sat((t - 6.0) / 0.3));
      let squash = h.squash * breathe(t), x = h.p[0], z = h.p[2];
      let pitch = 0;
      let armL = { raise: 0.3 + 0.9 * h.air, elbow: 0.3 + 0.3 * h.air }, armR = { raise: 0.3 + 0.9 * h.air, elbow: 0.3 + 0.3 * h.air };
      if (t >= 11.0) {
        const crouch = ease.outCubic(sat((t - 11.0) / 0.35));
        const press = 0.75 * crouch - (t >= T_LAUNCH ? 0.75 * ease.outElastic(sat((t - T_LAUNCH) / 0.7)) : 0);
        const dt = Math.max(0, t - T_LAUNCH);
        y = 5.0 - press + 13 * dt * dt;
        squash = t < T_LAUNCH ? 1 - 0.34 * crouch : 1 + 0.3 * Math.exp(-dt * 3.2);
        armL = armR = t < T_LAUNCH ? { raise: 0.5 + 0.5 * crouch, elbow: 0.9 * crouch } : { raise: 2.75, elbow: 0.05 };
        pitch = t < T_LAUNCH ? 0.12 * crouch : -0.2;
        pose.headPitch = t < T_LAUNCH ? 0.2 * crouch : -0.55;
        pose.eyeHappy = t < T_LAUNCH ? 0 : 1;
      } else if (t > 10.6) {
        armL = armR = { raise: 2.2, elbow: 0.2 };
      }
      mascot.root.position.set(x, y, z);
      mascot.root.scale.setScalar(1);
      pose.squash = squash;
      pose.pitch = pitch;
      pose.armL = armL; pose.armR = armR;
      pose.headYaw = t < 11 ? 0.25 * Math.sin((t - 7) * 1.3) : 0;
      pose.headRoll = 0;
      pose.eyeOpen = blink(t, [6.5, 8.22, 9.74]);
      pose.eyeHappy = t > 7.0 && t < 11.0 ? 1 : pose.eyeHappy;
      mascot.root.rotation.y = t > T_LAUNCH ? (t - T_LAUNCH) * 2.4 : 0;
      pose.eq = bands(t);
    }
    mascot.setPose(pose);

    // camera
    const az0 = Math.PI / 2, tgtRing = new THREE.Vector3(RING.x, RING.y, RING.z), tgtBody = new THREE.Vector3(0, 1.85, 0);
    if (t < 6.0) {
      const dolly = ease.inOutCubic(sat((t - 2.2) / 1.25));
      const swing = ease.inOutCubic(sat((t - popT) / 1.6));
      const push = sat((t - 5.0) / 1.0);
      const az = lerp(az0, lerp(0.38, 0.24, push), swing);
      const dist = lerp(lerp(9.2, 4.4, dolly), lerp(10.6, 9.6, push), swing);
      camTgt.copy(tgtRing).lerp(tgtBody, swing);
      orbit(az, lerp(0.02, 0.045, swing), dist, camTgt, camPos);
      camPos.z += 0.25 * Math.sin(t * 0.8) * (1 - swing);
    } else {
      const wide = ease.inOutCubic(sat((t - 6.0) / 1.1));
      const follow = sat((t - 7.0) / 4.0);
      const up = ease.inOutCubic(sat((t - 8.8) / 2.2));
      camPos.set(lerp(2.27, 0.4, wide) + 0.25 * mascot.root.position.x * follow, lerp(2.3, lerp(4.8, 7.4, follow), wide), lerp(9.33, lerp(15.5, 13.0, follow), wide));
      camTgt.set(0.5 * mascot.root.position.x * follow, lerp(1.85, lerp(2.1, 4.9, up), wide), lerp(0, -3.4, wide));
      if (t > 10.6) {
        const push = ease.inOutCubic(sat((t - 10.6) / 0.8));
        camPos.lerp(v3.set(1.9, 6.4, 0.6), push);
        camTgt.lerp(v3.set(0.8, 4.9, -6.4), push);
      }
      if (t > T_LAUNCH) {
        const dt = t - T_LAUNCH;
        camPos.y = 6.4 + 8.5 * dt * dt;
        camTgt.set(mascot.root.position.x, mascot.root.position.y + 1.4, mascot.root.position.z);
      }
    }

    const rip = Math.max(0, t - popT);
    floor.material.uniforms.uRipple.value = t < popT ? 0 : t < 7 ? 0.9 * Math.exp(-rip * 1.3) : 0;
    floor.material.uniforms.uRippleR.value = rip * 7;
    floor.material.uniforms.uPoolStrength.value = 0.2 * sat(s) + (t >= 6 ? 0.12 : 0);
    if (t >= 6.3 && t < 11.2) {
      let best = 9;
      for (let k = 1; k <= 9; k++) { const dt = t - LAND[k].t; if (dt >= 0 && dt < best) best = dt; }
      floor.material.uniforms.uRipple.value = 0.7 * Math.exp(-best * 5);
      floor.material.uniforms.uRippleR.value = best * 6;
    }
  }

  // ---- 48-60 s ---------------------------------------------------------------------------------
  function updateOutro(t) {
    const s = Math.max(0, 1 - ease.inBack(sat((t - 57.7) / 0.9))); // shrink into the ring
    mascot.root.visible = s > 0.001;
    mascot.root.scale.setScalar(Math.max(s, 1e-4));
    mascot.root.position.set(RING.x * (1 - s), RING.y * (1 - s), RING.z * (1 - s));
    mascot.root.rotation.y = 0;
    const m2 = 1 - ease.inOutCubic(sat((t - 58.45) / 0.55)), m1 = 1 - ease.inOutCubic(sat((t - 58.9) / 0.6)); // the line is flat again on the last hit (59.5 s)
    const showLine = t >= 58.2;
    line.visible = showLine;
    if (showLine) drawLine(m1, m2, t, 0.5 * m1 * (1 - sat((t - 59.6) / 0.35)), 1 - smoothstep(59.6, 59.95, t), lerp(0.018, 0.026, m2));

    // camera: pull back from the headphone ring, drift, then return to the side for the uncurl
    const pull = ease.inOutCubic(sat((t - 48.0) / 2.8));
    const back = ease.inOutCubic(sat((t - 56.6) / 2.0));
    const az = lerp(lerp(Math.PI / 2, 0.3, pull), Math.PI / 2, back);
    const dist = lerp(lerp(2.8, 10.2, pull), 8.5, back) - 0.8 * sat((t - 51) / 5) * (1 - back);
    camTgt.set(RING.x, RING.y, RING.z).lerp(v3.set(0, 1.85, 0), Math.max(pull, back));
    orbit(az, lerp(0.03, 0.05, pull), dist, camTgt, camPos);

    const wave = ease.outBack(sat((t - 51.1) / 0.35)) * (1 - ease.inOutCubic(sat((t - 55.2) / 0.4)));
    const wa = waveArm(t, 10);
    const happy = smoothstep(52.1, 52.3, t) * (1 - smoothstep(54.7, 54.9, t));
    const bounce = 0.16 * Math.abs(Math.sin((Math.PI * (t - 52)) / BEAT)) * bell(t, 52.0, 55.0);
    const close = 1 - smoothstep(56.4, 57.2, t);
    const calm = 1 - smoothstep(56.0, 57.6, t);
    mascot.root.position.y += bounce;
    mascot.setPose({
      squash: breathe(t) * (1 + 0.05 * Math.sin((Math.PI * (t - 52)) / BEAT) * bell(t, 52.0, 55.0)),
      armL: { raise: lerp(0.13, wa.raise, wave), elbow: lerp(0.12, wa.elbow, wave), wristZ: wa.wristZ * wave },
      armR: { raise: 0.16 + 0.25 * happy, elbow: 0.14 },
      headRoll: 0.14 * wave + 0.05 * Math.sin(t * 1.2),
      headYaw: 0.12 * Math.sin(t * 0.9) * (1 - wave),
      headPitch: -0.22 * bell(t, 55.3, 56.6),
      eyeHappy: happy,
      eyeOpen: Math.min(close, blink(t, [50.6, 51.5, 55.4, 56.1])),
      eq: bands(t).map((b) => b * calm + 0.08),
    });
    mascot.setGlow(0.35 + 0.65 * calm + 0.5 * happy);
    floor.material.uniforms.uRipple.value = 0;
    floor.material.uniforms.uPoolStrength.value = 0.22 * s;
  }

  function fx(t) {
    if (t < 20) return { fade: smoothstep(0.0, 0.4, t), flash: 0.95 * smoothstep(13.5, 14.0, t), flashColor: '#ffffff' };
    return { fade: 1 - smoothstep(59.5, 59.97, t), flash: 0 };
  }

  return { scene, camera, update, fx };
}
