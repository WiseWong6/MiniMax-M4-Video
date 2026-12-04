// SFX inspection helper (dev tool): envelope, pitch and brightness facts for every sound effect,
// plus labelled spectrogram sheets so the mix can be designed from evidence instead of by ear.
//   node scripts/sfx-info.mjs [spectro]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIR = path.join(ROOT, 'assets/audio/sfx');
const SR = 44100;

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

function decode(file) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const n = x.length / 2, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = x[i * 2]; R[i] = x[i * 2 + 1]; }
  return { L, R, n };
}

function info(file) {
  const { L, R, n } = decode(file);
  const M = new Float32Array(n);
  let peak = 0, peakAt = 0, sLL = 0, sRR = 0, sLR = 0;
  for (let i = 0; i < n; i++) {
    M[i] = 0.5 * (L[i] + R[i]);
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > peak) { peak = a; peakAt = i; }
    sLL += L[i] * L[i]; sRR += R[i] * R[i]; sLR += L[i] * R[i];
  }
  // 5 ms RMS envelope
  const W = Math.round(SR * 0.005), env = new Float32Array(Math.floor(n / W));
  for (let k = 0; k < env.length; k++) { let s = 0; for (let i = 0; i < W; i++) { const v = M[k * W + i]; s += v * v; } env[k] = Math.sqrt(s / W); }
  const emax = Math.max(...env);
  let on = 0; while (on < env.length && env[on] < 0.05 * emax) on++;
  let off = env.length - 1; while (off > 0 && env[off] < 0.02 * emax) off--;
  // loudest 60 ms window -> spectrum
  const NW = 4096, hop = Math.round(SR * 0.01);
  let bestE = -1, bestAt = 0;
  for (let s = 0; s + NW <= n; s += hop) { let e = 0; for (let i = 0; i < NW; i++) e += M[s + i] * M[s + i]; if (e > bestE) { bestE = e; bestAt = s; } }
  const re = new Float32Array(NW), im = new Float32Array(NW);
  for (let i = 0; i < NW; i++) re[i] = M[bestAt + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NW));
  fft(re, im);
  const mag = new Float32Array(NW / 2);
  let tot = 0, cen = 0, pk = 0, pkI = 0;
  for (let k = 1; k < NW / 2; k++) {
    const p = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    mag[k] = p; tot += p; cen += p * ((k * SR) / NW);
    if (p > pk && k * SR / NW > 60) { pk = p; pkI = k; }
  }
  let acc = 0, roll = 0;
  for (let k = 1; k < NW / 2; k++) { acc += mag[k]; if (acc >= 0.85 * tot) { roll = (k * SR) / NW; break; } }
  const a = mag[pkI - 1] || 0, b = mag[pkI], c = mag[pkI + 1] || 0;
  const d = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
  const dom = ((pkI + d) * SR) / NW;
  const midi = 69 + 12 * Math.log2(dom / 440);
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const note = names[((Math.round(midi) % 12) + 12) % 12] + (Math.floor(Math.round(midi) / 12) - 1) + ' ' + ((midi - Math.round(midi)) * 100).toFixed(0) + 'c';
  // coarse envelope shape: 12 segments, level relative to max (0..9)
  const segs = 12, shape = [];
  for (let s = 0; s < segs; s++) {
    const a0 = Math.floor((s * env.length) / segs), a1 = Math.floor(((s + 1) * env.length) / segs);
    let m = 0; for (let k = a0; k < a1; k++) m = Math.max(m, env[k]);
    shape.push(Math.min(9, Math.round((m / emax) * 9)));
  }
  const corr = sLR / Math.sqrt(sLL * sRR + 1e-20);
  return {
    file: path.basename(file), dur: n / SR, peakDb: 20 * Math.log10(peak + 1e-12), peakAt: peakAt / SR, on: (on * W) / SR, off: (off * W) / SR,
    loudAt: bestAt / SR, centroid: cen / tot, roll, dom, note, corr, shape: shape.join(''),
  };
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.wav')).sort();
const rows = files.map((f) => info(path.join(DIR, f)));
console.log('file'.padEnd(22) + ' dur   peak   pk@   on@   off@  loud@  centr  roll85  domHz  note        corr shape(12 x 5ms-rms, 0-9)');
for (const r of rows) {
  console.log(r.file.padEnd(22) + ' ' + r.dur.toFixed(2).padStart(5) + ' ' + r.peakDb.toFixed(1).padStart(6) + ' ' + r.peakAt.toFixed(2).padStart(5) + ' ' + r.on.toFixed(2).padStart(5) + ' ' + r.off.toFixed(2).padStart(5) + ' ' + r.loudAt.toFixed(2).padStart(5) + ' ' + r.centroid.toFixed(0).padStart(6) + ' ' + r.roll.toFixed(0).padStart(6) + ' ' + r.dom.toFixed(0).padStart(6) + '  ' + r.note.padEnd(11) + ' ' + r.corr.toFixed(2).padStart(5) + ' ' + r.shape);
}

if (process.argv[2] === 'spectro') {
  const out = process.argv[3] || '/tmp/mascot-shots/sfx-spectro';
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const W = 420, H = 150;
  files.forEach((f, i) => {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(DIR, f), '-lavfi', 'aformat=channel_layouts=mono,showspectrumpic=s=' + W + 'x' + H + ':legend=0:scale=log:fscale=log:start=40:stop=18000:drange=90', '-frames:v', '1', path.join(out, String(i).padStart(3, '0') + '.png')]);
  });
  // one sheet per 26 files (6 columns), in sorted order; index printed by the caller
  for (let s = 0; s * 26 < files.length; s++) {
    const sheet = path.join(out, 'sheet' + s + '.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-start_number', String(s * 26), '-i', path.join(out, '%03d.png'), '-frames:v', '1', '-vf', 'tile=6x5:padding=4:color=white', '-q:v', '3', sheet]);
    console.log('sheet', sheet, files.slice(s * 26, s * 26 + 26).map((f, i) => s * 26 + i + ':' + f.replace('.wav', '')).join(' '));
  }
}
