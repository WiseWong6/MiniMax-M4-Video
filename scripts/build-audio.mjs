// Soundtrack builder: cuts the music to the film's bar grid, shapes it with filters, places the sound
// effects on the picture, masters the mix and exports the equaliser analysis the film reads.
//   node scripts/build-audio.mjs [--music-only]
//
// Everything is sourced from files in assets/audio (Mixkit, see manifest.json); this script only edits,
// filters and mixes them. No sound is synthesised here.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SR = 48000, DUR = 60, N = SR * DUR;
const TRACK = path.join(ROOT, 'assets/audio/music/371.mp3');
const MUSIC_ONLY = process.argv.includes('--music-only');
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, u) => a + (b - a) * u;
const expo = (a, b, t0, t1, t) => a * Math.pow(b / a, sat((t - t0) / (t1 - t0)));

// ---- the track's grid (measured by scripts/beatgrid.mjs) -----------------------------------------
// "Cat Walk" is 130.000 BPM (fit to the kick clicks, rms 0.4 ms) and its first downbeat sits at 0.4601 s.
// Playing it 7.7 % slower (plain resampling, no time-stretch artefacts) makes it exactly 120 BPM:
// one beat = 0.5 s, one bar = 2 s, with the kick's attack on the grid.
const BPM_SRC = 129.99987, BEAT0 = 0.4601, BEAT_SRC = 60 / BPM_SRC;
const RATE = 120 / BPM_SRC;
const barT = (b) => (BEAT0 + 4 * BEAT_SRC * b) / RATE; // start of track bar b on the 120 BPM timeline

// Film bar -> track bars. The track's own breaks fall on the film's cuts: its fill bar starts at 22.0 s
// and its last drop bar ends at 38.0 s. Two splices (38.0 s and 48.0 s), everything else is continuous.
const SEGMENTS = [[13, 32, 0], [45, 50, 19], [57, 63, 24]]; // [first track bar, end bar, first film bar]

function decode(file, af) {
  const args = ['-v', 'error', '-i', file];
  if (af) args.push('-af', af);
  args.push('-ac', '2', '-ar', String(SR), '-f', 'f32le', '-');
  const buf = execFileSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  const x = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
  const n = x.length / 2, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = x[i * 2]; R[i] = x[i * 2 + 1]; }
  return { L, R, n };
}
function writeWav(file, L, R, codec) {
  const n = L.length, inter = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { inter[i * 2] = L[i]; inter[i * 2 + 1] = R[i]; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', '-', '-c:a', codec || 'pcm_f32le', file], { input: Buffer.from(inter.buffer, inter.byteOffset, inter.byteLength), maxBuffer: 1 << 30 });
}
function measure(file) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const tail = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  const num = (re) => { const m = tail.match(re); return m ? parseFloat(m[1]) : NaN; };
  return { I: num(/I:\s+(-?[\d.]+) LUFS/), LRA: num(/LRA:\s+(-?[\d.]+) LU/), TP: num(/Peak:\s+(-?[\d.]+) dBFS/) };
}

// ---- 1. music edit --------------------------------------------------------------------------------
console.log('decoding and slowing the track to 120 BPM (x' + RATE.toFixed(6) + ') ...');
const src = decode(TRACK, 'asetrate=' + (44100 * RATE).toFixed(4) + ',aresample=' + SR + ':filter_size=64');
const music = { L: new Float32Array(N), R: new Float32Array(N) };
const XF = Math.round(0.012 * SR), PRE = Math.round(0.016 * SR);
SEGMENTS.forEach(([b0, b1, f0], si) => {
  const len = (b1 - b0) * 2 * SR, pre = si === 0 ? 0 : PRE, total = len + pre;
  const s0 = Math.round(barT(b0) * SR) - pre, d0 = f0 * 2 * SR - pre;
  const last = si === SEGMENTS.length - 1;
  const fi = si === 0 ? Math.round(0.03 * SR) : XF, fo = last ? Math.round(0.1 * SR) : XF, foStart = last ? total - fo : total - PRE;
  for (let i = 0; i < total; i++) {
    let g = 1;
    if (i < fi) g = Math.sin((Math.PI / 2) * (i / fi));
    if (i >= foStart) g = i < foStart + fo ? Math.cos((Math.PI / 2) * ((i - foStart) / fo)) : 0;
    const d = d0 + i;
    if (d < 0 || d >= N) continue;
    music.L[d] += src.L[s0 + i] * g; music.R[d] += src.R[s0 + i] * g;
  }
  console.log('  film ' + (f0 * 2) + '-' + (f0 * 2 + (b1 - b0) * 2) + ' s  <-  track bars ' + b0 + '-' + (b1 - 1) + ' (source ' + (s0 / SR).toFixed(3) + ' s)');
});

// ---- 2. music shape: filters and gain over time --------------------------------------------------
// lp: 24 dB/oct low-pass cutoff; hp: 12 dB/oct high-pass cutoff; gain: linear.
// Section levels in dB: the birth starts quiet and grows into the drop, the dive sits under the surface, the
// forest opens as the petals lift, and the DJ build climbs into the second drop.
const GAIN_KEYS = [[0, -8], [5.5, -3], [5.98, -3], [6.0, 0], [14.0, 0], [14.3, -6], [20.4, -6], [21.6, -3], [22.0, -3], [22.2, -4.5], [28.5, -2.5], [30.0, 0], [38.0, 0], [38.05, -1.5], [40.0, -1.5], [43.95, 2.5], [44.0, 0], [60, 0]];
function gainDb(t) {
  let i = 1;
  while (i < GAIN_KEYS.length - 1 && GAIN_KEYS[i][0] < t) i++;
  const a = GAIN_KEYS[i - 1], b = GAIN_KEYS[i];
  return lerp(a[1], b[1], sat((t - a[0]) / (b[0] - a[0])));
}
function musicCtl(t) {
  let lp = 21000, hp = 22;
  const gain = Math.pow(10, gainDb(t) / 20);
  if (t < 6.0) lp = expo(700, 21000, 0.0, 5.6, t); // the void opens up
  else if (t < 14.0) lp = 21000; // the drop: terminal hop
  else if (t < 22.0) { // ocean: plunges under water, surfaces for the cut
    if (t < 14.25) lp = expo(21000, 420, 14.0, 14.25, t);
    else if (t < 20.4) lp = 420 * (1 + 0.1 * Math.sin(2 * Math.PI * 0.6 * t));
    else if (t < 21.6) lp = expo(420, 21000, 20.4, 21.6, t);
  } else if (t < 30.0) { // forest: soft and close, opening as the petals lift
    if (t < 22.15) lp = expo(21000, 2500, 22.0, 22.15, t);
    else if (t < 24.0) lp = expo(2500, 3500, 22.15, 24.0, t);
    else if (t < 26.0) lp = expo(3500, 6000, 24.0, 26.0, t);
    else if (t < 28.5) lp = expo(6000, 12000, 26.0, 28.5, t);
    else if (t < 29.6) lp = expo(12000, 21000, 28.5, 29.6, t);
  } else if (t < 38.0) lp = 21000; // canyon: full range
  else if (t < 44.0) { // cosmos: DJ build into the drop
    hp = t < 40 ? 22 : expo(22, 600, 40.0, 43.95, t);
  }
  return { lp, hp, gain };
}
function svf(s, x, g, k) {
  const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
  const v3 = x - s[1], v1 = a1 * s[0] + a2 * v3, v2 = s[1] + a2 * s[0] + a3 * v3;
  s[0] = 2 * v1 - s[0]; s[1] = 2 * v2 - s[1];
  return [v2, v1, x - k * v1 - v2]; // low-pass, band-pass, high-pass
}
function shapeMusic(m) {
  const K = 0.7071, B = 16;
  for (const ch of ['L', 'R']) {
    const x = m[ch], hpS = [0, 0], lp1 = [0, 0], lp2 = [0, 0];
    for (let i = 0; i < N; i += B) {
      const c = musicCtl(i / SR), g = Math.tan((Math.PI * Math.min(c.lp, 21000)) / SR), gh = Math.tan((Math.PI * c.hp) / SR);
      for (let j = i; j < Math.min(N, i + B); j++) {
        let v = x[j] * c.gain;
        v = svf(hpS, v, gh, K)[2];
        v = svf(lp1, v, g, K)[0];
        v = svf(lp2, v, g, K)[0];
        x[j] = v;
      }
    }
  }
}
shapeMusic(music);

// ---- 3. sound effects -----------------------------------------------------------------------------
const sfxCache = new Map();
function sfx(name, rate, rev) {
  const key = name + '@' + rate.toFixed(5) + (rev ? 'r' : '');
  if (sfxCache.has(key)) return sfxCache.get(key);
  const af = [];
  if (Math.abs(rate - 1) > 1e-6) af.push('lowpass=f=' + Math.min(20000, 21000 / rate).toFixed(0), 'asetrate=' + (SR * rate).toFixed(3), 'aresample=' + SR);
  if (rev) af.push('areverse');
  const s = decode(path.join(ROOT, 'assets/audio/sfx', name + '.wav'), af.join(','));
  sfxCache.set(key, s);
  return s;
}
const sfxBus = { L: new Float32Array(N), R: new Float32Array(N) };
const cues = [];
// o: { t, f, pk (peak dBFS after gain), al: 'peak' | 'start' | 'end', st (semitones), tuned (follow the music's
// transposition), rate, rev, cut/len (seconds in the file), fi/fo (fades), pan | p0..p1, lp/hp }
function place(o) {
  const rate = (o.rate || 1) * (o.tuned ? RATE : 1) * (o.st ? Math.pow(2, o.st / 12) : 1);
  const s = sfx(o.f, rate, o.rev);
  const cut = Math.round((o.cut || 0) * SR), len = Math.min(s.n - cut, Math.round((o.len || 1e9) * SR));
  let pk = 0, pkAt = cut;
  for (let i = cut; i < cut + len; i++) { const a = Math.max(Math.abs(s.L[i]), Math.abs(s.R[i])); if (a > pk) { pk = a; pkAt = i; } }
  const g = Math.pow(10, o.pk / 20) / pk;
  const anchor = o.al === 'start' ? cut : o.al === 'end' ? cut + len : pkAt;
  const d0 = Math.round(o.t * SR) - anchor;
  const fi = Math.round((o.fi === undefined ? 0.003 : o.fi) * SR), fo = Math.round((o.fo === undefined ? 0.03 : o.fo) * SR);
  for (let i = 0; i < len; i++) {
    const d = d0 + i;
    if (d < 0 || d >= N) continue;
    let w = g;
    if (i < fi) w *= i / fi;
    if (i >= len - fo) w *= (len - i) / fo;
    const pan = o.p0 !== undefined ? lerp(o.p0, o.p1, i / len) : o.pan || 0;
    const th = ((pan + 1) * Math.PI) / 4, gl = Math.min(1, Math.cos(th) * Math.SQRT2), gr = Math.min(1, Math.sin(th) * Math.SQRT2);
    sfxBus.L[d] += s.L[cut + i] * w * gl; sfxBus.R[d] += s.R[cut + i] * w * gr;
  }
  cues.push({ t: o.t, file: 'sfx/' + o.f + '.wav', align: o.al || 'peak', peak_dbfs: o.pk, semitones: o.st || 0, tuned: !!o.tuned, rate: +rate.toFixed(4), reversed: !!o.rev, start_s: +(d0 / SR).toFixed(3) });
}

if (!MUSIC_ONLY) {
  // -- the void: the line pulses on the beat, the ring closes and the mascot pops on the bar's low hit
  [[0.5, 0, -24], [1.0, 3, -23], [1.5, 5, -22], [2.0, 7, -21]].forEach(([t, st, pk]) => place({ t, f: 'blip_ui_1', tuned: 1, st, pk, al: 'start', p0: -0.5, p1: 0.5 }));
  place({ t: 2.3, f: 'swish_magic_1', tuned: 1, pk: -21, al: 'start', fo: 0.4 });
  place({ t: 3.5, f: 'impact_deep_1', pk: -14, al: 'peak' });
  place({ t: 3.5, f: 'pop_1', tuned: 1, pk: -11 });
  place({ t: 3.5, f: 'boing_1', pk: -17, al: 'start' });
  place({ t: 3.52, f: 'sparkle_1', pk: -20, al: 'start' });
  place({ t: 4.0, f: 'final_chime_2', tuned: 1, pk: -20, al: 'start', len: 1.7, fo: 0.5 });
  place({ t: 4.82, f: 'whoosh_fast_1', pk: -27, al: 'start' });
  place({ t: 5.12, f: 'whoosh_fast_1', pk: -29, al: 'start' });
  place({ t: 6.0, f: 'riser_1', rate: 2.2, pk: -15, al: 'end' });
  place({ t: 6.0, f: 'power_up_1', pk: -16, al: 'start', len: 1.0, fo: 0.3 });
  place({ t: 6.0, f: 'whoosh_long_2', pk: -18, al: 'start', len: 1.3, fo: 0.4 });

  // -- the terminal hop: a key click and a rising pentatonic note on every landing
  const LAND = [[7.0, 0, 0], [7.5, 1.6, 3], [8.0, 3.2, 5], [8.5, 1.6, 8], [9.0, 0, 10], [9.5, -1.6, 12], [10.0, -3.2, 15], [10.5, -1.6, 17], [11.0, 0.8, 20]];
  for (const [t, x, st] of LAND) {
    place({ t, f: 'key_press_3', cut: 0.1, len: 0.16, pk: -17, pan: Math.max(-0.5, Math.min(0.5, x / 6)) });
    place({ t, f: 'pop_1', tuned: 1, st, cut: 0, len: 0.11, fo: 0.02, pk: -14, pan: Math.max(-0.5, Math.min(0.5, x / 6)) });
  }
  place({ t: 11.0, f: 'impact_deep_3', pk: -12 });
  place({ t: 11.0, f: 'final_chime_2', tuned: 1, pk: -18, al: 'start', len: 1.6, fo: 0.5 });
  place({ t: 11.5, f: 'whoosh_long_1', pk: -15, al: 'start' });
  place({ t: 11.5, f: 'power_up_3', pk: -15, al: 'start' });
  place({ t: 14.0, f: 'riser_1', rate: 0.68, pk: -13, al: 'end' });

  // -- the dive
  place({ t: 14.0, f: 'splash_big_1', pk: -7, al: 'start' });
  place({ t: 14.0, f: 'sub_drop_1', pk: -10 });
  place({ t: 14.15, f: 'bubbles_2', pk: -14, al: 'start', len: 3.2, fo: 1.0 });
  place({ t: 14.0, f: 'underwater_1', pk: -24, al: 'start', cut: 10, len: 8.0, fi: 0.6, fo: 0.6 });
  place({ t: 16.25, f: 'swish_magic_3', pk: -19, al: 'start' });
  place({ t: 17.2, f: 'swish_magic_1', tuned: 1, pk: -19, al: 'start' });
  place({ t: 17.7, f: 'sparkle_3', pk: -20, al: 'start' });
  place({ t: 18.0, f: 'whoosh_long_3', pk: -17, al: 'start' });
  place({ t: 20.4, f: 'whoosh_long_1', pk: -18, al: 'start', len: 1.6, fo: 0.5 });
  [[20.5, 0], [20.9, 3], [21.25, 7]].forEach(([t, st]) => place({ t, f: 'bubbles_1', st, pk: -16 }));
  place({ t: 22.0, f: 'riser_1', rate: 2.9, pk: -14, al: 'end' });

  // -- the forest
  place({ t: 22.0, f: 'forest_night_1', pk: -16, al: 'start', len: 8.0, fi: 0.5, fo: 0.6 });
  place({ t: 22.45, f: 'swish_magic_1', tuned: 1, pk: -17, al: 'start' });
  place({ t: 22.5, f: 'thud_soft_2', pk: -12 });
  place({ t: 22.9, f: 'birds_2', pk: -18, al: 'start', pan: -0.5 });
  [[23.5, -4], [24.0, -2], [24.5, 0], [25.0, 3]].forEach(([t, st]) => {
    place({ t, f: 'thud_soft_2', pk: -17 });
    place({ t, f: 'pop_1', tuned: 1, st, cut: 0, len: 0.11, fo: 0.02, pk: -16 });
  });
  place({ t: 25.5, f: 'birds_3', pk: -20, al: 'start', pan: 0.5 });
  place({ t: 26.15, f: 'birds_1', pk: -16, al: 'start', pan: -0.3 });
  place({ t: 26.3, f: 'sparkle_2', pk: -20, al: 'start' });
  place({ t: 27.3, f: 'birds_2', pk: -16, al: 'start', pan: 0.4 });
  place({ t: 28.0, f: 'birds_3', pk: -18, al: 'start', pan: -0.1 });
  place({ t: 28.35, f: 'wind_1', pk: -13, al: 'start' });
  place({ t: 28.6, f: 'whoosh_long_3', pk: -15, al: 'start' });
  place({ t: 30.0, f: 'riser_1', pk: -13, al: 'end' });

  // -- the canyon
  place({ t: 30.0, f: 'whoosh_long_2', pk: -16, al: 'start' });
  place({ t: 30.0, f: 'wind_2', pk: -14, al: 'start', len: 8.0, fi: 0.4, fo: 0.12 });
  for (let k = 0; k < 12; k++) place({ t: 30.5 + k, f: 'whoosh_fast_1', pk: -23, pan: k % 2 ? 0.45 : -0.45 });
  place({ t: 36.3, f: 'boing_1', pk: -15, al: 'start' });
  place({ t: 36.3, f: 'whoosh_fast_2', pk: -16, al: 'start' });
  place({ t: 38.0, f: 'riser_1', rate: 0.86, pk: -12, al: 'end' });

  // -- the cosmic DJ
  place({ t: 38.0, f: 'sparkle_1', pk: -20, al: 'start' });
  place({ t: 38.3, f: 'vinyl_crackle_1', pk: -20, al: 'start', len: 9.7, fi: 0.5, fo: 0.05 });
  place({ t: 39.5, f: 'thud_soft_2', pk: -13 });
  place({ t: 39.5, f: 'impact_deep_3', pk: -14 });
  for (let k = 0; k < 6; k++) {
    const t = 40.12 + k * 0.5;
    if (k < 4) place({ t, f: 'scratch_vinyl_3', pk: -15, al: 'start', pan: k % 2 ? 0.3 : -0.3 });
    else place({ t, f: 'scratch_vinyl_1', pk: -16, al: 'start', pan: k % 2 ? 0.3 : -0.3 });
  }
  place({ t: 43.2, f: 'scratch_vinyl_2', pk: -13, al: 'start' });
  place({ t: 44.0, f: 'sub_drop_3', rate: 1.4, pk: -14, al: 'end' });
  place({ t: 44.0, f: 'riser_1', pk: -12, al: 'end' });
  place({ t: 44.0, f: 'impact_deep_2', pk: -12, al: 'start' });
  place({ t: 44.02, f: 'sparkle_2', pk: -18, al: 'start' });
  place({ t: 46.1, f: 'whoosh_long_1', pk: -17, al: 'start' });
  place({ t: 47.6, f: 'swish_magic_2', pk: -20, al: 'start' });

  // -- the outro
  place({ t: 48.0, f: 'final_chime_2', tuned: 1, pk: -18, al: 'start', len: 1.6, fo: 0.5 });
  place({ t: 51.15, f: 'whoosh_fast_1', pk: -25, al: 'start' });
  place({ t: 52.1, f: 'final_chime_2', tuned: 1, pk: -17, al: 'start', len: 1.7, fo: 0.5 });
  place({ t: 56.5, f: 'final_chime_3', tuned: 1, pk: -20, al: 'start', len: 2.4, fo: 0.8 });
  place({ t: 58.6, f: 'power_up_1', rev: 1, rate: 1.5, pk: -18, al: 'end' });
  place({ t: 58.55, f: 'whoosh_fast_1', pk: -26, al: 'start' });
  place({ t: 59.5, f: 'blip_ui_1', tuned: 1, pk: -20, al: 'start', p0: -0.5, p1: 0.5 });
}

// ---- 4. mix and master ----------------------------------------------------------------------------
const mix = { L: new Float32Array(N), R: new Float32Array(N) };
for (let i = 0; i < N; i++) { mix.L[i] = music.L[i] + sfxBus.L[i]; mix.R[i] = music.R[i] + sfxBus.R[i]; }
const outDir = path.join(ROOT, 'assets/audio');
writeWav(path.join(outDir, 'stems/music.wav'), music.L, music.R, 'pcm_s24le');
if (!MUSIC_ONLY) writeWav(path.join(outDir, 'stems/sfx.wav'), sfxBus.L, sfxBus.R, 'pcm_s24le');
const pre = path.join(outDir, 'stems/_premaster.wav');
writeWav(pre, mix.L, mix.R, 'pcm_f32le');
const m0 = measure(pre);
const gain = -14 - m0.I;
const master = 'volume=' + gain.toFixed(2) + 'dB,alimiter=limit=0.80:attack=5:release=80:level=false';
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', pre, '-af', master, '-c:a', 'pcm_s24le', path.join(outDir, 'score.wav')]);
fs.rmSync(pre);
const m1 = measure(path.join(outDir, 'score.wav'));
console.log('premaster: I ' + m0.I + ' LUFS, LRA ' + m0.LRA + ' LU, peak ' + m0.TP + ' dBFS  ->  gain ' + gain.toFixed(2) + ' dB');
console.log('score.wav: I ' + m1.I + ' LUFS, LRA ' + m1.LRA + ' LU, true peak ' + m1.TP + ' dBFS');
if (!MUSIC_ONLY) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(outDir, 'score.wav'), '-c:a', 'libmp3lame', '-b:a', '320k', path.join(outDir, 'score.mp3')]);
  fs.writeFileSync(path.join(outDir, 'cue-sheet.json'), JSON.stringify({ music: { file: 'music/371.mp3', title: 'Cat Walk', author: 'Arulo', source: 'https://mixkit.co/free-stock-music/', license: 'Mixkit Stock Music Free License', edit: { tempo: 'slowed x' + RATE.toFixed(6) + ' (130 -> 120 BPM)', segments: SEGMENTS.map(([b0, b1, f0]) => ({ film_s: [f0 * 2, (f0 + b1 - b0) * 2], track_bars: [b0, b1 - 1] })) } }, master: { gain_db: +gain.toFixed(2), filter: master, loudness_lufs: m1.I, true_peak_dbfs: m1.TP }, cues: cues.sort((a, b) => a.t - b.t) }, null, 1));
  console.log('cues: ' + cues.length + ' -> assets/audio/cue-sheet.json');
}

// ---- 5. equaliser analysis for the mascot's chest (60 fps, five bands) ------------------------------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const a = i + k, b = a + len / 2; const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr; re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi; const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr; } } }
}
{
  const FPS = 60, NF = 2048, HOP = SR / FPS, EDGES = [40, 110, 350, 1200, 4000, 14000];
  const re = new Float64Array(NF), im = new Float64Array(NF), frames = Math.floor(N / HOP);
  const lv = new Float32Array(frames * 5);
  for (let f = 0; f < frames; f++) {
    const s0 = Math.round(f * HOP) - NF / 2;
    for (let i = 0; i < NF; i++) { const j = s0 + i; re[i] = (j >= 0 && j < N ? 0.5 * (music.L[j] + music.R[j]) : 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NF)); im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < 5; b++) {
      const k0 = Math.round((EDGES[b] * NF) / SR), k1 = Math.round((EDGES[b + 1] * NF) / SR);
      let e = 0;
      for (let k = k0; k < k1; k++) e += re[k] * re[k] + im[k] * im[k];
      lv[f * 5 + b] = 10 * Math.log10(e / (k1 - k0) + 1e-12);
    }
  }
  // normalise each band between its 5th and 99.5th percentile, then let it fall like a real meter
  const out = [];
  const norm = [];
  for (let b = 0; b < 5; b++) { const col = []; for (let f = 0; f < frames; f++) col.push(lv[f * 5 + b]); col.sort((a, c) => a - c); norm.push([col[Math.floor(frames * 0.05)], col[Math.floor(frames * 0.995)]]); }
  const prev = [0, 0, 0, 0, 0], rel = Math.exp(-1 / (FPS * 0.09));
  for (let f = 0; f < frames; f++) {
    const row = [];
    for (let b = 0; b < 5; b++) {
      const u = sat((lv[f * 5 + b] - norm[b][0]) / (norm[b][1] - norm[b][0]));
      const v = Math.pow(u, 1.6);
      prev[b] = Math.max(v, prev[b] * rel);
      row.push(+prev[b].toFixed(3));
    }
    out.push(row);
  }
  fs.mkdirSync(path.join(ROOT, 'src/data'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'src/data/analysis.js'), '// Generated by scripts/build-audio.mjs from the real soundtrack (do not edit by hand).\n// Five band levels per video frame, 0..1: sub, low-mid, mid, high-mid, air.\nexport const ANALYSIS = ' + JSON.stringify({ fps: FPS, bands: out }) + ';\n');
  console.log('analysis: ' + frames + ' frames -> src/data/analysis.js');
}

// Sync is verified separately: node scripts/sync-check.mjs (kick onsets against the film's 0.5 s grid).
console.log('done');
