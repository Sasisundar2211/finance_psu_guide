// Local or hosted. BASE=<url> OUT=<dir> AXE=<axe.min.js> node pr28-interactions.mjs
// PR #28 hero previews in a real browser: every tile by click and keyboard, Escape and focus restore, sample answers,
// owner-edited text inside the buttons, reduced motion, overflow, axe with a preview open, both themes, script errors.
import { chromium } from 'playwright-core'; import { readFileSync, mkdirSync } from 'node:fs';
const B = process.env.BASE, OUT = process.env.OUT; mkdirSync(OUT, { recursive: true }); const AXE = readFileSync(process.env.AXE, 'utf8');
let fails = 0; const res = (ok, s) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
const KEYS = ['study', 'practice', 'exam', 'support'];
const OWNER = { feature1: 'Owner study words', feature2: 'Owner practice words', feature3: 'Owner exam words', feature4: 'Owner support words' };
const inPage = (p, fn, arg) => p.evaluate(fn, arg);
const axeHero = async (p) => { await p.addScriptTag({ content: AXE }); return inPage(p, async () => (await window.axe.run(document.querySelector('.home-hero'), { resultTypes: ['violations'] })).violations.map((x) => `${x.id}(${x.nodes.length})`)); };
const b = await chromium.launch({ channel: 'chrome', headless: true });
for (const theme of ['light', 'dark']) for (const [w, h] of [[320, 700], [390, 844], [820, 1180], [1440, 900]]) {
  const c = await b.newContext({ viewport: { width: w, height: h }, colorScheme: theme });
  await c.route('**/api/home', (r) => r.fulfill({ json: { announcements: [], homepage: { hero: { heroText: OWNER } } } }));
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 80))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 80)); });
  await p.goto(`${B}/`, { waitUntil: 'networkidle' }); await inPage(p, (t) => document.documentElement.setAttribute('data-bs-theme', t), theme);
  const tag = `${theme} ${w}px`;
  const texts = await p.$$eval('.home-hero-feature [data-hero-text]', (n) => n.map((x) => x.textContent.trim()));
  res(texts.join('|') === Object.values(OWNER).join('|'), `${tag} owner-edited feature text appears inside the four buttons`);
  for (const [i, k] of KEYS.entries()) {
    await p.click(`.home-hero-feature[data-preview="${k}"]`);
    const s = await inPage(p, (k) => ({ open: !document.getElementById('hero-feature-preview').hidden, shown: [...document.querySelectorAll('[data-hero-panel]')].filter((x) => !x.hidden).map((x) => x.dataset.heroPanel), exp: document.querySelector(`.home-hero-feature[data-preview="${k}"]`).getAttribute('aria-expanded'), lab: document.getElementById('hero-feature-preview').getAttribute('aria-labelledby'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }), k);
    res(s.open && s.shown.join() === k && s.exp === 'true' && s.lab === `hero-panel-title-${k}` && s.over <= 0, `${tag} click opens only ${k}, expanded, labelled, no overflow (${s.over})`);
    if (i === 1) { const v = await axeHero(p); res(v.length === 0, `${tag} axe on the hero with the practice preview open: ${v.join(',') || 0}`); }
  }
  await p.click('.home-hero-feature[data-preview="support"]'); res(await inPage(p, () => document.getElementById('hero-feature-preview').hidden), `${tag} clicking the open tile again closes it`);
  if (w === 1440 || w === 390) { await p.click('.home-hero-feature[data-preview="practice"]'); await p.screenshot({ path: `${OUT}/practice-${theme}-${w}.png` }); }
  res(errs.length === 0, `${tag} no script or CSP errors ${errs.join(' | ')}`); await c.close();
}
const c = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }); const p = await c.newPage(); await p.goto(`${B}/`, { waitUntil: 'networkidle' });
let reached = false; for (let i = 0; i < 40 && !reached; i++) { await p.keyboard.press('Tab'); reached = await inPage(p, () => document.activeElement?.dataset?.preview === 'practice'); }
res(reached, 'Tab reaches the practice tile');
const ring = await inPage(p, () => { const s = getComputedStyle(document.activeElement); return `${s.outlineStyle} ${s.outlineWidth}`; }); res(!/^none/.test(ring), `the keyboard-focused tile shows an outline (${ring})`);
await p.keyboard.press('Enter'); res(await inPage(p, () => document.activeElement?.id === 'hero-feature-preview'), 'Enter opens the preview and moves focus into it');
await p.keyboard.press('Escape'); res(await inPage(p, () => document.getElementById('hero-feature-preview').hidden && document.activeElement?.dataset?.preview === 'practice'), 'Escape closes it and returns focus to the tile');
await p.keyboard.press('Enter');
for (const [k, want] of [['credit', 'incorrect'], ['debit', 'correct']]) { await p.click(`[data-hero-choice="${k}"]`); const f = await inPage(p, () => { const x = document.getElementById('hero-quiz-feedback'); return { r: x.dataset.result, n: x.textContent.length, live: x.getAttribute('aria-live'), pressed: [...document.querySelectorAll('[data-hero-choice]')].map((y) => y.getAttribute('aria-pressed')).join() }; }); res(f.r === want && f.live === 'polite' && f.n > 10, `answer ${k}: ${want}, announced politely, pressed ${f.pressed}`); }
res(await inPage(p, () => /not an official exam question/i.test(document.querySelector('[data-hero-panel="practice"] .hero-preview-kicker').textContent)), 'the sample is labelled as not an official exam question');
await p.click('.hero-preview-close'); res(await inPage(p, () => document.getElementById('hero-feature-preview').hidden && document.activeElement?.dataset?.preview === 'practice'), 'the close button closes it and restores focus');
const anim = await inPage(p, () => [...document.querySelectorAll('.home-hero-feature, .hero-feature-preview, .hero-preview-surface, .home-hero-icon, .home-hero::before')].map((e) => { const s = getComputedStyle(e); return [e.className, s.animationName, s.transitionDuration]; }).filter(([, a, t]) => a !== 'none' || !/^0s(, 0s)*$/.test(t)));
res(anim.length === 0, `reduced motion: no animation or transition on the preview parts ${JSON.stringify(anim).slice(0, 160)}`);
const links = await inPage(p, () => [...document.querySelectorAll('[data-hero-panel] a')].map((a) => a.getAttribute('href'))); res(links.length > 0 && links.every((h) => h.startsWith('/') || h.startsWith('https://wa.me/') || h.startsWith('mailto:')), `every preview link is a site route, WhatsApp or mail: ${links.join(' ')}`);
await b.close(); console.log(`summary: ${fails} FAIL`); process.exit(fails ? 1 : 0);
