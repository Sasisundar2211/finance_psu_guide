// D49 anonymous production check, READ ONLY. No sign-in, no writes. node d49-public.mjs
import { chromium } from 'playwright-core'; import { readFileSync, writeFileSync } from 'node:fs';
const B = process.env.BASE || 'https://financepsuguide.com'; const axe = readFileSync(process.env.AXE, 'utf8');
const OUT = new URL('../evidence/d50/post/public-check.txt', import.meta.url).pathname;
const lines = []; let fails = 0; const log = (s) => { lines.push(s); console.log(s); };
const res = (ok, s) => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
log(`# D50 anonymous regression check ${new Date().toISOString()} ${B}`);
const catalog = await (await fetch(`${B}/api/catalog`)).json();
const ids = catalog.map((a) => a.id).filter(Boolean); log(`INFO catalog lists ${ids.length} documents`);
const refused = []; let leaky = 0;
for (const id of ids) { const r = await fetch(`${B}/api/assets/${id}/pdf`, { redirect: 'manual' }); refused.push(r.status); if (!/no-store|private/i.test(r.headers.get('cache-control') || '') || /pdf/.test(r.headers.get('content-type') || '')) leaky++; await r.arrayBuffer(); }
res(ids.length === 26 && refused.every((s) => s === 401), `anonymous PDF GET refused: ${refused.filter((s) => s === 401).length}/${ids.length} are 401`);
res(leaky === 0, `refusals carry no PDF and are not cacheable (${leaky} not)`);
const b = await chromium.launch({ channel: 'chrome', headless: true });
for (const [w, h] of [[375, 812], [768, 1024], [1366, 800]]) {
  const c = await b.newContext({ viewport: { width: w, height: h } }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 80)));
  for (const path of ['/library/', '/courses/aai-junior-executive/model-question-sets/']) {
    await p.goto(B + path, { waitUntil: 'load' }); await p.waitForTimeout(2500);
    const s = await p.evaluate(() => { const a = [...document.querySelectorAll('main a, main button')]; const read = a.filter((e) => e.textContent.trim() === 'Read on Website'); return { n: read.length, ok: read.filter((e) => /^\/library\/read\/\?id=/.test(e.getAttribute('href') || '')).length, old: a.filter((e) => /^(open|view|read)( pdf)?$/i.test(e.textContent.trim())).length, ctl: a.filter((e) => /download|print/i.test(e.textContent)).length }; });
    res(s.n > 0 && s.n === s.ok, `${w}px ${path} "Read on Website" links ${s.n}, reader targets ${s.ok}`);
    res(s.old === 0 && s.ctl === 0, `${w}px ${path} no old labels (${s.old}), no Download/Print (${s.ctl})`);
  }
  for (const path of ['/', '/courses/', '/library/', '/model-question-sets/', '/courses/aai-junior-executive/model-question-sets/', '/mock-tests/', '/blog/', '/accounts/login/', '/accounts/signup/', '/refund-policy/', '/privacy-policy/', '/terms-and-conditions/']) {
    const r = await p.goto(B + path, { waitUntil: 'load' }); await p.waitForTimeout(1200);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`));
    res(r.status() === 200 && over <= 0 && v.length === 0, `${w}px ${path} ${r.status()} overflow ${over} axe ${v.join(',') || 0}`);
  }
  res(errs.length === 0, `${w}px no script errors ${errs.join(' | ')}`);
  await c.close();
}
const c = await b.newContext(); const p = await c.newPage(); let served = 0; p.on('response', (x) => { if (x.url().includes('/api/assets/') && x.status() === 200) served++; });
await p.goto(`${B}/library/read/?id=${ids[0]}`, { waitUntil: 'load' }); await p.waitForTimeout(4000);
const count = await p.evaluate(() => document.querySelector('#pdf-page-count')?.textContent.trim() || '');
res(served === 0 && !/^[1-9]/.test(count), `anonymous reader renders nothing (served ${served}, at ${new URL(p.url()).pathname})`);
await b.close(); log(`summary: ${fails} FAIL`); writeFileSync(OUT, lines.join('\n') + '\n'); process.exit(fails ? 1 : 0);
