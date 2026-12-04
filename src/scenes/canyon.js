// The canyon of columns: the mascot surfs a ribbon of light down a dawn canyon of basalt columns
// that light up in its wake, then is flung off the ramp at the end. 30-38 s.
import * as THREE from 'three';
import { makeEnv, makeSky, makeDust, NOISE_GLSL } from '../lib/stage.js';
import { Mascot } from '../mascot.js';
import { COL, radialTexture } from '../lib/materials.js';
import { Pills } from '../lib/pills.js';
import { clamp, lerp, sat, smoothstep, ease, bell, TAU, rng, hash1 } from '../lib/util.js';
import { pulse, bands } from '../lib/music.js';
import { blink, breathe } from '../lib/anim.js';

const FOG = new THREE.Color('#3b1d3f'), FOG_D = 0.0058;
const PINK = new THREE.Color(COL.pink), ORANGE = new THREE.Color(COL.orange), VIOLET = new THREE.Color('#b58cff');
const pathX = (z) => 3.2 * Math.sin(z * 0.06) + 1.4 * Math.sin(z * 0.15 + 1.3);
const pathY = (z) => 1.0 + 0.5 * Math.sin(z * 0.05);
const halfW = (z) => 4.3 + 1.1 * Math.sin(z * 0.045 + 0.7);
const T_RAMP = 36.3;
const rideZ = (t) => -8 + 16 * (t - 30) + 1.2 * (t - 30) * (t - 30);

function vnoise2(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), w = zf * zf * (3 - 2 * zf);
  return lerp(lerp(hash1(xi + zi * 57.1), hash1(xi + 1 + zi * 57.1), u), lerp(hash1(xi + (zi + 1) * 57.1), hash1(xi + 1 + (zi + 1) * 57.1), u), w);
}
function fbm2(x, z) { let a = 0.5, s = 0; for (let i = 0; i < 4; i++) { s += a * vnoise2(x, z); x = x * 2.03 + 11.7; z = z * 2.03 + 5.3; a *= 0.5; } return s; }

export function buildCanyon(ctx) {
  const { renderer } = ctx.stage;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG, FOG_D);
  scene.environment = makeEnv(renderer, {
    top: '#2a2a5a', bottom: '#120a18',
    panels: [
      { w: 12, h: 6, pos: [0, 3, -12], color: '#ffb27a', k: 3 },
      { w: 6, h: 4, pos: [0, 8, 6], color: '#ffd9c0', k: 1.4 },
      { w: 2, h: 8, pos: [-8, 2, -2], color: COL.pink, k: 6 },
      { w: 2, h: 8, pos: [8, 2, -2], color: COL.orange, k: 6 },
    ],
  });
  const sky = makeSky({ top: '#0c1238', horizon: '#ff7a5c', bottom: '#2a1034', stars: 0.5, glowColor: '#ffb070', glow: 0.5, glowY: 0.03 });
  scene.add(sky);
  const sun = new THREE.Mesh(new THREE.CircleGeometry(26, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd2a0').multiplyScalar(3.2), fog: false }));
  sun.position.set(pathX(-330) * 0.3, 16, -340);
  scene.add(sun);
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture(256, [[0, 'rgba(255,200,150,0.7)'], [0.35, 'rgba(255,120,90,0.22)'], [1, 'rgba(255,80,120,0)']]), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  sunGlow.position.copy(sun.position);
  sunGlow.scale.setScalar(240);
  scene.add(sunGlow);
  const sunLight = new THREE.DirectionalLight('#ffb890', 2.6);
  sunLight.position.set(0, 4, -12);
  const rimL = new THREE.PointLight(COL.pink, 26, 0, 2);
  const rimR = new THREE.PointLight(COL.orange, 26, 0, 2);
  scene.add(sunLight, new THREE.HemisphereLight('#8a7ad0', '#2a1030', 1.0), rimL, rimR);

  // canyon floor: dark, with a river of light under the ribbon
  const floorMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D }, uZ: { value: 0 } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform float uTime, uDensity, uZ; uniform vec3 uFog; varying vec3 vW;
      ` + NOISE_GLSL + `
      void main(){
        float px = 3.2 * sin(vW.z * 0.06) + 1.4 * sin(vW.z * 0.15 + 1.3);
        float dx = vW.x - px;
        float n = fbm(vec3(vW.xz * 0.5, 2.0));
        vec3 col = vec3(0.03, 0.022, 0.05) * (0.6 + 0.8 * n);
        float near = exp(-(vW.z - uZ) * (vW.z - uZ) / 900.0);
        col += mix(vec3(1.0, 0.25, 0.55), vec3(1.0, 0.55, 0.25), smoothstep(-2.0, 2.0, dx)) * exp(-dx * dx / 5.0) * (0.1 + 0.45 * near) * (0.7 + 0.3 * sin(vW.z * 0.8 - uTime * 9.0));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 700).rotateX(-Math.PI / 2), floorMat);
  floor.position.set(0, 0, -130);
  scene.add(floor);

  // basalt columns
  const hex = new THREE.CylinderGeometry(1, 1, 1, 6, 1, false).translate(0, 0.5, 0);
  const cells = [], cr = rng(71);
  for (let j = 0; j < 190; j++) {
    const z = 16 - j * 1.52;
    const px = pathX(z), hw = halfW(z);
    for (let i = -24; i <= 24; i++) {
      const x = (i + (j % 2) * 0.5) * 1.75;
      const d = Math.abs(x - px) - hw;
      if (d < -0.2) continue;
      const h = 2.0 + 15 * smoothstep(0, 9, d) + 6 * fbm2(x * 0.13 + 7, z * 0.13) + cr() * 1.4 + (d > 22 ? 6 : 0);
      const side = x - px;
      const c = side < 0 ? PINK.clone().lerp(VIOLET, cr() * 0.5) : ORANGE.clone().lerp(PINK, cr() * 0.35);
      cells.push({ x, z, h, c, side });
    }
  }
  const cols = new THREE.InstancedMesh(hex, new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: FOG }, uDensity: { value: FOG_D } },
    vertexShader: `
      attribute float aGlow; attribute vec3 aTint; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vGlow; varying vec3 vTint;
      void main(){
        vL = position; vGlow = aGlow; vTint = aTint;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime, uDensity; uniform vec3 uFog; varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vGlow; varying vec3 vTint;
      void main(){
        vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
        float topMask = smoothstep(0.5, 0.9, N.y);
        float e = 0.0;
        for (int k = 0; k < 3; k++) { float a = float(k) * 1.0472; e = max(e, abs(dot(vL.xz, vec2(cos(a), sin(a))))); }
        float edge = smoothstep(0.72, 0.85, e);
        float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 3.0);
        vec3 col = vec3(0.032, 0.036, 0.07) * (0.55 + 0.7 * vL.y) + vec3(1.0, 0.5, 0.42) * fres * 0.16;
        col += vTint * vGlow * topMask * (0.22 + 1.5 * edge);
        col += vTint * vGlow * (1.0 - topMask) * (0.1 * vL.y * vL.y + 0.95 * smoothstep(0.86, 1.0, vL.y));
        col = mix(uFog, col, exp(-length(cameraPosition - vW) * uDensity));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), cells.length);
  {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), tint = new Float32Array(cells.length * 3);
    cells.forEach((c, i) => {
      v.set(c.x, 0, c.z); s.set(1, c.h, 1);
      m.compose(v, q.identity(), s);
      cols.setMatrixAt(i, m);
      tint[i * 3] = c.c.r; tint[i * 3 + 1] = c.c.g; tint[i * 3 + 2] = c.c.b;
    });
    cols.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
  }
  const cGlow = new THREE.InstancedBufferAttribute(new Float32Array(cells.length), 1).setUsage(THREE.DynamicDrawUsage);
  cols.geometry.setAttribute('aGlow', cGlow);
  cols.frustumCulled = false;
  scene.add(cols);

  // the ribbon of light (rebuilt every frame along the path behind the mascot)
  const RN = 70, rPos = new Float32Array((RN + 1) * 2 * 3), rCol = new Float32Array((RN + 1) * 2 * 3), rIdx = [];
  for (let i = 0; i < RN; i++) { const a = i * 2; rIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3).setUsage(THREE.DynamicDrawUsage));
  rGeo.setAttribute('color', new THREE.BufferAttribute(rCol, 3).setUsage(THREE.DynamicDrawUsage));
  rGeo.setIndex(rIdx);
  const ribbon = new THREE.Mesh(rGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  ribbon.frustumCulled = false;
  scene.add(ribbon);
  const rc = new THREE.Color();

  // wind streaks
  const streak = new Pills(90), sr = rng(8), streaks = [];
  for (let i = 0; i < 90; i++) streaks.push({ dx: (sr() < 0.5 ? -1 : 1) * (2 + sr() * 6.5), y: 0.6 + sr() * 8, z: sr() * 70, len: 2 + sr() * 5, a: 0.12 + sr() * 0.3 });
  scene.add(streak.mesh);

  const dust = makeDust({ count: 500, seed: 12, spread: [26, 12, 60], color: '#ffd0c0', size: 0.05, opacity: 0.5, twinkle: 0.3 });
  scene.add(dust);

  const mascot = new Mascot();
  scene.add(mascot.root);
  const camera = new THREE.PerspectiveCamera(40, 1920 / 1080, 0.1, 900);
  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();

  function update(t) {
    const z = rideZ(t), x = pathX(z);
    const dt = Math.max(0, t - T_RAMP);
    const fly = 15 * dt * dt;
    const y = pathY(z) + 0.12 + fly + 0.05 * Math.sin(t * 9);
    mascot.root.position.set(x, y, z);
    const curv = pathX(z + 1.5) - 2 * x + pathX(z - 1.5);
    const lean = clamp(-curv * 5.5, -0.42, 0.42);
    mascot.root.rotation.set(0, 0, lean);
    const air = sat(dt / 0.5);
    mascot.setPose({
      squash: breathe(t) * (0.93 + 0.05 * Math.sin(t * 5)) * (1 + 0.2 * air),
      roll: lean * 0.5,
      pitch: 0.1 - 0.5 * air,
      armL: { raise: 1.35 + 0.2 * Math.sin(t * 4.2) + 1.3 * air, elbow: 0.3 + 0.15 * Math.sin(t * 4.2 + 1) },
      armR: { raise: 1.35 + 0.2 * Math.sin(t * 4.2 + 2) + 1.3 * air, elbow: 0.3 + 0.15 * Math.sin(t * 4.2 + 3) },
      headYaw: 0.25 * Math.sin(t * 1.3) * (1 - air),
      headRoll: -lean * 0.6,
      headPitch: -0.2 - 0.5 * air,
      eyeOpen: blink(t, [31.4, 33.2, 35.1]),
      eyeHappy: t > 34 && t < 36.2 ? 1 : air > 0.3 ? 1 : 0,
      eq: bands(t),
    });
    mascot.setGlow(1 + 0.5 * pulse(t, 4));
    rimL.position.set(x - 4.5, y + 2.6, z - 2.5);
    rimR.position.set(x + 4.5, y + 2.6, z - 2.5);

    // columns wake up as the mascot passes, and keep a faint afterglow
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i], dz = c.z - z;
      const band = Math.exp(-(dz * dz) / 700);
      const after = dz < 0 ? 0.2 : 0;
      cGlow.setX(i, Math.max(after, band) * (0.5 + 0.5 * pulse(t - c.z * 0.004, 4)) + 0.5 * band * Math.exp(-Math.abs(dz) / 3));
    }
    cGlow.needsUpdate = true;
    cols.material.uniforms.uTime.value = t;
    floorMat.uniforms.uTime.value = t;
    floorMat.uniforms.uZ.value = z;

    // ribbon
    for (let i = 0; i <= RN; i++) {
      const u = i / RN, zz = z + 1.6 - u * 19, px = pathX(zz), py = pathY(zz) + 0.06 + (zz > z ? 0 : fly * Math.max(0, 1 - (z - zz) / 2.5));
      const slope = (pathX(zz + 0.3) - pathX(zz - 0.3)) / 0.6;
      const w = (0.62 * Math.pow(1 - u, 0.55) + 0.05) * (i === 0 ? 0.4 : 1), nx = 1 / Math.hypot(1, slope), nz = -slope * nx;
      const a = i * 6;
      rPos[a] = px - nx * w; rPos[a + 1] = py; rPos[a + 2] = zz - nz * w;
      rPos[a + 3] = px + nx * w; rPos[a + 4] = py; rPos[a + 5] = zz + nz * w;
      rc.copy(ORANGE).lerp(PINK, u).multiplyScalar(1.9 * Math.pow(1 - u, 1.3) + 0.12);
      rCol[a] = rCol[a + 3] = rc.r; rCol[a + 1] = rCol[a + 4] = rc.g; rCol[a + 2] = rCol[a + 5] = rc.b;
    }
    rGeo.attributes.position.needsUpdate = true;
    rGeo.attributes.color.needsUpdate = true;

    // streaks + dust travel with the mascot
    streak.begin();
    for (const s of streaks) {
      const zz = z - 30 + ((s.z - z) % 70 + 70) % 70;
      streak.add(pathX(zz) + s.dx, s.y, zz, s.len, 0.035, PINK, s.a * (1 - air), Math.PI / 2);
    }
    streak.end();
    streak.mat.uniforms.uGain.value = 1.6;
    dust.position.set(x, 0, z);
    dust.material.uniforms.uTime.value = t;
    dust.material.uniforms.uScale.value = 1080 / (2 * Math.tan((40 * Math.PI) / 360));

    // camera: leads the mascot, then stops and tilts up as it is flung into the sky
    const push = ease.inOutCubic(sat((t - 30.0) / 1.7));
    const lead = lerp(17, 8.6, push) - 1.2 * sat((t - 32) / 4) - 3.2 * sat(dt / 1.4);
    const zc = z + lead;
    const side = 2.6 * Math.sin((t - 30) * 0.6) + 0.8;
    camPos.set(pathX(zc) + side, pathY(zc) + lerp(4.2, 1.5, push) + 0.25 * Math.sin(t * 1.1), zc);
    camTgt.set(x, y + 1.6, z);
    camera.position.copy(camPos);
    camera.up.set(Math.sin(lean * 0.25), 1, 0);
    camera.lookAt(camTgt);
    camera.up.set(0, 1, 0);
    // the sky deepens towards space as the mascot climbs
    const sp = smoothstep(36.4, 38.0, t);
    sky.material.uniforms.uTop.value.set('#0c1238').lerp(new THREE.Color('#02030c'), sp);
    sky.material.uniforms.uHorizon.value.set('#ff7a5c').lerp(new THREE.Color('#3a1440'), sp);
    sky.material.uniforms.uGlow.value = 0.5 * (1 - sp);
    sky.material.uniforms.uStars.value = 0.5 + 1.6 * sp;
  }

  function fx(t) {
    return { flash: Math.max(0.9 * (1 - smoothstep(30.0, 30.6, t)), 0.95 * smoothstep(37.6, 38.0, t)), flashColor: t < 37 ? '#ffd9ec' : '#ffffff', bloom: 0.66 };
  }

  return { scene, camera, update, fx };
}
