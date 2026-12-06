// Owner page — Study resources tab (REQ-CMS-03, D79-1, D82): a three-level drill-down. Level 1 lists every subject
// (course price badges, chapter count, + New Subject, Delete); Level 2 is one subject (breadcrumb, Set / Change Pricing,
// its chapters, + New Chapter, Delete); Level 3 is one chapter's four folders as the students see them (D77):
// (a) Summary Notes, (b) MCQs, (c) Mind Maps, Other, each listing its files (status, Publish/Unpublish, Delete, order)
// with "+ Batch Upload PDFs" in place. "Course-level documents" holds Other PDFs not filed under a chapter.
// No thumbnail is asked for here: only courses carry one (Courses tab, optional).
import { ACCESS, ApiError, RESOURCE_TYPES, examFolderName, examFolderTitle, fileProblem, formatPaise, formatValidity, moved, resourceMeta, validateResource } from '../model.js';
import { badge, button, clear, field, node, notify, showErrors, values } from './common.js';
import { itemPricing, priceFields, readPrice } from './item-price.js';
import { pricingPanel } from './courses.js';
import { addChapterForm, addTopicForm, remove } from './course-outline.js';
import { renderPlans } from './course-plans.js';
import { resourceRow } from './resource-row.js';

// D88: a subject's or chapter's Published / Unpublished status and the button that flips it. Students see a subject only
// while it is published (new subjects start unpublished); a missing field (before migration 0036) reads as published.
export function publishControls(ctx, kind, n, name, redraw) {
  const on = n.publishedAt !== null;
  const status = badge(on ? 'Published' : 'Unpublished', on ? 'success' : 'secondary');
  const flip = button(on ? 'Unpublish' : 'Publish', () => ctx.submit(flip, `${kind}-published-${n.id}`, async () => {
    await ctx.api.setNodePublished(kind, n.id, !on);
    await redraw();
    return on ? `"${name}" is unpublished: students no longer see it.` : `"${name}" is published: students can see it now.`;
  }), on ? 'outline-secondary' : 'success');
  flip.setAttribute('aria-label', `${on ? 'Unpublish' : 'Publish'} ${kind} ${name}`);
  return [status, flip];
}

// D89: a published subject/chapter with no published file shows students nothing (and the homepage card stays
// "Coming Soon"): say so beside its Published badge. null when there is nothing to warn about.
export function nothingLive(kind, n, live) {
  if (n.publishedAt === null || live > 0) return null;
  const b = badge(`No published files: students see nothing in this ${kind} yet`, 'warning');
  b.classList.add('nothing-live');
  return b;
}

const COURSE_LEVEL = 'course-level';
// D77 groups, in the students' order; any other kind is "Other documents", last.
export const GROUPS = Object.freeze([
  { label: '(a) Summary Notes', kinds: ['SUMMARY_PDF', 'STUDY_PDF'] },
  { label: '(b) MCQs', kinds: ['MCQ_PDF'] },
  { label: '(c) Mind Maps', kinds: ['MIND_MAP_PDF'] },
  { label: 'Other documents', kinds: [] },
]);
export const groupIndex = (kind) => {
  const i = GROUPS.findIndex((g) => g.kinds.includes(kind));
  return i < 0 ? GROUPS.length - 1 : i;
};

/**
 * D80 batch upload, one queue entry per chosen file: title from the file name (without .pdf), and the file checked
 * here before anything is sent: a .pdf name, at most 15 MB, and the "%PDF-" signature in its first bytes.
 */
export async function queueEntry(file) {
  let problem = fileProblem(file, 'pdf');
  if (!problem) {
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...head) !== '%PDF-') problem = 'This is not a PDF file (it does not start like one).';
  }
  return { file, title: file.name.replace(/\.pdf$/i, '').trim().slice(0, 140), problem, status: problem ? 'invalid' : 'ready', message: problem || 'Ready' };
}

/** Upload the ready entries one at a time; a failure is recorded on its entry and the rest still go. */
export async function runQueue(entries, upload, progress = () => {}) {
  const todo = entries.filter((e) => e.status === 'ready' || e.status === 'failed');
  let n = 0;
  for (const e of todo) {
    n += 1;
    progress(`Uploading ${n} of ${todo.length}…`, e);
    try {
      await upload(e);
      e.status = 'saved';
      e.message = 'Saved';
    } catch (err) {
      e.status = 'failed';
      e.message = (err && err.message) || 'The upload failed.';
    }
    progress(null, e);
  }
  const saved = todo.filter((e) => e.status === 'saved').length;
  return { saved, failed: todo.length - saved };
}

/** D80: a subject's course(s) and price, as one line: "Course name: Free" or "Course name: ₹499 / 180 days". */
export function priceLine(course) {
  if (course.freeForRegistered) return `${course.title}: Free`;
  const live = (course.plans || []).filter((p) => !p.archivedAt);
  if (!live.length) return `${course.title}: Paid, no price set yet`;
  return `${course.title}: ${live.map((p) => `${formatPaise(p.pricePaise)} / ${formatValidity(p.validityDays)}`).join(', ')}`;
}

let subjectId = ''; // '' = Level 1 (all subjects); a subject id or COURSE_LEVEL = Level 2; kept across re-renders
let where = ''; // '' or a chapter id (Level 3); COURSE_LEVEL when the course-level documents are open
let openFolder = -1; // the folder whose "+ Batch Upload PDFs" form is open
let lastMode = '';    // the drill-down position belongs to one tab: switching tabs starts at Level 1

function linkButton(label, onClick, cls) {
  const b = button(label, onClick, 'link', '');
  b.classList.add(...cls.split(' '));
  return b;
}

/** D82: the short price badge for one course that sells a subject: "Course · Free", "Course · ₹499" or "Course · No price". */
export function priceBadge(course) {
  if (course.freeForRegistered) return { text: `${course.title} · Free`, color: 'success' };
  const live = (course.plans || []).filter((p) => !p.archivedAt).map((p) => p.pricePaise);
  return live.length ? { text: `${course.title} · ${formatPaise(Math.min(...live))}`, color: 'primary' }
    : { text: `${course.title} · No price`, color: 'warning' };
}

/** D82: the folder kinds a batch upload may choose, in the folder's own order (course level: no chapter-only kinds). */
export function folderTypes(gi, courseLevel) {
  return RESOURCE_TYPES.filter((t) => groupIndex(t.kind) === gi && !(courseLevel && t.chapter))
    .sort((x, y) => GROUPS[gi].kinds.indexOf(x.kind) - GROUPS[gi].kinds.indexOf(y.kind));
}

// D82 three-level drill-down: Level 1 all subjects → Level 2 one subject's chapters (and its pricing) → Level 3 one
// chapter's four folders, each listing its files with status, Publish/Unpublish, Delete and "+ Batch Upload PDFs" in place.
// D85a: the same drill-down serves two owner tabs. 'study' (Study Resources) lists every subject except the Model Question
// Sets examination folders; 'sets' (Model Question Sets) lists only those folders, creates new ones with the exact title the
// public pages read (examFolderTitle) and shows only the question-set (MCQ_PDF) folder inside each topic.
export function render(ctx, view) {
  return drillDown(ctx, view, 'study');
}

export async function drillDown(ctx, view, mode) {
  if (mode !== lastMode) { subjectId = ''; where = ''; openFolder = -1; lastMode = mode; }
  // The position above is shared by the two tabs. A request still running when the owner switches tabs must not move
  // (or draw over) the other tab's position, so every step after an await first checks this tab is still the one shown.
  const current = () => lastMode === mode;
  const sets = mode === 'sets';
  const root = sets ? 'All Exam Folders' : 'All Subjects';
  const nameOf = (s) => (sets ? examFolderName(s.title) : s.title);
  const box = node('div', 'resources-drill');
  view.append(box);
  const redraw = async () => {
    await ctx.refresh();
    if (current()) draw();
  };
  const go = (s, w = '') => {
    subjectId = s;
    where = w;
    openFolder = -1;
    draw();
    box.querySelector('h2')?.focus();
  };
  const inTab = (s) => Boolean(examFolderName(s.title)) === sets;
  const subjectsOf = () => ctx.catalog.subjects.filter((s) => !s.archivedAt && inTab(s)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const archivedOf = () => ctx.catalog.subjects.filter((s) => s.archivedAt && inTab(s)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const coursesOf = (s) => ctx.catalog.courses.filter((c) => (c.subjectIds || []).includes(s.id));
  const chaptersOf = (s) => ctx.catalog.chapters.filter((c) => c.subjectId === s.id && !c.archivedAt);
  const filesIn = (w) => ctx.catalog.assets.filter((a) => a.kind !== 'PAPER_PDF' && (w === COURSE_LEVEL ? !a.chapterId : a.chapterId === w));
  const liveIn = (chapters) => chapters.reduce((n, c) => n + filesIn(c.id).filter((a) => a.state === 'published').length, 0);
  // D90: the site shows Practice MCQs only for a chapter whose published questions the public course outline counts
  // (/api/courses); this reads the same source, so the label says exactly what students get.
  let onSite = new Map();
  try {
    const list = (await ctx.api.publicCourses())?.courses;
    onSite = new Map((Array.isArray(list) ? list : []).flatMap((c) => (c.subjects || []).flatMap((x) => (x.chapters || []).map((ch) => [ch.id, ch.practiceQuestions || 0]))));
  } catch { /* every chapter then reads "0 questions — hidden on site", which is what students would see */ }

  function draw() {
    const s = subjectsOf().find((x) => x.id === subjectId);
    if (subjectId !== COURSE_LEVEL && !s) { subjectId = ''; where = ''; }
    if (s && where && !chaptersOf(s).some((c) => c.id === where)) where = '';
    clear(box);
    if (subjectId === COURSE_LEVEL) return drawFolders(null, null);
    if (!s) return drawSubjects();
    if (!where) return drawChapters(s);
    return drawFolders(s, ctx.catalog.chapters.find((c) => c.id === where));
  }

  function heading(text, crumbs) {
    const h = node('h2', 'h5', text);
    h.tabIndex = -1;
    if (!crumbs.length) return [h];
    const nav = node('nav', 'resources-crumbs');
    nav.setAttribute('aria-label', sets ? 'Model Question Sets location' : 'Study resources location');
    const ol = node('ol', 'breadcrumb mb-2');
    for (const [label, onClick] of crumbs) {
      const li = node('li', 'breadcrumb-item');
      if (onClick) li.append(linkButton(label, onClick, 'p-0 align-baseline'));
      else { li.textContent = label; li.classList.add('active'); li.setAttribute('aria-current', 'page'); }
      ol.append(li);
    }
    nav.append(ol);
    return [nav, h];
  }

  // Level 1 -------------------------------------------------------------------------------------------------------
  function drawSubjects() {
    const panel = node('section', 'panel');
    panel.append(...heading(root, []), node('p', 'small text-body-secondary', sets
      ? 'One folder per examination (for example AAI, NMDC, BHEL). Open a folder to add its topics and upload each topic\'s question-set PDFs.'
      : 'Choose a subject to see its chapters. Each chapter holds four folders of PDFs: Summary Notes, MCQs, Mind Maps and Other.'));
    const list = node('ul', 'list-unstyled resource-cards');
    for (const s of subjectsOf()) {
      const li = node('li', 'resource-card');
      const open = linkButton(nameOf(s), () => go(s.id), 'resource-card-title');
      const meta = node('div', 'resource-card-meta');
      const n = chaptersOf(s).length;
      const [status, flip] = publishControls(ctx, 'subject', s, nameOf(s), redraw);
      meta.append(status, node('span', 'small text-body-secondary', `${n} ${sets ? 'topic' : 'chapter'}${n === 1 ? '' : 's'}`));
      const warn = nothingLive(sets ? 'folder' : 'subject', s, liveIn(chaptersOf(s)));
      if (warn) meta.append(warn);
      const courses = coursesOf(s);
      if (!courses.length) meta.append(badge('Not in a course', 'secondary'));
      for (const c of courses) { const b = priceBadge(c); meta.append(badge(b.text, b.color)); }
      const actions = node('div', 'resource-card-actions');
      actions.append(button('Open', () => go(s.id), 'outline-primary'), flip, remove(ctx, 'subject', s, redraw));
      actions.lastChild.setAttribute('aria-label', `Delete ${sets ? 'exam folder' : 'subject'} ${nameOf(s)}`);
      li.append(open, meta, actions);
      list.append(li);
    }
    const cl = node('li', 'resource-card');
    cl.append(linkButton('Course-level documents', () => go(COURSE_LEVEL, COURSE_LEVEL), 'resource-card-title'),
      node('div', 'resource-card-meta small text-body-secondary', 'Other PDFs not filed under a subject or chapter'));
    if (!sets) list.append(cl);
    if (!subjectsOf().length) panel.append(node('p', 'text-body-secondary', `No ${sets ? 'exam folders' : 'subjects'} yet. Create the first one below.`));
    const add = node('details', 'mt-3 add-subject');
    add.append(node('summary', 'btn btn-primary', sets ? '+ New Exam Folder' : '+ New Subject'), newSubjectForm());
    panel.append(list, add);
    // An archived subject in no course has no other way back (the Courses tab lists only a course's own subjects).
    const archived = archivedOf();
    if (archived.length) {
      const old = node('ul', 'list-unstyled resource-cards');
      for (const s of archived) {
        const li = node('li', 'resource-card');
        const restore = button('Restore', () => ctx.submit(restore, `subject-${s.id}`, async () => {
          await ctx.api.archiveNode('subject', s.id, false);
          await redraw();
          return `"${nameOf(s)}" restored.`;
        }), 'outline-secondary');
        restore.setAttribute('aria-label', `Restore ${sets ? 'exam folder' : 'subject'} ${nameOf(s)}`);
        const meta = node('div', 'resource-card-meta');
        meta.append(badge('Archived', 'dark'));
        const actions = node('div', 'resource-card-actions');
        actions.append(restore);
        li.append(node('span', 'resource-card-title', nameOf(s)), meta, actions);
        old.append(li);
      }
      panel.append(node('h3', 'h6 mt-4', `Archived ${sets ? 'exam folders' : 'subjects'} (${archived.length})`), old);
    }
    box.append(panel);
  }

  // Level 2 -------------------------------------------------------------------------------------------------------
  function drawChapters(s) {
    const panel = node('section', 'panel');
    // D86: the subject's own Free / ₹ price, beside the course(s) that include it.
    const own = itemPricing(ctx, { kind: 'subject', id: s.id, title: nameOf(s), redraw: async () => draw() });
    if (own.dataset.itemPricing) own.prepend(node('h3', 'h6 w-100 mb-1', 'This subject on its own'));
    const pub = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-2 subject-published');
    pub.append(...publishControls(ctx, 'subject', s, nameOf(s), redraw),
      node('span', 'small text-body-secondary', s.publishedAt === null
        ? `Students cannot see this ${sets ? 'exam folder' : 'subject'} until you publish it.` : `Students can see this ${sets ? 'exam folder' : 'subject'}.`));
    const warnS = nothingLive(sets ? 'folder' : 'subject', s, liveIn(chaptersOf(s)));
    if (warnS) pub.append(warnS);
    panel.append(...heading(nameOf(s), [[root, () => go('')], [nameOf(s), null]]), pub, pricingLine(s), own);
    const chapters = chaptersOf(s);
    panel.append(node('h3', 'h6 mt-3', `${sets ? 'Topics' : 'Chapters'} (${chapters.length})`));
    const list = node('ul', 'list-unstyled resource-cards');
    for (const c of chapters) {
      const files = filesIn(c.id).length;
      const li = node('li', 'resource-card');
      const actions = node('div', 'resource-card-actions');
      const [cStatus, cFlip] = publishControls(ctx, 'chapter', c, c.title, redraw);
      actions.append(button('Open', () => go(s.id, c.id), 'outline-primary'), cFlip, remove(ctx, 'chapter', c, redraw));
      actions.lastChild.setAttribute('aria-label', `Delete chapter ${c.title}`);
      const cMeta = node('div', 'resource-card-meta');
      cMeta.append(cStatus, node('span', 'small text-body-secondary', `${files} file${files === 1 ? '' : 's'}`));
      const warnC = s.publishedAt !== null && nothingLive(sets ? 'topic' : 'chapter', c, liveIn([c]));   // an unpublished subject already says it
      if (warnC) cMeta.append(warnC);
      const q = onSite.get(c.id) || 0;
      cMeta.append(node('span', 'small text-body-secondary practice-status', q ? `Practice MCQs: ${q} question${q === 1 ? '' : 's'} — shown on site`
        : 'Practice MCQs: 0 questions — hidden on site'));
      li.append(linkButton(c.title, () => go(s.id, c.id), 'resource-card-title'), cMeta,
        itemPricing(ctx, { kind: 'chapter', id: c.id, title: c.title, redraw: async () => draw() }), actions);
      list.append(li);
    }
    if (!chapters.length) panel.append(node('p', 'text-body-secondary', `No ${sets ? 'topics' : 'chapters'} yet. Create the first one below.`));
    // Model Question Sets folders keep their "Topic N — Title" chapters (D45); the new chapter opens at once.
    const known = new Set(ctx.catalog.chapters.map((c) => c.id));
    const afterAdd = async () => {
      await ctx.refresh();
      if (!current()) return;
      const added = ctx.catalog.chapters.find((c) => c.subjectId === s.id && !known.has(c.id));
      if (added) where = added.id;
      draw();
    };
    const add = node('details', 'mt-3 add-chapter');
    add.append(node('summary', 'btn btn-primary', sets ? '+ New Topic' : '+ New Chapter'),
      examFolderName(s.title) ? addTopicForm(ctx, s, afterAdd) : addChapterForm(ctx, s, afterAdd));
    panel.append(list, add);
    box.append(panel);
  }

  // D80: which course(s) sell this subject and at what price, with Set / Change Pricing in a dialog.
  function pricingLine(s) {
    const wrap = node('div', 'border-top pt-3 mt-3 subject-pricing');
    const courses = coursesOf(s);
    wrap.append(node('h3', 'h6', 'Course / Plan and price'));
    if (!courses.length) {
      wrap.append(node('p', 'small mb-0', 'Not in a course yet, so students cannot reach it. Add it to a course when you create it, or in the Courses & Pricing tab.'));
      return wrap;
    }
    for (const c of courses) {
      const row = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-1');
      const b = button('Set / Change Pricing', () => pricingDialog(c), 'outline-primary');
      if (courses.length > 1) b.setAttribute('aria-label', `Set or change pricing for ${c.title}`);
      row.append(node('span', '', priceLine(c)), b);
      wrap.append(row);
    }
    return wrap;
  }

  function pricingDialog(c) {
    const d = node('dialog', 'psu-dialog pricing-dialog');
    d.setAttribute('aria-labelledby', 'pricing-dialog-title');
    const h = node('h2', 'h5', `Pricing: ${c.title}`);
    h.id = 'pricing-dialog-title';
    const body = node('div');
    const fill = () => {
      const now = ctx.catalog.courses.find((x) => x.id === c.id) || c;
      // The same Free/Paid switch and plan editor as the Courses & Pricing tab; each change redraws in place.
      clear(body).append(pricingPanel(ctx, now, again), ...(now.freeForRegistered ? [] : [renderPlans(ctx, now, again)]));
    };
    const again = async () => { await ctx.refresh(); fill(); };
    const close = button('Close', () => d.close(), 'outline-secondary', '');
    d.append(h, body, close);
    d.addEventListener('close', () => { d.remove(); draw(); });
    fill();
    document.body.append(d);
    d.showModal();
    close.focus();
  }

  function newSubjectForm() {
    const courses = ctx.catalog.courses.filter((c) => c.status !== 'archived');
    const form = node('form', 'd-flex flex-wrap gap-2 align-items-start mt-2');
    form.noValidate = true;
    form.append(field({ label: sets ? 'Examination name (for example NMDC, BHEL)' : 'New subject (for example Accounting, Finance)', name: 'title',
      attrs: { maxlength: sets ? '118' : '140' } }),
      field({ label: 'Add it to a course (optional)', name: 'courseId', value: '',
        options: [{ value: '', label: 'Not now' }, ...courses.map((c) => ({ value: c.id, label: c.title }))],
        help: 'Students reach a subject through a course. Entitled material in a subject that is in no course opens for no one.' }));
    const b = node('button', 'btn btn-outline-primary mt-4', sets ? 'Create exam folder' : 'Create subject');
    b.type = 'submit';
    form.append(b);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = values(form);
      const title = sets ? examFolderTitle(v.title) : v.title.trim();
      // One folder per examination: the public Model Question Sets page groups by folder, so a second "NMDC" splits it.
      const twin = sets && title && ctx.catalog.subjects.find((x) => (examFolderName(x.title) || '').toLowerCase() === examFolderName(title).toLowerCase());
      const error = !title ? (sets ? 'Enter the examination name (up to 118 characters).' : 'Enter the subject name.')
        : twin ? `An exam folder "${examFolderName(twin.title)}" already exists${twin.archivedAt ? ' (archived: restore it below)' : ''}. Open it instead.` : '';
      if (!showErrors(form, error ? { title: error } : {})) return;
      ctx.submit(form, 'subject-new-resources', async () => {
        const made = await ctx.api.createSubject({ title, description: '' });
        const name = sets ? examFolderName(made.title) : made.title;
        let linkError = '';
        if (v.courseId) {
          try { await ctx.api.linkSubject(v.courseId, made.id); } catch (err) { linkError = err instanceof ApiError ? err.message : 'The request failed.'; }
        }
        if (current()) { subjectId = made.id; where = ''; }
        await redraw();
        // The folder exists even when adding it to the course failed: show it, so a retry does not create a second one.
        if (linkError) notify(`"${name}" was created but not added to the course: ${linkError} Add it from Courses & Pricing.`, { kind: 'danger', timeout: 20000 });
        return sets ? `Exam folder "${name}" created. Now add its first topic.` : `Subject "${name}" created. Now add its first chapter.`;
      });
    });
    return form;
  }

  // Level 3 -------------------------------------------------------------------------------------------------------
  function drawFolders(s, chapter) {
    const courseLevel = !chapter;
    const panel = node('section', 'panel');
    const crumbs = courseLevel ? [[root, () => go('')], ['Course-level documents', null]]
      : [[root, () => go('')], [nameOf(s), () => go(s.id)], [chapter.title, null]];
    panel.append(...heading(courseLevel ? 'Course-level documents' : chapter.title, crumbs),
      node('p', 'small text-body-secondary', 'Uploads start unpublished: nothing reaches students until you publish.'));
    const items = filesIn(where).sort((x, y) => (x.state === 'archived') - (y.state === 'archived') || x.sortOrder - y.sortOrder);
    const groups = GROUPS.map((g, i) => ({ ...g, i, items: items.filter((a) => groupIndex(a.kind) === i) }))
      .filter((g) => !sets || g.i === 1 || g.items.length)   // a question-set topic holds MCQ PDFs; anything else filed there still shows
      .map((g) => (sets && g.i === 1 ? { ...g, label: 'Question-set PDFs' } : g));
    const live = (g) => g.items.filter((a) => a.state !== 'archived').map((a) => a.id);
    const grid = node('div', 'resource-folders');
    for (const g of groups) {
      const types = folderTypes(g.i, courseLevel);
      if (!types.length && !g.items.length) continue;
      const card = node('section', 'resource-folder');
      const hid = `folder-${g.i}-title`;
      card.setAttribute('aria-labelledby', hid);
      const head = node('div', 'resource-folder-head');
      const h = node('h3', 'h6 mb-0', `${g.label} (${g.items.length})`);
      h.id = hid;
      head.append(h);
      if (types.length) {
        const t = button(openFolder === g.i ? 'Close upload' : '+ Batch Upload PDFs', () => {
          openFolder = openFolder === g.i ? -1 : g.i;
          draw();
          box.querySelector(openFolder === g.i ? `[data-folder="${g.i}"] input[type=file]` : `[data-toggle="${g.i}"]`)?.focus();
        }, 'outline-primary');
        t.dataset.toggle = String(g.i);
        t.setAttribute('aria-expanded', String(openFolder === g.i));
        t.setAttribute('aria-label', `${openFolder === g.i ? 'Close upload for' : 'Batch upload PDFs to'} ${g.label}`);
        head.append(t);
      }
      card.append(head);
      if (openFolder === g.i && types.length) card.append(uploadForm(g.i, types));
      if (!g.items.length) card.append(node('p', 'small text-body-secondary mb-0', 'No files yet.'));
      else {
        const ul = node('ul', 'list-group');
        for (const a of g.items) {
          ul.append(resourceRow(ctx, a, {
            done: redraw,
            // Order moves within the folder; the server keeps one order per chapter, so the folders are sent in sequence.
            move: courseLevel || a.state === 'archived' ? null : (step) =>
              ctx.submit(ul, `order-${where}`, async () => {
                await ctx.api.reorder('resources', where, groups.flatMap((x) => (x === g ? moved(live(x), a.id, step) : live(x))));
                await redraw();
                return 'Order saved.';
              }),
            linkCourses: courseLevel ? ctx.catalog.courses.filter((c) => c.status !== 'archived') : null,
          }));
        }
        card.append(ul);
      }
      grid.append(card);
    }
    panel.append(grid);
    box.append(panel);
  }

  function uploadForm(gi, types) {
    const form = node('form', 'resource-upload');
    form.dataset.folder = String(gi);
    form.noValidate = true;
    const typeOptions = types.map((t) => ({ value: t.kind, label: `${GROUPS[groupIndex(t.kind)].label}: ${t.label}` }));
    const picker = field({ label: `PDF files for ${GROUPS[gi].label} (choose one or many, up to 15 MB each)`, name: 'files', type: 'file', attrs: { accept: 'application/pdf,.pdf', multiple: '' } });
    form.append(picker, field({ label: 'Who can open them once published', name: 'accessPolicy', value: 'entitled', options: ACCESS }),
      ...priceFields());   // D86: a Paid document can also be sold on its own
    const queue = node('ol', 'list-unstyled upload-queue');
    const progress = node('div', 'small fw-semibold my-2');
    progress.setAttribute('role', 'status');
    const b = node('button', 'btn btn-primary', 'Upload all as unpublished');
    b.type = 'submit';
    b.disabled = true;
    form.append(queue, progress, b);
    let entries = [];
    const drawQueue = () => {
      clear(queue);
      entries.forEach((e, i) => {
        const li = node('li', 'border rounded p-2 mb-2');
        li.dataset.queueItem = String(i);
        const head = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-1');
        const color = { ready: 'secondary', saved: 'success', invalid: 'danger', failed: 'danger', uploading: 'info' }[e.status];
        const st = badge(e.status === 'uploading' ? 'Uploading…' : e.message, color);
        head.append(node('span', 'small text-break me-auto', e.file.name), st);
        if (e.status !== 'saved' && e.status !== 'uploading') {
          head.append(button('Remove', () => { entries.splice(i, 1); drawQueue(); }, 'outline-secondary'));
        }
        li.append(head);
        if (e.status !== 'saved' && e.status !== 'invalid') {
          const t = field({ label: `Title for ${e.file.name}`, name: `title-${i}`, value: e.title, attrs: { maxlength: '140' } });
          t.querySelector('input').addEventListener('input', (ev) => { e.title = ev.target.value; });
          li.append(t);
          if (types.length > 1) {   // Summary Notes and Other hold more than one kind
            const k = field({ label: 'Category', name: `kind-${i}`, value: e.kind, options: typeOptions });
            k.querySelector('select').addEventListener('change', (ev) => { e.kind = ev.target.value; });
            li.append(k);
          }
        }
        queue.append(li);
      });
      b.disabled = !entries.some((e) => e.status === 'ready' || e.status === 'failed');
    };
    picker.querySelector('input').addEventListener('change', async (ev) => {
      const files = [...(ev.target.files || [])];
      const added = await Promise.all(files.map(queueEntry));
      for (const e of added) e.kind = types[0].kind;
      entries = [...entries.filter((e) => e.status !== 'saved'), ...added];
      ev.target.value = '';
      progress.textContent = '';
      drawQueue();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = values(form);
      const { accessPolicy } = v;
      let price = null;
      try { price = accessPolicy === 'entitled' ? readPrice(v) : null; } catch (err) { progress.textContent = err.message; return; }
      const unpriced = [];
      const chapterId = where === COURSE_LEVEL ? '' : where;
      const bad = new Set();   // a blank title is caught here, per file, before anything is sent; that file waits
      for (const x of entries) {
        if (x.status !== 'ready' && x.status !== 'failed') continue;
        const errs = validateResource({ title: x.title, kind: x.kind, chapterId, description: '' });
        if (Object.keys(errs).length) { x.status = 'failed'; x.message = Object.values(errs).join(' '); bad.add(x); }
      }
      b.disabled = true;
      const out = await runQueue(entries.filter((x) => !bad.has(x)),
        async (x) => {
          const made = await ctx.api.uploadResource(resourceMeta({ title: x.title, kind: x.kind, description: '', accessPolicy, chapterId }), x.file);
          // Saved already: a failed price is reported, never retried as a second upload.
          if (price) { try { await ctx.api.setItemPrice('asset', made.id, price); } catch { unpriced.push(x.file.name); } }
          return made;
        },
        (text, x) => { if (text) { progress.textContent = text; x.status = 'uploading'; } drawQueue(); });
      const failed = out.failed + bad.size;
      const summary = `${out.saved} saved${failed ? ` · ${failed} not saved: see the message on each` : ''}.`
        + `${unpriced.length ? ` Price not saved (set it on the document): ${unpriced.join('; ')}.` : ''}`;
      await ctx.refresh();
      if (!failed) { if (current()) { openFolder = -1; draw(); } notify(summary); return; }
      progress.textContent = summary;
      drawQueue();
    });
    return form;
  }

  draw();
}
