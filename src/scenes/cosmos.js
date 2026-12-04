// The cosmic DJ: the mascot lands on a planet-sized vinyl record, scratches it, and the
// grooves throw rings of light across the disk before the camera lifts away. 38-48 s.
import * as THREE from 'three';
import { makeEnv, makeSky } from '../lib/stage.js';
import { Mascot } from '../mascot.js';
import { COL } from '../lib/materials.js';
import { clamp, lerp, sat, smoothstep, ease, TAU, rng } from '../lib/util.js';
import { BEAT, pulse, bands, snare } from '../lib/music.js';
import { blink, breathe } from '../lib/anim.js';

const PINK = new THREE.Color(COL.pink), ORANGE = new THREE.Color(COL.orange), VIOLET = new THREE.Color('#b58cff'), CYAN = new THREE.Color('#62d6ff');
const R_DISK = 60, R_M = 38, PHI_M = 0.62;
const MX = Math.cos(PHI_M) * R_M, MZ = Math.sin(PHI_M) * R_M;
const T_LAND = 39.5, T_DROP = 44.0, T_LIFT = 46.0;

function makePlanet(radius, c1, c2, glow) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), new THREE.ShaderMaterial({
    uniforms: { uA: { value: new THREE.Color(c1) }, uB: { value: new THREE.Color(c2) }, uGlow: { value: glow }, uTime: { value: 0 }, uBeat: { value: 0 }, uR: { value: radius } },
    vertexShader: 'varying vec3 vL; varying vec3 vN; varying vec3 vV; void main(){ vL = position; vN = normalize(mat3(modelMatrix) * normal); vec4 wp = modelMatrix * vec4(position, 1.0); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform vec3 uA, uB; uniform float uGlow, uTime, uBeat, uR; varying vec3 vL; varying vec3 vN; varying vec3 vV;
      void main(){
        vec3 N = normalize(vN);
        float bands = 0.5 + 0.5 * sin(vL.y / uR * 11.0 + sin(vL.x / uR * 3.0 + uTime * 0.2) * 0.8);
        vec3 col = mix(uA, uB, bands);
        float lit = 0.12 + 0.88 * smoothstep(-0.2, 0.9, dot(N, normalize(vec3(0.35, 0.6, 0.7))));
        float fres = pow(clamp(1.0 - dot(N, normalize(vV)), 0.0, 1.0), 2.2);
        gl_FragColor = vec4(col * lit * 0.8 + uGlow * fres * (0.6 + 0.6 * uBeat), 1.0);
      }`,
  }));
  return m;
}

export function buildCosmos(ctx) {
  const { renderer } = ctx.stage;
  const scene = new THREE.Scene();
  scene.environment = makeEnv(renderer, {
    top: '#0a0a22', bottom: '#020208',
    panels: [
      { w: 8, h: 8, pos: [-6, 8, 6], color: '#ffffff', k: 2.2 },
      { w: 3, h: 9, pos: [-9, 2, -3], color: COL.pink, k: 9 },
      { w: 3, h: 9, pos: [9, 2, -3], color: COL.orange, k: 9 },
      { w: 10, h: 3, pos: [0, -6, 4], color: '#b58cff', k: 1.2 },
    ],
  });
  const sky = makeSky({ top: '#03040f', horizon: '#0a0820', bottom: '#020208', stars: 1.7, nebula: 0.55, nebulaA: '#ff3f8e', nebulaB: '#5b3cff', glowColor: '#ff5a8a', glow: 0.12, glowY: -0.05 });
  scene.add(sky);
  const key = new THREE.DirectionalLight('#ffffff', 1.6);
  key.position.set(-6, 8, 6);
  const rimL = new THREE.PointLight(COL.pink, 26, 0, 2);
  const rimR = new THREE.PointLight(COL.orange, 26, 0, 2);
  scene.add(key, rimL, rimR);

  // the record
  const diskU = {
    uTime: { value: 0 }, uSpin: { value: 0 }, uBeat: { value: 0 }, uMascot: { value: new THREE.Vector2(MX, MZ) }, uShockR: { value: -10 }, uShockAmp: { value: 0 },
    uNear: { value: 1 }, uPink: { value: PINK }, uOrange: { value: ORANGE }, uViolet: { value: VIOLET }, uFlare: { value: 0 },
  };
  const disk = new THREE.Mesh(new THREE.CircleGeometry(R_DISK, 160).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: diskU,
    vertexShader: 'varying vec3 vL; varying vec3 vW; void main(){ vL = position; vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }',
    fragmentShader: `
      uniform float uTime, uSpin, uBeat, uShockR, uShockAmp, uNear, uFlare; uniform vec2 uMascot; uniform vec3 uPink, uOrange, uViolet;
      varying vec3 vL; varying vec3 vW;
      void main(){
        float c = cos(uSpin), s = sin(uSpin);
        vec2 p = vec2(vL.x * c - vL.z * s, vL.x * s + vL.z * c);
        float r = length(p);
        float groove = smoothstep(0.35, 1.0, sin(r * 13.0));
        float fine = 0.5 + 0.5 * sin(r * 61.0);
        vec3 col = vec3(0.012, 0.012, 0.024) + vec3(0.05, 0.045, 0.085) * groove * (0.5 + 0.5 * fine);
        // the classic vinyl sheen: two wedges fixed in space while the record turns under them
        float aw = atan(vW.z, vW.x);
        float sheen = pow(abs(cos(aw - 0.9)), 28.0) + 0.6 * pow(abs(cos(aw + 0.5)), 40.0);
        col += vec3(0.75, 0.6, 1.0) * sheen * (0.05 + 0.4 * groove);
        float label = 1.0 - smoothstep(5.5, 5.7, r);
        // rings of light that travel outward on the beat
        float ring = smoothstep(0.9, 1.0, sin(r * 0.9 - uTime * 3.14159));
        vec3 tint = mix(uPink, uOrange, 0.5 + 0.5 * sin(r * 0.22 + 1.0));
        col += tint * ring * (0.2 + 0.9 * uBeat) * (1.0 - label) * smoothstep(6.0, 9.0, r) * (1.0 - smoothstep(52.0, 60.0, r));
        // the groove under the needle
        float dM = length(vW.xz - uMascot);
        col += mix(uPink, uOrange, 0.5 + 0.5 * sin(r * 0.5)) * exp(-dM * dM / 26.0) * (0.5 + 1.2 * uBeat) * uNear * (0.4 + 0.6 * groove);
        // shockwave
        col += mix(vec3(1.0, 0.6, 0.85), vec3(1.0, 0.85, 0.6), smoothstep(0.0, 60.0, uShockR)) * exp(-(dM - uShockR) * (dM - uShockR) * 0.12) * uShockAmp;
        // label + spindle
        float la = atan(p.y, p.x);
        vec3 lab = mix(uPink, uOrange, 0.5 + 0.5 * sin(la * 2.0 + 0.6)) * (0.35 + 0.25 * uBeat + 0.5 * uFlare);
        lab *= 0.75 + 0.25 * sin(r * 6.0);
        col = mix(col, lab, label);
        col += uOrange * exp(-(r - 6.0) * (r - 6.0) * 7.0) * 2.6;
        col = mix(col, vec3(0.0), 1.0 - smoothstep(0.45, 0.55, r));
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  scene.add(disk);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R_DISK, 0.22, 8, 200).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color('#b58cff').multiplyScalar(1.2) }));
  scene.add(rim);

  // tonearm made of light
  const pivot = new THREE.Vector3(-34, 7, 62);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1, 10).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color('#e8e0ff').multiplyScalar(1.6) }));
  const pivotBall = new THREE.Mesh(new THREE.SphereGeometry(1.5, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color('#b58cff').multiplyScalar(1.6) }));
  pivotBall.position.copy(pivot);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.45, 1.4), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9c0').multiplyScalar(1.6) }));
  scene.add(arm, pivotBall, head);
  const needle = new THREE.Vector3();

  // planets
  const giant = makePlanet(9, '#ff7fb4', '#ffb070', PINK);
  giant.position.set(-85, 24, -105);
  const ring = new THREE.Mesh(new THREE.RingGeometry(12, 19, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb0d0').multiplyScalar(0.9), transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = Math.PI / 2 - 0.35;
  giant.add(ring);
  const moon = makePlanet(2.4, '#cfd6ff', '#8f9cff', CYAN);
  const far = makePlanet(14, '#6a5cff', '#b58cff', VIOLET);
  far.position.set(120, 40, -190);
  scene.add(giant, moon, far);

  // stardust drifting over the record
  const dr = rng(4), n = 500, dp = new Float32Array(n * 3), ds = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = dr() * TAU, d = Math.sqrt(dr()) * 80;
    dp[i * 3] = Math.cos(a) * d; dp[i * 3 + 1] = 0.5 + dr() * dr() * 30; dp[i * 3 + 2] = Math.sin(a) * d;
    ds[i * 3] = dr(); ds[i * 3 + 1] = dr(); ds[i * 3 + 2] = dr();
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  dGeo.setAttribute('aSeed', new THREE.BufferAttribute(ds, 3));
  const dust = new THREE.Points(dGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uScale: { value: 1000 }, uBeat: { value: 0 } },
    vertexShader: `
      attribute vec3 aSeed; uniform float uTime, uScale, uBeat; varying float vA; varying float vH;
      void main(){
        vec3 p = position;
        float a = uTime * (0.05 + aSeed.x * 0.08);
        p.xz = vec2(p.x * cos(a) - p.z * sin(a), p.x * sin(a) + p.z * cos(a));
        p.y += sin(uTime * 0.4 + aSeed.y * 20.0) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(1.5, (0.06 + aSeed.z * 0.12) * uScale / -mv.z);
        vA = (0.3 + 0.7 * aSeed.x) * (0.6 + 0.4 * sin(uTime * 2.0 + aSeed.z * 30.0)) * (1.0 + uBeat);
        vH = aSeed.y;
      }`,
    fragmentShader: `
      varying float vA; varying float vH;
      void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.0);
        vec3 c = mix(vec3(1.0, 0.5, 0.8), vec3(0.6, 0.8, 1.0), step(0.55, vH));
        gl_FragColor = vec4(c * a * vA * 1.3, 1.0); }`,
  }));
  dust.frustumCulled = false;
  scene.add(dust);

  const mascot = new Mascot();
  scene.add(mascot.root);
  const camera = new THREE.PerspectiveCamera(30, 1920 / 1080, 0.1, 1200);
  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3(), v = new THREE.Vector3();

  function update(t) {
    const beat = pulse(t, 4), sn = snare(t);
    const live = sat((t - T_LAND) / 0.3);
    // record motion: slow spin, hand-scratched back and forth on the beat, then spin-up for the drop
    const scr = t > 40 && t < T_DROP ? Math.sin(((t - 40) * Math.PI * 2) / (BEAT * 2)) : 0;
    const spinUp = ease.inCubic(sat((t - T_DROP) / 1.6));
    const spin = 0.5 * (t - 38) + (t > 40 && t < T_DROP ? 0.42 * (1 - Math.cos(((t - 40) * Math.PI * 2) / (BEAT * 2))) : 0) + 2.2 * spinUp * (t - T_DROP);
    diskU.uTime.value = t; diskU.uSpin.value = spin; diskU.uBeat.value = Math.max(beat, sn * 0.8) * live;
    const drop = t - T_DROP;
    diskU.uShockR.value = drop > 0 ? drop * 30 : -10;
    diskU.uShockAmp.value = drop > 0 ? 2.4 * Math.exp(-drop * 0.7) : 0;
    diskU.uFlare.value = drop > 0 ? Math.exp(-drop * 0.9) : 0;
    diskU.uNear.value = 0.6 + 0.8 * Math.abs(scr);
    sky.material.uniforms.uTime.value = t;
    sky.material.uniforms.uNebula.value = 0.55 + 0.5 * (drop > 0 ? Math.exp(-drop * 0.8) : 0);
    dust.material.uniforms.uTime.value = t; dust.material.uniforms.uBeat.value = beat;
    dust.material.uniforms.uScale.value = 1080 / (2 * Math.tan((30 * Math.PI) / 360));
    for (const p of [giant, moon, far]) { p.material.uniforms.uTime.value = t; p.material.uniforms.uBeat.value = beat; }
    giant.rotation.y = t * 0.05;
    const ma = t * 0.5 + 1.0;
    moon.position.set(Math.cos(ma) * 54, 16 + 1.5 * Math.sin(t * 1.1), Math.sin(ma) * 54 - 10);
    moon.scale.setScalar(1 + 0.12 * beat);

    // tonearm follows the groove near the mascot
    const na = PHI_M + 0.12 + 0.05 * scr, nr = 33;
    needle.set(Math.cos(na) * nr, 0.5, Math.sin(na) * nr);
    v.copy(needle).sub(pivot);
    arm.position.copy(pivot).addScaledVector(v, 0.5);
    arm.scale.set(1, 1, v.length());
    arm.lookAt(needle);
    head.position.set(needle.x, 0.75, needle.z);
    head.lookAt(pivot);

    // the mascot
    const fall = ease.outCubic(sat((t - 38.0) / (T_LAND - 38.0)));
    const land = t - T_LAND;
    const bounce = land >= 0 && land < 0.7 ? 0.5 * Math.exp(-land * 6) * Math.abs(Math.sin(land * 13)) : 0;
    const bob = 0.1 * beat * live * (1 - spinUp);
    mascot.root.position.set(MX, lerp(30, 0.25, fall) + bounce + bob + 0.5 * spinUp, MZ);
    mascot.root.rotation.y = lerp(-5.5, 1.25, ease.outCubic(sat((t - 38.0) / 1.7))) + 0.25 * scr;
    const dj = sat((t - 40.0) / 0.4) * (1 - sat((t - T_DROP) / 0.2));
    const hands = sat((t - T_DROP) / 0.25);
    const nod = 0.16 * beat * live;
    mascot.setPose({
      squash: breathe(t) * (land >= 0 && land < 0.6 ? 1 - 0.28 * Math.exp(-land * 8) * Math.cos(land * 18) : 1) * (1 + 0.12 * hands * beat),
      pitch: 0.12 * dj * (1 - hands),
      headPitch: nod - 0.4 * hands,
      headRoll: 0.1 * Math.sin(((t - 40) * Math.PI) / BEAT) * dj,
      armL: { raise: lerp(0.3, 1.05, dj) + 0.25 * scr * dj + 1.6 * hands, elbow: lerp(0.2, 0.55 - 0.3 * scr, dj) * (1 - hands) + 0.1 * hands, swing: 0.5 * dj * (1 - hands), wristZ: 0.5 * scr * dj },
      armR: { raise: lerp(0.3, 2.45, dj) + 1.4 * hands, elbow: lerp(0.2, 1.95, dj) * (1 - hands) + 0.1 * hands, swing: 0.15 * dj * (1 - hands) },
      eyeOpen: blink(t, [40.6, 42.3, 45.2]),
      eyeHappy: t > T_DROP ? 1 : 0,
      eq: bands(t),
    });
    mascot.setGlow(1 + 0.6 * beat * live + 1.2 * (drop > 0 ? Math.exp(-drop * 1.2) : 0));
    rimL.position.set(MX - 4.5, mascot.root.position.y + 2.6, MZ - 2.5);
    rimR.position.set(MX + 4.5, mascot.root.position.y + 2.6, MZ - 2.5);

    // camera: wide arrival, low orbit while scratching, pull back for the drop, then lift to the label ring
    const arrive = ease.inOutCubic(sat((t - 38.0) / 2.0));
    const orbit = ease.inOutSine(sat((t - 39.4) / 6.6));
    const back = ease.inOutCubic(sat((t - T_DROP) / 1.8));
    const lift = ease.inOutCubic(sat((t - T_LIFT) / 2.0));
    const az = lerp(0.95, 2.25, orbit);
    const dist = lerp(lerp(74, 9.5, arrive), 7.8, orbit) + 9 * back;
    const hgt = lerp(lerp(52, 2.6, arrive), 2.0, orbit) + 7 * back;
    const low = new THREE.Vector3(MX + Math.sin(az) * dist, hgt, MZ + Math.cos(az) * dist);
    const top = new THREE.Vector3(0, 6.0 / Math.tan(0.116), 0.01);
    camPos.copy(low).lerp(top, lift);
    camTgt.set(lerp(MX * (1 - 0.25 * (1 - arrive)), 0, lift), lerp(mascot.root.position.y * 0.5 + 1.6, 0, lift), lerp(MZ * (1 - 0.25 * (1 - arrive)), 0, lift));
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
  }

  function fx(t) {
    return { flash: Math.max(0.95 * (1 - smoothstep(38.0, 38.7, t)), 0.5 * Math.exp(-Math.max(0, t - T_DROP) * 3) * (t >= T_DROP ? 1 : 0)), flashColor: '#ffffff', bloom: 0.7 };
  }

  return { scene, camera, update, fx };
}
