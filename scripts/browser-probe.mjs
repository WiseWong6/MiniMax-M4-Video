// Which browser build gives hardware WebGL, and how fast is a seek + screenshot loop with each?
//   node scripts/browser-probe.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/wisewong/.npm-global/lib/node_modules/hyperframes/node_modules/puppeteer-core');
const ROOT = path.resolve(import.meta.dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, path.normalize(u).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const SHELL = '/Users/wisewong/.cache/hyperframes/chrome/chrome-headless-shell/mac_arm-152.0.7977.30/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const METAL = ['--use-gl=angle', '--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1'];
const cases = [
  ['shell+metal', SHELL, METAL],
  ['shell+swiftshader', SHELL, ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars', '--mute-audio']],
  ['chrome+metal', CHROME, METAL],
  ['chrome+default', CHROME, ['--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1']],
];
for (const [name, exe, args] of cases) {
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: exe, headless: true, args, defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 }, protocolTimeout: 600000 });
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + port + '/dev.html?w=1920&h=1080', { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction('window.__ready || window.__error', { timeout: 180000 });
    const gpu = await page.evaluate('window.__gpu');
    const times = [8, 8.033, 8.066, 8.1, 8.133, 8.166, 8.2, 8.233, 8.266, 8.3, 17, 17.033, 17.066, 17.1, 26, 26.033, 26.066, 26.1, 33, 33.033, 33.066, 33.1, 44.5, 44.533, 44.566, 44.6];
    const t0 = Date.now();
    let renderMs = 0;
    for (const t of times) {
      const a = Date.now();
      await page.evaluate((tt) => { window.__film.renderAt(tt); }, t);
      renderMs += Date.now() - a;
      await page.screenshot({ type: 'jpeg', quality: 92 });
    }
    const total = Date.now() - t0;
    console.log(name.padEnd(18), '|', gpu.padEnd(60), '| seek+shot', (total / times.length).toFixed(0), 'ms/frame | renderAt', (renderMs / times.length).toFixed(0), 'ms');
  } catch (e) {
    console.log(name.padEnd(18), '| FAILED', String(e.message || e).slice(0, 200));
  } finally {
    if (browser) await browser.close();
  }
}
server.close();
