// Anonymous, READ ONLY: mobile and desktop layout on production, plus the password control. No sign-in.
import { chromium } from 'playwright-core';
const B = process.env.BASE || 'https://financepsuguide.com'; let fails = 0;
const res = (ok, s) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
const b = await chromium.launch({ channel: 'chrome', headless: true });
for (const width of [375, 768, 1366]) {
  const c = await b.newContext({ viewport: { width, height: 800 } }); const p = await c.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 80)));
  for (const path of ['/', '/library/', '/accounts/login/', '/accounts/signup/', '/refund-policy/']) {
    const r = await p.goto(B + path, { waitUntil: 'load' }); await p.waitForTimeout(800);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    res(r.status() === 200 && over <= 0, `${width}px ${path} ${r.status()} overflow ${over}`);
  }
  res(errs.length === 0, `${width}px no script errors ${errs.join(' | ')}`);
  await p.goto(`${B}/accounts/login/`); const t = p.locator('[data-toggle-password]').first();
  if (await t.count()) { const before = await t.textContent(); await t.click(); res(before.trim() === 'Show' && (await t.textContent()).trim() === 'Hide', `${width}px Show password toggles`); } else res(false, `${width}px Show password control missing`);
  await c.close();
}
await b.close(); console.log(`summary: ${fails} FAIL`); process.exit(fails ? 1 : 0);
