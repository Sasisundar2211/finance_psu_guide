// D50 owner acceptance (D49 checks plus Content Manager), READ ONLY. A real Chrome window opens; YOU sign in. This script never sees or types the password,
// saves nothing and stores no PDF bytes. Signing in here ends your session on other devices (single active session, D20).
import { chromium } from 'playwright-core';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
const B = process.env.BASE || 'https://financepsuguide.com'; const axe = readFileSync(process.env.AXE, 'utf8');
const OUT = new URL('../evidence/d50/post/owner-check.txt', import.meta.url).pathname;
const lines = []; let fails = 0; const log = (s) => { lines.push(s); console.log(s); };
const res = (ok, name, detail = '') => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const until = async (page, fn, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn).catch(() => false)) return; await new Promise((r) => setTimeout(r, 1000)); } throw new Error(what); };
const rendered = () => /^[1-9]/.test(document.querySelector('#pdf-page-count')?.textContent.trim() || '');
const profile = mkdtempSync(join(tmpdir(), 'psu-owner-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: false, viewport: { width: 1366, height: 800 } });
try {
  const p = ctx.pages()[0] || await ctx.newPage();
  log(`# D50 owner check ${new Date().toISOString()} ${B}`);
  await p.goto(`${B}/accounts/login/`);
  console.log('\n>>> Sign in with the OWNER account in the Chrome window. You have 30 minutes.\n');
  await until(p, () => { try { return !!localStorage.getItem('psu.session') && !location.pathname.startsWith('/accounts/'); } catch { return false; } }, 1800000, 'no owner sign-in within 30 minutes, nothing was checked');
  // Content Manager: opened and read; forms are typed into but never submitted, so nothing is saved.
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await p.waitForTimeout(2000);
  res(new URL(p.url()).pathname === '/dashboard/' && await p.locator('[data-auth="owner"]').first().isVisible().catch(() => false), 'owner dashboard opens; Admin link shown');
  await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await until(p, () => document.querySelectorAll('#tabs [data-tab]').length > 0 && !document.getElementById('tabs').hidden, 30000, 'tabs');
  const tabs = await p.locator('#tabs [data-tab]:visible').allTextContents(); res(tabs.length === 10, `all 10 Content Manager tabs (${tabs.length})`);
  for (const t of ['courses', 'resources', 'papers', 'practice', 'mocks', 'blog', 'announcements', 'homepage', 'students', 'analytics']) { await p.locator(`[data-tab="${t}"]`).click(); await p.waitForTimeout(2500); const bad = await p.locator('#view .alert-danger, #view .alert-secondary').count(); await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length}:${x.nodes[0].target})`)); res(bad === 0 && v.length === 0, `tab ${t} loads, axe ${v.join(' ') || 0}`); }
  res(await p.evaluate(() => document.getElementById('toasts')?.getAttribute('aria-live')) === 'polite', 'notification live region ready');
  await p.keyboard.press('Control+k'); res(await p.locator('dialog.command-menu').evaluate((d) => d.open), 'Ctrl K opens the command menu');
  await p.keyboard.type('blog'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500); res(p.url().endsWith('#blog') && await p.evaluate(() => document.activeElement.name) === 'title', 'command menu starts a new post (nothing saved)');
  await p.locator('#view form').first().locator('[name=title]').fill('Unsaved acceptance text'); await p.waitForTimeout(700);
  const dk = await p.evaluate(() => ({ s: Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length, l: Object.keys(localStorage).filter((k) => /draft/.test(k)).length })); res(dk.s === 1 && dk.l === 0, 'draft held in this tab only, nothing submitted');
  await p.locator('#view form').first().locator('[name=title]').fill(''); await p.waitForTimeout(700); await p.evaluate(() => { window.onbeforeunload = null; });
  p.on('dialog', (d) => d.accept());
  await p.setViewportSize({ width: 375, height: 812 }); await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await until(p, () => !document.getElementById('tabs').hidden, 30000, 'tabs'); await p.waitForTimeout(1500); const ov = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); res(ov <= 0, `Content Manager at 375 px, overflow ${ov}`); await p.setViewportSize({ width: 1366, height: 800 });
  // Follow each label from the signed-in list, so the check covers the entry point D49 changed, not just the reader URL.
  await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(4000);
  const hrefs = await p.evaluate(() => [...document.querySelectorAll('main a')].filter((e) => e.textContent.trim() === 'Read on Website').map((e) => e.getAttribute('href')));
  const uniq = [...new Set(hrefs)];
  res(uniq.length === 26, `signed-in Study Materials shows "Read on Website" for every document`, `${hrefs.length} links, ${uniq.length} documents`);
  res((await p.evaluate(() => [...document.querySelectorAll('main a, main button')].filter((e) => /download|print/i.test(e.textContent)).length)) === 0, 'signed-in list has no Download or Print control');
  let opened = 0; const bad = []; let controls = 0; let cached = 0; let foreign = 0;
  for (const href of uniq) {
    let pdf = null; const on = (r) => { if (r.url().includes('/pdf') && r.url().includes('/api/assets/') && r.request().method() === 'GET') pdf = r; };
    p.on('response', on); await p.goto(B + href, { waitUntil: 'load' });
    await until(p, rendered, 60000, 'render').catch(() => {});
    const ok = await p.evaluate(rendered);
    controls += await p.evaluate(() => [...document.querySelectorAll('main a, main button')].filter((e) => /download|print/i.test(e.textContent)).length);
    if (!pdf || !/no-store|private/i.test(pdf.headers()['cache-control'] || '')) cached++;
    if (pdf && new URL(pdf.url()).origin !== new URL(B).origin) foreign++;
    if (pdf && pdf.status() === 200 && /pdf/.test(pdf.headers()['content-type'] || '') && ok) opened++; else bad.push(`${href.slice(-8)}:${pdf ? pdf.status() : 0}:${ok}`);
    p.off('response', on);
  }
  res(opened === 26, `owner opens every document through its label: ${opened}/26`, bad.join(' '));
  res(controls === 0, 'reader has no Download or Print control', `${controls} found`);
  res(cached === 0, 'PDF responses are private or no-store', `${cached} not`);
  res(foreign === 0, 'PDF comes only from the authorized same-origin endpoint', `${foreign} elsewhere`);
  await p.goto(B + uniq[0], { waitUntil: 'load' }); await until(p, rendered, 60000, 'render').catch(() => {});
  const refused = await p.evaluate(() => ['p', 's'].map((key) => { const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }); document.dispatchEvent(e); return e.defaultPrevented; }));
  res(refused.every(Boolean), 'Ctrl+P and Ctrl+S are refused', refused.join(','));
  const menu = await p.evaluate(() => { const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); document.querySelector('canvas').dispatchEvent(e); return e.defaultPrevented; });
  res(menu, 'canvas context menu ("Save image as") is refused');
  await p.emulateMedia({ media: 'print' }); const printed = await p.locator('canvas').first().isVisible(); await p.emulateMedia({ media: 'screen' });
  res(!printed, 'print stylesheet hides the rendered page');
  const store = await p.evaluate(async () => ({ caches: (await caches.keys()).length, sw: (await navigator.serviceWorker.getRegistrations()).length, idb: (await indexedDB.databases()).map((d) => d.name), large: Object.keys(localStorage).filter((k) => localStorage.getItem(k).length > 4096).length }));
  res(store.caches === 0 && store.sw === 0 && store.large === 0 && !store.idb.some((n) => /pdf/i.test(n)), 'no PDF in Cache Storage, service worker, localStorage or IndexedDB', JSON.stringify(store));
  await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  res(v.length === 0, 'reader has no axe violations at 1366px', v.join(',') || '0');
  await p.setViewportSize({ width: 375, height: 812 }); await p.reload({ waitUntil: 'load' }); await until(p, rendered, 60000, 'render').catch(() => {}); await p.waitForTimeout(800);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await p.evaluate(axe); const v2 = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  res(over <= 0 && v2.length === 0, 'reader at 375px: no page overflow, no axe violations', `overflow ${over}, axe ${v2.join(',') || 0}`);
  await p.setViewportSize({ width: 1366, height: 800 });
  await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(3000);
  await p.evaluate(axe); const v3 = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`));
  res(v3.length === 0, 'signed-in Study Materials has no axe violations', v3.join(',') || '0');
  res(await p.locator('#theme-toggle').isHidden() && await p.evaluate(() => document.documentElement.dataset.bsTheme) === 'light', 'signed in: light theme, toggle hidden');
  res(await p.evaluate(() => localStorage.getItem('psu.recent')) === null, 'signed in: recently viewed stored nothing');
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  const toggler = p.locator('.navbar-toggler:visible'); if (await toggler.count()) await toggler.click();
  await p.locator('#nav-signout').click({ timeout: 10000 }); await p.waitForTimeout(3000);
  res(await p.evaluate(() => !localStorage.getItem('psu.session') && Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length === 0), 'logout clears the session marker and drafts');
  const afterAdmin = await ctx.newPage(); await afterAdmin.goto(`${B}/admin/`, { waitUntil: 'load' }); await afterAdmin.waitForTimeout(3000); res(new URL(afterAdmin.url()).pathname.startsWith('/accounts/login'), 'after logout the Content Manager returns to login'); await afterAdmin.close();
  const after = await ctx.newPage(); let served = 0; after.on('response', (x) => { if (x.url().includes('/api/assets/') && x.status() === 200) served++; });
  await after.goto(B + uniq[0], { waitUntil: 'load' }); await after.waitForTimeout(4000);
  res(served === 0 && !(await after.evaluate(rendered)), 'after logout the same reader link shows nothing', `served ${served}, at ${new URL(after.url()).pathname}`);
} catch (e) { fails++; log(`FAIL script stopped: ${String(e.message).split('\n')[0].slice(0, 180)}`); }
finally {
  log(`summary: ${fails} FAIL`); writeFileSync(OUT, lines.join('\n') + '\n');
  await ctx.close(); rmSync(profile, { recursive: true, force: true });
}
