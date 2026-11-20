// Local release acceptance; reuse the project's external Playwright/axe tooling, never production dependencies.
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const { chromium } = await import(process.env.PSU_BROWSER_MODULE);
const base = 'http://127.0.0.1:8813';
const out = new URL('./evidence/after/', import.meta.url);
mkdirSync(out, { recursive: true });
const results = [], incomplete = [], errors = [];
const check = (name, pass, detail) => { results.push({ name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) }); if (!pass) console.log('FAIL', name, JSON.stringify(detail)); };
const noReadingClip = page => page.evaluate(() => [...document.querySelectorAll('main h1,main h2,main h3,main p,main li')].every(e => {
 const r=e.getBoundingClientRect();if(r.width<=1||r.height<=1)return true;
 for(let p=e.parentElement;p&&p.tagName!=='MAIN';p=p.parentElement){const q=p.getBoundingClientRect();if(['hidden','clip'].includes(getComputedStyle(p).overflowY)&&(r.top<q.top-1||r.bottom>q.bottom+1))return false;}
 return true;
}));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
 for (const width of [320,375,768,1440,1920]) for (const theme of ['light','dark']) for (const scale of [100,200]) {
  const label = `${width}/${theme}/${scale}%`;
  const context = await browser.newContext({ viewport:{width,height:width<768?812:1000}, reducedMotion:'reduce' });
  await context.route('**/api/**', route => route.fulfill({ json: new URL(route.request().url()).pathname==='/api/home' ? {announcements:[],homepage:{}} : [] }));
  await context.addInitScript(({theme,scale}) => { localStorage.setItem('psu.theme',theme); document.addEventListener('DOMContentLoaded',()=>{document.documentElement.style.fontSize=scale+'%';}); },{theme,scale});
  const page = await context.newPage();
  page.on('pageerror',e=>errors.push(`${label}: ${e.message}`));
  await page.goto(base); await page.evaluate(()=>document.fonts.ready); await page.waitForTimeout(200);
  const pictures=page.locator('main img');
  for(let i=0;i<await pictures.count();i++){const image=pictures.nth(i);await image.scrollIntoViewIfNeeded();await image.evaluate(e=>e.decode());}
  await page.evaluate(()=>window.scrollTo(0,0));
  const imageMetrics=await page.locator('main img').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return{src:e.getAttribute('src'),loaded:e.complete&&e.naturalWidth>0,visible:r.width>1&&r.height>1,alt:e.alt,width:Number(e.getAttribute('width')),height:Number(e.getAttribute('height')),layoutRatio:r.width/r.height,fit:s.objectFit,filter:s.filter,mask:s.maskImage};}));
  check(label+' six original images visible and loaded',imageMetrics.length===6&&imageMetrics.every(i=>i.loaded&&i.visible&&i.alt.length>20),imageMetrics);
  check(label+' original image ratios without crop',imageMetrics.every(i=>Math.abs(i.layoutRatio-i.width/i.height)<.005&&i.fit==='contain'&&i.mask==='none'&&i.filter==='none'),imageMetrics);
  check(label+' four honest labelled image cards',await page.locator('.promo-link').evaluateAll(es=>es.length===4&&es.every((e,i)=>{const image=e.querySelector('picture'),badge=e.querySelector('.promo-badge');return image&&!image.hidden&&badge&&badge.compareDocumentPosition(image)&Node.DOCUMENT_POSITION_FOLLOWING&&badge.textContent.trim()===(i===0?'Available Now':'Coming Soon')&&(i===0||e.tagName==='DIV'&&!e.hasAttribute('href'));})));
  const metrics = await page.evaluate(() => {
   const visible=e=>e.getBoundingClientRect().width>1 && e.getBoundingClientRect().height>1 && getComputedStyle(e).visibility!=='hidden';
   const small=[...document.querySelectorAll('a,button')].filter(visible).filter(e=>{const r=e.getBoundingClientRect();return r.width<44 || r.height<44;}).map(e=>({text:e.textContent.trim(),w:e.offsetWidth,h:e.offsetHeight}));
   const clipped=[...document.querySelectorAll('main h1,main h2,main h3,main p,main li')].filter(visible).filter(e=>{for(let p=e.parentElement;p&&p.tagName!=='MAIN';p=p.parentElement){if(['hidden','clip'].includes(getComputedStyle(p).overflowY)){const r=e.getBoundingClientRect(),q=p.getBoundingClientRect();if(r.top<q.top-1||r.bottom>q.bottom+1)return true;}}return false;}).map(e=>e.textContent.trim().slice(0,60));
   const cta=document.querySelector('main .btn-gold').getBoundingClientRect();
   return {overflow:document.documentElement.scrollWidth>innerWidth,small,clipped,ctaBottom:cta.bottom,ctaHeight:cta.height,h:innerHeight,columns:['.promo-grid','.home-points','.subject-groups','.package-row'].map(s=>getComputedStyle(document.querySelector(s)).gridTemplateColumns.split(' ').length)};
  });
  check(label+' reflow',!metrics.overflow,metrics);
  check(label+' no clipped reading content',metrics.clipped.length===0,metrics.clipped);
  check(label+' 44px touch targets',metrics.small.length===0,metrics.small);
  if(width<768) check(label+' one column',metrics.columns.every(c=>c===1));
  check(label+' CTA at least56px',metrics.ctaHeight>=56);
  if(scale===100)check(label+' CTA above fold',metrics.ctaBottom<=metrics.h);
  check(label+' persisted theme',await page.locator('html').getAttribute('data-bs-theme')===theme);
  check(label+' exact approved H1',(await page.locator('h1').innerText()).replace(/\s+/g,' ').trim()==='Pass Your PSU Finance Exam Faster.');
  await page.addScriptTag({path:process.env.PSU_AXE_SCRIPT});
  const axe=await page.evaluate(async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return {violations:r.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))})),incomplete:r.incomplete.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))};});
  check(label+' axe WCAG2.2AA',axe.violations.length===0,axe.violations);
  const reviewed = await page.evaluate(items => {
   const rgb=s=>(s.match(/[\d.]+/g)||[]).slice(0,3).map(Number);
   const lum=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
   return items.flatMap(item=>item.nodes.map(node=>{
    const e=document.querySelector(node.target[0]);
    if(!e||item.id!=='color-contrast')return {target:node.target,pass:false,reason:'Unreviewed incomplete rule'};
    if(e.getAttribute('aria-hidden')==='true')return {target:node.target,pass:true,reason:'Decorative aria-hidden arrow; link has visible words'};
    const style=getComputedStyle(e);let p=e;
    while(p&&getComputedStyle(p).backgroundColor==='rgba(0, 0, 0, 0)')p=p.parentElement;
    let backgrounds=e.closest('.home-cta')?[[11,31,58],[20,48,90]]:[rgb(p?getComputedStyle(p).backgroundColor:'rgb(255,255,255)')];
    if(e.closest('.home-why'))backgrounds=backgrounds.flatMap(bg=>[0,255].map(v=>bg.map(c=>c*.965+v*.035)));
    const a=lum(rgb(style.color));const minimum=Math.min(...backgrounds.map(bg=>{const b=lum(bg);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05);}));
    const large=parseFloat(style.fontSize)>=24||(parseFloat(style.fontSize)>=18.66&&Number(style.fontWeight)>=700);
    return {target:node.target,pass:minimum>=(large?3:4.5),ratio:Number(minimum.toFixed(2)),reason:'Worst gradient endpoints or 3.5% photograph extrema; computed text size/weight'};
   }));
  },axe.incomplete);
  check(label+' manual incomplete contrast review',reviewed.every(r=>r.pass),reviewed);
  incomplete.push({label,items:axe.incomplete,reviewed});
  // Real keyboard input exercises browser focus behavior rather than dispatching synthetic DOM key events.
  await page.reload();await page.evaluate(()=>document.fonts.ready);
  await page.keyboard.press('Tab');
  check(label+' keyboard skip link',(await page.evaluate(()=>document.activeElement.textContent)).trim()==='Skip to main content');
  check(label+' focused skip touch target',await page.locator('a[href="#main"]').evaluate(e=>{const r=e.getBoundingClientRect();return r.width>=44&&r.height>=44;}));
  await page.keyboard.press('Enter');check(label+' skip focuses main',await page.locator('main').evaluate(e=>e===document.activeElement));
  if(width<1200){await page.locator('.navbar-toggler').focus();await page.keyboard.press('Enter');check(label+' keyboard menu opens',await page.locator('.navbar-toggler').getAttribute('aria-expanded')==='true');check(label+' expanded menu reflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
  await page.locator('.navbar-brand').focus();
  const visited=[];
  for(let n=0;n<60;n++){
   await page.keyboard.press('Tab');
   const focus=await page.evaluate(()=>{
    const e=document.activeElement;if(!e||e===document.body)return {end:true};
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    let p=e.parentElement;while(p && getComputedStyle(p).backgroundColor==='rgba(0, 0, 0, 0)')p=p.parentElement;
    const rgb=x=>(x.match(/[\d.]+/g)||[]).slice(0,3).map(Number);
    const lum=c=>c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
    // The closing section has a transparent-color gradient; test its lighter navy endpoint.
    const background=e.closest('.home-cta')?'rgb(20,48,90)':p?getComputedStyle(p).backgroundColor:'rgb(255,255,255)';
    const a=lum(rgb(s.outlineColor)),b=lum(rgb(background));
    const center=document.elementFromPoint(Math.min(innerWidth-1,Math.max(0,r.x+r.width/2)),Math.min(innerHeight-1,Math.max(0,r.y+r.height/2)));
    return {name:(e.textContent||e.getAttribute('aria-label')||e.title||'').trim(),ring:s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),unobscured:r.bottom>0&&r.top<innerHeight&&Boolean(center&&(center===e||e.contains(center))),href:e.getAttribute('href')};
   });
   if(focus.end)break;
   visited.push(focus);
  }
  check(label+' keyboard focus rings',visited.length>5&&visited.every(v=>v.ring&&v.ratio>=3),visited.filter(v=>!v.ring||v.ratio<3));
  check(label+' focus not obscured',visited.every(v=>v.unobscured),visited.filter(v=>!v.unobscured));
  check(label+' keyboard reaches CTA and footer',visited.some(v=>v.name==='Try Free AAI Question Sets')&&visited.some(v=>v.href==='/privacy-policy/'));
  // WCAG1.4.12 text spacing; keep overrides local and never ship them.
  await page.addStyleTag({content:'*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}'});
  check(label+' text spacing reflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  check(label+' text spacing no clipping',await noReadingClip(page));
  await page.reload();await page.evaluate(()=>document.fonts.ready);
  await page.evaluate(()=>window.PSUHomeContent.apply(document,{hero:{heroText:Object.fromEntries(['line1','line2','tag1','tag2','tag3','feature1','feature2','feature3','feature4'].map(k=>[k,'W'.repeat(40)]))}}));
  check(label+' maximum CMS reflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  check(label+' maximum CMS no clipping',await noReadingClip(page));
  check(label+' all9 CMS slots stay in hero',await page.locator('.home-hero [data-hero-text]').count()===9);
  if(scale===100){await page.reload();await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:new URL(`${width}-${theme}.png`,out).pathname,fullPage:true});await page.screenshot({path:new URL(`${width}-${theme}-viewport.png`,out).pathname});if([375,768,1440].includes(width)&&theme==='light')await page.locator('.promo-grid').screenshot({path:new URL(`${width}-four-tools.png`,out).pathname});}
  if(width===375&&theme==='light'&&scale===200){await page.reload();await page.screenshot({path:new URL('375-enlarged.png',out).pathname,fullPage:true});}
  await context.close(); console.log('CHECKED',label);
 }
 for(const width of [320,375,768,1440,1920]){
  const ctx=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});
  await ctx.route('**/api/**',r=>r.fulfill({json:[]}));
  await ctx.addInitScript(()=>{localStorage.setItem('psu.session','local-ui-fixture');localStorage.setItem('psu.owner','local-ui-fixture');document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.fontSize='200%');});
  const p=await ctx.newPage();await p.goto(base);await p.evaluate(()=>document.fonts.ready);
  check(width+' synthetic owner navigation active',await p.locator('[data-auth="owner"]').evaluate(e=>!e.hidden));
  if(width<1200)await p.locator('.navbar-toggler').click();
  check(width+' owner200% navigation reflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  check(width+' owner brand not squeezed',await p.locator('.navbar-brand').evaluate(e=>[...e.children].every(c=>c.getBoundingClientRect().right<=e.getBoundingClientRect().right+1)));
  await ctx.close();
 }
 const analytics=await browser.newContext();
 await analytics.route('**/api/**',r=>r.fulfill({json:[]}));
 await analytics.route('**/static/js/config.js',r=>r.fulfill({contentType:'application/javascript',body:'window.PSU_CONFIG=Object.freeze({dataApiUrl:"",analyticsCollection:true});'}));
 const prefs=await analytics.newPage();await prefs.goto(base);
 check('local enabled analytics preferences link visible',await prefs.locator('[data-analytics-prefs]').isVisible());
 await prefs.getByRole('button',{name:'Continue without analytics',exact:true}).click();
 check('local analytics decline closes preference banner',await prefs.locator('[data-analytics-banner]').isHidden());
 await prefs.locator('[data-analytics-prefs] a').click();
 check('local preferences link reopens banner',await prefs.locator('[data-analytics-banner]').isVisible());
 await analytics.close();
 const context=await browser.newContext();
 await context.route('**/api/**',r=>r.fulfill({json:[]}));
 const page=await context.newPage();await page.goto(base);
 const links=await page.locator('a[href^="/"]').evaluateAll(es=>[...new Set(es.map(e=>e.getAttribute('href')))]);
 for(const href of links){const r=await page.request.get(base+href);check('local homepage link '+href,r.status()===200,r.status());}
 check('one primary free AAI CTA',await page.locator('main .btn-gold').count()===1);
 check('signup route',await page.getByRole('link',{name:'Create Your Free Account',exact:true}).getAttribute('href')==='/accounts/signup/');
 await page.goto(base+'/accounts/signup/');
 check('signup email/password independently available',await page.locator('#email').isVisible()&&await page.locator('#password1').isVisible()&&await page.locator('#password2').isVisible());
 check('Google signup remains additive',await page.locator('#google').isVisible());
 await page.locator('#email').fill('invalid-email');
 check('signup invalid email rejected locally',await page.locator('#email').evaluate(e=>!e.checkValidity()));
 await page.goto(base+'/courses/aai-junior-executive/model-question-sets/');
 check('free AAI destination page loads',await page.locator('main').isVisible());
 await context.close();
 check('no browser script errors',errors.length===0,errors);
} finally {await browser.close();}
const source_sha256=Object.fromEntries(['serverless/public/index.html','serverless/public/static/css/home-mobile.css','serverless/scripts/build-pages.mjs'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')]));
const report={source_sha256,passed:results.filter(x=>x.pass).length,failed:results.filter(x=>!x.pass).length,results,incomplete,scope:'Local public HTML, intercepted API responses; no hosted signup/account creation or protected data.'};
writeFileSync(new URL('browser-results.json',out),JSON.stringify(report,null,2)+'\n');
console.log(`${report.passed} PASS / ${report.failed} FAIL`);
process.exitCode=report.failed?1:0;
