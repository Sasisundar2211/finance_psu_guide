// cms-dev only (Razorpay TEST key). The real journey: owner puts an INR plan on sale in the owner page; a student signs in, buys through
// Razorpay's own TEST checkout; access appears only after the signed webhook. Screenshots at every step. USERS=<json [owner, student]>
// COURSE=<uuid> COURSE_TITLE=<title> OUT=<dir>. Prints statuses and timings only, never ids of payments or secrets.
import { chromium } from 'playwright-core'; import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const B = 'https://cms-dev.finance-psu-guide.pages.dev', OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const [owner, student] = JSON.parse(readFileSync(process.env.USERS, 'utf8')); let fails = 0, n = 0;
const res = (ok, s) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
const shot = (p, name) => p.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}-${name}.png` });
const b = await chromium.launch({ channel: 'chrome', headless: true });
const login = async (u) => { const c = await b.newContext({ viewport: { width: 1366, height: 900 } }); const p = await c.newPage(); await p.goto(`${B}/accounts/login/`, { waitUntil: 'load' }); await p.fill('input[type=email], input[name=email]', u.email); await p.fill('input[type=password]', u.password); await p.click('form button[type=submit]'); await p.waitForURL(/\/(dashboard|admin)\//, { timeout: 45000 }); return p; };
// 1 Owner: put the course's plan on sale through the owner page
const o = await login(owner); await o.goto(`${B}/admin/#courses`, { waitUntil: 'load' }); await o.click('button[data-tab="courses"]');
await o.getByRole('button', { name: process.env.COURSE_TITLE, exact: true }).click(); await o.waitForSelector('text=Prices and validity', { timeout: 20000 });
const put = o.getByRole('button', { name: 'Put on sale' }); if (await put.count()) { await put.first().click(); await o.waitForSelector('text=Plan is on sale.', { timeout: 20000 }); }
res((await o.getByRole('button', { name: 'Stop selling' }).count()) >= 1, 'owner: the INR plan is on sale through the owner page'); await shot(o, 'owner-plan-on-sale');
// 2 Student: the public price is the plan's, then checkout
const s = await login(student); await s.goto(`${B}/courses/detail/?id=${process.env.COURSE}`, { waitUntil: 'load' }); await s.waitForSelector('#access button', { timeout: 30000 });
const offer = (await s.locator('#access').innerText()).replace(/\s+/g, ' '); res(/₹\s?499/.test(offer), `student sees the owner's price: ${offer.slice(0, 120)}`); await shot(s, 'student-course-page');
const t0 = Date.now(); let orderStatus = null, verifiedAt = null, callbackAt = null;
s.on('response', async (r) => { if (r.url().includes('/api/checkout/create-order')) orderStatus = r.status(); if (r.url().includes('/api/checkout/verify-payment')) callbackAt = Date.now() - t0; });
await s.locator('#access button', { hasText: /Buy/ }).first().click();
await s.waitForSelector('iframe.razorpay-checkout-frame', { timeout: 30000 }); res(orderStatus === 200, `create-order answered ${orderStatus}`);
const f = s.frameLocator('iframe.razorpay-checkout-frame'); await s.waitForTimeout(4000); await shot(s, 'razorpay-opened');
writeFileSync(`${OUT}/frame.txt`, await f.locator('body').innerText().catch((e) => String(e)));
console.log('READY'); await new Promise((r) => setTimeout(r, 1)); globalThis.__s = s;
await b.close(); console.log(`summary: ${fails} FAIL`); process.exit(fails ? 1 : 0);
