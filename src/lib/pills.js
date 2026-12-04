// Instanced glowing "code bars" (rounded pills drawn with an SDF so they stay crisp at any size).
// They are the film's wordless stand-in for text: terminals, streaks and equaliser columns.
import * as THREE from 'three';

export class Pills {
  constructor(max) {
    this.max = max;
    const geo = new THREE.InstancedBufferGeometry();
    geo.copy(new THREE.PlaneGeometry(1, 1));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aRot = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', this.aPos);
    geo.setAttribute('aSize', this.aSize);
    geo.setAttribute('aColor', this.aColor);
    geo.setAttribute('aAlpha', this.aAlpha);
    geo.setAttribute('aRot', this.aRot);
    geo.instanceCount = 0;
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uGain: { value: 1 } },
      vertexShader: `
        attribute vec3 aPos; attribute vec2 aSize; attribute vec3 aColor; attribute float aAlpha; attribute float aRot;
        varying vec2 vP; varying vec2 vSize; varying vec3 vColor; varying float vAlpha;
        void main(){
          vP = position.xy * aSize; vSize = aSize; vColor = aColor; vAlpha = aAlpha;
          vec3 o = vec3(position.x * aSize.x, position.y * aSize.y, 0.0);
          float c = cos(aRot), s = sin(aRot);
          o = vec3(o.x * c + o.z * s, o.y, -o.x * s + o.z * c);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(aPos + o, 1.0);
        }`,
      fragmentShader: `
        uniform float uGain; varying vec2 vP; varying vec2 vSize; varying vec3 vColor; varying float vAlpha;
        float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
        void main(){
          float r = min(vSize.x, vSize.y) * 0.5;
          float d = sdRoundBox(vP, vSize * 0.5, r);
          float aa = max(fwidth(d) * 1.2, 1e-4);
          float a = 1.0 - smoothstep(-aa, aa, d);
          float core = 1.0 - smoothstep(0.0, r * 1.3, -d);
          gl_FragColor = vec4(vColor * uGain * (0.7 + 0.6 * core) * mix(1.0, 0.45, step(0.8, vColor.b) * step(vColor.r, 0.95)), a * vAlpha);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.n = 0;
  }
  begin() { this.n = 0; }
  add(x, y, z, w, h, color, alpha = 1, rot = 0) {
    const i = this.n++;
    if (i >= this.max) { this.n = this.max; return; }
    this.aPos.setXYZ(i, x, y, z);
    this.aSize.setXY(i, w, h);
    this.aColor.setXYZ(i, color.r, color.g, color.b);
    this.aAlpha.setX(i, alpha);
    this.aRot.setX(i, rot);
  }
  end() {
    this.geo.instanceCount = this.n;
    this.aPos.needsUpdate = this.aSize.needsUpdate = this.aColor.needsUpdate = this.aAlpha.needsUpdate = this.aRot.needsUpdate = true;
  }
}
