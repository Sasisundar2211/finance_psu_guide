// Build a local-only public fixture for the skill's own headless-Chrome runners. No real API or user data.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
const root = resolve('.taste-skill/mobile-first-preview');
cpSync('serverless/public', root, { recursive: true });
const original = readFileSync('serverless/public/index.html','utf8');
for (const [name, theme, scale, owner] of [['index.html','light','',''],['dark.html','dark','',''],['large-type.html','light','125%',''],['owner.html','light','','yes'],['owner-large.html','light','125%','yes']]) {
  const boot = `<script>localStorage.setItem('psu.theme',${JSON.stringify(theme)});localStorage.removeItem('psu.heroText.sixSections');localStorage.removeItem('psu.session');localStorage.removeItem('psu.owner');${scale ? `document.documentElement.style.fontSize='${scale}';` : ''}${owner ? `localStorage.setItem('psu.session','local-ui-fixture');localStorage.setItem('psu.owner','local-ui-fixture');document.documentElement.dataset.qaProfile='owner';` : ''}</script>`;
  const page = original.replace('<head>','<head>'+boot).replace('</body>','<script src="/mobile-assertions.js"></script></body>');
  writeFileSync(resolve(root,name),page);
}
// Quiet audit/visual-review entry: same product markup, without the interactive assertion script.
writeFileSync(resolve(root,'review.html'),original.replace('<head>',"<head><script>localStorage.setItem('psu.theme','light');localStorage.removeItem('psu.heroText.sixSections');</script>")
  .replace('</body>',"<script>document.fonts.ready.then(()=>document.documentElement.dataset.ready='true');</script></body>"));
writeFileSync(resolve(root,'mobile-assertions.js'),readFileSync('tasks/mobile-first-20261108/browser-assertions.js'));
for (const [path, value] of Object.entries({ 'api/home':{announcements:[],homepage:{}}, 'api/blog':[], 'api/auth/get-session':null })) {
  mkdirSync(dirname(resolve(root,path)),{recursive:true});
  writeFileSync(resolve(root,path),JSON.stringify(value));
}
console.log(root);
