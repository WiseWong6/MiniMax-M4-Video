// The forest that listens: a moonlit clearing of glass trees. Each step the mascot takes sends a
// ring of light across the ground; flowers bloom in its wake, canopies light up, and finally the
// petals tear loose into a tornado. 22-30 s.
import * as THREE from 'three';
import { makeEnv, makeSky, NOISE_GLSL } from '../lib/stage.js';
import { Mascot } from '../mascot.js';
import { COL, radialTexture } from '../lib/materials.js';
import { clamp, lerp, sat, smoothstep, ease, bell, TAU, rng, hash1 } from '../lib/util.js';
import { BEAT, pulse, bands } from '../lib/music.js';
import { blink, breathe, hops } from '../lib/anim.js';

const FOG = new THREE.Color('#081530'), FOG_D = 0.02;
const PINK = new THREE.Color(COL.pink), ORANGE = new THREE.Color(COL.orange), CYAN = new THREE.Color('#5fe3ff'), VIOLET = new THREE.Color('#b58cff'), TEAL = new THREE.Color('#3dffb4');
const GLOW = [PINK, ORANGE, VIOLET, CYAN, TEAL, new THREE.Color('#ffffff')];

function vnoise2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), w = zf * zf * (3 - 2 * zf);
  return lerp(lerp(hash1(xi + zi * 57.1), hash1(xi + 1 + zi * 57.1), u), lerp(hash1(xi + (zi + 1) * 57.1), hash1(xi + 1 + (zi + 1) * 57.1), u), w);
}
function fbm2(x, z) { let a = 0.5, s = 0; for (let i = 0; i < 4; i++) { s += a * vnoise2(x, z); x = x * 2.03 + 11.7; z = z * 2.03 + 5.3; a *= 0.5; } return s; }

// Hop path through the clearing (also defines where the ground stays flat).
const LAND = [
  { t: 22.5, p: [0, 0, 0] },
  { t: 23.5, p: [1.2, 0, 1.0], h: 0.9 },
  { t: 24.0, p: [2.0, 0, 2.4] },
  { t: 24.5, p: [1.4, 0, 3.8] },
  { t: 25.0, p: [1.4, 0, 3.8], h: 0.6 },
];
function pathDist(x, z) {
  let d = 1e9;
  for (let i = 0; i < LAND.length - 1; i++) {
    const a = LAND[i].p, b = LAND[i + 1].p, abx = b[0] - a[0], abz = b[2] - a[2];
    const u = clamp(((x - a[0]) * abx + (z - a[2]) * abz) / (abx * abx + abz * abz + 1e-9), 0, 1);
    d = Math.min(d, Math.hypot(x - a[0] - abx * u, z - a[2] - abz * u));
  }
  return d;
}
const groundY = (x, z) => (fbm2(x * 0.07 + 3, z * 0.07 + 9) - 0.5) * 2.4 * smoothstep(2.5, 9, pathDist(x, z));

const WAVES = `
  uniform vec4 uWaves[4];
  // returns x: how much of the wave has passed (0..1), y: brightness of the wave front
  vec2 waveAt(vec2 xz){
    float lit = 0.0, front = 0.0;
    for (int i = 0; i < 4; i++) {
      float d = length(xz - uWaves[i].xy), r = uWaves[i].z, s = uWaves[i].w;
      lit = max(lit, s * (1.0 - smoothstep(r - 0.8, r + 0.8, d)));
      front = max(front, s * exp(-(d - r) * (d - r) * 1.6));
    }
    return vec2(lit, front);
  }
`;

export function buildForest(ctx) {
  const { renderer } = ctx.stage;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG, FOG_D);
  scene.environment = makeEnv(renderer, {
    top: '#18264a', bottom: '#03060c',
    panels: [
      { w: 10, h: 10, pos: [-6, 9, -8], color: '#cfe0ff', k: 2.2 },
      { w: 2, h: 8, pos: [-8, 2, -2], color: COL.pink, k: 6 },
      { w: 2, h: 8, pos: [8, 2, -2], color: COL.orange, k: 6 },
      { w: 6, h: 3, pos: [0, 8, 5], color: '#9fb6ff', k: 0.8 },
    ],
  });
  scene.add(makeSky({ top: '#070d24', horizon: '#0d1c40', bottom: '#04070f', stars: 1.3, starColor: '#dfe8ff', glowColor: '#3a5aa8', glow: 0.25, glowY: 0.1 }));
  const moon = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color('#e6edff').multiplyScalar(1.9), fog: false }));
  moon.position.set(-34, 40, -95);
  moon.lookAt(0, 2, 0);
  scene.add(moon);
  const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(256, [[0, 'rgba(190,210,255,0.55)'], [0.4, 'rgba(120,150,255,0.16)'], [1, 'rgba(60,90,200,0)']]), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  moonGlow.position.copy(moon.position);
  moonGlow.scale.setScalar(70);
  scene.add(moonGlow);

  const moonLight = new THREE.DirectionalLight('#b9ccff', 1.5);
  moonLight.position.set(-6, 9, -8);
  const rimL = new THREE.PointLight(COL.pink, 26, 0, 2);
  const rimR = new THREE.PointLight(COL.orange, 26, 0, 2);
  scene.add(moonLight, new THREE.HemisphereLight('#5f7fd0', '#06121a', 0.9), rimL, rimR);
  const waveU = { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] };

  // ground
  const gg = new THREE.PlaneGeometry(160, 160, 180, 180).rotateX(-Math.PI / 2);
  const gp = gg.attributes.position;
  for (let i = 0; i < gp.count; i++) gp.setY(i, groundY(gp.getX(i), gp.getZ(i)));
  gg.computeVertexNormals();
  const groundMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D }, uWaves: waveU, uBeat: { value: 0 } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform float uTime, uDensity, uBeat; uniform vec3 uFog; varying vec3 vW;
      ` + NOISE_GLSL + WAVES + `
      void main(){
        vec2 w = waveAt(vW.xz);
        float n = fbm(vW * 0.35);
        vec3 col = mix(vec3(0.012, 0.03, 0.035), vec3(0.02, 0.07, 0.06), n);
        float v = 1.0 - abs(2.0 * fbm(vec3(vW.xz * 0.55, 1.7)) - 1.0);
        float veins = smoothstep(0.9, 1.0, v) + 0.5 * smoothstep(0.965, 1.0, 1.0 - abs(2.0 * fbm(vec3(vW.xz * 1.3, 5.1)) - 1.0));
        float moss = smoothstep(0.55, 0.8, fbm(vec3(vW.xz * 1.6, 9.0)));
        col += vec3(0.1, 0.95, 0.65) * veins * (0.05 + w.x * (0.8 + 0.5 * uBeat));
        col += vec3(0.9, 0.3, 0.6) * moss * w.x * 0.22;
        col += mix(vec3(1.0, 0.35, 0.7), vec3(1.0, 0.6, 0.4), smoothstep(-3.0, 3.0, vW.x)) * w.y * 0.6;
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(gg, groundMat));

  // grass blades that light up with the wave
  const blade = new THREE.PlaneGeometry(0.1, 1, 1, 4).translate(0, 0.5, 0);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setX(i, bp.getX(i) * (1 - Math.pow(bp.getY(i), 1.5)));
  const grass = new THREE.InstancedMesh(blade, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D }, uWaves: waveU, uBeat: { value: 0 } },
    vertexShader: `
      uniform float uTime; varying float vY; varying vec3 vW; varying vec2 vWave;
      ` + WAVES + `
      void main(){
        vY = position.y;
        vec4 base = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float ph = base.x * 0.9 + base.z * 0.7;
        vec3 p = position;
        p.x += sin(uTime * 1.3 + ph) * 0.16 * p.y * p.y;
        p.z += cos(uTime * 1.1 + ph * 1.3) * 0.12 * p.y * p.y;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0); vW = wp.xyz;
        vWave = waveAt(base.xz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime, uDensity, uBeat; uniform vec3 uFog; varying float vY; varying vec3 vW; varying vec2 vWave;
      void main(){
        vec3 col = mix(vec3(0.01, 0.04, 0.04), vec3(0.12, 0.85, 0.6), pow(vY, 2.2) * (0.08 + vWave.x * (0.9 + 0.5 * uBeat)));
        col += vec3(1.0, 0.45, 0.75) * vWave.y * pow(vY, 1.5) * 0.6;
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), 4200);
  {
    const r = rng(3), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < 4200; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * 19, x = 1 + Math.cos(a) * d, z = 2 + Math.sin(a) * d;
      const h = 0.35 + r() * 0.75;
      e.set((r() - 0.5) * 0.3, r() * TAU, (r() - 0.5) * 0.3);
      v.set(x, groundY(x, z) - 0.02, z);
      s.set(1 + r(), h, 1);
      m.compose(v, q.setFromEuler(e), s);
      grass.setMatrixAt(i, m);
    }
  }
  grass.frustumCulled = false;
  scene.add(grass);

  // glass trees: trunk + lumpy canopy, both lit by the wave
  const tr = rng(17), trees = [];
  const trunkGeo = new THREE.CylinderGeometry(0.34, 0.62, 1, 14, 10, true).translate(0, 0.5, 0);
  {
    const p = trunkGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), flare = 1 + 0.9 * Math.pow(1 - y, 5) + 0.12 * Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 5 + y * 4);
      p.setX(i, p.getX(i) * flare); p.setZ(i, p.getZ(i) * flare);
    }
    trunkGeo.computeVertexNormals();
  }
  const canopyGeo = new THREE.IcosahedronGeometry(1, 3);
  {
    const p = canopyGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 1 + 0.34 * (vnoise2(x * 2.3 + y * 1.7, z * 2.3 - y * 1.3) - 0.5) * 2;
      p.setXYZ(i, x * k, y * k * 0.82, z * k);
    }
    canopyGeo.computeVertexNormals();
  }
  const NT = 30;
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      attribute float aLit; attribute vec3 aColor; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vLit; varying vec3 vColor;
      void main(){ vL = position; vLit = aLit; vColor = aColor; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vLit; varying vec3 vColor;
      ` + NOISE_GLSL + `
      void main(){
        vec3 V = normalize(cameraPosition - vW);
        float fres = pow(clamp(1.0 - dot(normalize(vN), V), 0.0, 1.0), 2.5);
        float streak = smoothstep(0.62, 0.9, fbm(vec3(vL.x * 9.0, vL.y * 2.2, vL.z * 9.0)));
        vec3 col = vec3(0.02, 0.035, 0.06) + vColor * (fres * 0.25 + streak * (0.06 + 1.1 * vLit)) * (0.8 + 0.2 * sin(uTime * 1.5 + vW.x));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), NT);
  const canopies = new THREE.InstancedMesh(canopyGeo, new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      attribute float aLit; attribute vec3 aColor; uniform float uTime; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vLit; varying vec3 vColor;
      void main(){
        vL = position; vLit = aLit; vColor = aColor;
        vec3 p = position * (1.0 + 0.02 * sin(uTime * 1.2 + position.y * 4.0));
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vLit; varying vec3 vColor;
      ` + NOISE_GLSL + `
      void main(){
        vec3 V = normalize(cameraPosition - vW);
        float fres = pow(clamp(1.0 - abs(dot(normalize(vN), V)), 0.0, 1.0), 1.8);
        float leaf = fbm(vL * 5.0);
        vec3 col = vec3(0.012, 0.02, 0.04) + vColor * vLit * (0.32 + 1.0 * fres + 0.75 * smoothstep(0.45, 0.8, leaf)) * (0.85 + 0.15 * sin(uTime * 2.0 + vW.y));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity * 0.8));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), NT * 3);
  const tLit = new THREE.InstancedBufferAttribute(new Float32Array(NT * 3), 1).setUsage(THREE.DynamicDrawUsage);
  const tCol = new Float32Array(NT * 3 * 3);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
    for (let i = 0; i < NT; i++) {
      const a = (i / NT) * TAU + (tr() - 0.5) * 0.25, d = 9.5 + tr() * 17;
      const x = 1 + Math.cos(a) * d, z = 2 + Math.sin(a) * d, y = groundY(x, z) - 0.2;
      const h = 7 + tr() * 6, w = 0.8 + tr() * 0.9, c = GLOW[i % 5];
      e.set((tr() - 0.5) * 0.12, tr() * TAU, (tr() - 0.5) * 0.12);
      v.set(x, y, z); s.set(w, h, w);
      m.compose(v, q.setFromEuler(e), s);
      trunks.setMatrixAt(i, m);
      trees.push({ x, z, h, col: c, ph: tr() * TAU });
      for (let k = 0; k < 3; k++) {
        const a2 = tr() * TAU, rr = k === 0 ? 0 : 1.2 + tr() * 1.3, cr = (k === 0 ? 2.6 : 1.6 + tr() * 1.1) * (0.85 + h * 0.03);
        v.set(x + Math.cos(a2) * rr * w, y + h + (k === 0 ? 0.3 : -0.6 - tr() * 1.6), z + Math.sin(a2) * rr * w);
        s.set(cr, cr, cr);
        m.compose(v, q.identity(), s);
        canopies.setMatrixAt(i * 3 + k, m);
        const j = (i * 3 + k) * 3;
        tCol[j] = c.r; tCol[j + 1] = c.g; tCol[j + 2] = c.b;
      }
    }
    const tc = new Float32Array(NT * 3);
    trees.forEach((t, i) => { tc[i * 3] = t.col.r; tc[i * 3 + 1] = t.col.g; tc[i * 3 + 2] = t.col.b; });
    trunks.geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(NT), 1).setUsage(THREE.DynamicDrawUsage));
    trunks.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(tc, 3));
    canopies.geometry.setAttribute('aLit', tLit);
    canopies.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(tCol, 3));
  }
  trunks.frustumCulled = canopies.frustumCulled = false;
  scene.add(trunks, canopies);
  const trunkLit = trunks.geometry.attributes.aLit;

  // flowers: six hinged petals each, opening as the wave reaches them
  const petal = new THREE.PlaneGeometry(1, 1, 4, 7);
  {
    const p = petal.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getY(i) + 0.5, v = p.getX(i) * 2;
      const w = 0.36 * Math.sin(Math.PI * Math.pow(u, 0.75));
      p.setXYZ(i, v * w, u, -0.3 * u * u + 0.1 * v * v * w);
    }
    petal.computeVertexNormals();
  }
  const NF = 520, NP = 6, fr = rng(29), flowers = [];
  for (let i = 0; i < NF; i++) {
    let x, z, tries = 0;
    do { const a = fr() * TAU, d = 0.8 + Math.sqrt(fr()) * 15; x = 1 + Math.cos(a) * d; z = 2 + Math.sin(a) * d; tries++; } while (pathDist(x, z) < 0.85 && tries < 20);
    flowers.push({ x, y: groundY(x, z) + 0.1, z, s: 0.26 + fr() * 0.3, rot: fr() * TAU, col: GLOW[Math.floor(fr() * 6)], delay: fr() * 0.5, ph: fr() * TAU, r: 1.2 + fr() * 3.4, h: fr(), dir: fr() < 0.5 ? -1 : 1 });
  }
  const petals = new THREE.InstancedMesh(petal, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D }, uBeat: { value: 0 } },
    vertexShader: `
      attribute vec3 aColor; attribute float aLit; varying vec3 vColor; varying float vLit; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vU;
      void main(){ vColor = aColor; vLit = aLit; vU = position.y; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform float uTime, uDensity, uBeat; uniform vec3 uFog; varying vec3 vColor; varying float vLit; varying vec3 vN; varying vec3 vV; varying vec3 vW; varying float vU;
      void main(){
        float f = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.6);
        vec3 col = vColor * (0.05 + vLit * (0.55 + 0.75 * f + 0.5 * vU) * (0.8 + 0.45 * uBeat));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), NF * NP);
  const pCol = new Float32Array(NF * NP * 3), pLit = new THREE.InstancedBufferAttribute(new Float32Array(NF * NP), 1).setUsage(THREE.DynamicDrawUsage);
  flowers.forEach((f, i) => { for (let k = 0; k < NP; k++) { const j = (i * NP + k) * 3; pCol[j] = f.col.r; pCol[j + 1] = f.col.g; pCol[j + 2] = f.col.b; } });
  petals.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(pCol, 3));
  petals.geometry.setAttribute('aLit', pLit);
  petals.frustumCulled = false;
  scene.add(petals);
  const hearts = new THREE.InstancedMesh(new THREE.SphereGeometry(0.11, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff3c4').multiplyScalar(2.2) }), NF);
  hearts.frustumCulled = false;
  scene.add(hearts);

  // fireflies
  const NFF = 340, ffr = rng(51), ffPos = new Float32Array(NFF * 3), ffSeed = new Float32Array(NFF * 3);
  for (let i = 0; i < NFF; i++) {
    const a = ffr() * TAU, d = 2 + Math.sqrt(ffr()) * 22;
    ffPos[i * 3] = 1 + Math.cos(a) * d; ffPos[i * 3 + 1] = 0.4 + ffr() * 7; ffPos[i * 3 + 2] = 2 + Math.sin(a) * d;
    ffSeed[i * 3] = ffr(); ffSeed[i * 3 + 1] = ffr(); ffSeed[i * 3 + 2] = ffr();
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(ffPos, 3));
  ffGeo.setAttribute('aSeed', new THREE.BufferAttribute(ffSeed, 3));
  const flies = new THREE.Points(ffGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uScale: { value: 1000 }, uWaves: waveU },
    vertexShader: `
      attribute vec3 aSeed; uniform float uTime, uScale; varying float vA; varying float vHue;
      ` + WAVES + `
      void main(){
        vec3 p = position;
        p.x += sin(uTime * (0.4 + aSeed.x * 0.5) + aSeed.y * 30.0) * 1.3;
        p.y += sin(uTime * (0.5 + aSeed.y * 0.6) + aSeed.z * 30.0) * 0.8;
        p.z += cos(uTime * (0.35 + aSeed.z * 0.5) + aSeed.x * 30.0) * 1.3;
        vec2 w = waveAt(p.xz);
        float blink = pow(clamp(0.5 + 0.5 * sin(uTime * (1.5 + aSeed.x * 2.5) + aSeed.z * 40.0), 0.0, 1.0), 3.0);
        vA = blink * (0.12 + 0.88 * w.x); vHue = aSeed.y;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(2.0, (0.08 + aSeed.x * 0.1) * uScale / -mv.z);
      }`,
    fragmentShader: `
      varying float vA; varying float vHue;
      void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.0);
        vec3 c = mix(vec3(0.8, 1.0, 0.45), vec3(1.0, 0.45, 0.75), step(0.7, vHue));
        gl_FragColor = vec4(c * a * vA * 2.4, 1.0); }`,
  }));
  flies.frustumCulled = false;
  scene.add(flies);

  // low mist
  const mistTex = radialTexture(256, [[0, 'rgba(120,160,255,0.5)'], [1, 'rgba(60,90,200,0)']]);
  const mist = [];
  for (let i = 0; i < 9; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: mistTex, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.1, fog: false }));
    const a = (i / 9) * TAU, d = 7 + (i % 3) * 6;
    sp.position.set(1 + Math.cos(a) * d, 1.2 + (i % 2) * 1.2, 2 + Math.sin(a) * d);
    sp.scale.set(26, 7, 1);
    sp.userData = { x: sp.position.x, ph: i * 1.3 };
    scene.add(sp);
    mist.push(sp);
  }

  const mascot = new Mascot();
  scene.add(mascot.root);
  const camera = new THREE.PerspectiveCamera(34, 1920 / 1080, 0.1, 500);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);
  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();

  function update(t) {
    const beat = pulse(t, 4);
    groundMat.uniforms.uTime.value = t; groundMat.uniforms.uBeat.value = beat;
    grass.material.uniforms.uTime.value = t; grass.material.uniforms.uBeat.value = beat;
    trunks.material.uniforms.uTime.value = t; canopies.material.uniforms.uTime.value = t;
    petals.material.uniforms.uTime.value = t; petals.material.uniforms.uBeat.value = beat;
    flies.material.uniforms.uTime.value = t;
    flies.material.uniforms.uScale.value = 1080 / (2 * Math.tan((34 * Math.PI) / 360));
    for (const sp of mist) sp.position.x = sp.userData.x + Math.sin(t * 0.15 + sp.userData.ph) * 3;

    // waves: one per landing (the first is the big one)
    const h = hops(LAND, t, { height: 0.8, dwell: 0.16 });
    const waveOf = (i) => {
      const dt = t - LAND[i].t;
      return dt < 0 ? null : { x: LAND[i].p[0], z: LAND[i].p[2], r: dt * (i === 0 ? 9 : 7), s: (i === 0 ? 1 : 0.85) * Math.exp(-dt * 0.22) };
    };
    const live = [];
    for (let i = 0; i < LAND.length; i++) { const w = waveOf(i); if (w) live.push(w); }
    for (let i = 0; i < 4; i++) {
      const w = live[live.length - 1 - i];
      if (w) waveU.value[i].set(w.x, w.z, w.r, w.s); else waveU.value[i].set(0, 0, -10, 0);
    }
    const reached = (x, z) => { let m = 0; for (const w of live) m = Math.max(m, w.s * (1 - smoothstep(w.r - 0.8, w.r + 0.8, Math.hypot(x - w.x, z - w.z)))); return m; };

    // trees
    for (let i = 0; i < NT; i++) {
      const tr2 = trees[i], lit = reached(tr2.x, tr2.z);
      trunkLit.setX(i, lit);
      for (let k = 0; k < 3; k++) tLit.setX(i * 3 + k, lit);
    }
    trunkLit.needsUpdate = true; tLit.needsUpdate = true;

    // mascot
    const fall = ease.inQuad(sat((t - 22.0) / 0.5));
    let y = h.p[1] + (1 - fall) * 7.5;
    const first = t - 22.5;
    mascot.root.position.set(h.p[0], y, h.p[2]);
    const look = bell(t, 25.0, 26.2), listen = smoothstep(26.0, 26.5, t) * (1 - smoothstep(28.4, 28.6, t));
    const storm = smoothstep(28.5, 28.9, t);
    mascot.root.rotation.y = 0.5 * sat((t - 23.3) / 0.4) - 0.9 * sat((t - 24.4) / 0.5) + 0.6 * storm;
    mascot.setPose({
      squash: h.squash * breathe(t) * (first >= 0 && first < 0.6 ? 1 - 0.3 * Math.exp(-first * 9) * Math.cos(first * 20) : 1) * (1 + 0.18 * (1 - fall)),
      armL: { raise: 0.2 + 0.7 * h.air + 0.5 * look + 2.1 * storm, elbow: 0.15 + 0.3 * h.air + 0.25 * look },
      armR: { raise: 0.2 + 0.7 * h.air + 0.5 * look + 2.1 * storm, elbow: 0.15 + 0.3 * h.air + 0.25 * look },
      headYaw: 0.6 * Math.sin((t - 22.7) * 2.2) * (1 - look) * (1 - listen) * sat((t - 22.7) / 0.3),
      headPitch: -0.42 * look - 0.28 * listen - 0.5 * storm + 0.1 * Math.sin(t * 1.4) * listen,
      headRoll: 0.1 * Math.sin(t * 1.1) * (1 - listen) + 0.08 * Math.sin(t * 0.9) * listen,
      eyeOpen: Math.min(1 - 0.999 * listen, blink(t, [23.1, 24.2, 25.6]), t < 22.45 ? 0.3 : 1),
      eyeHappy: storm > 0.5 ? 1 : 0,
      eq: bands(t),
    });
    mascot.setGlow(1 + 0.5 * listen * pulse(t, 3) + 0.8 * storm);
    rimL.position.set(mascot.root.position.x - 4.5, y + 2.6, mascot.root.position.z - 2.5);
    rimR.position.set(mascot.root.position.x + 4.5, y + 2.6, mascot.root.position.z - 2.5);

    // flowers
    const mx = mascot.root.position.x, mz = mascot.root.position.z;
    for (let i = 0; i < NF; i++) {
      const f = flowers[i];
      const open = ease.outBack(sat((reached(f.x, f.z) - 0.15 - f.delay * 0.3) / 0.6));
      const k = ease.inCubic(sat((t - 28.5 - f.delay * 0.7) / 1.0));
      const sway = 0.07 * Math.sin(t * 1.6 + f.ph);
      const lit = open * (1 - k);
      for (let j = 0; j < NP; j++) {
        const al = f.rot + (j / NP) * TAU;
        const phi = lerp(0.12, 1.22, open) + sway;
        let px = f.x, py = f.y, pz = f.z, spin = 0;
        if (k > 0) {
          const a2 = al + f.dir * (t - 28.5) * (4.5 + 3 * f.h);
          const rr = f.r * (0.5 + 0.5 * k) + 0.3 * Math.sin(t * 5 + f.ph);
          px = lerp(f.x, mx + Math.cos(a2) * rr, k);
          pz = lerp(f.z, mz + Math.sin(a2) * rr, k);
          py = lerp(f.y, 0.6 + f.h * 5 + (t - 28.5) * (3 + 5 * f.h), k);
          spin = k * (t * 7 + f.ph);
        }
        q.setFromAxisAngle(AY, al + spin);
        q2.setFromAxisAngle(AX, phi + 0.5 * spin);
        q.multiply(q2);
        v.set(px, py, pz);
        s.setScalar(f.s * lerp(0.25, 1, open));
        m4.compose(v, q, s);
        petals.setMatrixAt(i * NP + j, m4);
        pLit.setX(i * NP + j, lit);
      }
      v.set(f.x, f.y + 0.06, f.z);
      s.setScalar(f.s * 0.9 * open * (1 - k));
      m4.compose(v, q.identity(), s);
      hearts.setMatrixAt(i, m4);
    }
    petals.instanceMatrix.needsUpdate = true; hearts.instanceMatrix.needsUpdate = true; pLit.needsUpdate = true;

    // camera
    const dolly = ease.inOutCubic(sat((t - 22.5) / 3.0));
    const orbit = ease.inOutSine(sat((t - 25.2) / 3.6));
    const rise = ease.inCubic(sat((t - 28.5) / 1.5));
    const az = lerp(0.45, -0.55, orbit);
    const dist = lerp(lerp(7.2, 9.2, dolly), 6.8, orbit) + 2.6 * rise;
    camTgt.set(mx, y + 1.7 + 2.2 * rise, mz);
    camPos.set(mx + Math.sin(az) * dist, lerp(0.75, 2.1, dolly) + 1.3 * orbit + 4.6 * rise, mz + Math.cos(az) * dist);
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
  }

  function fx(t) {
    return { flash: Math.max(0.95 * (1 - smoothstep(22.0, 22.6, t)), 0.95 * smoothstep(29.6, 30.0, t)), flashColor: t < 29 ? '#e8fbff' : '#ffd9ec', bloom: 0.68 };
  }

  return { scene, camera, update, fx };
}
