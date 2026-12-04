// Quick look at fine envelopes of short SFX and at the bass notes of the track (dev tool).
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { load } from './analyze-music.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SR = 48000;
function decode(file) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
}
for (const name of ['key_press_1', 'key_press_3', 'scratch_vinyl_3', 'scratch_vinyl_2', 'pop_1', 'pop_2', 'blip_ui_1', 'blip_ui_3', 'final_chime_2', 'thud_soft_2', 'glass_ting_1', 'boing_1', 'heartbeat_1', 'impact_deep_1', 'riser_1', 'riser_2']) {
  const x = decode(path.join(ROOT, 'assets/audio/sfx', name + '.wav'));
  const W = Math.round(SR * 0.01), env = [];
  for (let k = 0; k * W < Math.min(x.length, SR * 1.3); k++) { let s = 0; for (let i = 0; i < W; i++) { const v = x[k * W + i] || 0; s += v * v; } env.push(Math.sqrt(s / W)); }
  const mx = Math.max(...env);
  console.log(name.padEnd(16), env.slice(0, 80).map((v) => Math.min(9, Math.round((v / mx) * 9))).join(''));
}

// bass notes per bar in the drop: strongest low partial (40-260 Hz) for each beat
const x = load(path.join(ROOT, 'assets/audio/music/371.mp3'), 130);
const SR2 = 22050, N = 8192;
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2; const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr; re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi; const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr; } } }
}
const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const A = 0.4295, B = 60 / 129.9941;
const re = new Float64Array(N), im = new Float64Array(N);
const notes = [];
for (let bar = 16; bar < 32; bar++) {
  const row = [];
  for (let beat = 0; beat < 4; beat++) {
    const t = A + B * (bar * 4 + beat) + 0.12 * B;
    const s0 = Math.round(t * SR2);
    for (let i = 0; i < N; i++) { re[i] = (x[s0 + i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    let best = 0, bi = 0;
    for (let k = Math.round((40 * N) / SR2); k < Math.round((260 * N) / SR2); k++) { const p = re[k] * re[k] + im[k] * im[k]; if (p > best) { best = p; bi = k; } }
    const a = Math.sqrt(re[bi - 1] ** 2 + im[bi - 1] ** 2), b = Math.sqrt(re[bi] ** 2 + im[bi] ** 2), c = Math.sqrt(re[bi + 1] ** 2 + im[bi + 1] ** 2);
    const d = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
    const hz = ((bi + d) * SR2) / N, midi = 69 + 12 * Math.log2(hz / 440);
    row.push(names[((Math.round(midi) % 12) + 12) % 12] + (Math.floor(Math.round(midi) / 12) - 1) + '(' + ((midi - Math.round(midi)) * 100).toFixed(0) + ')');
  }
  notes.push('bar ' + bar + ': ' + row.join(' '));
}
console.log(notes.join('\n'));
