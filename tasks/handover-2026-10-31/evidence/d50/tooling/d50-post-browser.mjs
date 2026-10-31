// D50 post-deploy, anonymous, READ ONLY: each public feature on real production content, plus axe in dark. No sign-in, no writes.
// Run after the release with d49-public.mjs (labels, PDF refusals, light axe) and owner-d49.mjs (owner PDFs, logout).
import { chromium } from 'playwright-core'; import { readFileSync, writeFileSync } from 'node:fs';
const B = process.env.BASE || 'https://financepsuguide.com'; const axe = readFileSync(process.env.AXE, 'utf8');
const lines = []; let fails = 0; const log = (s) => { lines.push(s); console.log(s); }; const res = (ok, s) => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
log(`# D50 post-deploy browser ${new Date().toISOString()} ${B}`);
const b = await chromium.launch({ channel: 'chrome', headless: true }); const c = await b.newContext({ viewport: { width: 1366, height: 800 } }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 90))); const csp = []; p.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text().slice(0, 120)); });
await p.goto(`${B}/`, { waitUntil: 'load' }); res(await p.evaluate(() => document.documentElement.dataset.bsTheme) === 'light', 'theme defaults to light');
await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(2500);
const rows = () => p.evaluate(() => [...document.querySelectorAll('#library .list-group-item:not(.fw-semibold)')].filter((e) => e.offsetParent).length);
const all = await rows(); await p.locator('#library-search').fill('auditing'); const some = await rows(); res(all > 0 && some > 0 && some < all, `library search on real content: ${all} → ${some}`); await p.locator('#library-search').fill('');
res(await p.locator('.skeleton-grid').isHidden(), 'skeleton gone after load');
await p.reload({ waitUntil: 'load' }); await p.waitForTimeout(2500); res((await p.evaluate(() => Object.keys(sessionStorage))).every((k) => /^psu\.swr:\/api\/(catalog|courses|blog|mock-tests)$/.test(k)), 'only public lists in sessionStorage');
await p.goto(`${B}/refund-policy/`, { waitUntil: 'load' }); res(await p.locator('.reading-toc-list a').count() === await p.locator('article.legal h2').count(), 'policy contents lists every section');
await p.evaluate(() => scrollTo({ top: 99999, behavior: 'instant' })); await p.waitForTimeout(300); res(await p.locator('.back-to-top').isVisible(), 'back to top appears');
await p.locator('#theme-toggle').click(); res(await p.evaluate(() => document.documentElement.dataset.bsTheme) === 'dark', 'dark mode switches on');
for (const [w, h] of [[375, 812], [768, 1024], [1366, 800]]) { await p.setViewportSize({ width: w, height: h }); for (const path of ['/', '/courses/', '/library/', '/courses/aai-junior-executive/model-question-sets/', '/mock-tests/', '/blog/', '/accounts/login/', '/refund-policy/']) { await p.goto(B + path, { waitUntil: 'load' }); await p.waitForTimeout(1200); const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`)); res(over <= 0 && !v.length, `dark ${w}px ${path} overflow ${over} axe ${v.join(',') || 0}`); } }
res(errs.length === 0, `no script errors ${errs.join(' | ')}`); res(csp.length === 0, `no CSP violations ${csp.join(' | ')}`);
await b.close(); log(`summary: ${fails} FAIL`); writeFileSync(new URL('../evidence/d50/post-browser.txt', import.meta.url).pathname, lines.join('\n') + '\n'); process.exit(fails ? 1 : 0);
