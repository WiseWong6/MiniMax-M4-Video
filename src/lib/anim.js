// Reusable character-animation helpers (all pure functions of time).
import { clamp, sat, lerp, ease } from './util.js';
import { pulse } from './music.js';

// Eye openness with blinks at the given times (1 = open).
export const blink = (t, times, dur = 0.17) => {
  let o = 1;
  for (const b of times) { const d = t - b; if (d > 0 && d < dur) o = Math.min(o, Math.abs((d / dur) * 2 - 1)); }
  return o;
};
// Waving arm (screen-left arm).
export const waveArm = (t, speed = 9) => ({ raise: 1.45, elbow: 0.95 + 0.2 * Math.sin(t * speed), wristZ: 0.4 * Math.sin(t * speed + 0.7) });
// Soft idle breathing.
export const breathe = (t) => 1 + 0.014 * Math.sin(t * 2.4);

// A hop path through a list of landings [{ t, p: [x,y,z] }]. Between landings the mascot follows
// a parabola; it dwells on the ground for 'dwell' seconds after each landing.
// Returns { p, squash, air (0..1), i (last landed index), u (0..1 progress of current hop), land (time since last landing) }.
export function hops(landings, t, { height = 1.1, dwell = 0.13 } = {}) {
  const n = landings.length;
  let i = 0;
  while (i < n - 1 && t >= landings[i].t) i++;
  const cur = landings[i], prev = i > 0 ? landings[i - 1] : cur;
  const land = t - cur.t;
  let p = cur.p.slice(), squash = 1, air = 0, u = 0;
  if (i < n - 1) {
    const next = landings[i + 1];
    const t0 = cur.t + dwell, t1 = next.t;
    if (t > t0) {
      u = sat((t - t0) / (t1 - t0));
      const e = u;
      p = [lerp(cur.p[0], next.p[0], e), lerp(cur.p[1], next.p[1], e), lerp(cur.p[2], next.p[2], e)];
      const h = height * (next.h ?? 1) + Math.max(0, next.p[1] - cur.p[1]) * 0.35;
      p[1] += h * 4 * u * (1 - u);
      air = Math.sin(u * Math.PI);
      squash = 1 + 0.1 * air;
    } else {
      // anticipation crouch before take-off
      squash = 1 - 0.16 * Math.sin(sat((t - cur.t) / dwell) * Math.PI * 0.5);
    }
  }
  if (land >= 0 && land < 0.5 && i > 0) squash *= 1 - 0.2 * Math.exp(-land * 13) * Math.cos(land * 22);
  return { p, squash, air, i, u, land };
}

export { clamp, sat, lerp, ease, pulse };
