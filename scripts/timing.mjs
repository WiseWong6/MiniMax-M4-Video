// Frame-cost probe (dev tool): separates the WebGL render cost from the capture cost.
//   node scripts/timing.mjs [w h]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/wisewong/.npm-global/lib/node_modules/hyperframes/node_modules/puppeteer-core');
const ROOT = path.resolve(import.meta.dirname, '..');
const W = +(process.argv[2] || 1920), H = +(process.argv[3] || 1080);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, path.normalize(u).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1'],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
  protocolTimeout: 600000,
});
try {
  const page = await browser.newPage();
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:' + port + '/dev.html?w=' + W + '&h=' + H, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__ready || window.__error', { timeout: 180000 });
  console.log('page ready in', Date.now() - t0, 'ms');
  const times = [1, 4.2, 5.5, 8, 12, 15, 17.5, 20, 24, 27, 29, 32, 35, 37, 40, 42.5, 44.5, 47, 50, 53, 57, 59];
  const px = new Uint8Array(4);
  const rows = [];
  for (const t of times) {
    const r = await page.evaluate((tt, px) => {
      const film = window.__film, gl = film.stage.renderer.getContext();
      const one = (x) => { const a = performance.now(); film.renderAt(x); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - a; };
      one(tt); // warm
      const a = one(tt), b = one(tt + 0.01);
      return [a, b];
    }, t, px);
    const s0 = Date.now();
    const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
    const s1 = Date.now();
    rows.push({ t, render: (r[0] + r[1]) / 2, shot: s1 - s0, bytes: buf.length });
  }
  for (const r of rows) console.log('t=' + String(r.t).padStart(5) + '  render ' + r.render.toFixed(0).padStart(4) + ' ms   screenshot ' + String(r.shot).padStart(4) + ' ms   ' + (r.bytes / 1024).toFixed(0) + ' KB');
  const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
  console.log('avg render', avg('render').toFixed(0), 'ms   avg screenshot', avg('shot').toFixed(0), 'ms');
} finally {
  await browser.close();
  server.close();
}
