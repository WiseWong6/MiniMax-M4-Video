// The film's material library: frosted "holo glass", neon tubes, glossy visor.
import * as THREE from 'three';

// Palette (sRGB hex). Pink on screen-left, orange on screen-right, everywhere in the film.
export const COL = {
  pink: '#ff3f8e',
  pinkSoft: '#ff7fb4',
  orange: '#ff8a3d',
  orangeSoft: '#ffb070',
  white: '#ffffff',
  visor: '#040407',
  navy: '#0a0c18',
};

// Linear HDR colour from an sRGB hex, multiplied by an intensity > 1 so it blooms.
export const hdr = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);

const GLASS_VERT_PARS = 'varying vec3 vObjPos;\n';
const GLASS_FRAG_PARS = `
varying vec3 vObjPos;
uniform vec3 uRimA; uniform vec3 uRimB; uniform float uRimStrength; uniform float uRimPower;
uniform vec3 uGlowColor; uniform float uGlow;
uniform float uGrid; uniform float uGridScale; uniform vec3 uGridCenter;
uniform vec3 uTintA; uniform vec3 uTintB; uniform float uTintAmount; uniform vec2 uTintRange;
`;
const GLASS_TINT = `
{
  float earMask = smoothstep(uTintRange.x, uTintRange.y, vObjPos.y) * uTintAmount;
  vec3 earCol = mix(uTintA, uTintB, smoothstep(-0.55, 0.55, vObjPos.x));
  diffuseColor.rgb = mix(diffuseColor.rgb, earCol, earMask);
}
`;
const GLASS_RIM = `
{
  float gNdV = saturate(dot(normal, normalize(vViewPosition)));
  float gF = pow(1.0 - gNdV, uRimPower);
  vec3 gRim = mix(uRimA, uRimB, smoothstep(-0.75, 0.75, normal.x));
  totalEmissiveRadiance += gRim * gF * uRimStrength;
  totalEmissiveRadiance += uGlowColor * uGlow * (0.35 + 0.65 * gF);
  if (uGrid > 0.0) {
    vec3 gp = normalize(vObjPos - uGridCenter);
    float gLon = atan(gp.z, gp.x) * uGridScale / 6.2831853;
    float gLat = asin(clamp(gp.y, -1.0, 1.0)) * uGridScale * 0.5 / 3.14159265;
    float dLon = abs(fract(gLon + 0.5) - 0.5), dLat = abs(fract(gLat + 0.5) - 0.5);
    float mLon = 1.0 - smoothstep(0.012, 0.012 + fwidth(gLon) * 1.5, dLon);
    float mLat = 1.0 - smoothstep(0.012, 0.012 + fwidth(gLat) * 1.5, dLat);
    totalEmissiveRadiance += vec3(1.0, 0.82, 0.92) * max(mLon, mLat) * uGrid * (0.35 + 0.65 * gF);
  }
}
`;

// Frosted glass with a pink/orange fresnel rim, a soft inner glow and an optional lat/long grid.
export function makeGlass(o = {}) {
  const {
    color = '#ffffff', transmission = 0.8, roughness = 0.36, thickness = 0.9, ior = 1.3,
    clearcoat = 1, clearcoatRoughness = 0.14, attenuation = '#ffc4dc', attenuationDistance = 2.5,
    rimA = COL.pink, rimB = COL.orange, rimStrength = 1.0, rimPower = 2.4,
    glowColor = '#ff9cc4', glow = 0.05, grid = 0, gridScale = 26, gridCenter = [0, 0, 0],
    tintA = COL.pink, tintB = COL.orange, tintAmount = 0, tintRange = [0.5, 0.95],
    envMapIntensity = 1, side = THREE.FrontSide,
  } = o;
  const mat = new THREE.MeshPhysicalMaterial({
    color, roughness, metalness: 0, transmission, thickness, ior, clearcoat, clearcoatRoughness,
    attenuationColor: new THREE.Color(attenuation), attenuationDistance, envMapIntensity, side,
    specularIntensity: 1, specularColor: new THREE.Color('#ffffff'),
  });
  const u = {
    uRimA: { value: new THREE.Color(rimA) }, uRimB: { value: new THREE.Color(rimB) },
    uRimStrength: { value: rimStrength }, uRimPower: { value: rimPower },
    uGlowColor: { value: new THREE.Color(glowColor) }, uGlow: { value: glow },
    uGrid: { value: grid }, uGridScale: { value: gridScale }, uGridCenter: { value: new THREE.Vector3(...gridCenter) },
    uTintA: { value: new THREE.Color(tintA) }, uTintB: { value: new THREE.Color(tintB) },
    uTintAmount: { value: tintAmount }, uTintRange: { value: new THREE.Vector2(...tintRange) },
  };
  mat.userData.u = u;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + GLASS_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLASS_FRAG_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + GLASS_TINT)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + GLASS_RIM);
  };
  mat.customProgramCacheKey = () => 'holo-glass-v1';
  return mat;
}

// Unlit HDR emitter (neon tubes, eyes, equaliser bars). Bloom does the rest.
export function makeNeon(hex, intensity = 2, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: hdr(hex, intensity), ...opts });
}

// Neon tube whose colour varies per vertex (stored in a 'color' attribute).
export function makeNeonVC(intensity = 2, opts = {}) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity), vertexColors: true, ...opts });
}

export function makeVisor() {
  return new THREE.MeshPhysicalMaterial({
    color: COL.visor, roughness: 0.1, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04,
    envMapIntensity: 1.4, specularIntensity: 1, ior: 1.5,
  });
}

// Give a geometry a per-vertex colour attribute from a function of its position.
export function colorize(geo, fn) {
  const pos = geo.attributes.position, n = pos.count;
  const col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// Soft radial sprite texture (for glows, dust, blob shadows).
export function radialTexture(size = 128, stops = [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, c] of stops) grd.addColorStop(o, c);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
