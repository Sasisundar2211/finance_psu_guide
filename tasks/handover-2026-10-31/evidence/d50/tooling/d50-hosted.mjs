// D50 on the real hosted stack: cms-dev Pages + Worker API + Neon phase9-development + R2. Never production.
// USERS = JSON outside the repo { owner:{email,password}, student:{email,password}, student2:{...} }. Throwaway accounts; passwords are never printed.
import { chromium } from 'playwright-core'; import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const B = process.env.BASE || 'https://cms-dev.finance-psu-guide.pages.dev'; if (/financepsuguide\.com/.test(B)) throw new Error('refused: production');
const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true }); const axe = readFileSync(process.env.AXE, 'utf8'); const U = JSON.parse(readFileSync(process.env.USERS, 'utf8'));
const TAG = `d50-${Date.now().toString(36)}`; const lines = []; let fails = 0; const log = (s) => { lines.push(s); console.log(s); }; const res = (ok, s) => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
const until = async (p, fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await p.evaluate(fn).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
const signIn = async (p, u) => { await p.goto(`${B}/accounts/login/`, { waitUntil: 'load' }); await p.locator('#email').fill(u.email); await p.locator('#password').fill(u.password); await p.locator('#login-form [type=submit]').click(); return until(p, () => !location.pathname.startsWith('/accounts/') && !!localStorage.getItem('psu.session')); };
const apiStatus = (p, path) => p.evaluate(async (x) => { const r = await window.PSU.apiFetch(x); return r ? r.status : 0; }, path);
const axeRun = async (p) => { await p.evaluate(axe); return p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length}:${x.nodes[0].target})`)); };
const b = await chromium.launch({ channel: 'chrome', headless: true }); const csp = new Set(); const errs = new Set();
const ctx = async (o = {}) => { const c = await b.newContext({ viewport: { width: 1366, height: 800 }, ...o }); await c.route('https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/**', (r) => r.fulfill({ path: new URL(`./cdn/${r.request().url().split('/').pop()}`, import.meta.url).pathname, headers: { 'access-control-allow-origin': '*' } })); c.on('page', (p) => { p.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.add(m.text().slice(0, 140)); }); p.on('pageerror', (e) => errs.add(e.message.slice(0, 120))); }); return c; };
log(`# D50 hosted ${new Date().toISOString()} ${B} tag ${TAG}`);

// ---- Anonymous: responsive, headers, refusal
const PUB = ['/', '/courses/', '/model-question-sets/', '/courses/aai-junior-executive/model-question-sets/', '/library/', '/mock-tests/', '/blog/', '/accounts/login/', '/accounts/signup/', '/refund-policy/', '/privacy-policy/', '/terms-and-conditions/'];
const r0 = await fetch(`${B}/`); const h = r0.headers; const policy = h.get('content-security-policy') || '';
res(/script-src 'self'/.test(policy) && !/unsafe-inline|unsafe-eval/.test(policy) && h.get('x-frame-options') === 'DENY' && h.get('x-content-type-options') === 'nosniff' && /noindex/.test(h.get('x-robots-tag') || ''), 'hosted CSP has no unsafe source; frame, nosniff and noindex headers set');
const cat = await (await fetch(`${B}/api/catalog`)).json(); log(`INFO dev catalog lists ${cat.length} documents`);
if (cat[0]) { const r = await fetch(`${B}/api/assets/${cat[0].id}/pdf`); res(r.status === 401 && !/pdf/.test(r.headers.get('content-type') || ''), `anonymous PDF refused (${r.status})`); const f = await fetch(`${B}/api/assets/${cat[0].id}/pdf`, { headers: { authorization: 'Bearer forged.token.value', 'x-psu-session': 'PSU01-forged' } }); res(f.status === 401, `forged bearer PDF refused (${f.status})`); }
for (const path of ['/api/admin/catalog', '/api/admin/blog', '/api/admin/homepage']) { const r = await fetch(B + path); res(r.status === 401, `anonymous ${path} refused (${r.status})`); }
const co = await fetch(`${B}/api/checkout/create-order`, { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ targetType: 'course', planId: '00000000-0000-4000-8000-000000000000' }) }); res([401, 503].includes(co.status), `anonymous checkout takes no order (${co.status})`);
for (const [w, ht, touch] of [[375, 812, true], [768, 1024, true], [1366, 800, false]]) {
  const c = await ctx({ viewport: { width: w, height: ht }, hasTouch: touch, isMobile: touch }); const p = await c.newPage(); let bad = [];
  for (const path of PUB) { const r = await p.goto(B + path, { waitUntil: 'load' }); const t0 = Date.now(); const gone = await until(p, () => ![...document.querySelectorAll('.skeleton-grid')].some((e) => e.offsetParent), 15000); const took = Date.now() - t0; if (took > 2000) log(`INFO ${w}px ${path} skeleton left after ${took} ms (${gone})`); await p.waitForTimeout(400); const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); const v = await axeRun(p); const sk = await p.evaluate(() => [...document.querySelectorAll('.skeleton-grid')].filter((e) => e.offsetParent).length); if (r.status() !== 200 || over > 0 || v.length || sk) bad.push(`${path} ${r.status()} overflow ${over} axe ${v} skeleton ${sk}`); if (['/', '/library/', '/courses/'].includes(path)) await p.screenshot({ path: `${OUT}/anon-${w}-${path.replace(/\W+/g, '_')}.png` }); }
  res(bad.length === 0, `${w}px ${PUB.length} public pages: 200, overflow 0, axe 0, no skeleton left ${bad.join(' | ')}`);
  res(await p.locator('#theme-toggle').isHidden() && await p.evaluate(() => document.documentElement.dataset.bsTheme) === 'light', `${w}px light theme, toggle hidden`);
  await c.close();
}

// ---- Student: login, permissions, single session, logout
{ const c = await ctx(); const p = await c.newPage();
  res(await signIn(p, U.student), 'student signs in through the real login page');
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  res(new URL(p.url()).pathname === '/dashboard/' && await p.locator('[data-auth="owner"]').first().isHidden(), 'student dashboard opens; Admin link hidden');
  for (const path of ['/api/admin/catalog', '/api/admin/blog', '/api/admin/homepage', '/api/admin/announcements']) res((await apiStatus(p, path)) === 403, `student ${path} refused by the server (403)`);
  await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await p.waitForTimeout(2500); res(await p.locator('#view').getByText('Owner access required').count() === 1 && await p.locator('#tabs').isHidden(), 'student sees "Owner access required", no tabs');
  if (cat[0]) { const st = await p.evaluate(async (id) => { const r = await window.PSU.apiFetch(`/api/assets/${id}/pdf`); return r ? r.status : 0; }, cat[0].id); res(st === 403 || st === 404, `student with no entitlement cannot read a course PDF (${st})`); }
  await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(2500); const stored = await p.evaluate(() => ({ s: Object.keys(sessionStorage), l: Object.keys(localStorage), copy: Object.keys(sessionStorage).filter((k) => k.startsWith('psu.swr:')).map((k) => sessionStorage.getItem(k)).join('') }));
  res(stored.s.filter((k) => k.startsWith('psu.swr:')).every((k) => /^psu\.swr:\/api\/(catalog|courses|blog|mock-tests)$/.test(k)) && !stored.copy.includes(U.student.email) && !/nonce|"token"|eyJ/.test(stored.copy), 'saved lists are public only: no email, token or nonce');
  res(!stored.l.some((k) => /draft|swr|pdf/i.test(k)), `localStorage holds no draft, list or PDF (${stored.l.join(',')})`);
  const v = await axeRun(p); res(v.length === 0, `signed-in library axe ${v.join(',') || 0}`);
  // D20: the newest login wins.
  const c2 = await ctx(); const q = await c2.newPage(); res(await signIn(q, U.student), 'same student signs in on a second device');
  await p.goto(`${B}/dashboard/`, { waitUntil: 'load' }); const moved = await until(p, () => /session_conflict/.test(location.search), 20000); res(moved, `first device loses access on its next request (${new URL(p.url()).pathname}${new URL(p.url()).search})`); await c2.close(); await c.close();
  const c3 = await ctx(); const r3 = await c3.newPage(); await signIn(r3, U.student); await r3.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await r3.waitForTimeout(800); await r3.locator('#nav-signout').click(); await until(r3, () => location.pathname.startsWith('/accounts/login'));
  await r3.goto(`${B}/dashboard/`, { waitUntil: 'load' }); await r3.waitForTimeout(2000); res(new URL(r3.url()).pathname.startsWith('/accounts/login') && await r3.evaluate(() => !localStorage.getItem('psu.session')), 'after logout the dashboard returns to login'); await c3.close();
}

// ---- Owner: real CMS writes on the development database
{ const c = await ctx(); const p = await c.newPage(); p.on('dialog', (d) => d.accept()); const title = `Test ${TAG}`;
  res(await signIn(p, U.owner), 'owner signs in through the real login page');
  await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await until(p, () => document.querySelectorAll('#tabs [data-tab]').length > 0 && !document.getElementById('tabs').hidden); const tabs = await p.locator('#tabs [data-tab]:visible').allTextContents(); res(tabs.length === 10, `all 10 Content Manager tabs (${tabs.length})`);
  for (const t of ['courses', 'resources', 'papers', 'practice', 'mocks', 'blog', 'announcements', 'homepage', 'students', 'analytics']) { await p.locator(`[data-tab="${t}"]`).click(); await p.waitForTimeout(1800); const alert = await p.locator('#view .alert-danger, #view .alert-secondary').count(); const v = await axeRun(p); res(alert === 0 && v.length === 0, `tab ${t} loads, axe ${v.join(' ') || 0}`); }
  await p.keyboard.press('Control+k'); res(await p.locator('dialog.command-menu').evaluate((d) => d.open), 'command menu opens'); await p.keyboard.type('blog'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(1800); res(p.url().endsWith('#blog') && await p.evaluate(() => document.activeElement.name) === 'title', 'command menu starts a new post');
  const form = p.locator('#view form').first(); await form.locator('[name=title]').fill(title); await form.locator('[name=body]').fill('Temporary text for the D50 hosted test.'); await p.waitForTimeout(700);
  const keys = await p.evaluate(() => ({ s: Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length, l: Object.keys(localStorage).filter((k) => /draft/.test(k)).length })); res(keys.s === 1 && keys.l === 0, 'draft saved to this tab only');
  await p.reload({ waitUntil: 'load' }); await until(p, () => !!document.querySelector('#view form .alert-info')); const again = p.locator('#view form').first(); await again.getByRole('button', { name: 'Restore' }).click(); res(await again.locator('[name=title]').inputValue() === title, 'draft restored after reload');
  await again.locator('[type=submit]').click(); const row = () => p.locator('#view li', { hasText: title }).first(); await until(p, () => !!document.querySelector('#view li[data-slug]')); await p.waitForTimeout(800); res(await row().count() === 1 && await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length) === 0, 'save reaches the server and clears the draft');
  // A real version conflict: the row on screen goes stale, the server refuses, the badge rolls back.
  const conflict = await p.evaluate(async (t) => { const list = await (await window.PSU.apiFetch('/api/admin/blog')).json(); const post = (list.posts || list).find((x) => x.title === t); const r = await window.PSU.apiFetch(`/api/admin/blog/${post.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: post.version, title: t, slug: post.slug, excerpt: 'changed elsewhere', category: '', body: post.body || 'Temporary text for the D50 hosted test.' }) }); return r.status; }, title);
  log(`INFO background edit for the conflict test answered ${conflict}`);
  await row().getByRole('button', { name: 'Publish' }).click(); await p.waitForTimeout(2200);
  res(await row().locator('.badge', { hasText: 'Unpublished' }).count() === 1 && await p.locator('.badge', { hasText: 'saving' }).count() === 0, `stale publish is refused by the version lock and the badge rolls back (background edit ${conflict})`);
  await p.locator('[data-tab="announcements"]').click(); await p.waitForTimeout(1200); await p.locator('[data-tab="blog"]').click(); await until(p, () => !!document.querySelector('#view li[data-slug]')); await p.waitForTimeout(600);
  await row().getByRole('button', { name: 'Publish' }).click(); await p.waitForTimeout(2500); const toast = p.locator('.psu-toast', { hasText: 'is published' }).last(); res(await toast.count() === 1 && await row().locator('.badge', { hasText: 'Published' }).count() === 1, 'publish confirmed by the server, status notification shown'); await p.screenshot({ path: `${OUT}/owner-published.png` });
  await toast.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(2500); res(await row().locator('.badge', { hasText: 'Unpublished' }).count() === 1, 'Undo reverses it through the server');
  // Course archive and Undo
  await p.locator('[data-tab="courses"]').click(); await p.waitForTimeout(1800); const cf = p.locator('#view form').first(); await cf.locator('[name=title]').fill(title); await cf.locator('[type=submit]').click(); await p.waitForTimeout(2500);
  await p.getByRole('button', { name: 'Archive', exact: true }).first().click(); await p.waitForTimeout(2500); const ct = p.locator('.psu-toast', { hasText: 'is now archived' }).last(); const had = await ct.count(); await ct.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(2500); res(had === 1 && await p.locator('.psu-toast', { hasText: 'back to unpublished' }).count() === 1, 'course archive then Undo returns it to unpublished');
  // Homepage is read only here.
  await p.locator('[data-tab="homepage"]').click(); await until(p, () => document.querySelectorAll('[data-slot]').length >= 5); res(await p.locator('[data-slot]').count() >= 5, 'Homepage tab lists its slots');
  // Drafts die with the login.
  await p.locator('[data-tab="announcements"]').click(); await p.waitForTimeout(1500); await p.locator('#view form').first().locator('[name=title]').fill('Unsaved text'); await p.waitForTimeout(700); res(await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length) === 1, 'announcement draft saved');
  await p.evaluate(() => window.PSU.signOut()); res(await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length) === 0, 'sign-out clears owner drafts');
  await p.goto('about:blank'); const after = await c.newPage(); await after.goto(`${B}/admin/`, { waitUntil: 'load' }); await after.waitForTimeout(2500); res(new URL(after.url()).pathname.startsWith('/accounts/login'), 'after logout the Content Manager returns to login'); await c.close();
  writeFileSync(`${OUT}/tag.txt`, TAG);
}
res(csp.size === 0, `no CSP violation on the hosted stack ${[...csp].join(' | ')}`); res(errs.size === 0, `no script errors ${[...errs].join(' | ')}`);
await b.close(); log(`summary: ${fails} FAIL`); writeFileSync(`${OUT}/results.txt`, lines.join('\n') + '\n'); process.exit(fails ? 1 : 0);
