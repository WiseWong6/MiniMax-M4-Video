// Music analysis helper (dev tool, not part of the film): tempo, beat phase and a per-bar energy profile.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const SR = 22050, N = 1024, HOP = 512, FPS = SR / HOP;
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
export function load(file, maxSec = 150) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-t', String(maxSec), '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
}
export function analyze(x) {
  const frames = Math.floor((x.length - N) / HOP);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const NB = 28, edges = [];
  for (let b = 0; b <= NB; b++) edges.push(Math.round(2 * Math.pow(1024 / 2, b / NB)));
  const bands = new Float32Array(frames * NB);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < NB; b++) {
      let e = 0;
      for (let k = edges[b]; k < edges[b + 1]; k++) e += re[k] * re[k] + im[k] * im[k];
      bands[f * NB + b] = Math.sqrt(e / Math.max(1, edges[b + 1] - edges[b]));
    }
  }
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    let s = 0;
    for (let b = 0; b < NB; b++) { const d = Math.log1p(200 * bands[f * NB + b]) - Math.log1p(200 * bands[(f - 1) * NB + b]); if (d > 0) s += d; }
    onset[f] = s;
  }
  const ac = (lag) => { let s = 0; for (let f = 0; f + lag < frames; f++) s += onset[f] * onset[f + lag]; return s / (frames - lag); };
  let best = 0, bestBpm = 0;
  const scores = [];
  for (let bpm = 70; bpm <= 180; bpm += 0.1) {
    const P = (60 * FPS) / bpm;
    let s = 0;
    for (let k = 1; k <= 4; k++) { const L = k * P, L0 = Math.floor(L), fr = L - L0; s += ac(L0) * (1 - fr) + ac(L0 + 1) * fr; }
    s *= Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.6, 2));
    scores.push([bpm, s]);
    if (s > best) { best = s; bestBpm = bpm; }
  }
  const P = (60 * FPS) / bestBpm;
  let bestPhi = 0, bestS = -1;
  for (let phi = 0; phi < P; phi += 0.25) {
    let s = 0;
    for (let k = Math.ceil(phi / P); k * P + phi < frames; k++) { const p = k * P + phi, p0 = Math.floor(p), fr = p - p0; s += onset[p0] * (1 - fr) + onset[Math.min(frames - 1, p0 + 1)] * fr; }
    if (s > bestS) { bestS = s; bestPhi = phi; }
  }
  // per-beat band energies
  const beats = [];
  for (let k = Math.ceil(bestPhi / P); k * P + bestPhi + P < frames; k++) {
    const f0 = Math.round(k * P + bestPhi - 0.08 * P), f1 = Math.round(k * P + bestPhi + 0.32 * P);
    const e = new Float32Array(NB);
    for (let f = Math.max(0, f0); f < Math.min(frames, f1); f++) for (let b = 0; b < NB; b++) e[b] += bands[f * NB + b];
    for (let b = 0; b < NB; b++) e[b] /= Math.max(1, f1 - f0);
    beats.push({ t: (k * P + bestPhi) / FPS, low: e[0] + e[1] + e[2] + e[3], mid: e[8] + e[9] + e[10] + e[11] + e[12] + e[13], high: e[20] + e[21] + e[22] + e[23] + e[24], all: e.reduce((a, b) => a + b, 0) });
  }
  const runner = scores.filter(([b]) => Math.abs(b - bestBpm) > 2).sort((a, b) => b[1] - a[1])[0];
  return { bpm: bestBpm, phi: bestPhi / FPS, beats, runnerUp: runner && runner[0], margin: best / (runner ? runner[1] : 1) };
}
if (process.argv[1] && process.argv[1].endsWith('analyze-music.mjs')) {
  const dir = process.argv[2];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.mp3')).sort()) {
    const a = analyze(load(dir + '/' + file));
    const mx = Math.max(...a.beats.map((b) => b.all));
    const bars = [];
    for (let i = 0; i + 3 < a.beats.length && i < 160; i += 4) {
      const g = a.beats.slice(i, i + 4);
      const L = g.reduce((s, b) => s + b.low, 0), M = g.reduce((s, b) => s + b.mid, 0), H = g.reduce((s, b) => s + b.high, 0), A = g.reduce((s, b) => s + b.all, 0);
      bars.push(Math.min(9, Math.round((A / mx) * 9)) + '' + Math.min(9, Math.round((L / (mx * 0.9)) * 9)) + '' + Math.min(9, Math.round((H / (mx * 0.25)) * 9)));
    }
    console.log(file.padEnd(9), 'bpm', a.bpm.toFixed(1), 'first-beat', a.phi.toFixed(3) + 's', 'margin', a.margin.toFixed(2), 'runner', a.runnerUp && a.runnerUp.toFixed(1));
    console.log('   bars[all,low,high] x40 per row:');
    for (let r = 0; r < bars.length; r += 40) console.log('   ' + String(r).padStart(3) + ': ' + bars.slice(r, r + 40).join(' '));
  }
}
