// The dive: a bioluminescent sea. The mascot plunges in, conducts a vortex of glowing fish,
// then swims for the surface. 14-22 s.
import * as THREE from 'three';
import { makeEnv, makeSky, makeDust, NOISE_GLSL } from '../lib/stage.js';
import { Mascot } from '../mascot.js';
import { COL } from '../lib/materials.js';
import { clamp, lerp, sat, smoothstep, ease, bell, TAU, rng, hash1 } from '../lib/util.js';
import { BEAT, pulse, bands } from '../lib/music.js';
import { blink, breathe } from '../lib/anim.js';

const TOP = 19, BED = -10;
const FOG = new THREE.Color('#06304f'), FOG_D = 0.03;
const PINK = new THREE.Color(COL.pink), ORANGE = new THREE.Color(COL.orange), CYAN = new THREE.Color('#5fe3ff');

function vnoise2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), w = zf * zf * (3 - 2 * zf);
  return lerp(lerp(hash1(xi + zi * 57.1), hash1(xi + 1 + zi * 57.1), u), lerp(hash1(xi + (zi + 1) * 57.1), hash1(xi + 1 + (zi + 1) * 57.1), u), w);
}
function fbm2(x, z) { let a = 0.5, s = 0; for (let i = 0; i < 4; i++) { s += a * vnoise2(x, z); x = x * 2.03 + 11.7; z = z * 2.03 + 5.3; a *= 0.5; } return s; }

const CAUSTIC = `
  float caustic(vec2 p, float t){
    vec2 q = p; float c = 0.0, a = 1.0;
    for (int i = 0; i < 3; i++) { q += vec2(sin(q.y * 1.3 + t * 0.7), cos(q.x * 1.1 - t * 0.6)) * 0.6; c += a * (0.5 + 0.5 * sin(q.x * 2.1 + q.y * 1.7 + t)); a *= 0.6; }
    return pow(clamp(c / 1.9, 0.0, 1.0), 5.0) * 2.2;
  }
`;

function fishGeometry() {
  const v = [[0, 0, 0.5], [0, 0.17, 0.08], [0, -0.15, 0.08], [-0.07, 0, 0.08], [0.07, 0, 0.08], [0, 0, -0.32], [0, 0.2, -0.58], [0, -0.2, -0.58]];
  const tri = [[0, 1, 3], [0, 3, 2], [0, 2, 4], [0, 4, 1], [5, 3, 1], [5, 2, 3], [5, 4, 2], [5, 1, 4], [5, 6, 7], [5, 7, 6]];
  const pos = [];
  for (const t of tri) for (const i of t) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export function buildOcean(ctx) {
  const { renderer } = ctx.stage;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG, FOG_D);
  scene.environment = makeEnv(renderer, {
    top: '#3fb6d6', bottom: '#020a18',
    panels: [
      { w: 14, h: 14, pos: [0, 12, 0], color: '#bff4ff', k: 2.6 },
      { w: 2, h: 8, pos: [-8, 2, -2], color: COL.pink, k: 5 },
      { w: 2, h: 8, pos: [8, 2, -2], color: COL.orange, k: 5 },
    ],
  });
  scene.add(makeSky({ top: '#48d6f0', horizon: '#06304f', bottom: '#031428', glowColor: '#bff6ff', glow: 0.5, glowY: 0.75 }));
  const sun = new THREE.DirectionalLight('#c8f6ff', 2.4);
  sun.position.set(1, 12, 3);
  const rimL = new THREE.PointLight(COL.pink, 26, 0, 2);
  const rimR = new THREE.PointLight(COL.orange, 26, 0, 2);
  scene.add(sun, new THREE.HemisphereLight('#7fe6ff', '#04223a', 1.2), rimL, rimR);

  // sea bed with caustics
  const bedGeo = new THREE.PlaneGeometry(220, 220, 150, 150).rotateX(-Math.PI / 2);
  const bp = bedGeo.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i), z = bp.getZ(i);
    const d = Math.hypot(x, z);
    bp.setY(i, BED + (fbm2(x * 0.09, z * 0.09) - 0.5) * 5 + Math.sin(x * 0.9 + Math.sin(z * 0.4) * 2) * 0.12 + smoothstep(14, 50, d) * 5);
  }
  const bedMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vW;
      ` + CAUSTIC + `
      void main(){
        vec3 col = vec3(0.03, 0.16, 0.24) * (0.6 + 0.4 * smoothstep(-13.0, -8.0, vW.y));
        col += vec3(0.3, 0.9, 1.0) * caustic(vW.xz * 0.4, uTime) * 0.55;
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(bedGeo, bedMat));

  // the surface, seen from below
  const surfMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vW;
      ` + NOISE_GLSL + CAUSTIC + `
      void main(){
        float c = caustic(vW.xz * 0.16, uTime * 1.2) + caustic(vW.xz * 0.07 + 3.0, uTime * 0.8);
        float sunSpot = exp(-dot(vW.xz, vW.xz) / 500.0);
        vec3 col = vec3(0.16, 0.62, 0.8) * (0.55 + 0.6 * c) + vec3(0.8, 1.0, 1.0) * sunSpot * 1.6;
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity * 0.55));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const surf = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(Math.PI / 2), surfMat);
  surf.position.y = TOP;
  scene.add(surf);

  // god rays
  const rayMat = [];
  const rr = rng(5);
  for (let i = 0; i < 9; i++) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uSeed: { value: rr() * 10 }, uOpacity: { value: 0.2 + rr() * 0.18 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform float uTime, uSeed, uOpacity; varying vec2 vUv;
        void main(){
          float x = vUv.x;
          float edge = smoothstep(0.0, 0.35, x) * smoothstep(1.0, 0.65, x);
          float streak = 0.55 + 0.45 * sin(x * 18.0 + uSeed * 7.0 + sin(uTime * 0.4 + uSeed) * 1.5);
          float a = edge * streak * pow(clamp(vUv.y, 0.0, 1.0), 1.5) * uOpacity * (0.8 + 0.2 * sin(uTime * 0.9 + uSeed * 3.0));
          gl_FragColor = vec4(vec3(0.55, 0.95, 1.0) * a, 1.0);
        }`,
    });
    const w = 2.5 + rr() * 4;
    const ray = new THREE.Mesh(new THREE.PlaneGeometry(w, 36), m);
    ray.position.set((rr() - 0.5) * 30, 5, -4 - rr() * 16);
    ray.rotation.z = (rr() - 0.5) * 0.35;
    ray.rotation.y = (rr() - 0.5) * 0.8;
    ray.userData.base = ray.rotation.z;
    ray.userData.ph = rr() * TAU;
    scene.add(ray);
    rayMat.push({ m, ray });
  }

  // corals and kelp
  const cr = rng(31), coral = new THREE.InstancedMesh(new THREE.ConeGeometry(0.13, 1, 7).translate(0, 0.5, 0), new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      attribute vec3 aColor; varying vec3 vColor; varying float vH; varying vec3 vW;
      void main(){ vColor = aColor; vH = position.y; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vColor; varying float vH; varying vec3 vW;
      void main(){
        vec3 col = vColor * (0.1 + 1.5 * pow(clamp(vH, 0.0, 1.0), 2.0)) * (0.75 + 0.25 * sin(uTime * 2.0 + vW.x));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), 260);
  const cm = new THREE.Matrix4(), cq = new THREE.Quaternion(), cv = new THREE.Vector3(), cs = new THREE.Vector3(), ce = new THREE.Euler();
  const ccol = new Float32Array(260 * 3), CC = [PINK, ORANGE, new THREE.Color('#b58cff'), CYAN];
  for (let c = 0; c < 26; c++) {
    const a = cr() * TAU, d = 5 + cr() * 26, cx = Math.cos(a) * d, cz = Math.sin(a) * d - 3;
    const by = BED + (fbm2(cx * 0.09, cz * 0.09) - 0.5) * 5 - 0.2, col = CC[c % 4];
    for (let k = 0; k < 10; k++) {
      const i = c * 10 + k;
      ce.set((cr() - 0.5) * 0.9, cr() * TAU, (cr() - 0.5) * 0.9);
      cv.set(cx + (cr() - 0.5) * 1.4, by, cz + (cr() - 0.5) * 1.4);
      const s = 0.6 + cr() * 1.6;
      cs.set(s, s * (1 + cr()), s);
      cm.compose(cv, cq.setFromEuler(ce), cs);
      coral.setMatrixAt(i, cm);
      ccol[i * 3] = col.r; ccol[i * 3 + 1] = col.g; ccol[i * 3 + 2] = col.b;
    }
  }
  coral.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(ccol, 3));
  coral.frustumCulled = false;
  scene.add(coral);

  const kelp = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.55, 1, 1, 24).translate(0, 0.5, 0), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      uniform float uTime; varying vec2 vUv; varying vec3 vW; varying float vPh;
      void main(){
        vUv = uv; vec3 p = position;
        vec4 base = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vPh = base.x * 0.7 + base.z * 0.3;
        p.x += sin(uTime * 0.9 + p.y * 3.0 + vPh) * 0.09 * p.y * 6.0;
        p.z += cos(uTime * 0.7 + p.y * 2.2 + vPh) * 0.05 * p.y * 6.0;
        p.x *= 1.0 - 0.75 * p.y;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0); vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec2 vUv; varying vec3 vW; varying float vPh;
      void main(){
        float edge = smoothstep(0.5, 0.42, abs(vUv.x - 0.5));
        vec3 col = mix(vec3(0.02, 0.2, 0.2), vec3(0.2, 1.0, 0.8), pow(clamp(vUv.y, 0.0, 1.0), 2.5) * 0.8) * (0.35 + 0.65 * edge);
        col += vec3(0.2, 1.0, 0.85) * pow(clamp(vUv.y, 0.0, 1.0), 6.0) * 0.6;
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), 90);
  for (let i = 0; i < 90; i++) {
    const a = cr() * TAU, d = 6 + cr() * 24, x = Math.cos(a) * d, z = Math.sin(a) * d - 3;
    cv.set(x, BED + (fbm2(x * 0.09, z * 0.09) - 0.5) * 5 - 0.2, z);
    ce.set(0, cr() * TAU, 0);
    cs.set(1, 6 + cr() * 9, 1);
    cm.compose(cv, cq.setFromEuler(ce), cs);
    kelp.setMatrixAt(i, cm);
  }
  kelp.frustumCulled = false;
  scene.add(kelp);

  // the fish school
  const NF = 2000, fr = rng(77);
  const fishGeo = fishGeometry();
  const fPhase = new Float32Array(NF), fCol = new Float32Array(NF * 3), fData = [];
  const FC = [new THREE.Color('#9ff0ff'), new THREE.Color('#5fd6ff'), PINK, ORANGE, new THREE.Color('#ffffff')];
  for (let i = 0; i < NF; i++) {
    fPhase[i] = fr();
    const c = FC[fr() < 0.62 ? Math.floor(fr() * 2) : 2 + Math.floor(fr() * 3)];
    fCol[i * 3] = c.r * 1.15; fCol[i * 3 + 1] = c.g * 1.15; fCol[i * 3 + 2] = c.b * 1.15;
    const r0 = 3.0 + 5.5 * Math.pow(fr(), 1.4);
    fData.push({ r0, h0: (fr() - 0.5) * 6.4, th0: fr() * TAU, w: (1.25 + 0.5 * fr()) / Math.sqrt(r0), ph: fr() * TAU, delay: fr() * 1.3, s: 0.2 + fr() * 0.17 });
  }
  fishGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(fPhase, 1));
  fishGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(fCol, 3));
  const fishMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      attribute float aPhase; attribute vec3 aColor; uniform float uTime;
      varying vec3 vColor; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){
        vec3 p = position;
        float tail = smoothstep(0.25, -0.55, p.z);
        p.x += sin(uTime * 14.0 + aPhase * 6.283 + p.z * 5.0) * 0.08 * tail;
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(p, 1.0); vW = wp.xyz;
        vN = normalize(mat3(m) * normal); vV = normalize(cameraPosition - wp.xyz); vColor = aColor;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uDensity; uniform vec3 uFog; varying vec3 vColor; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){
        float rim = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.5);
        vec3 col = vColor * (0.75 + 1.3 * rim);
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const fish = new THREE.InstancedMesh(fishGeo, fishMat, NF);
  fish.frustumCulled = false;
  scene.add(fish);

  // jellyfish
  const bellGeo = new THREE.SphereGeometry(1, 40, 20, 0, TAU, 0, Math.PI * 0.58);
  const tentGeo = new THREE.PlaneGeometry(0.06, 2.3, 1, 32).translate(0, -1.15, 0);
  const jr = rng(13), jellies = [];
  for (let i = 0; i < 11; i++) {
    const col = [PINK, ORANGE, CYAN, new THREE.Color('#b58cff')][i % 4];
    const u = { uTime: { value: 0 }, uPhase: { value: jr() * TAU }, uColor: { value: col }, uOpacity: { value: 1 } };
    const bell = new THREE.Mesh(bellGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: u,
      vertexShader: `
        uniform float uTime, uPhase; varying vec3 vN; varying vec3 vV; varying float vK;
        void main(){
          vec3 p = position;
          float pulse = sin(uTime * 2.6 + uPhase);
          float k = smoothstep(0.6, -0.25, p.y);
          p.xz *= 1.0 + 0.17 * pulse * k - 0.1 * k;
          p.y += 0.09 * pulse * (1.0 - k);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); vK = k;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uOpacity; varying vec3 vN; varying vec3 vV; varying float vK;
        void main(){
          float f = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 2.0);
          float a = (0.07 + 0.85 * f + 0.5 * smoothstep(0.75, 1.0, vK)) * uOpacity;
          gl_FragColor = vec4(uColor * a * 1.25, 1.0);
        }`,
    }));
    const tent = new THREE.InstancedMesh(tentGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: u,
      vertexShader: `
        uniform float uTime, uPhase; varying float vY;
        void main(){
          vec3 p = position; vY = -p.y / 2.3;
          float a = atan(instanceMatrix[3].z, instanceMatrix[3].x);
          p.x += sin(uTime * 2.0 + p.y * 3.6 + uPhase + a) * 0.5 * vY;
          p.z += cos(uTime * 1.7 + p.y * 3.1 + uPhase + a * 2.0) * 0.5 * vY;
          p.y *= 0.82 + 0.18 * sin(uTime * 2.6 + uPhase + 1.2);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uOpacity; varying float vY;
        void main(){ gl_FragColor = vec4(uColor * (0.5 * pow(clamp(1.0 - vY, 0.0, 1.0), 1.6) + 0.02) * uOpacity, 1.0); }`,
    }), 9);
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU;
      ce.set(0, -a + Math.PI / 2, 0);
      cv.set(Math.cos(a) * 0.55, -0.15, Math.sin(a) * 0.55);
      cs.set(1, 0.75 + jr() * 0.5, 1);
      cm.compose(cv, cq.setFromEuler(ce), cs);
      tent.setMatrixAt(k, cm);
    }
    tent.frustumCulled = false;
    const g = new THREE.Group();
    g.add(bell, tent);
    const a = jr() * TAU, d = 7 + jr() * 9;
    g.userData = { x: Math.cos(a) * d, z: Math.sin(a) * d - 2, y: -6 + jr() * 15, s: 0.7 + jr() * 1.5, ph: jr() * TAU, u };
    scene.add(g);
    jellies.push(g);
  }

  // bubbles: burst (emitted by the plunge) + ambient columns
  const NB = 520, br = rng(41);
  const bEmit = new Float32Array(NB * 4), bSeed = new Float32Array(NB * 3);
  for (let i = 0; i < NB; i++) {
    if (i < 240) { bEmit[i * 4] = 14.0 + br() * 1.5; bEmit[i * 4 + 1] = (br() - 0.5) * 1.6; bEmit[i * 4 + 2] = lerp(11.5, 1.2, ease.outCubic(sat((bEmit[i * 4] - 14.0) / 1.3))) + (br() - 0.5) * 1.8; bEmit[i * 4 + 3] = (br() - 0.5) * 1.6; }
    else { bEmit[i * 4] = -1; bEmit[i * 4 + 1] = (br() - 0.5) * 34; bEmit[i * 4 + 2] = BED + br() * 26; bEmit[i * 4 + 3] = (br() - 0.5) * 30 - 3; }
    bSeed[i * 3] = br(); bSeed[i * 3 + 1] = br(); bSeed[i * 3 + 2] = br();
  }
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NB * 3), 3));
  bGeo.setAttribute('aEmit', new THREE.BufferAttribute(bEmit, 4));
  bGeo.setAttribute('aSeed', new THREE.BufferAttribute(bSeed, 3));
  const bubbles = new THREE.Points(bGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uScale: { value: 1000 } },
    vertexShader: `
      attribute vec4 aEmit; attribute vec3 aSeed; uniform float uTime, uScale; varying float vA;
      void main(){
        vec3 p = aEmit.yzw; vA = 1.0;
        if (aEmit.x < 0.0) {
          p.y = -10.0 + mod(aEmit.y + 10.0 + uTime * (0.6 + aSeed.y * 1.2), 26.0);
          p.x += sin(uTime * 1.3 + aSeed.z * 30.0) * 0.3; p.z += cos(uTime * 1.1 + aSeed.x * 30.0) * 0.3;
          vA = 0.55;
        } else {
          float dt = uTime - aEmit.x, life = 2.0 + aSeed.x * 2.4, k = clamp(dt / life, 0.0, 1.0);
          p.y += dt * (1.4 + aSeed.y * 2.6);
          p.x += sin(dt * 5.0 + aSeed.z * 20.0) * 0.16 * k; p.z += cos(dt * 4.0 + aSeed.x * 20.0) * 0.16 * k;
          vA = (dt < 0.0 || dt > life) ? 0.0 : (1.0 - k * k);
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(2.0, (0.05 + aSeed.z * 0.13) * uScale / -mv.z);
      }`,
    fragmentShader: `
      varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float ring = smoothstep(1.0, 0.86, d) * smoothstep(0.5, 0.82, d);
        float hl = smoothstep(0.28, 0.0, length(gl_PointCoord - vec2(0.34, 0.3)));
        gl_FragColor = vec4(vec3(0.65, 0.95, 1.0) * (ring * 0.7 + hl * 0.9) * vA, 1.0);
      }`,
  }));
  bubbles.frustumCulled = false;
  scene.add(bubbles);

  const snow = makeDust({ count: 500, seed: 9, spread: [34, 26, 30], color: '#bff4ff', size: 0.035, opacity: 0.55, twinkle: 0.5 });
  scene.add(snow);

  const mascot = new Mascot();
  scene.add(mascot.root);
  const camera = new THREE.PerspectiveCamera(34, 1920 / 1080, 0.1, 500);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), dir = new THREE.Vector3(), xa = new THREE.Vector3(), ya = new THREE.Vector3(), sc = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0), camPos = new THREE.Vector3(), camTgt = new THREE.Vector3(), center = new THREE.Vector3();

  function update(t) {
    bedMat.uniforms.uTime.value = t;
    surfMat.uniforms.uTime.value = t;
    coral.material.uniforms.uTime.value = t;
    kelp.material.uniforms.uTime.value = t;
    fishMat.uniforms.uTime.value = t;
    bubbles.material.uniforms.uTime.value = t;
    bubbles.material.uniforms.uScale.value = 1080 / (2 * Math.tan((34 * Math.PI) / 360));
    snow.material.uniforms.uTime.value = t;
    snow.material.uniforms.uScale.value = 1080 / (2 * Math.tan((34 * Math.PI) / 360));
    for (const { m, ray } of rayMat) { m.uniforms.uTime.value = t; ray.rotation.z = ray.userData.base + 0.05 * Math.sin(t * 0.5 + ray.userData.ph); }
    for (const g of jellies) {
      const d = g.userData;
      g.position.set(d.x + 0.6 * Math.sin(t * 0.3 + d.ph), d.y + 0.35 * (t - 14) + 0.3 * Math.sin(t * 0.8 + d.ph), d.z);
      g.scale.setScalar(d.s);
      g.rotation.z = 0.12 * Math.sin(t * 0.6 + d.ph);
      d.u.uTime.value = t;
    }

    // ---- the mascot ----
    const pl = ease.outCubic(sat((t - 14.0) / 1.35));
    const up = ease.inCubic(sat((t - 20.4) / 1.6));
    const my = lerp(10.5, -1.2, pl) + 0.22 * Math.sin(t * 1.4) * pl + 17 * up;
    mascot.root.position.set(0, my, 0);
    const spin = ease.inOutCubic(sat((t - 18.0) / 2.2)) * TAU;
    mascot.root.rotation.set(0, spin, 0);
    const dive = 1 - pl;
    const conduct = bell(t, 16.2, 18.2);
    const float = sat((t - 15.2) / 0.6) * (1 - sat((t - 20.3) / 0.3));
    const arm = (sign) => {
      let raise = lerp(2.85, 0.95, sat((t - 14.9) / 0.7)), elbow = lerp(0.05, 0.35, sat((t - 14.9) / 0.7));
      raise = lerp(raise, 1.9 + 0.3 * Math.sin(t * 4.0 + (sign < 0 ? 0 : 1.5)), conduct * (sign < 0 ? 1 : 0.25));
      elbow = lerp(elbow, 0.5 + 0.3 * Math.sin(t * 4.0 + 0.8), conduct);
      raise = lerp(raise, 1.55 + 0.1 * Math.sin(t * 6), bell(t, 17.9, 20.4));
      raise = lerp(raise, 2.9, sat((t - 20.3) / 0.35));
      elbow = lerp(elbow, 0.05, sat((t - 20.3) / 0.35));
      return { raise, elbow, wristZ: 0.25 * Math.sin(t * 4.0) * conduct };
    };
    mascot.setPose({
      squash: breathe(t) * (1 + 0.2 * dive + 0.16 * up),
      pitch: 0.55 * dive - 0.85 * up + 0.06 * Math.sin(t * 1.1) * float,
      roll: 0.07 * Math.sin(t * 0.9) * float,
      armL: arm(-1), armR: arm(1),
      headYaw: 0.45 * Math.sin((t - 15.3) * 1.25) * float * (1 - bell(t, 17.9, 20.4)),
      headPitch: -0.35 * up + 0.12 * Math.sin(t * 1.7) * float,
      headRoll: 0.1 * Math.sin(t * 1.3) * float,
      eyeOpen: blink(t, [15.6, 17.1, 19.2, 20.9]),
      eyeHappy: bell(t, 18.1, 20.3) > 0.5 ? 1 : 0,
      eq: bands(t),
    });
    mascot.setGlow(1 + 0.4 * pulse(t, 4));
    rimL.position.set(-4.5, my + 2.6, -2.5);
    rimR.position.set(4.5, my + 2.6, -2.5);

    // ---- the school: a vortex around the mascot that tightens, bursts and follows it up ----
    const hand = new THREE.Vector3(-0.9 * conduct * (1 + 0.3 * Math.sin(t * 4)), 2.2 + 0.8 * conduct * Math.sin(t * 4), 0);
    center.set(hand.x * 0.6, my + 1.8 + hand.y * 0.25, hand.z);
    const swirl = (t - 14) + 0.5 * (1 - Math.exp(-(t - 14) * 1.2)) + 0.1 * Math.sin((TAU * t) / (BEAT * 2));
    const tight = 1 - 0.5 * bell(t, 17.6, 19.4) + 0.5 * bell(t, 19.3, 20.5);
    const column = sat((t - 20.4) / 0.8);
    for (let i = 0; i < NF; i++) {
      const f = fData[i];
      const arrive = ease.outCubic(sat((t - 15.0 - f.delay) / 1.7));
      const rad = lerp(30, f.r0 * tight * lerp(1, 0.55, column), arrive) + 0.22 * Math.sin(t * 2.1 + f.ph);
      const ang = f.th0 + swirl * f.w * 1.9;
      const hy = f.h0 * lerp(1.7, 1, arrive) * lerp(1, 2.4, column);
      pos.set(center.x + Math.cos(ang) * rad, center.y + hy + 0.3 * Math.sin(ang * 2 + f.ph), center.z + Math.sin(ang) * rad);
      dir.set(-Math.sin(ang), 0.14 * Math.cos(ang * 2 + f.ph) + 0.5 * column, Math.cos(ang)).normalize();
      xa.crossVectors(UP, dir).normalize();
      ya.crossVectors(dir, xa);
      m4.makeBasis(xa, ya, dir);
      // keep the line of sight to the mascot clear: fish inside the camera corridor shrink away
      const ax = camPos.x - center.x, ay = camPos.y - center.y, az2 = camPos.z - center.z;
      const al = ax * ax + ay * ay + az2 * az2;
      const u = clamp(((pos.x - center.x) * ax + (pos.y - center.y) * ay + (pos.z - center.z) * az2) / al, 0, 1);
      const d2 = (pos.x - center.x - ax * u) ** 2 + (pos.y - center.y - ay * u) ** 2 + (pos.z - center.z - az2 * u) ** 2;
      sc.setScalar(f.s * lerp(1.4, 1, arrive) * smoothstep(1.3, 2.6, d2));
      m4.scale(sc);
      m4.setPosition(pos);
      fish.setMatrixAt(i, m4);
    }
    fish.instanceMatrix.needsUpdate = true;

    // ---- camera ----
    const az = 0.12 + 0.8 * ease.inOutSine(sat((t - 15.0) / 5.6));
    const dist = lerp(13.5, 10.8, sat((t - 15) / 3)) + 3 * up;
    camTgt.set(0, my + 1.75, 0);
    camPos.set(Math.sin(az) * dist, lerp(-1.6, 0.5, sat((t - 15) / 2)) + 9.5 * up + 0.25 * Math.sin(t * 0.7), Math.cos(az) * dist);
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
  }

  function fx(t) {
    return { flash: Math.max(0.95 * (1 - smoothstep(14.0, 14.7, t)), 0.95 * smoothstep(21.55, 22.0, t)), flashColor: '#e8fbff', bloom: 0.7 };
  }

  return { scene, camera, update, fx };
}
