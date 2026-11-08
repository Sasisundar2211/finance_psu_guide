// Local preview only. Reports layout/interaction assertions to a localhost evidence collector; not shipped.
(async function () {
  const results = [], errors = [];
  window.addEventListener('error', event => errors.push(event.message));
  const test = (name, pass, detail) => results.push({ name, pass: Boolean(pass), ...(detail ? { detail } : {}) });
  const pause = () => new Promise(resolve => setTimeout(resolve, 400));
  await document.fonts.ready;
  await pause();
  const visible = element => element.getBoundingClientRect().width > 1 && element.getBoundingClientRect().height > 1 && getComputedStyle(element).visibility !== 'hidden';
  const box = element => element.getBoundingClientRect();
  const noOverflow = () => document.documentElement.scrollWidth <= innerWidth;
  const columns = selector => getComputedStyle(document.querySelector(selector)).gridTemplateColumns.split(' ').length;
  const small = innerWidth < 768;
  const bigText = document.documentElement.style.fontSize === '125%';
  test('no horizontal overflow', noOverflow());
  if (document.documentElement.dataset.qaProfile === 'owner')
    test('owner navigation fixture active', document.querySelector('[data-auth="owner"]').hidden === false
      && [...document.querySelectorAll('[data-auth="out"]')].every(e => e.hidden));
  const navContainer = document.querySelector('.site-nav .container');
  const rightEdge = box(navContainer).right - parseFloat(getComputedStyle(navContainer).paddingRight);
  test('navigation stays within content edge', [...document.querySelectorAll('.site-nav a,.site-nav button')].filter(visible).every(e => box(e).right <= rightEdge + 1));
  const brand = document.querySelector('.navbar-brand');
  test('brand label remains inside its tap target', [...brand.children].every(e => box(e).right <= box(brand).right + 1));
  if (small) {
    for (const selector of ['.promo-grid', '.home-points', '.subject-groups', '.package-row'])
      test(`single column ${selector}`, columns(selector) === 1);
    const footer = [...document.querySelectorAll('.site-footer .row > *')];
    test('single-column footer', footer.every(e => Math.abs(box(e).width - box(footer[0]).width) < 1));
  }
  const primary = [...document.querySelectorAll('main .btn-gold')];
  test('one primary CTA', primary.length === 1 && primary[0].textContent.trim() === 'Try Free AAI Question Sets');
  test('primary destination preserved', primary[0]?.getAttribute('href') === '/courses/aai-junior-executive/model-question-sets/');
  if (!bigText) test('primary CTA fully above fold', box(primary[0]).bottom <= innerHeight && box(primary[0]).top >= 0,
    { top: box(primary[0]).top, bottom: box(primary[0]).bottom, viewport: innerHeight });
  test('primary CTA at least 56px', box(primary[0]).height >= 56);
  const tooSmall = [...document.querySelectorAll('a,button')].filter(visible).filter(e => box(e).height < 44 || box(e).width < 44)
    .map(e => ({ text: e.textContent.trim().slice(0, 55), height: box(e).height, width: box(e).width }));
  test('visible link/button targets at least 44px', tooSmall.length === 0, tooSmall);
  const tinyText = [...document.querySelectorAll('main p,.promo-sub,.home-points li,.subject-group li,.package-list li')]
    .filter(visible).filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.className);
  test('reading text at least 16px', tinyText.length === 0, tinyText);
  const rgb = color => (color.match(/[\d.]+/g) || []).slice(0,3).map(Number);
  const luminance = color => color.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v+.055)/1.055)**2.4; }).reduce((sum,v,i) => sum+v*[.2126,.7152,.0722][i],0);
  const contrast = element => {
    let parent = element;
    while (parent && (getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)' || getComputedStyle(parent).backgroundColor === 'transparent')) parent = parent.parentElement;
    const a = luminance(rgb(getComputedStyle(element).color)), b = luminance(rgb(parent ? getComputedStyle(parent).backgroundColor : 'rgb(255,255,255)'));
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  };
  const contrasts = [...document.querySelectorAll('.promo-sub,.home-hero-summary,.home-hero-note,.subject-group > p,.subject-group li,.home-why > .container > p,.package-text > p')].filter(visible).map(e => ({ text:e.textContent.trim().slice(0,45), ratio:Number(contrast(e).toFixed(2)) }));
  test('reading text contrast at least 7:1', contrasts.every(e => e.ratio >= 7), contrasts.filter(e => e.ratio < 7));
  const clipped = [...document.querySelectorAll('main h1,main h2,main h3,main p,main li')].filter(visible).filter(e => {
    for (let parent=e.parentElement; parent && parent.tagName!=='MAIN'; parent=parent.parentElement) {
      if (['hidden','clip'].includes(getComputedStyle(parent).overflowY) && getComputedStyle(parent).display!=='contents'
          && (box(e).bottom>box(parent).bottom+1 || box(e).top<box(parent).top-1)) return true;
    } return false;
  }).map(e=>e.textContent.trim().slice(0,55));
  test('reading content is not clipped', clipped.length===0, clipped);
  test('hero artwork loaded', document.querySelector('.home-hero-img').complete && document.querySelector('.home-hero-img').naturalWidth > 0);
  test('coming-soon modules remain non-links', [...document.querySelectorAll('.promo-soon')].every(e => e.tagName === 'DIV' && !e.hasAttribute('href')));
  test('all nine CMS slots still inside hero', document.querySelectorAll('.home-hero [data-hero-text]').length === 9);
  const button = document.querySelector('.navbar-toggler');
  if (visible(button)) {
    button.click(); await pause();
    test('menu opens', button.getAttribute('aria-expanded') === 'true' && document.querySelector('#main-nav').classList.contains('show'));
    test('open menu no horizontal overflow', noOverflow());
    const links = [...document.querySelectorAll('#main-nav a,#main-nav button')].filter(visible);
    test('menu targets at least 48px', links.every(e => box(e).height >= 48));
    button.click(); await pause();
    test('menu closes', button.getAttribute('aria-expanded') === 'false');
  }
  primary[0].focus();
  test('CTA keyboard focus', document.activeElement === primary[0] && getComputedStyle(primary[0]).outlineStyle !== 'none');
  primary[0].blur();
  const original = Object.fromEntries([...document.querySelectorAll('.home-hero [data-hero-text]')].map(e => [e.dataset.heroText,e.textContent]));
  window.PSUHomeContent.apply(document, { hero: { heroText: Object.fromEntries(Object.keys(original).map(k => [k, 'W'.repeat(40)])) } });
  test('40-character CMS values applied', [...document.querySelectorAll('.home-hero [data-hero-text]')].every(e => e.textContent === 'W'.repeat(40)));
  test('40-character CMS values do not overflow', noOverflow());
  window.PSUHomeContent.apply(document, { hero: { heroText: original } });
  const theme = document.documentElement.getAttribute('data-bs-theme');
  document.querySelector('#theme-toggle').click(); await pause();
  test('theme control works', document.documentElement.getAttribute('data-bs-theme') !== theme);
  document.querySelector('#theme-toggle').click(); await pause();
  test('theme restores', document.documentElement.getAttribute('data-bs-theme') === theme);
  window.scrollTo(0,document.body.scrollHeight); await pause();
  test('no floating back-to-top over reading content', ![...document.querySelectorAll('.back-to-top')].some(visible));
  test('no browser script errors', errors.length === 0, errors);
  window.scrollTo(0, 0);
  const result = { width: innerWidth, height: innerHeight, theme, bigText, profile: document.documentElement.dataset.qaProfile || 'public', results, failures: results.filter(x => !x.pass).length };
  await fetch('http://127.0.0.1:5833/results', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) });
  document.documentElement.dataset.ready = 'true';
})();
