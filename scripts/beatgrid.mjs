// Precise beat grid, section map and key estimate for one track (dev tool).
//   node scripts/beatgrid.mjs assets/audio/music/371.mp3 [bpmGuess] [phaseGuess]
import { load } from './analyze-music.mjs';

const file = process.argv[2];
const bpmGuess = +(process.argv[3] || 129.2);
const phiGuess = +(process.argv[4] || 0.093);
const SR = 22050, N = 1024, HOP = 128, FPS = SR / HOP;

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

const x = load(file, 400);
const frames = Math.floor((x.length - N) / HOP);
const win = new Float32Array(N);
for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
const re = new Float32Array(N), im = new Float32Array(N);
// band edges in Hz
const BANDS = [0, 40, 90, 160, 300, 600, 1200, 2400, 4800, 11025];
const NB = BANDS.length - 1;
const mag = new Float32Array(frames * NB);
const chroma = new Float64Array(12);
let tuneNum = 0, tuneDen = 0;
for (let f = 0; f < frames; f++) {
  for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * win[i]; im[i] = 0; }
  fft(re, im);
  for (let b = 0; b < NB; b++) {
    const k0 = Math.max(1, Math.round((BANDS[b] * N) / SR)), k1 = Math.max(k0 + 1, Math.round((BANDS[b + 1] * N) / SR));
    let e = 0;
    for (let k = k0; k < k1 && k < N / 2; k++) e += re[k] * re[k] + im[k] * im[k];
    mag[f * NB + b] = Math.sqrt(e / (k1 - k0));
  }
  for (let k = 6; k < 100; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    const hz = (k * SR) / N;
    const midi = 69 + 12 * Math.log2(hz / 440);
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    chroma[pc] += p;
    const dev = midi - Math.round(midi);
    tuneNum += p * dev; tuneDen += p;
  }
}
const onset = (b0, b1) => {
  const o = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    let s = 0;
    for (let b = b0; b < b1; b++) { const d = Math.log1p(300 * mag[f * NB + b]) - Math.log1p(300 * mag[(f - 1) * NB + b]); if (d > 0) s += d; }
    o[f] = s;
  }
  return o;
};
const onAll = onset(0, NB), onLow = onset(0, 3), onHigh = onset(5, NB);
const at = (o, t) => { const p = t * FPS, p0 = Math.floor(p), fr = p - p0; return (o[p0] || 0) * (1 - fr) + (o[p0 + 1] || 0) * fr; };

// 1) refine tempo by comb on the full-band onset envelope
let best = -1, bestBpm = 0, bestPhi = 0;
for (let bpm = bpmGuess - 1.5; bpm <= bpmGuess + 1.5; bpm += 0.005) {
  const T = 60 / bpm;
  let bS = -1, bP = 0;
  for (let phi = 0; phi < T; phi += 0.002) {
    let s = 0;
    for (let k = 0; k * T + phi < (frames - 1) / FPS; k++) s += at(onAll, k * T + phi);
    if (s > bS) { bS = s; bP = phi; }
  }
  if (bS > best) { best = bS; bestBpm = bpm; bestPhi = bP; }
}
// 2) per-beat kick onset refinement + linear regression
const T0 = 60 / bestBpm;
const kicks = [];
for (let k = 0; k * T0 + bestPhi + 0.1 < (frames - 2) / FPS; k++) {
  const tc = k * T0 + bestPhi;
  let m = 0, mi = -1;
  const f0 = Math.round((tc - 0.045) * FPS), f1 = Math.round((tc + 0.045) * FPS);
  for (let f = f0; f <= f1; f++) if (onLow[f] > m) { m = onLow[f]; mi = f; }
  if (mi > f0 && mi < f1 && m > 0.5) {
    const a = onLow[mi - 1], b = onLow[mi], c = onLow[mi + 1];
    const d = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
    kicks.push([k, (mi + d) / FPS, m]);
  }
}
// robust line fit (two passes)
let A = bestPhi, B = T0;
for (let pass = 0; pass < 3; pass++) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [k, t] of kicks) { const r = t - (A + B * k); if (Math.abs(r) > 0.02) continue; n++; sx += k; sy += t; sxx += k * k; sxy += k * t; }
  B = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  A = (sy - B * sx) / n;
}
let rs = 0, rn = 0, rmax = 0;
for (const [k, t] of kicks) { const r = t - (A + B * k); if (Math.abs(r) > 0.02) continue; rs += r * r; rn++; rmax = Math.max(rmax, Math.abs(r)); }
const bpm = 60 / B;
console.log('file', file, 'dur', (x.length / SR).toFixed(2) + 's');
console.log('comb bpm', bestBpm.toFixed(3), 'phase', bestPhi.toFixed(4));
console.log('fit  bpm', bpm.toFixed(4), 'beat0', A.toFixed(4), 'kicks used', rn, 'rms', (Math.sqrt(rs / rn) * 1000).toFixed(2) + 'ms', 'max', (rmax * 1000).toFixed(2) + 'ms');

// 3) per-beat energies on the fitted grid
const nBeats = Math.floor(((frames - 2) / FPS - A) / B);
const eLow = [], eMid = [], eHigh = [], eAll = [];
for (let k = 0; k < nBeats; k++) {
  const t = A + B * k, f0 = Math.max(0, Math.round((t - 0.03) * FPS)), f1 = Math.min(frames, Math.round((t + 0.4 * B) * FPS));
  let lo = 0, mi = 0, hi = 0, al = 0;
  for (let f = f0; f < f1; f++) { lo += mag[f * NB] + mag[f * NB + 1] + mag[f * NB + 2]; mi += mag[f * NB + 3] + mag[f * NB + 4] + mag[f * NB + 5]; hi += mag[f * NB + 6] + mag[f * NB + 7] + mag[f * NB + 8]; al += mag[f * NB] + mag[f * NB + 1] + mag[f * NB + 2] + mag[f * NB + 3] + mag[f * NB + 4] + mag[f * NB + 5] + mag[f * NB + 6] + mag[f * NB + 7] + mag[f * NB + 8]; }
  eLow.push(lo / (f1 - f0)); eMid.push(mi / (f1 - f0)); eHigh.push(hi / (f1 - f0)); eAll.push(al / (f1 - f0));
}
const mx = Math.max(...eAll), mxL = Math.max(...eLow), mxM = Math.max(...eMid), mxH = Math.max(...eHigh);
const d = (v, m) => Math.min(9, Math.round((v / m) * 9));
const nBars = Math.floor(nBeats / 4);
const rows = [];
for (let b = 0; b < nBars; b++) {
  let a = 0, l = 0, m = 0, h = 0;
  for (let i = 0; i < 4; i++) { a += eAll[b * 4 + i]; l += eLow[b * 4 + i]; m += eMid[b * 4 + i]; h += eHigh[b * 4 + i]; }
  rows.push(String(b).padStart(3) + ' t=' + (A + B * b * 4).toFixed(2).padStart(7) + '  A' + d(a / 4, mx) + ' L' + d(l / 4, mxL) + ' M' + d(m / 4, mxM) + ' H' + d(h / 4, mxH));
}
for (let r = 0; r < rows.length; r += 4) console.log(rows.slice(r, r + 4).join('   |   '));

// 3b) optional per-beat detail: argv[5] = "12-17,57-63"
if (process.argv[5]) {
  for (const range of process.argv[5].split(',')) {
    const [b0, b1] = range.split('-').map(Number);
    console.log('--- beats for bars ' + range);
    for (let b = b0; b <= b1; b++) {
      const cells = [];
      for (let i = 0; i < 4; i++) {
        const k = b * 4 + i, t = A + B * k;
        if (k >= nBeats) break;
        cells.push('t=' + t.toFixed(3) + ' A' + d(eAll[k], mx) + ' L' + d(eLow[k], mxL) + ' M' + d(eMid[k], mxM) + ' H' + d(eHigh[k], mxH) + ' on' + at(onAll, t).toFixed(1) + '/' + at(onLow, t).toFixed(1));
      }
      console.log('bar ' + String(b).padStart(2) + ': ' + cells.join('  |  '));
    }
  }
}

// 4) key estimate (Krumhansl-Schmuckler)
const maj = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const mnr = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const cs = Array.from(chroma), mean = cs.reduce((a, b) => a + b, 0) / 12;
const res = [];
for (let k = 0; k < 12; k++) for (const [nm, prof] of [['maj', maj], ['min', mnr]]) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += (cs[(i + k) % 12] - mean) * (prof[i] - prof.reduce((a, b) => a + b, 0) / 12);
  res.push([names[k] + ' ' + nm, s]);
}
res.sort((a, b) => b[1] - a[1]);
console.log('key candidates', res.slice(0, 4).map((r) => r[0] + ' ' + r[1].toFixed(2)).join(', '), '| tuning', (tuneNum / tuneDen * 100).toFixed(1) + ' cents');
console.log('chroma', names.map((n, i) => n + ':' + (cs[i] / Math.max(...cs)).toFixed(2)).join(' '));
