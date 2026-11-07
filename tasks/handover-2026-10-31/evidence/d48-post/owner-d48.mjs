// D48 owner acceptance, READ ONLY. A real Chrome window opens; YOU sign in. This script never sees or types the password,
// saves nothing in the Content Manager and stores no PDF bytes. It writes aggregate results to evidence/d47-auth/.
// Signing in here ends your session on other devices (single active session, D20).
import { chromium } from 'playwright-core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const B = process.env.BASE || 'https://financepsuguide.com';
const OUT = process.env.OUT || new URL('../evidence/d48-post/owner-browser-check.txt', import.meta.url).pathname;
const lines = []; let fails = 0, unknown = 0;
const log = (s) => { lines.push(s); console.log(s); };
const res = (ok, name, detail = '') => { if (ok === null) unknown++; else if (!ok) fails++; log(`${ok === null ? 'UNKNOWN' : ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
// Production CSP has no 'unsafe-eval', which page.waitForFunction needs, so poll with page.evaluate. A navigation mid-poll throws; retry.
const until = async (page, fn, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn).catch(() => false)) return; await new Promise((r) => setTimeout(r, 1000)); } throw new Error(what); };
const profile = mkdtempSync(join(tmpdir(), 'psu-owner-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: false, viewport: { width: 1366, height: 800 } });
try {
  const p = ctx.pages()[0] || await ctx.newPage();
  log(`# Owner browser check ${new Date().toISOString()} ${B}`);
  await p.goto(`${B}/accounts/login/`);
  console.log('\n>>> Sign in with the OWNER account in the Chrome window. You have 10 minutes.\n');
  await until(p, () => { try { return !!localStorage.getItem('psu.session') && !location.pathname.startsWith('/accounts/'); } catch { return false; } }, 600000, 'no owner sign-in within 10 minutes, nothing was checked');
  await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await p.waitForTimeout(3000);
  const tabs = await p.locator('#tabs [data-tab]:visible').allTextContents();
  res(tabs.length >= 8, 'owner reaches Content Manager', tabs.join(', '));
  res(tabs.includes('Homepage'), 'Homepage tab present on D48');
  // Opens the tab and reads it; no form is submitted, so production content is unchanged.
  await p.locator('[data-tab="homepage"]').click();
  await until(p, () => document.querySelectorAll('[data-slot]').length >= 5, 20000, 'slots').catch(() => {});
  const slots = await p.locator('[data-slot]').count();
  res(slots === 5, 'Homepage tab lists 5 slots', `${slots} found`);
  const saves = await p.locator('[data-slot] button[type=submit], [data-slot] form').count();
  res(saves > 0, 'Homepage slots show edit controls', `${saves} found`);
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await p.waitForTimeout(3000);
  res(new URL(p.url()).pathname === '/dashboard/', 'owner dashboard opens');
  const catalog = await p.evaluate(async () => (await fetch('/api/catalog')).json());
  const ids = [...new Set(JSON.stringify(catalog).match(/"id":"[0-9a-f-]{36}"/g) || [])].map((s) => s.slice(6, -1));
  const assets = Array.isArray(catalog) ? catalog.map((a) => a.id).filter(Boolean) : ids;
  log(`INFO catalog lists ${assets.length} documents`);
  let opened = 0; const bad = []; let controls = 0; let cached = 0;
  for (const id of assets) {
    let pdf = null;
    const onResponse = (r) => { if (r.url().includes(`/api/assets/${id}/pdf`) && r.request().method() === 'GET') pdf = r; };
    p.on('response', onResponse);
    await p.goto(`${B}/library/read/?id=${encodeURIComponent(id)}`, { waitUntil: 'load' });
    // Wait for the document itself: a canvas has a default width before anything is drawn, so only a filled page count proves a render.
    await until(p, () => /^[1-9]/.test(document.querySelector('#pdf-page-count')?.textContent.trim() || ''), 60000, 'render').catch(() => {});
    const canvas = await p.evaluate(() => /^[1-9]/.test(document.querySelector('#pdf-page-count')?.textContent.trim() || ''));
    controls += await p.evaluate(() => [...document.querySelectorAll('main a, main button')].filter((e) => /download|print/i.test(e.textContent)).length);
    const status = pdf ? pdf.status() : 0; const type = pdf ? (pdf.headers()['content-type'] || '') : '';
    if (!pdf || !/no-store|private/i.test(pdf.headers()['cache-control'] || '')) cached++;
    if (status === 200 && /pdf/.test(type) && canvas) opened++; else bad.push(`${id.slice(0, 8)}:${status}:${canvas ? 'rendered' : 'not-rendered'}`);
    p.off('response', onResponse);
  }
  res(assets.length > 0 && opened === assets.length, `owner opens every published PDF: ${opened}/${assets.length}`, bad.join(' '));
  res(controls === 0, 'no Download or Print control in the reader', `${controls} found`);
  res(cached === 0, 'PDF responses are private or no-store', `${cached} not`);
  if (assets[0]) {
    await p.goto(`${B}/library/read/?id=${assets[0]}`, { waitUntil: 'load' }); await p.waitForTimeout(2500);
    const names = await p.locator('main button, main a').allTextContents();
    const label = (re) => names.some((t) => re.test(t)) || false;
    const aria = await p.evaluate(() => [...document.querySelectorAll('main button, main a')].map((e) => `${e.title} ${e.getAttribute('aria-label')}`).join(' '));
    res(/zoom/i.test(names.join(' ') + aria) || label(/\+/), 'reader has zoom');
    res(/full ?screen/i.test(names.join(' ') + aria), 'reader has fullscreen');
    res(/next|prev|page/i.test(names.join(' ') + aria), 'reader has page navigation');
  }
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  const toggler = p.locator('.navbar-toggler:visible'); if (await toggler.count()) await toggler.click();
  await p.locator('#nav-signout').click({ timeout: 10000 }); await p.waitForTimeout(3000);
  const after = await ctx.newPage();
  const r = await after.goto(`${B}/admin/`, { waitUntil: 'load' }); await after.waitForTimeout(3000);
  res(new URL(after.url()).pathname.startsWith('/accounts/login'), 'after logout the Content Manager redirects to login', `${r.status()} ${new URL(after.url()).pathname}`);
  if (assets[0]) {
    let served = 0;
    after.on('response', (x) => { if (x.url().includes('/api/assets/') && x.status() === 200) served++; });
    await after.goto(`${B}/library/read/?id=${assets[0]}`, { waitUntil: 'load' }); await after.waitForTimeout(4000);
    const shown = await after.evaluate(() => { const c = document.querySelector('canvas'); return !!(c && c.width > 0); });
    res(served === 0 && !shown, 'after logout the reader shows no PDF', `served ${served}, rendered ${shown}, at ${new URL(after.url()).pathname}`);
  }
} catch (e) { fails++; log(`FAIL script stopped: ${String(e.message).split('\n')[0].slice(0, 180)}`); }
finally {
  log(`summary: ${fails} FAIL, ${unknown} UNKNOWN`);
  writeFileSync(OUT, lines.join('\n') + '\n');
  await ctx.close(); rmSync(profile, { recursive: true, force: true });
  console.log(`\nResults: ${OUT}`);
}
