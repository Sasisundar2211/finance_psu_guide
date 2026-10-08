// Local test shim: a minimal stand-in for the gstack "browse" CLI commands used by test/ui-mock/*.browse.sh.
import { createRequire } from 'node:module';
import http from 'node:http';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.route('https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/**', (r) => {
  const rel = new URL(r.request().url()).pathname.replace('/npm/bootstrap@5.3.3/', '');
  r.fulfill({ path: '<scratchpad>/bshim/bs/package/' + rel, headers: { 'access-control-allow-origin': '*' } });
});
const page = await ctx.newPage();
const logs = [];
let accept = false;
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[error] ${e.message}`));
page.on('dialog', (d) => ((accept || d.type() === 'beforeunload') ? d.accept() : d.dismiss()).catch(() => {}));
const fmt = (v) => (v === undefined ? 'undefined' : typeof v === 'string' ? v : JSON.stringify(v));
const run = async ([cmd, ...a]) => {
  switch (cmd) {
    case 'goto': await page.goto(a[0], { waitUntil: 'load' }).catch(() => {}); return '';
    case 'js': return fmt(await page.evaluate((src) => (0, eval)(src), a[0]));
    case 'click': await page.locator(a[0]).first().click({ timeout: 5000 }); return '';
    case 'fill': await page.locator(a[0]).first().fill(a[1] ?? '', { timeout: 5000 }); return '';
    case 'select': await page.locator(a[0]).first().selectOption(a[1], { timeout: 5000 }); return '';
    case 'upload': await page.locator(a[0]).first().setInputFiles(a.slice(1), { timeout: 5000 }); return '';
    case 'dialog-accept': accept = true; return '';
    case 'console': return logs.join('\n');
    case 'url': return page.url();
    case 'viewport': { const [w, h] = a[0].split('x').map(Number); await page.setViewportSize({ width: w, height: h }); return ''; }
    default: throw new Error(`unknown command ${cmd}`);
  }
};
http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  try { const out = await run(JSON.parse(body)); res.writeHead(200); res.end(out); }
  catch (e) { res.writeHead(500); res.end(String(e && e.message || e)); }
}).listen(8798, '127.0.0.1', () => console.log('shim ready'));
