// Lean frame renderer for the film (the composition's picture is a pure function of time, so every frame
// is produced by seeking the page, capturing it as PNG and streaming it straight into ffmpeg).
//
//   node scripts/render.mjs --out renders/mascot-film.mp4
//        [--fps 60] [--mb 8] [--shutter 0.5] [--start 0] [--end 60] [--workers 3]
//        [--crf 16] [--preset slow] [--audio assets/audio/score.wav] [--page index.html] [--verify] [--frames-dir dir]
//
// --mb is the number of sub-frames averaged per output frame (motion blur); 0 or 1 renders sharp frames.
// --verify re-captures a few frames after a settle delay and fails if the streamed frame differs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/wisewong/.npm-global/lib/node_modules/hyperframes/node_modules/puppeteer-core');
const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes('--' + k);

const FPS = +arg('fps', 60), MB = +arg('mb', 8), SHUTTER = +arg('shutter', 0.5), LOSSLESS = flag('lossless');
// Fast passages get more sub-frames so the blur stays smooth (the petal storm moves furthest per exposure).
const mbAt = (t) => (t >= 28.4 && t < 30 ? 24 : t >= 11.4 && t < 14 ? 12 : t >= 20.4 && t < 22 ? 12 : t >= 44 && t < 48 ? 12 : t >= 16 && t < 20.4 ? 10 : MB);
const START = +arg('start', 0), END = +arg('end', 60);
const WORKERS = +arg('workers', 3), CRF = arg('crf', '16'), PRESET = arg('preset', 'slow');
const AUDIO = arg('audio', ''), PAGE = arg('page', 'index.html'), OUT = path.resolve(ROOT, arg('out', 'renders/mascot-film.mp4'));
const FRAMES_DIR = arg('frames-dir', '');
const W = 1920, H = 1080;
const N = Math.round((END - START) * FPS);
const SHELL = process.env.MASCOT_CHROME || '/Users/wisewong/.cache/hyperframes/chrome/chrome-headless-shell/mac_arm-152.0.7977.30/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const ARGS = ['--use-gl=angle', '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, path.normalize(u).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
if (FRAMES_DIR) { fs.rmSync(FRAMES_DIR, { recursive: true, force: true }); fs.mkdirSync(FRAMES_DIR, { recursive: true }); }

// ---- encoder ------------------------------------------------------------------------------------
const ff = ['-y', '-hide_banner', '-loglevel', 'error', '-stats_period', '5', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-'];
if (LOSSLESS) {
  // RGB lossless mezzanine: the delivery encode is made from this, so it can be tuned without re-rendering.
  ff.push('-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', '-pix_fmt', 'rgb24', '-t', String(END - START), OUT);
} else {
  if (AUDIO) ff.push('-i', path.resolve(ROOT, AUDIO));
  ff.push('-map', '0:v:0');
  if (AUDIO) ff.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000');
  ff.push(
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p',
    '-c:v', 'libx264', '-preset', PRESET, '-crf', String(CRF), '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-g', String(FPS * 2), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-t', String(END - START), '-movflags', '+faststart', OUT,
  );
}
const enc = FRAMES_DIR ? null : spawn('ffmpeg', ff, { stdio: ['pipe', 'inherit', 'inherit'] });
const encDone = enc ? new Promise((res) => enc.on('close', res)) : Promise.resolve(0);

// ---- workers ------------------------------------------------------------------------------------
const ready = new Map(); // frame index -> PNG buffer, waiting for its turn
let next = 0, toWrite = 0, failed = null;
const t0 = Date.now();
const digest = (b) => crypto.createHash('sha1').update(b).digest('hex');

async function flush() {
  while (ready.has(toWrite)) {
    const buf = ready.get(toWrite);
    ready.delete(toWrite);
    if (enc) {
      if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once('drain', r));
    } else {
      fs.writeFileSync(path.join(FRAMES_DIR, 'f_' + String(toWrite).padStart(6, '0') + '.png'), buf);
    }
    toWrite++;
    if (toWrite % 60 === 0 || toWrite === N) {
      const el = (Date.now() - t0) / 1000, rate = toWrite / el;
      console.log('frame ' + toWrite + '/' + N + '  ' + rate.toFixed(1) + ' fps  elapsed ' + el.toFixed(0) + 's  eta ' + ((N - toWrite) / rate).toFixed(0) + 's');
    }
  }
}
let flushing = Promise.resolve();

async function worker(id) {
  const browser = await puppeteer.launch({ executablePath: SHELL, headless: true, args: ARGS, defaultViewport: { width: W, height: H, deviceScaleFactor: 1 }, protocolTimeout: 900000 });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => { failed = 'page error: ' + (e.stack || e.message); });
    await page.evaluateOnNewDocument(() => { window.__timelines = window.__timelines || {}; });
    await page.goto('http://127.0.0.1:' + port + '/' + PAGE + '?mb=' + MB + '&fps=' + FPS, { waitUntil: 'load', timeout: 180000 });
    await page.waitForFunction('window.__film || window.__error', { timeout: 300000 });
    const err = await page.evaluate('window.__error');
    if (err) throw new Error(err);
    const gpu = await page.evaluate(() => { const gl = window.__film.stage.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
    if (id === 0) console.log('renderer:', gpu, '| page', PAGE, '| fps', FPS, '| motion blur', MB, 'x sub-frames (more in fast passages), shutter', SHUTTER, '| workers', WORKERS, LOSSLESS ? '| lossless mezzanine' : '');
    if (/SwiftShader|llvmpipe|Software/i.test(gpu)) throw new Error('WebGL is running on a software rasteriser: ' + gpu);
    while (!failed) {
      const i = next++;
      if (i >= N) break;
      while (i - toWrite > 48) await new Promise((r) => setTimeout(r, 5)); // bound the reorder buffer
      const t = START + i / FPS;
      await page.evaluate((tt, n) => { window.__film.setMotionBlur(n); window.__film.renderAt(tt); }, t, mbAt(t));
      const buf = Buffer.from(await page.screenshot({ type: 'png', optimizeForSpeed: true }));
      if (flag('verify') && (i === 37 || i === Math.floor(N / 2) || i === N - 20)) {
        const again = Buffer.from(await page.screenshot({ type: 'png', optimizeForSpeed: true }));
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
        const settled = Buffer.from(await page.screenshot({ type: 'png', optimizeForSpeed: true }));
        const prev = await page.evaluate((tt) => { window.__film.renderAt(tt); }, t - 1 / FPS);
        void prev;
        const after = Buffer.from(await page.screenshot({ type: 'png', optimizeForSpeed: true }));
        const same = digest(buf) === digest(again) && digest(buf) === digest(settled);
        console.log('verify frame ' + i + ' (t=' + t.toFixed(3) + '): streamed == settled: ' + same + '; differs from previous frame: ' + (digest(buf) !== digest(after)) + ' (' + buf.length + ' bytes)');
        if (!same) throw new Error('capture is stale at frame ' + i);
      }
      ready.set(i, buf);
      flushing = flushing.then(flush);
    }
  } finally {
    await browser.close();
  }
}

const tStart = Date.now();
try {
  await Promise.all(Array.from({ length: Math.min(WORKERS, N) }, (_, i) => worker(i)));
  await flushing;
  await flush();
  if (toWrite !== N) throw new Error('only ' + toWrite + ' of ' + N + ' frames were written');
} catch (e) {
  failed = failed || String(e && e.stack || e);
} finally {
  server.close();
  if (enc) { enc.stdin.end(); }
  const code = await encDone;
  const secs = (Date.now() - tStart) / 1000;
  const info = { out: path.relative(ROOT, OUT), frames: N, fps: FPS, motionBlur: MB, lossless: LOSSLESS, shutter: SHUTTER, workers: WORKERS, crf: CRF, preset: PRESET, audio: AUDIO || null, renderer: SHELL, seconds: +secs.toFixed(1), ffmpeg: FRAMES_DIR ? null : ff.join(' ') };
  if (failed || code !== 0) { console.error('RENDER FAILED:', failed || 'ffmpeg exit ' + code); process.exit(1); }
  fs.writeFileSync(OUT.replace(/\.[a-z0-9]+$/i, '') + '.render.json', JSON.stringify(info, null, 2));
  console.log('done: ' + info.out + '  ' + N + ' frames in ' + secs.toFixed(0) + 's (' + (secs / N * 1000).toFixed(0) + ' ms/frame)');
}
