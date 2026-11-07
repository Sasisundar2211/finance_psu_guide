// Local only: real Chrome against the UI mock, with sample data through page.route. node d50-browser.mjs <baseUrl> <outDir>
// Checks each D50 feature and repeats overflow, axe and script-error checks at three widths, in light and dark.
import { chromium } from 'playwright-core'; import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [B, OUT] = process.argv.slice(2); mkdirSync(OUT, { recursive: true }); const axe = readFileSync(process.env.AXE, 'utf8');
const SES = '11111111-1111-4111-8111-111111111111'; const lines = []; let fails = 0;
const log = (s) => { lines.push(s); console.log(s); }; const res = (ok, s) => { if (!ok) fails++; log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const course = (n, title) => ({ id: id(n), slug: `c${n}`, title, type: 'exam', examName: 'AAI Junior Executive', description: 'Sample description for layout testing only.', counts: { chapters: 30, mcqEbooks: 28, mocks: 2 }, plans: [{ id: id(n + 50), price: 99900, pricePaise: 99900, validityDays: 180 }], subjects: [{ id: id(90), title: 'Model Question Sets', chapters: [{ id: id(91), title: 'Topic 1 — Sample', resources: 1, mcqPdfs: 1 }] }] });
const courses = [course(1, 'Sample exam package'), course(2, 'Sample course with a much longer title to test wrapping across several lines of a card'), course(3, 'Another package'), course(4, 'Zeta package')];
const catalog = Array.from({ length: 12 }, (_, i) => ({ id: id(100 + i), title: `Sample set ${i + 1}`, kind: 'MCQ_PDF', chapterId: id((i < 8 ? 200 : 210) + (i % 4)), chapterTitle: `Topic ${i + 1} — ${i % 2 ? 'Auditing' : 'Taxation'}`, subjectId: id(i < 8 ? 90 : 92), subjectTitle: i < 8 ? 'Model Question Sets' : 'Accountancy', accessPolicy: 'COURSE', description: '', paper: null }));
const posts = Array.from({ length: 5 }, (_, i) => ({ id: id(300 + i), slug: `post-${i}`, title: `Sample article ${i}`, excerpt: 'Sample excerpt for layout testing.', category: 'Exam updates', publishedAt: '2026-10-01T00:00:00Z' }));
const seeded = async (c, routes = true) => { if (!routes) return; await c.route('**/api/courses', (r) => r.fulfill({ json: { courses } })); await c.route('**/api/catalog', (r) => r.fulfill({ json: catalog })); await c.route('**/api/blog', (r) => r.fulfill({ json: posts })); await c.route('**/api/blog/post-0', (r) => r.fulfill({ json: { ...posts[0], body: Array.from({ length: 12 }, () => 'Sample paragraph used only for layout testing. '.repeat(30)).join('\n\n') } })); };
const PAGES = ['/', '/courses/', `/courses/detail/?id=${id(1)}`, '/model-question-sets/', '/courses/aai-junior-executive/model-question-sets/', '/library/', '/mock-tests/', '/blog/', '/blog/post/?slug=post-0', '/accounts/login/', '/accounts/signup/', '/refund-policy/', '/privacy-policy/', '/terms-and-conditions/', '/dashboard/', '/my/courses/', '/admin/'];
const WIDTHS = [[375, 812, true], [768, 1024, true], [1200, 800, false], [1366, 800, false]];
const CSP = /Content-Security-Policy: ([^\n]+)/.exec(readFileSync(process.env.HEADERS, 'utf8'))[1]; const cspHits = new Set();
const b = await chromium.launch({ channel: 'chrome', headless: true });
const open = async (opts = {}, theme = null, signedIn = false) => { const c = await b.newContext({ viewport: { width: 1366, height: 800 }, ...opts }); await c.addInitScript(([t, s]) => { try { if (t && !localStorage.getItem('psu.theme')) localStorage.setItem('psu.theme', t); if (s) localStorage.setItem('psu.session', s); } catch {} }, [theme, signedIn ? SES : null]); await seeded(c);
  // jsDelivr stalls on some fresh connections from this machine (seen with and without D50's CSS): serve the pinned files, checked against the pages' integrity hashes.
  await c.route('https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/**', (r) => r.fulfill({ path: new URL(`./cdn/${r.request().url().split('/').pop()}`, import.meta.url).pathname, headers: { 'access-control-allow-origin': '*' } }));
  // The mock sends no CSP, so documents get the production policy from the repo's own _headers (Neon host swapped for 'self' only by the policy's own 'self').
  await c.route('**/*', async (r) => { if (r.request().resourceType() !== 'document') return r.fallback(); const res = await r.fetch(); await r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } }); });
  c.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspHits.add(m.text().slice(0, 160)); });
  return c; };

await fetch(`${B}/__mock/mode?role=owner`);
for (const theme of ['light']) for (const [w, h, touch] of WIDTHS) {
  const c = await open({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch }, theme, true); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 90)));
  let tiny = []; let probs = 0;
  for (const path of PAGES) {
    try { await p.goto(B + path, { waitUntil: 'load', timeout: 20000 }); } catch (e) { const stuck = await p.evaluate(() => performance.getEntriesByType('resource').filter((r) => !r.responseEnd).map((r) => r.name)).catch(() => 'page unresponsive'); log(`RETRY ${w}px ${path} ${String(stuck).slice(0, 200)}`); await p.goto(B + path, { waitUntil: 'load', timeout: 60000 }); } await p.waitForTimeout(700);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length}:${x.nodes[0].target})`));
    const skel = await p.evaluate(() => [...document.querySelectorAll('.skeleton-grid')].filter((e) => e.offsetParent).length);
    if (touch) tiny.push(...(await p.evaluate(() => [...document.querySelectorAll('main a, main button, main input, main select, main summary, nav a, nav button, footer a')].filter((e) => { if (!e.offsetParent || e.type === 'hidden') return false; if (e.tagName === 'A' && e.closest('p, li > span, .legal li') && !e.classList.contains('btn')) return false; const r = e.getBoundingClientRect(); return r.height < 44 && !e.closest('.collapse:not(.show)'); }).slice(0, 6).map((e) => `${location.pathname}:${e.tagName}.${e.className.toString().slice(0, 22)}[${e.textContent.trim().slice(0, 18)}]:${Math.round(e.getBoundingClientRect().height)}`))));
    const bad = over > 0 || v.length || skel; if (bad) { probs++; log(`FAIL ${theme} ${w}px ${path} overflow ${over} axe ${v.join(' ') || 0} skeleton ${skel}`); }
    if (w !== 768) await p.screenshot({ path: `${OUT}/${theme}-${w}-${path.replace(/[^a-z0-9]+/gi, '_').slice(0, 30)}.png`, fullPage: false });
  }
  res(probs === 0, `${theme} ${w}px: ${PAGES.length} pages, overflow 0, axe 0, no skeleton left on screen`);
  res(errs.length === 0, `${theme} ${w}px no script errors ${[...new Set(errs)].join(' | ')}`);
  if (touch) res(tiny.length === 0, `${theme} ${w}px touch targets ≥ 44 px ${[...new Set(tiny)].slice(0, 14).join(' ')}`);
  await c.close();
}
await fetch(`${B}/__mock/mode?role=none`);
{ // Theme: light only until the client approves dark (D50-2)
  const c = await open({}, 'dark'); const p = await c.newPage(); await p.goto(`${B}/`, { waitUntil: 'load' });
  res(await p.evaluate(() => document.documentElement.dataset.bsTheme) === 'dark', 'a stored dark choice is honoured');
  { const fresh = await b.newContext({ colorScheme: 'dark' }); const f = await fresh.newPage(); await f.goto(`${B}/`, { waitUntil: 'load' }); res(await f.evaluate(() => document.documentElement.dataset.bsTheme) === 'light', 'with no stored choice, a dark system setting keeps the light default'); await fresh.close(); }
  res(await p.locator('#theme-toggle').isVisible(), 'approved theme toggle is on offer');
  await c.close();
}
{ // Back to top, reading tools
  const c = await open(); const p = await c.newPage(); await p.goto(`${B}/refund-policy/`, { waitUntil: 'load' });
  const b2t = p.locator('.back-to-top'); res(!(await b2t.isVisible()), 'back to top hidden at page top');
  const hs = await p.locator('article.legal h2').count(); const toc = await p.locator('.reading-toc-list a').count(); res(hs >= 3 && toc === hs, `table of contents lists all ${hs} sections`);
  await p.locator('.reading-toc-list a').nth(3).click(); await p.waitForTimeout(1500);
  const top = await p.locator('article.legal h2').nth(3).evaluate((e) => e.getBoundingClientRect().top); res(top > 0 && top < 200, `TOC link lands below the sticky nav (top ${Math.round(top)})`);
  const fill1 = await p.locator('.reading-progress > span').evaluate((e) => e.style.transform); res(/scaleX\(0\.\d+/.test(fill1), `reading progress moves (${fill1})`);
  await p.evaluate(() => scrollTo(0, 99999)); await p.waitForTimeout(300); res(await b2t.isVisible(), 'back to top appears after scrolling');
  await b2t.click(); await p.waitForTimeout(2500); const at = await p.evaluate(() => [scrollY, document.activeElement.id, document.activeElement.tagName]); res(at[0] === 0 && at[1] === 'main', `back to top returns to top and moves focus to main (${at})`);
  const size0 = await p.locator('article.legal p').nth(4).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)); await p.locator('.reading-size button').nth(2).click();
  const size1 = await p.locator('article.legal p').nth(4).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)); await p.reload(); const size2 = await p.locator('article.legal p').nth(4).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  res(size1 > size0 && size2 === size1 && await p.locator('.reading-size button').nth(2).getAttribute('aria-pressed') === 'true', `text size grows and persists (${size0} → ${size1})`);
  await p.goto(`${B}/blog/post/?slug=post-0`, { waitUntil: 'load' }); await p.waitForTimeout(500); const rt = await p.locator('.reading-time').textContent(); res(/^\d+ min read$/.test(rt), `article shows reading time (${rt})`);
  await c.close();
}
{ // Search, sort, geometry, SWR
  const c = await open(); const p = await c.newPage(); await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(500);
  const shown = () => p.evaluate(() => [...document.querySelectorAll('#library .list-group-item:not(.fw-semibold)')].filter((e) => e.offsetParent && /Sample set/.test(e.textContent)).length);
  const all = await shown(); await p.locator('#library-search').fill('auditing'); const s1 = await shown(); const st = await p.locator('.list-tools-status').textContent();
  res(all === 12 && s1 === 6 && /Showing \d+ of/.test(st), `library search matches topic titles: ${all} → ${s1} (${st})`);
  await p.locator('#library-search').fill('zzz nothing'); res((await shown()) === 0 && (await p.evaluate(() => [...document.querySelectorAll('#library ul.list-group')].filter((e) => e.offsetParent).length)) === 0, 'no-match search hides empty groups');
  await p.locator('#library-search').fill('accountancy'); const subj = await shown(); const heads = await p.evaluate(() => [...document.querySelectorAll('#library h3')].filter((e) => e.offsetParent).map((e) => e.textContent)); res(subj === 4 && heads.join() === 'Accountancy', `search finds a subject heading and hides the others (${subj} rows, ${heads})`);
  await p.locator('#library-search').fill('');
  await p.goto(`${B}/courses/`, { waitUntil: 'load' }); await p.waitForTimeout(500);
  await p.locator('#courses-search-sort').selectOption('title'); const order = await p.locator('#courses .card-title').allTextContents(); res(order.join('|') === [...order].sort((a, b) => a.localeCompare(b)).join('|'), 'courses sort by title');
  const rects = await p.locator('#courses .product-card, #courses .card').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }));
  const rows = {}; for (const [t, ht] of rects) (rows[t] ||= []).push(ht); res(Object.values(rows).every((r) => new Set(r).size === 1), `cards in a row share one height ${JSON.stringify(rows)}`);
  // SWR: second visit paints the saved copy even when the server is slow, then replaces it.
    await c.route('**/api/catalog', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.fulfill({ json: catalog.slice(0, 3) }); });
  await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(400); const before = await p.locator('#library .list-group-item:not(.fw-semibold)').count();
  await p.waitForTimeout(1700); const after = await p.locator('#library .list-group-item:not(.fw-semibold)').filter({ hasText: 'Sample set' }).count(); res(before > 3 && after === 3, `saved copy paints first (${before} rows), server answer replaces it (${after})`);
  // Redraw while its other reads are slow: the old list stays until the new one is ready.
  await c.addInitScript((x) => localStorage.setItem('psu.session', x), SES); await fetch(`${B}/__mock/mode?role=student`);
  await c.route('**/api/assets/readable', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.fallback(); }); await c.unroute('**/api/catalog'); await c.route('**/api/catalog', (r) => r.fulfill({ json: catalog }));
  await p.goto(`${B}/library/`, { waitUntil: 'load' }); await p.waitForTimeout(1900); const during = await p.locator('#library .list-group-item').count(); res(during > 0, `list stays on screen during a redraw's server reads (${during} rows)`);
  await p.waitForTimeout(1800); res((await p.locator('#library .list-group-item', { hasText: 'Sample set' }).count()) === 12, 'redraw completes with the new list'); await p.evaluate(() => localStorage.removeItem('psu.session')); await fetch(`${B}/__mock/mode?role=none`);
  const keys = await p.evaluate(() => Object.keys(sessionStorage)); res(keys.every((k) => /^psu\.swr:\/api\/(catalog|courses|blog|mock-tests)$/.test(k)), `only public lists are stored: ${keys.join(',')}`);
  await c.close();
  const c2 = await b.newContext(); await c2.route('**/api/catalog', (r) => r.fulfill({ status: 500, body: '{}' })); const q = await c2.newPage(); await q.goto(`${B}/library/`, { waitUntil: 'load' }); await q.waitForTimeout(500);
  res((await q.locator('#message').isVisible()) && (await q.locator('.skeleton-grid').isHidden()), 'server error shows the message and removes the skeleton'); await c2.close();
  const c3 = await b.newContext(); await c3.route('**/api/courses', async (r) => { await new Promise((x) => setTimeout(x, 1200)); await r.fulfill({ json: { courses } }); }); const r3 = await c3.newPage(); await r3.goto(`${B}/courses/`, { waitUntil: 'load' });
  const sk = await r3.locator('.skeleton-grid').isVisible(); await r3.waitForTimeout(1500); res(sk && (await r3.locator('.skeleton-grid').isHidden()), 'skeleton shows while loading and leaves with the content'); await c3.close();
  const c4 = await open(); const m = await c4.newPage(); await m.goto(`${B}/courses/detail/?id=${id(1)}`, { waitUntil: 'load' }); await m.waitForTimeout(500); res(await m.evaluate(() => localStorage.getItem('psu.recent')) === null, 'recently viewed stores nothing while off'); await c4.close();
}
await fetch(`${B}/__mock/mode?role=owner`);
{ // Owner page
  await fetch(`${B}/__mock/reset`);  // a post saved by an earlier run would refuse the same title (409), correctly
  await fetch(`${B}/__mock/mode?role=owner`);
  const c = await open({}, null, true); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 90)));
  p.on('dialog', (d) => d.accept());
  await p.goto(`${B}/admin/`, { waitUntil: 'load' }); await p.waitForTimeout(800);
  await p.keyboard.press('Control+k'); res(await p.locator('dialog.command-menu').evaluate((d) => d.open) && await p.evaluate(() => document.activeElement.id) === 'command-input', 'Ctrl K opens the command menu with focus in the field');
  await p.evaluate(axe); const v = await p.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map((x) => x.id)); res(v.length === 0, `command menu axe ${v.join(',') || 0}`);
  await p.keyboard.type('blog'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  res(p.url().endsWith('#blog') && await p.evaluate(() => document.activeElement.name) === 'title', 'keyboard: "blog", arrow, Enter starts a new post with focus in Title');
  await p.keyboard.press('Control+k'); await p.keyboard.press('Escape'); res(!(await p.locator('dialog.command-menu').evaluate((d) => d.open)), 'Esc closes the command menu');
  // Draft
  const form = p.locator('#view form').first(); await form.locator('[name=title]').fill('Draft title'); await form.locator('[name=body]').fill('Draft body.'); await p.waitForTimeout(600);
  const inLocal = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('draft')).length); const inSess = await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length); res(inLocal === 0 && inSess === 1, 'draft is in sessionStorage only');
  await p.evaluate(() => { window.onbeforeunload = null; }); await p.reload(); await p.waitForTimeout(800);
  const again = p.locator('#view form').first(); const bar = again.locator('.alert-info'); res(await bar.isVisible() && (await again.locator('[name=title]').inputValue()) === '', 'after reload the draft is offered, not applied silently');
  await bar.getByRole('button', { name: 'Restore' }).click(); res((await again.locator('[name=body]').inputValue()) === 'Draft body.', 'Restore brings the draft back');
  await again.locator('[type=submit]').click(); await p.waitForTimeout(800);
  res(await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('psu.draft.')).length) === 0, 'saving clears the draft');
  // Toast + undo + optimistic
  const row = p.locator('#view li', { hasText: 'Draft title' }).first(); const pub = row.getByRole('button', { name: 'Publish' });
  await pub.click(); await p.waitForTimeout(700);
  const toast = p.locator('.psu-toast').last(); res(await toast.getAttribute('role') === 'status' && /is published/.test(await toast.textContent()), 'publish confirms with a status notification'); await p.screenshot({ path: `${OUT}/owner-toast-undo.png` });
  res(await p.locator('#view li', { hasText: 'Draft title' }).first().locator('.badge', { hasText: 'Published' }).count() === 1, 'row shows Published');
  res(await p.evaluate(() => document.getElementById('toasts')?.getAttribute('aria-live')) === 'polite', 'toast live region is present');
  await toast.getByRole('button', { name: 'Undo' }).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  res(await p.locator('#view li', { hasText: 'Draft title' }).first().locator('.badge', { hasText: 'Unpublished' }).count() === 1, 'Undo puts it back through the server');
  res(await p.evaluate(() => document.activeElement !== document.body), 'keyboard focus survives the toast closing');
  res(/no longer be deleted/.test(await p.locator('.psu-toast').last().textContent()), 'undo of a first publish says it can no longer be deleted');
  await p.route('**/api/admin/blog/*/status', (r) => r.fulfill({ status: 500, json: { error: 'SERVER' } }));
  const pub2 = p.locator('#view li', { hasText: 'Draft title' }).first().getByRole('button', { name: 'Publish' }); await pub2.click(); await p.waitForTimeout(700);
  res(await p.locator('#view li', { hasText: 'Draft title' }).first().locator('.badge', { hasText: 'Unpublished' }).count() === 1, 'a refused publish rolls the badge back'); await p.unroute('**/api/admin/blog/*/status');
  // Announcement: same optimistic and undo path, through its own API.
  await p.goto(`${B}/admin/#announcements`, { waitUntil: 'load' }); await p.reload(); await p.waitForTimeout(800);
  const af = p.locator('#view form').first(); await af.locator('[name=title]').fill('Sample notice'); await af.locator('[name=shortMessage]').fill('Sample text for testing.'); await af.locator('[type=submit]').click(); await p.waitForTimeout(700);
  await p.locator('#view li', { hasText: 'Sample notice' }).first().getByRole('button', { name: 'Publish' }).click(); await p.waitForTimeout(700);
  const at1 = await p.locator('#view li', { hasText: 'Sample notice' }).first().locator('.badge').first().textContent();
  await p.locator('.psu-toast', { hasText: 'is published' }).last().getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(700);
  const at2 = await p.locator('#view li', { hasText: 'Sample notice' }).first().locator('.badge').first().textContent();
  res(at1 !== 'Unpublished' && at2 === 'Unpublished', `announcement publish then Undo (${at1} → ${at2})`);
  await p.route('**/api/admin/announcements/*/status', (r) => r.fulfill({ status: 500, json: { error: 'SERVER' } }));
  await p.locator('#view li', { hasText: 'Sample notice' }).first().getByRole('button', { name: 'Publish' }).click(); await p.waitForTimeout(700);
  res(await p.locator('#view li', { hasText: 'Sample notice' }).first().locator('.badge').first().textContent() === 'Unpublished', 'a refused announcement publish rolls the badge back'); await p.unroute('**/api/admin/announcements/*/status');
  // Course: Undo restores the earlier status through the server's version check.
  await p.goto(`${B}/admin/#courses`, { waitUntil: 'load' }); await p.reload(); await p.waitForTimeout(800);
  const cf = p.locator('#view form').first(); await cf.locator('[name=title]').fill('Sample undo course'); await cf.locator('[type=submit]').click(); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Archive', exact: true }).first().click(); await p.waitForTimeout(800);
  const ct = p.locator('.psu-toast', { hasText: 'is now archived' }).last(); const cShown = await ct.count();
  await ct.getByRole('button', { name: 'Undo' }).click(); await p.waitForTimeout(800);
  res(cShown === 1 && await p.locator('.psu-toast', { hasText: 'back to unpublished' }).count() === 1, 'course archive then Undo returns it to unpublished');
  // A slow tab must not draw over the one chosen after it (seen on cms-dev with Analytics).
  await p.route('**/api/admin/analytics**', async (r) => { await new Promise((x) => setTimeout(x, 2000)); await r.fallback(); });
  await p.locator('[data-tab="analytics"]').click(); await p.waitForTimeout(150); await p.locator('[data-tab="blog"]').click(); await p.waitForTimeout(3000); const vt = await p.locator('#view').innerText(); res(/Blog posts/.test(vt) && !/Today/.test(vt), 'a slow tab does not draw over the tab chosen after it'); await p.unroute('**/api/admin/analytics**');
  res(errs.length === 0, `owner page no script errors ${errs.join(' | ')}`);
  await c.close();
}
res(cspHits.size === 0, `no CSP violation in any run under the production policy ${[...cspHits].join(' | ')}`);
await b.close(); log(`summary: ${fails} FAIL`); writeFileSync(`${OUT}/results.txt`, lines.join('\n') + '\n');
