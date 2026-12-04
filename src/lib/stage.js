// Renderer, post-processing chain and the reusable set pieces (environment maps, skies, mirror floor, dust).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { hdr } from './materials.js';
import { rng } from './util.js';

const NOISE_GLSL = `
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

export function createStage(canvas, width, height, { fps = 60 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.62, 0.72, 0.92);
  const grade = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, uSeed: { value: 0 }, uVignette: { value: 0.55 }, uAberration: { value: 0.012 },
      uGrain: { value: 0.05 }, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color('#ffffff') }, uFade: { value: 1 },
      uSaturation: { value: 1.06 }, uContrast: { value: 1.04 }, uLift: { value: new THREE.Color('#000000') },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform float uSeed, uVignette, uAberration, uGrain, uFlash, uFade, uSaturation, uContrast;
      uniform vec3 uFlashColor, uLift; varying vec2 vUv;
      float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      void main(){
        vec2 c = vUv - 0.5; float r2 = dot(c, c);
        vec2 off = c * r2 * uAberration;
        vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, uSaturation);
        col = pow(max(col, 0.0), vec3(uContrast));
        float v = smoothstep(0.62, 0.08, r2 * 1.35);
        col *= mix(1.0, v, uVignette);
        col += uLift;
        col *= 1.0 + (h21(vUv * vec2(1920.0, 1080.0) + uSeed * 17.13) - 0.5) * uGrain;
        col = mix(col, uFlashColor, uFlash) * uFade;
        gl_FragColor = vec4(max(col, 0.0), 1.0);
      }`,
  });
  // Safety net: one non-finite pixel would otherwise be smeared across the frame by the bloom blur.
  const sanitize = new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0, 0.0, 0.0, 1.0); gl_FragColor = c; }',
  });
  const output = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(sanitize);
  composer.addPass(bloom);
  composer.addPass(grade);
  composer.addPass(output);

  // Motion blur: sub-frames are averaged in linear HDR (bloom and grade included) and tone-mapped once.
  const accTarget = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false });
  const accMat = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, uWeight: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; uniform float uWeight; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb * uWeight, 1.0); }',
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    transparent: true, depthTest: false, depthWrite: false,
  });
  const accQuad = new FullScreenQuad(accMat);

  function setup(scene, camera, t, fx, seedT) {
    renderPass.scene = scene;
    renderPass.camera = camera;
    const u = grade.uniforms;
    // Reset every per-frame grade control first: a frame must never depend on what was rendered before it.
    u.uFade.value = 1; u.uFlash.value = 0; u.uVignette.value = 0.55; u.uAberration.value = 0.012; bloom.strength = 0.62;
    u.uSeed.value = Math.floor(seedT * fps + 0.5);
    if (fx.flash !== undefined) u.uFlash.value = fx.flash;
    if (fx.flashColor !== undefined) u.uFlashColor.value.set(fx.flashColor);
    if (fx.fade !== undefined) u.uFade.value = fx.fade;
    if (fx.vignette !== undefined) u.uVignette.value = fx.vignette;
    if (fx.aberration !== undefined) u.uAberration.value = fx.aberration;
    if (fx.bloom !== undefined) bloom.strength = fx.bloom;
  }

  return {
    renderer, composer, bloom, grade, width, height,
    // One sharp sample straight to the canvas.
    render(scene, camera, t, fx = {}) {
      setup(scene, camera, t, fx, t);
      output.enabled = true;
      composer.renderToScreen = true;
      composer.render();
    },
    beginFrame() {
      output.enabled = false;
      composer.renderToScreen = false;
      renderer.setRenderTarget(accTarget);
      renderer.clear(true, false, false);
      renderer.setRenderTarget(null);
    },
    // One sub-frame: t is the sample time, seedT the frame time (so the film grain stays put within a frame).
    renderSample(scene, camera, t, fx = {}, seedT = t) {
      setup(scene, camera, t, fx, seedT);
      composer.render();
      accMat.uniforms.tDiffuse.value = composer.readBuffer.texture;
      accMat.uniforms.uWeight.value = 1 / (accMat.userData.n || 1);
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(accTarget);
      accQuad.render(renderer);
      renderer.autoClear = auto;
      renderer.setRenderTarget(null);
    },
    endFrame() {
      output.enabled = true;
      output.renderToScreen = true;
      output.render(renderer, null, accTarget, 0, false);
    },
    setSamples(n) { accMat.userData.n = n; },
  };
}

// Procedural image-based-lighting environment: a gradient dome plus emissive soft-boxes.
export function makeEnv(renderer, { top = '#1a1c30', bottom = '#05060c', panels = [], blur = 0.035 } = {}) {
  const s = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(30, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { uTop: { value: new THREE.Color(top) }, uBot: { value: new THREE.Color(bottom) } },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uTop; uniform vec3 uBot; varying vec3 vD; void main(){ gl_FragColor = vec4(mix(uBot, uTop, smoothstep(-0.35, 0.9, normalize(vD).y)), 1.0); }',
    }),
  );
  s.add(dome);
  for (const p of panels) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ color: hdr(p.color, p.k ?? 4), side: THREE.DoubleSide }));
    m.position.set(...p.pos);
    m.lookAt(0, 0, 0);
    s.add(m);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(s, blur).texture;
  pm.dispose();
  s.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return tex;
}

// Gradient sky dome with optional procedural stars, nebula and horizon glow.
export function makeSky(o = {}) {
  const {
    top = '#0b0d1c', horizon = '#151831', bottom = '#07080f', stars = 0, starColor = '#ffffff',
    nebulaA = '#ff3f8e', nebulaB = '#5b3cff', nebula = 0, glowColor = '#ff5a8a', glow = 0, glowY = 0.0, radius = 300,
  } = o;
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(top) }, uHorizon: { value: new THREE.Color(horizon) }, uBottom: { value: new THREE.Color(bottom) },
      uStars: { value: stars }, uStarColor: { value: new THREE.Color(starColor) },
      uNebA: { value: new THREE.Color(nebulaA) }, uNebB: { value: new THREE.Color(nebulaB) }, uNebula: { value: nebula },
      uGlowColor: { value: new THREE.Color(glowColor) }, uGlow: { value: glow }, uGlowY: { value: glowY }, uTime: { value: 0 },
    },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      uniform vec3 uTop, uHorizon, uBottom, uStarColor, uNebA, uNebB, uGlowColor; uniform float uStars, uNebula, uGlow, uGlowY, uTime;
      varying vec3 vD;
      ${NOISE_GLSL}
      void main(){
        vec3 d = normalize(vD);
        vec3 col = mix(uBottom, uHorizon, smoothstep(-0.25, 0.02, d.y));
        col = mix(col, uTop, smoothstep(0.0, 0.75, d.y));
        if (uNebula > 0.0) {
          float n = fbm(d * 2.2 + vec3(0.0, uTime * 0.01, 0.0));
          float m = fbm(d * 4.5 + 7.3);
          float band = smoothstep(0.42, 0.78, n) * smoothstep(0.2, 0.7, m);
          col += (mix(uNebA, uNebB, m) * band + uNebB * pow(n, 3.0) * 0.25) * uNebula;
        }
        if (uStars > 0.0) {
          vec3 g = d * 190.0; vec3 id = floor(g); vec3 f = fract(g) - 0.5;
          float h = hash31(id);
          float star = smoothstep(0.16, 0.0, length(f + (vec3(hash31(id + 1.7), hash31(id + 5.1), hash31(id + 9.3)) - 0.5) * 0.6)) * step(0.93, h);
          star *= 0.5 + 0.5 * sin(uTime * (1.0 + h * 4.0) + h * 40.0);
          col += uStarColor * star * uStars * (0.4 + 2.2 * pow(h, 12.0));
        }
        float gl = exp(-abs(d.y - uGlowY) * 5.0);
        col += uGlowColor * gl * uGlow;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// Glossy mirror floor with an anti-aliased grid, a soft light pool and distance fade.
export function makeFloor(o = {}) {
  const {
    size = 120, cell = 1.6, base = '#0a0c18', gridColor = '#5a6aa8', grid = 0.5, reflect = 0.6, blur = 0.006,
    pool = '#ff3f8e', poolStrength = 0, texScale = 0.5,
  } = o;
  const shader = {
    name: 'GridFloor',
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      uBase: { value: new THREE.Color(base) }, uGridColor: { value: new THREE.Color(gridColor) }, uGrid: { value: grid },
      uCell: { value: cell }, uReflect: { value: reflect }, uBlur: { value: blur },
      uPool: { value: new THREE.Color(pool) }, uPoolStrength: { value: poolStrength }, uPoolPos: { value: new THREE.Vector2() },
      uPool2: { value: new THREE.Color('#ff8a3d') }, uFade: { value: 0.045 }, uRipple: { value: 0 }, uRippleR: { value: 0 },
    },
    vertexShader: `
      uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;
      void main(){ vUv = textureMatrix * vec4(position, 1.0); vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform vec3 uBase, uGridColor, uPool, uPool2; uniform float uGrid, uCell, uReflect, uBlur, uPoolStrength, uFade, uRipple, uRippleR;
      uniform vec2 uPoolPos; varying vec4 vUv; varying vec3 vWorld;
      void main(){
        vec2 g = vWorld.xz / uCell; vec2 d = abs(fract(g + 0.5) - 0.5); vec2 fw = fwidth(g);
        float line = max(1.0 - smoothstep(0.0, 0.006 + fw.x * 1.5, d.x), 1.0 - smoothstep(0.0, 0.006 + fw.y * 1.5, d.y));
        float dist = length(vWorld.xz);
        float fade = exp(-dist * uFade);
        vec3 V = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(V.y, 0.0), 3.0);
        vec3 refl = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 0.7853982; vec2 o = vec2(cos(a), sin(a)) * uBlur * vUv.w;
          refl += texture2DProj(tDiffuse, vUv + vec4(o, 0.0, 0.0)).rgb;
        }
        refl *= 0.125;
        vec3 col = uBase * (0.35 + 0.65 * fade);
        col += uGridColor * line * uGrid * fade;
        col += refl * uReflect * mix(0.35, 1.0, fres) * (0.25 + 0.75 * fade);
        vec2 pd = vWorld.xz - uPoolPos; float pl = length(pd);
        col += mix(uPool, uPool2, smoothstep(-1.5, 1.5, pd.x)) * uPoolStrength * exp(-pl * pl * 0.35);
        if (uRipple > 0.0) {
          float ring = exp(-pow(pl - uRippleR, 2.0) * 6.0);
          col += mix(uPool, uPool2, smoothstep(-2.0, 2.0, pd.x)) * ring * uRipple;
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
  };
  const floor = new Reflector(new THREE.PlaneGeometry(size, size), {
    shader, textureWidth: Math.round(1920 * texScale), textureHeight: Math.round(1080 * texScale), multisample: 0, clipBias: 0.003,
  });
  floor.rotation.x = -Math.PI / 2;
  return floor;
}

// Floating bokeh dust: additive soft points whose drift is a pure function of time.
export function makeDust(o = {}) {
  const { count = 400, seed = 7, spread = [10, 5, 10], color = '#ffc4dc', size = 0.05, opacity = 0.5, twinkle = 1 } = o;
  const r = rng(seed), pos = new Float32Array(count * 3), sd = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (r() - 0.5) * spread[0]; pos[i * 3 + 1] = r() * spread[1]; pos[i * 3 + 2] = (r() - 0.5) * spread[2];
    sd[i * 3] = r(); sd[i * 3 + 1] = r(); sd[i * 3 + 2] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uSize: { value: size }, uOpacity: { value: opacity }, uScale: { value: 1000 }, uTwinkle: { value: twinkle } },
    vertexShader: `
      attribute vec3 aSeed; uniform float uTime, uSize, uScale, uTwinkle; varying float vA;
      void main(){
        vec3 p = position;
        p.x += sin(uTime * (0.15 + aSeed.x * 0.25) + aSeed.y * 6.283) * 0.5;
        p.y += sin(uTime * (0.12 + aSeed.y * 0.2) + aSeed.z * 6.283) * 0.35;
        p.z += cos(uTime * (0.1 + aSeed.z * 0.22) + aSeed.x * 6.283) * 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = 0.35 + aSeed.z * aSeed.z * 2.2;
        gl_PointSize = max(1.5, uSize * s * uScale / -mv.z);
        vA = (0.35 + 0.65 * aSeed.x) * mix(1.0, 0.5 + 0.5 * sin(uTime * (1.0 + aSeed.x * 3.0) + aSeed.y * 20.0), uTwinkle) * smoothstep(0.3, 1.2, -mv.z);
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, clamp(d, 0.0, 1.0)); gl_FragColor = vec4(uColor * a * a * vA * uOpacity, 1.0); }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  return pts;
}

export { NOISE_GLSL };
