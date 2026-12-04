// Signed-distance modelling + a surface-nets polygoniser.
// Every organic part of the mascot is described as an implicit surface and meshed here,
// so the shapes blend into each other the way sculpted clay would.
import * as THREE from 'three';

export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);

export function sdEllipsoid(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}

export function sdCapsule(x, y, z, ax, ay, az, bx, by, bz, r) {
  const pax = x - ax, pay = y - ay, paz = z - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const h = Math.min(1, Math.max(0, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

// Round cone between two spheres (after Inigo Quilez).
export function sdRoundCone(x, y, z, ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = x - ax, pay = y - ay, paz = z - az;
  const yy = pax * bax + pay * bay + paz * baz;
  const zz = yy - l2;
  const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
}

export function sdRoundBox(x, y, z, bx, by, bz, r) {
  const qx = Math.abs(x) - bx + r, qy = Math.abs(y) - by + r, qz = Math.abs(z) - bz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// Gradient of an implicit function (central differences).
export function grad(f, x, y, z, h, out) {
  out[0] = (f(x + h, y, z) - f(x - h, y, z)) / (2 * h);
  out[1] = (f(x, y + h, z) - f(x, y - h, z)) / (2 * h);
  out[2] = (f(x, y, z + h) - f(x, y, z - h)) / (2 * h);
  return out;
}

// Find the radius along a ray from (ox,oy,oz) in direction (dx,dy,dz) where f crosses zero.
export function raySurface(f, ox, oy, oz, dx, dy, dz, r0 = 0.05, r1 = 3, iters = 40) {
  let a = r0, b = r1;
  const fa = f(ox + dx * a, oy + dy * a, oz + dz * a);
  if (fa > 0) return a;
  for (let i = 0; i < iters; i++) {
    const m = (a + b) / 2;
    if (f(ox + dx * m, oy + dy * m, oz + dz * m) < 0) a = m; else b = m;
  }
  return (a + b) / 2;
}

// Naive surface nets. Returns an indexed BufferGeometry with smooth SDF-gradient normals.
export function polygonize(f, bmin, bmax, cell, { project = 3 } = {}) {
  const nx = Math.ceil((bmax[0] - bmin[0]) / cell) + 1;
  const ny = Math.ceil((bmax[1] - bmin[1]) / cell) + 1;
  const nz = Math.ceil((bmax[2] - bmin[2]) / cell) + 1;
  const vals = new Float32Array(nx * ny * nz);
  let p = 0;
  for (let k = 0; k < nz; k++) {
    const z = bmin[2] + k * cell;
    for (let j = 0; j < ny; j++) {
      const y = bmin[1] + j * cell;
      for (let i = 0; i < nx; i++) vals[p++] = f(bmin[0] + i * cell, y, z);
    }
  }
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const cidx = (i, j, k) => i + cx * (j + cy * k);
  const pos = [];
  const v = new Float32Array(8);
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      v[c] = vals[(i + (c & 1)) + nx * ((j + ((c >> 1) & 1)) + ny * (k + ((c >> 2) & 1)))];
      if (v[c] < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let e = 0; e < 12; e++) {
      const a = E[e][0], b = E[e][1];
      if ((v[a] < 0) !== (v[b] < 0)) {
        const t = v[a] / (v[a] - v[b]);
        const ax = a & 1, ay = (a >> 1) & 1, az = (a >> 2) & 1;
        sx += ax + ((b & 1) - ax) * t;
        sy += ay + (((b >> 1) & 1) - ay) * t;
        sz += az + (((b >> 2) & 1) - az) * t;
        n++;
      }
    }
    cellVert[cidx(i, j, k)] = pos.length / 3;
    pos.push(bmin[0] + (i + sx / n) * cell, bmin[1] + (j + sy / n) * cell, bmin[2] + (k + sz / n) * cell);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, d, c, a, c, b); else idx.push(a, b, c, a, c, d);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v0 = vals[i + nx * (j + ny * k)];
    if (i < nx - 1 && j > 0 && k > 0 && j < ny - 1 && k < nz - 1) {
      const v1 = vals[i + 1 + nx * (j + ny * k)];
      if ((v0 < 0) !== (v1 < 0)) quad(cellVert[cidx(i, j - 1, k - 1)], cellVert[cidx(i, j, k - 1)], cellVert[cidx(i, j, k)], cellVert[cidx(i, j - 1, k)], v0 > 0);
    }
    if (j < ny - 1 && i > 0 && k > 0 && i < nx - 1 && k < nz - 1) {
      const v1 = vals[i + nx * (j + 1 + ny * k)];
      if ((v0 < 0) !== (v1 < 0)) quad(cellVert[cidx(i - 1, j, k - 1)], cellVert[cidx(i - 1, j, k)], cellVert[cidx(i, j, k)], cellVert[cidx(i, j, k - 1)], v0 > 0);
    }
    if (k < nz - 1 && i > 0 && j > 0 && i < nx - 1 && j < ny - 1) {
      const v1 = vals[i + nx * (j + ny * (k + 1))];
      if ((v0 < 0) !== (v1 < 0)) quad(cellVert[cidx(i - 1, j - 1, k)], cellVert[cidx(i, j - 1, k)], cellVert[cidx(i, j, k)], cellVert[cidx(i - 1, j, k)], v0 > 0);
    }
  }
  // Project vertices onto the true surface and take analytic normals.
  const nv = pos.length / 3;
  const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3);
  const g = [0, 0, 0];
  const h = cell * 0.4;
  for (let i = 0; i < nv; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    for (let it = 0; it < project; it++) {
      const d = f(x, y, z);
      grad(f, x, y, z, h, g);
      const g2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (g2 < 1e-12) break;
      const s = Math.max(-cell, Math.min(cell, d)) / g2;
      x -= g[0] * s; y -= g[1] * s; z -= g[2] * s;
    }
    grad(f, x, y, z, h, g);
    const gl = Math.hypot(g[0], g[1], g[2]) || 1;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
    normals[i * 3] = g[0] / gl; normals[i * 3 + 1] = g[1] / gl; normals[i * 3 + 2] = g[2] / gl;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}
