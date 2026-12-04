// The film's musical grid. Everything is authored on a 120 BPM grid (30 bars = 60 s),
// so "beat" units can be used directly as seconds * 0.5.
import { clamp } from './util.js';

export const BPM = 120;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const DURATION = 60;

export const beatPhase = (t) => ((t / BEAT) % 1 + 1) % 1;
export const beatIndex = (t) => Math.floor(t / BEAT + 1e-6);
export const pulse = (t, sharp = 6) => Math.exp(-beatPhase(t) * sharp); // 1 on every beat, decays
export const kick = (t) => pulse(t, 4.5);
export const snare = (t) => { const x = (((t / BEAT) % 2) + 2) % 2; return Math.exp(-Math.min(x, 2 - x) * 9); }; // hits on beats 2 and 4
export const barPulse = (t, sharp = 3) => Math.exp(-(((t / BAR) % 1 + 1) % 1) * sharp);
export const onBeat = (t, b, sharp = 7) => (t >= b ? Math.exp(-(t - b) * sharp) : 0);

// Five "equaliser" band levels for the mascot's chest. Driven by the real music when an
// analysis table is present (src/data/analysis.js), otherwise by a beat-locked synthetic pattern.
let TABLE = null;
export function setAnalysis(table) { TABLE = table; }
const SYNTH = (t) => {
  const k = pulse(t, 5), s = snare(t);
  return [0.35 + 0.5 * k, 0.3 + 0.45 * k + 0.2 * s, 0.4 + 0.6 * Math.max(k, s), 0.3 + 0.45 * k + 0.2 * s, 0.3 + 0.55 * k];
};
export function bands(t) {
  if (!TABLE) return SYNTH(t);
  const f = clamp(t, 0, DURATION - 1e-3) * TABLE.fps, i = Math.floor(f), u = f - i;
  const a = TABLE.bands[i], b = TABLE.bands[Math.min(i + 1, TABLE.bands.length - 1)];
  return a.map((v, j) => v + (b[j] - v) * u);
}
export const energy = (t) => { const b = bands(t); return (b[0] + b[1] + b[2] + b[3] + b[4]) / 5; };
