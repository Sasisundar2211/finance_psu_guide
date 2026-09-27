// Ported from the supplied finance_psu_cms_starter/admin/app.js (2026-09-27). Changes:
// the bridge is PSU.apiFetch (admin/bridge.js); preview opens its tab synchronously
// (popup blockers); a null response means the page is leaving for the login page.
// 2026-09-28 (hosted-run findings): preview opens the in-page reader (no browser PDF
// viewer, no download control: F2/F5); each document shows its subject / chapter and
// linked courses, and can be linked to another course from the UI (F4/F6).
/*
 * This browser UI remains DISABLED until the existing 9B Neon frontend injects:
 * window.financePsuAuthorizedFetch(requestUrl, requestInit)
 * This fetch MUST use the verified Neon Auth JWT + CURRENT psu session nonce,
 * and obey existing app's session-displacement and CSRF handling.
 * No credentials or owner role can be supplied via this UI.
 */
const $ = id => document.getElementById(id);
const status = $('status');
let catalog = { courses: [], subjects: [], chapters: [], assets: [] };
const authorizedFetch = window.financePsuAuthorizedFetch;

function report(message, error = false) { status.textContent = message; status.classList.toggle('error', error); }
function setOptions(select, rows, label, current = '') {
  select.replaceChildren(new Option(label, ''));
  for (const row of rows) select.add(new Option(row.title, row.id));
  select.value = current;
}
function kindVisibility() {
  const kind = $('kind').value;
  $('chapter-fields').hidden = !['MCQ_PDF','SUMMARY_PDF','MIND_MAP_PDF'].includes(kind);
  $('paper-fields').hidden = kind !== 'PAPER_PDF';
  $('model-fields').hidden = kind !== 'MODEL_PDF';
}
async function request(path, options = {}) {
  if (typeof authorizedFetch !== 'function') throw new Error('Secure Neon authentication integration is not configured. Owner controls are disabled.');
  const response = await authorizedFetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
  if (!response) throw new Error('Your session ended. Redirecting to the login page…');
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { const parsed = await response.json(); message = parsed?.message ?? message; } catch { /* non-JSON error */ }
    throw new Error(message);
  }
  return response;
}
async function write(path, input, method = 'POST') {
  return (await request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })).json();
}
async function refresh() {
  const result = await (await request('/api/admin/catalog')).json();
  if (!result || !Array.isArray(result.subjects) || !Array.isArray(result.chapters) || !Array.isArray(result.assets) || !Array.isArray(result.courses)) throw new Error('Invalid protected CMS response');
  catalog = result;
  setOptions($('chapter-subject'), result.subjects, 'Choose a subject', $('chapter-subject').value);
  setOptions($('model-subject'), result.subjects, 'Choose a subject', $('model-subject').value);
  setOptions($('asset-chapter'), result.chapters.map(c=>({ ...c, title:`${result.subjects.find(s=>s.id===c.subjectId)?.title ?? 'Subject'} / ${c.title}`})), 'Choose a chapter', $('asset-chapter').value);
  setOptions($('upload-course'), result.courses, 'No course link yet', $('upload-course').value);
  setOptions($('review-asset'), result.assets.filter(a=>a.state==='draft'), 'Choose a draft', $('review-asset').value);
  renderAssets(result.assets);
}
function action(label, cb, secondary = false) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.textContent = label;
  if (secondary) btn.className = 'secondary';
  btn.addEventListener('click', () => run(cb));
  return btn;
}
// Where a document sits: "Subject / Chapter" for chapter material, else its subject or exam.
function placeOf(row) {
  const chapter = catalog.chapters.find(c => c.id === row.chapterId);
  const subject = catalog.subjects.find(s => s.id === (row.subjectId || chapter?.subjectId));
  if (chapter) return `${subject?.title ?? 'Subject'} / ${chapter.title}`;
  return subject?.title || row.examTag || '';
}
// Reuse one stored document in another course: the same file, no second upload (CL-09).
function linkControl(row) {
  const linked = new Set(row.courseIds || []);
  const choices = catalog.courses.filter(c => !linked.has(c.id));
  if (!choices.length) return [];
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Course to link "${row.title}" to`);
  setOptions(select, choices, 'Link to another course…');
  const button = action('Link to course', async () => {
    if (!select.value) throw new Error('Choose a course to link this document to.');
    const course = choices.find(c => c.id === select.value);
    await write(`/api/admin/courses/${encodeURIComponent(select.value)}/assets/${encodeURIComponent(row.id)}`, {});
    await refresh(); report(`Linked to ${course.title}. The same stored file is reused; nothing was uploaded again.`);
  }, true);
  return [select, button];
}
function renderAssets(rows) {
  $('asset-list').replaceChildren();
  if (!rows.length) { const li=document.createElement('li');li.textContent='No documents yet. Upload a private draft above.'; $('asset-list').append(li); }
  for (const row of rows) {
    const li=document.createElement('li');
    const text=document.createElement('span');
    const courses=(row.courseIds||[]).map(id=>catalog.courses.find(c=>c.id===id)?.title).filter(Boolean);
    text.textContent=[row.title, placeOf(row), row.kind, row.state, `rights: ${row.rightsStatus}`,
      courses.length ? `courses: ${courses.join(', ')}` : 'no course link'].filter(Boolean).join(' · ');
    const controls=document.createElement('span'); controls.className='actions';
    controls.append(action('Private preview', async()=> {
      // The reader fetches the owner-only preview route itself (login + current nonce).
      window.open(`/library/read/?id=${encodeURIComponent(row.id)}&preview=1`,'_blank','noopener');
      report('Private preview opened in a new tab. The document stays a private draft until you publish it.');
    },true));
    controls.append(...linkControl(row));
    if (row.state==='draft') {
      controls.append(action('Edit title',async()=>{
        const title=window.prompt('Corrected title (rights approvals will need to be repeated):', row.title);
        if (title===null) return;
        await write(`/api/admin/assets/${encodeURIComponent(row.id)}`,{title},'PATCH');
        await refresh(); report('Draft title updated. Previous approvals were reset.');
      },true));
      controls.append(action('Publish approved draft',async()=>{
        if (!window.confirm('Only publish rights-cleared, editorially reviewed material under an explicitly approved access policy. Proceed?')) return;
        await write(`/api/admin/assets/${encodeURIComponent(row.id)}/publish`,{});
        await refresh(); report('Approved document published. Verify the student view.');
      }));
    } else {
      controls.append(action('Unpublish',async()=>{
        if (!window.confirm('Immediately remove this resource from student access?')) return;
        await write(`/api/admin/assets/${encodeURIComponent(row.id)}/unpublish`,{});
        await refresh(); report('Document unpublished.');
      },true));
    }
    li.append(text,controls); $('asset-list').append(li);
  }
}
async function run(fn) { try { report('Working…'); await fn(); } catch(err) { report(err.message || 'Operation failed',true); } }
const listen = (id, fn) => $(id).addEventListener('submit',event=> {event.preventDefault();run(()=>fn(event.currentTarget));});
$('kind').addEventListener('change',kindVisibility);kindVisibility();
listen('course-form', async form=>{
  const data=new FormData(form);
  await write('/api/admin/courses',{title:data.get('title'),offeringKind:data.get('offeringKind'),examTag:data.get('examTag')});
  form.reset(); await refresh();report('Course saved as a draft. No commercial pricing or publication was assumed.');
});
listen('subject-form', async form=>{
  const data=new FormData(form);
  await write('/api/admin/subjects',{title:data.get('title')});
  form.reset(); await refresh();report('Subject created.');
});
listen('chapter-form', async form=>{
  const data=new FormData(form);
  await write('/api/admin/chapters',{title:data.get('title'),subjectId:data.get('subjectId')});
  form.reset(); await refresh();report('Chapter created.');
});
listen('upload-form', async form=>{
  const data=new FormData(form);const kind=data.get('kind');
  const meta={ title:data.get('title'),kind };
  if (['MCQ_PDF','SUMMARY_PDF','MIND_MAP_PDF'].includes(kind)) meta.chapterId=data.get('chapterId');
  if (kind==='MODEL_PDF') Object.assign(meta,{subjectId:data.get('subjectId')||undefined,examTag:data.get('examTag'),versionLabel:data.get('versionLabel')});
  if (kind==='PAPER_PDF') meta.paper={paperNumber:data.get('paperNumber'),company:data.get('company'),roleOrExam:data.get('roleOrExam'),year:data.get('year')};
  const upload=new FormData();upload.set('metadata',JSON.stringify(meta));upload.set('file',data.get('file'));
  const asset=await (await request('/api/admin/assets',{method:'POST',body:upload})).json();
  const courseId=data.get('courseId');
  form.reset();kindVisibility();await refresh();
  if (courseId) {
    try { await write(`/api/admin/courses/${encodeURIComponent(courseId)}/assets/${encodeURIComponent(asset.id)}`,{}); }
    catch(err){report(`PDF draft saved, but course linking failed: ${err.message}`,true);return;}
  }
  report('PDF uploaded as a PRIVATE DRAFT. Confirm permissions and review it before publishing.');
});
listen('clearance-form',async form=>{
  const data=new FormData(form);
  await write(`/api/admin/assets/${encodeURIComponent(data.get('assetId'))}/clearance`,{
    licenseKind:data.get('licenseKind'), evidence:data.get('evidence'),
    attest:data.get('attest')==='on',editorialApproved:data.get('editorialApproved')==='on', accessPolicy:data.get('accessPolicy'),
  });
  form.reset();await refresh();report('Rights and editorial decision recorded. Publishing still requires a separate action.');
});
if (typeof authorizedFetch !== 'function') {
  for(const form of document.forms) for(const el of form.elements) el.disabled = true;
  report('Secure Neon owner-session adapter is not connected. Controls intentionally disabled. Integration into the current 9B application is required.',true);
} else {
  run(async()=>{await refresh();report('Owner content manager ready. Changes apply only to configured development resources.');});
}
