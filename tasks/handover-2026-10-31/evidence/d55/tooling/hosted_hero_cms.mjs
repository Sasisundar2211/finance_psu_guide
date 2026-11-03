// cms-dev only. The owner edits Highlight 1 through the real Homepage tab (real Worker, Neon dev), the public homepage shows it
// inside the interactive tile, the tile still opens its preview, then the owner restores the original. USERS=<json [owner]> OUT=<dir>
import { chromium } from 'playwright-core'; import { readFileSync, mkdirSync } from 'node:fs';
const B = 'https://cms-dev.finance-psu-guide.pages.dev', OUT = process.env.OUT; mkdirSync(OUT, { recursive: true }); const [owner] = JSON.parse(readFileSync(process.env.USERS, 'utf8')); let fails = 0;
// Public reads are cached in the Worker for about 90 s (lib/cms/http.mjs), so a change is polled for up to 120 s, never assumed.
const seen = async (want) => { for (let i = 0; i < 24; i++) { const x = await b.newContext(); const v = await x.newPage(); await v.goto(`${B}/`, { waitUntil: 'load' }); await v.waitForTimeout(1500); const t = await v.$eval('[data-hero-text="feature1"]', (e) => e.textContent.trim()); await x.close(); if (t === want) return [t, i * 5]; await new Promise((r) => setTimeout(r, 5000)); } return [null, 120]; };
const res = (ok, s) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${s}`); }; const WORDS = 'Owner edit, D58 test';
const b = await chromium.launch({ channel: 'chrome', headless: true }); const c = await b.newContext({ viewport: { width: 1366, height: 800 } }); const p = await c.newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 90)));
await p.goto(`${B}/accounts/login/`, { waitUntil: 'load' }); await p.fill('input[type=email], input[name=email]', owner.email); await p.fill('input[type=password]', owner.password); await p.click('form button[type=submit]'); await p.waitForURL(/\/(dashboard|admin)\//, { timeout: 30000 });
const hero = async () => { await p.goto(`${B}/admin/#homepage`, { waitUntil: 'load' }); await p.click('button[data-tab="homepage"]'); await p.waitForSelector('input[name="feature1"]', { timeout: 20000 }); };
await hero(); await p.fill('input[name="feature1"]', WORDS); await p.getByRole('button', { name: 'Save banner text' }).click(); await p.waitForTimeout(2500);
const [t, after] = await seen(WORDS); res(t === WORDS, `the owner's text appears inside the interactive tile after ${after} s: "${t}"`);
const pub = await b.newContext({ viewport: { width: 1366, height: 800 } }); const v = await pub.newPage(); await v.goto(`${B}/`, { waitUntil: 'load' }); await v.waitForTimeout(1500);
res(await v.$eval('.home-hero-feature[data-preview="study"] [data-hero-text="feature1"]', (e) => e.textContent.trim()) === WORDS, 'the text is inside the study tile button');
await v.click('.home-hero-feature[data-preview="study"]'); res(await v.$eval('[data-hero-panel="study"]', (e) => !e.hidden), 'the edited tile still opens its preview');
await v.screenshot({ path: `${OUT}/hosted-owner-text.png` }); await pub.close();
await hero(); await p.fill('input[name="feature1"]', ''); await p.getByRole('button', { name: 'Save banner text' }).click(); await p.waitForTimeout(2500);
const [t2, after2] = await seen('Comprehensive Study Material'); res(t2 === 'Comprehensive Study Material', `restoring returns the shipped wording after ${after2} s: "${t2}"`);
res(errs.length === 0, `no script errors on the owner page ${errs.join(' | ')}`); await b.close(); console.log(`summary: ${fails} FAIL`); process.exit(fails ? 1 : 0);
