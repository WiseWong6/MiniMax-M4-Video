// Dev harness: serve the project, open dev.html in headless Chrome and capture stills at given times.
//   node scripts/shoot.mjs --t 0,1.5,3 --out /tmp/shots [--q scene=studio] [--w 1920 --h 1080] [--prefix s] [--sheet 1]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/wisewong/.npm-global/lib/node_modules/hyperframes/node_modules/puppeteer-core');
const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const times = arg('t', '0').split(',').map(Number);
const out = arg('out', '/tmp/mascot-shots');
const W = +arg('w', 1920), H = +arg('h', 1080);
const q = arg('q', '');
const prefix = arg('prefix', 'f');
const sheet = arg('sheet', '1') !== '0';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.woff2': 'font/woff2' };

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, path.normalize(u).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
  protocolTimeout: 600000,
});
let failed = false;
try {
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => { const t = m.text(); if (!/GPU stall|GL Driver Message/.test(t)) logs.push('[' + m.type() + '] ' + t); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + (e.stack || e.message)));
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:' + port + '/dev.html?w=' + W + '&h=' + H + (q ? '&' + q : ''), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__ready || window.__error', { timeout: 180000 });
  const pre = arg('pre', '');
  if (pre) await page.evaluate(pre);
  const err = await page.evaluate('window.__error');
  if (err) { console.log('PAGE ERROR:\n' + err); failed = true; }
  else {
    console.log('ready in ' + (Date.now() - t0) + ' ms, gpu: ' + (await page.evaluate('window.__gpu')));
    const files = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      const ms = await page.evaluate((tt) => { const gl = window.__film.stage.renderer.getContext(); const a = performance.now(); window.__film.renderAt(tt); gl.finish(); return performance.now() - a; }, t);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const file = path.join(out, prefix + '_' + String(i).padStart(3, '0') + '.png');
      await page.screenshot({ path: file, type: 'png' });
      files.push(file);
      const extra = arg('eval', '') || (arg('evalfile', '') ? fs.readFileSync(arg('evalfile'), 'utf8') : '');
      if (extra) console.log('eval: ' + JSON.stringify(await page.evaluate(extra)));
      console.log('t=' + t + ' render ' + ms.toFixed(0) + ' ms -> ' + file);
    }
    if (sheet && files.length > 1) {
      const cols = Math.ceil(Math.sqrt(files.length)), rows = Math.ceil(files.length / cols);
      const sw = +arg('sw', Math.round(W / Math.max(1, cols / 2)));
      const sheetFile = path.join(out, 'sheet.jpg');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', path.join(out, prefix + '_%03d.png'), '-vf', 'scale=' + sw + ':-1,tile=' + cols + 'x' + rows, '-frames:v', '1', '-q:v', '3', sheetFile]);
      console.log('sheet -> ' + sheetFile);
    }
  }
  if (logs.length) console.log('--- console ---\n' + logs.slice(0, 40).join('\n'));
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
