// Local-only verification; uses existing external tooling, never an installed production dependency.
import { writeFileSync, mkdirSync } from 'node:fs';
const { chromium } = await import(process.env.PSU_BROWSER_MODULE);
const base = process.env.PSU_BROWSER_BASE || 'http://127.0.0.1:8811';
const out = new URL(process.env.PSU_BROWSER_OUT || './evidence/', import.meta.url);
mkdirSync(out, { recursive: true });
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
for (const width of [320, 375, 768, 1440, 1920]) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
  await context.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === '/api/home' ? { announcements: [], homepage: {} } : [] });
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  for (const theme of ['light', 'dark']) {
    await page.goto(base);
    if (await page.locator('html').getAttribute('data-bs-theme') !== theme) {
      if (width < 1200) await page.getByRole('button', { name: 'Toggle navigation' }).click();
      await page.locator('#theme-toggle').click();
    }
    await page.reload();
    await page.evaluate(() => document.fonts.ready);
    check(`${width}/${theme} theme persists`, await page.locator('html').getAttribute('data-bs-theme') === theme);
    check(`${width}/${theme} exact H1`, (await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim() === 'Pass Your PSU Finance Exam Faster.');
    check(`${width}/${theme} no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    check(`${width}/${theme} hero image loaded`, await page.locator('.home-hero-img').evaluate(e => e.complete && e.naturalWidth > 0));
    check(`${width}/${theme} reduced motion`, await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length === 0));
    check(`${width}/${theme} no unsupported visible claims`, !/130\+|instant answers|real exam pattern/.test(await page.locator('main').innerText()));
    await page.addScriptTag({ path: process.env.PSU_AXE_SCRIPT });
    const axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa','wcag22aa'] } });
      return { violations: r.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), incomplete: r.incomplete.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) };
    });
    check(`${width}/${theme} axe WCAG 2.2 AA`, axe.violations.length === 0, JSON.stringify(axe));
    const contrast = await page.evaluate(() => {
      const rgb = s => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const luminance = c => c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s,v,i) => s + v * [.2126,.7152,.0722][i], 0);
      const ratio = (a,b) => { const x = luminance(a), y = luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); };
      const cases = [
        ['.site-nav .nav-link', getComputedStyle(document.querySelector('.site-nav')).backgroundColor],
        ['.brand-text, .brand-tagline', getComputedStyle(document.querySelector('.site-nav')).backgroundColor],
        ['.home-audience, .home-hero-summary, .home-hero-title span', getComputedStyle(document.querySelector('.home-hero')).backgroundColor],
        ['.home-why .home-kicker, #why-heading', getComputedStyle(document.querySelector('.home-why')).backgroundColor],
        ['.home-points li', getComputedStyle(document.querySelector('.home-points li')).backgroundColor],
        ['.home-cta h2, .home-cta p, .home-cta .link-light', 'rgb(20,48,90)'],
        ['.site-footer p, .site-footer a, .site-footer h2', getComputedStyle(document.querySelector('.site-footer')).backgroundColor],
      ];
      return cases.flatMap(([selector,bg]) => [...document.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().height > 0).map(e => {
        const style = getComputedStyle(e), color = rgb(style.color), background = rgb(bg);
        // The blurred home-why photograph has 3.5% opacity; test both extreme pixel colours.
        const backgrounds = e.closest('.home-why') ? [0,255].map(v => background.map(c => c*.965+v*.035)) : [background];
        const value = Math.min(...backgrounds.map(b => ratio(color,b)));
        const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
        return { selector, ratio: Number(value.toFixed(2)), pass: value >= (large ? 3 : 4.5) };
      }));
    });
    check(`${width}/${theme} computed contrast review`, contrast.every(c => c.pass), JSON.stringify({ minimum: Math.min(...contrast.map(c => c.ratio)), failures: contrast.filter(c => !c.pass) }));
    if ([375,1440].includes(width)) await page.screenshot({ path: new URL(`${width}-${theme}.png`, out).pathname, fullPage: true });
  }
  await page.goto(base);
  await page.evaluate(() => window.PSUHomeContent.apply(document, { hero: { heroText: Object.fromEntries(['line1','line2','tag1','tag2','tag3','feature1','feature2','feature3','feature4'].map(k => [k, 'x'.repeat(40)])) } }));
  check(`${width} longest CMS words fit`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check(`${width} CMS text stays inside hero`, await page.evaluate(() => { const hero = document.querySelector('.home-hero-content').getBoundingClientRect(); return [...document.querySelectorAll('[data-hero-text]')].every(e => { const r = e.getBoundingClientRect(); return r.left >= hero.left && r.right <= hero.right && r.bottom <= hero.bottom; }); }));
  if (width === 375) {
    await page.goto(base);
    await page.keyboard.press('Tab');
    check('keyboard skip link', await page.evaluate(() => document.activeElement.textContent === 'Skip to main content'));
    await page.keyboard.press('Enter');
    check('skip link focuses main', await page.locator('main').evaluate(e => e === document.activeElement));
    await page.locator('.navbar-toggler').focus();
    await page.keyboard.press('Enter');
    check('keyboard mobile menu opens', await page.locator('.navbar-toggler').getAttribute('aria-expanded') === 'true');
    await page.locator('#theme-toggle').focus();
    check('visible keyboard focus', await page.locator('#theme-toggle').evaluate(e => getComputedStyle(e).outlineStyle !== 'none'));
    check('mobile touch targets', await page.locator('.navbar-toggler, #theme-toggle, .home-actions a').evaluateAll(es => es.every(e => { const r = e.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; })));
  }
  if (width === 1440) {
    await page.goto(base);
    const links = await page.locator('a[href^="/"]').evaluateAll(es => [...new Set(es.map(e => e.getAttribute('href')))]);
    for (const href of links) { const r = await page.request.get(base + href); check(`local link ${href}`, r.status() === 200); }
    const primary = page.getByRole('link', { name: 'Try Free AAI Question Sets', exact: true });
    check('one hero free-AAI CTA', await primary.count() === 1);
    check('bottom signup CTA destination', await page.getByRole('link', { name: 'Create Your Free Account', exact: true }).getAttribute('href') === '/accounts/signup/');
    check('bottom courses CTA destination', await page.getByRole('link', { name: 'Explore Courses', exact: true }).getAttribute('href') === '/courses/');
    const mainText = await page.locator('main').innerText();
    check('paid courses not promoted', mainText.includes('No paid courses or prices are available yet.') && !mainText.includes('View Courses and Prices'));
    check('proposed aptitude coverage qualified', mainText.includes('Planned — not yet included in the e-book:') && mainText.includes('Corporate Accounting — planned; not in the e-book yet'));
    check('upcoming scoring qualified', mainText.includes('they are not an interactive or scored test'));
    check('hero secondary CTA destination', await page.getByRole('link', { name: 'See All Courses', exact: true }).getAttribute('href') === '/courses/');
    check('mock tests labelled Coming Soon', await page.getByRole('link', { name: 'Mock Tests (Coming Soon)', exact: true }).getAttribute('href') === '/mock-tests/');
    check('hero login link', await page.locator('.home-hero-note a').getAttribute('href') === '/accounts/login/');
    await primary.first().click();
    check('AAI CTA navigates to real catalogue', new URL(page.url()).pathname === '/courses/aai-junior-executive/model-question-sets/');
    check('AAI catalogue communicates free access', /free/i.test(await page.locator('main').innerText()));
    await page.goto(base + '/accounts/login/');
    check('login route renders form', await page.locator('input[type=email]').count() > 0);
    await page.goto(base);
    await page.evaluate(() => window.PSUHomeContent.apply(document, { hero: { heroText: { line1: 'Owner edited heading' } }, 'mock-tests': { availability: 'coming-soon', title: 'Owner card' } }));
    check('CMS text editing', await page.locator('[data-hero-text=line1]').innerText() === 'Owner edited heading');
    check('CMS unavailable state has no link', await page.locator('[data-module=mock-tests]').evaluate(e => e.tagName === 'DIV' && !e.hasAttribute('href') && e.textContent.includes('Coming Soon')));
    await page.evaluate(() => window.PSUHomeContent.apply(document, { hero: { heroText: null } }));
    check('CMS clearing restores revised copy', await page.locator('[data-hero-text=line1]').innerText() === 'Pass Your PSU Finance');
    await page.evaluate(() => window.PSUHomeContent.apply(document, { hero: { heroText: Object.fromEntries(['line1','line2','tag1','tag2','tag3','feature1','feature2','feature3','feature4'].map(k => [k, 'x'.repeat(40)])) } }));
    check('long CMS content does not overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await context.close();
}

// Check the default motion path separately from the reduced-motion matrix above.
for (const width of [375, 1440]) {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'no-preference' });
  await context.route('**/api/**', route => route.fulfill({ json: new URL(route.request().url()).pathname === '/api/home' ? { announcements: [], homepage: {} } : [] }));
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.waitForTimeout(800);
  check(`${width} default motion settles`, await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length === 0));
  const session = await context.newCDPSession(page);
  const tree = await session.send('Accessibility.getFullAXTree');
  check(`${width} accessibility tree exposes exact H1`, tree.nodes.some(n => n.role?.value === 'heading' && n.name?.value === 'Pass Your PSU Finance Exam Faster.' && !n.ignored));
  check(`${width} accessibility tree exposes primary CTA`, tree.nodes.some(n => n.role?.value === 'link' && n.name?.value === 'Try Free AAI Question Sets' && !n.ignored));
  await context.close();
}
check('no browser JavaScript exceptions', errors.length === 0, JSON.stringify(errors));
await browser.close();
const summary = { passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length, environment: 'Local Chrome, API responses stubbed; no live sign-in or deployment', results };
writeFileSync(new URL('browser-results.json', out), JSON.stringify(summary, null, 2));
console.log(`TOTAL ${summary.passed} PASS ${summary.failed} FAIL`);
process.exitCode = summary.failed ? 1 : 0;
