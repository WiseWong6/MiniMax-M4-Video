// Sync check (dev tool): where do the kick onsets of the edited music sit relative to the film's 0.5 s grid?
//   node scripts/sync-check.mjs [file]
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const file = process.argv[2] || path.join(ROOT, 'assets/audio/stems/music.wav');
const SR = 48000, N = 512, HOP = 48;
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2; const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr; re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi; const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr; } } }
}
const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
const x = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
const frames = Math.floor((x.length - N) / HOP), NB = 24, EDGES = [];
for (let b = 0; b <= NB; b++) EDGES.push(Math.round(2 * Math.pow(N / 2 / 2, b / NB)));
const mag = new Float32Array(frames * NB), re = new Float32Array(N), im = new Float32Array(N);
for (let f = 0; f < frames; f++) {
  for (let i = 0; i < N; i++) { re[i] = x[f * HOP + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
  fft(re, im);
  for (let b = 0; b < NB; b++) { let e = 0; for (let k = EDGES[b]; k < EDGES[b + 1]; k++) e += re[k] * re[k] + im[k] * im[k]; mag[f * NB + b] = Math.sqrt(e / Math.max(1, EDGES[b + 1] - EDGES[b])); }
}
const flux = new Float32Array(frames);
for (let f = 2; f < frames; f++) for (let b = 0; b < NB; b++) { const d = Math.log1p(300 * mag[f * NB + b]) - Math.log1p(300 * mag[(f - 2) * NB + b]); if (d > 0) flux[f] += d; }
// the frame's time stamp is the centre of its window
const ft = (f) => (f * HOP + N / 2) / SR;
const rows = [];
for (let beat = 12; beat < 108; beat++) {
  const t = beat * 0.5;
  if (!((t >= 6 && t < 14) || (t >= 24 && t < 37.5) || (t >= 44 && t < 54))) continue;
  const f0 = Math.round(((t - 0.06) * SR - N / 2) / HOP), f1 = Math.round(((t + 0.06) * SR - N / 2) / HOP);
  let best = 0, bi = f0;
  for (let f = f0; f <= f1; f++) if (flux[f] > best) { best = flux[f]; bi = f; }
  rows.push([t, (ft(bi) - t) * 1000, best]);
}
const offs = rows.map((r) => r[1]).sort((a, b) => a - b);
const med = offs[Math.floor(offs.length / 2)];
console.log(file);
console.log('beats checked: ' + rows.length + '   median offset ' + med.toFixed(1) + ' ms   min ' + offs[0].toFixed(1) + '   max ' + offs[offs.length - 1].toFixed(1));
for (const [t, o, s] of rows) console.log('  t=' + t.toFixed(1).padStart(5) + '  onset ' + (o >= 0 ? '+' : '') + o.toFixed(1).padStart(6) + ' ms   strength ' + s.toFixed(1));
