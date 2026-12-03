// Owner page — Study resources tab (REQ-CMS-03, D79-1): Subject → Chapter → materials, all here. Choose or create a
// subject, then choose or create a chapter under it, then upload and manage that chapter's PDFs, grouped as the
// students see them (D77): (a) Summary Notes, (b) MCQs, (c) Mind Maps, Other. Edit, publish, replace, reorder,
// archive, delete a draft. "Course-level documents" holds Other PDFs that are not filed under a chapter.
// No thumbnail is asked for here: only courses carry one (Courses tab, optional).
import { ACCESS, RESOURCE_TYPES, examFolderName, fileProblem, formatPaise, formatValidity, moved, resourceMeta, validateResource } from '../model.js';
import { badge, button, clear, field, node, showErrors, values } from './common.js';
import { pricingPanel } from './courses.js';
import { addChapterForm, addTopicForm } from './course-outline.js';
import { renderPlans } from './course-plans.js';
import { resourceRow } from './resource-row.js';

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

let subjectId = ''; // selected subject id or COURSE_LEVEL, kept across re-renders
let where = ''; // selected chapter id or COURSE_LEVEL

function subjectLabel(cat, s) {
  const courses = cat.courses.filter((c) => (c.subjectIds || []).includes(s.id)).map((c) => c.title);
  return courses.length ? `${s.title} (in ${courses.join(', ')})` : `${s.title} (not in a course yet)`;
}

export async function render(ctx, view) {
  const chooser = node('div', 'panel');
  const listBox = node('div', 'panel');
  const uploadBox = node('div', 'panel');
  view.append(chooser, uploadBox, listBox);

  const draw = () => {
    drawChooser();
    drawUpload();
    drawList();
  };
  const redraw = async () => {
    await ctx.refresh();
    draw();
  };

  function drawChooser() {
    const cat = ctx.catalog;
    const subjects = cat.subjects.filter((s) => !s.archivedAt).sort((a, b) => a.title.localeCompare(b.title));
    if (subjectId && subjectId !== COURSE_LEVEL && !subjects.some((s) => s.id === subjectId)) subjectId = '';
    clear(chooser).append(node('h2', 'h5', 'Subject and chapter'),
      node('p', 'small text-body-secondary', 'Choose a subject, then a chapter under it. You can create both here.'));
    const sf = field({ label: 'Subject', name: 'subjectId', value: subjectId,
      options: [{ value: '', label: 'Choose a subject…' }, ...subjects.map((s) => ({ value: s.id, label: subjectLabel(cat, s) })),
        { value: COURSE_LEVEL, label: 'Course-level documents (no subject or chapter)' }] });
    sf.querySelector('select').addEventListener('change', (e) => {
      subjectId = e.target.value;
      where = subjectId === COURSE_LEVEL ? COURSE_LEVEL : '';
      draw();
    });
    chooser.append(sf, newSubjectForm());

    const s = subjects.find((x) => x.id === subjectId);
    if (!s) return;
    chooser.append(pricingLine(s));
    const chapters = cat.chapters.filter((c) => c.subjectId === s.id && !c.archivedAt);
    if (where && !chapters.some((c) => c.id === where)) where = '';
    const box = node('div', 'border-top pt-3 mt-3');
    const cf = field({ label: `Chapter in ${s.title}`, name: 'where', value: where,
      options: [{ value: '', label: chapters.length ? 'Choose a chapter…' : 'No chapters yet: create one below' },
        ...chapters.map((c) => ({ value: c.id, label: c.title }))] });
    cf.querySelector('select').addEventListener('change', (e) => { where = e.target.value; drawUpload(); drawList(); });
    // Model Question Sets folders keep their "Topic N — Title" chapters (D45); the new chapter is selected at once.
    const known = new Set(cat.chapters.map((c) => c.id));
    const afterAdd = async () => {
      await ctx.refresh();
      const added = ctx.catalog.chapters.find((c) => c.subjectId === s.id && !known.has(c.id));
      if (added) where = added.id;
      draw();
    };
    box.append(cf, examFolderName(s.title) ? addTopicForm(ctx, s, afterAdd) : addChapterForm(ctx, s, afterAdd));
    chooser.append(box);
  }

  // D80: which course(s) sell this subject and at what price, with Set / Change Pricing in a dialog.
  function pricingLine(s) {
    const box = node('div', 'border-top pt-3 mt-3 subject-pricing');
    const courses = ctx.catalog.courses.filter((c) => (c.subjectIds || []).includes(s.id));
    box.append(node('h3', 'h6', 'Course / Plan and price'));
    if (!courses.length) {
      box.append(node('p', 'small mb-0', 'Not in a course yet, so students cannot reach it. Add it to a course when you create it, or in the Courses & Pricing tab.'));
      return box;
    }
    for (const c of courses) {
      const row = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-1');
      row.append(node('span', '', priceLine(c)), button('Set / Change Pricing', () => pricingDialog(c), 'outline-primary'));
      box.append(row);
    }
    return box;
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
    const form = node('form', 'd-flex flex-wrap gap-2 align-items-start');
    form.noValidate = true;
    form.append(field({ label: 'New subject (for example Accounting, Finance)', name: 'title', attrs: { maxlength: '140' } }),
      field({ label: 'Add it to a course (optional)', name: 'courseId', value: '',
        options: [{ value: '', label: 'Not now' }, ...courses.map((c) => ({ value: c.id, label: c.title }))],
        help: 'Students reach a subject through a course. Entitled material in a subject that is in no course opens for no one.' }));
    const b = node('button', 'btn btn-outline-primary mt-4', 'Create subject');
    b.type = 'submit';
    form.append(b);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = values(form);
      const title = v.title.trim();
      if (!showErrors(form, title ? {} : { title: 'Enter the subject name.' })) return;
      ctx.submit(form, 'subject-new-resources', async () => {
        const made = await ctx.api.createSubject({ title, description: '' });
        if (v.courseId) await ctx.api.linkSubject(v.courseId, made.id);
        subjectId = made.id;
        where = '';
        await redraw();
        return `Subject "${made.title}" created. Now add its first chapter.`;
      });
    });
    return form;
  }

  function drawUpload() {
    clear(uploadBox);
    if (!where) return uploadBox.append(node('p', 'text-body-secondary mb-0', 'Choose a subject and a chapter above to add or manage its materials.'));
    const types = (where === COURSE_LEVEL ? RESOURCE_TYPES.filter((t) => !t.chapter) : [...RESOURCE_TYPES])
      .sort((x, y) => groupIndex(x.kind) - groupIndex(y.kind)
        || GROUPS[groupIndex(x.kind)].kinds.indexOf(x.kind) - GROUPS[groupIndex(y.kind)].kinds.indexOf(y.kind));
    const form = node('form');
    form.noValidate = true;
    const typeOptions = types.map((t) => ({ value: t.kind, label: `${GROUPS[groupIndex(t.kind)].label}: ${t.label}` }));
    const picker = field({ label: 'PDF files (choose one or many, up to 15 MB each)', name: 'files', type: 'file', attrs: { accept: 'application/pdf,.pdf', multiple: '' } });
    form.append(node('h2', 'h5', 'Upload materials'),
      node('p', 'small text-body-secondary', 'Choose several PDFs at once. Each gets its own title and category. Uploads start unpublished: nothing reaches students until you publish.'),
      picker, field({ label: 'Who can open them once published', name: 'accessPolicy', value: 'entitled', options: ACCESS }));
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
          const k = field({ label: 'Category', name: `kind-${i}`, value: e.kind, options: typeOptions });
          k.querySelector('select').addEventListener('change', (ev) => { e.kind = ev.target.value; });
          li.append(t, k);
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
      const { accessPolicy } = values(form);
      const chapterId = where === COURSE_LEVEL ? '' : where;
      const bad = new Set();   // a blank title is caught here, per file, before anything is sent; that file waits
      for (const x of entries) {
        if (x.status !== 'ready' && x.status !== 'failed') continue;
        const errs = validateResource({ title: x.title, kind: x.kind, chapterId, description: '' });
        if (Object.keys(errs).length) { x.status = 'failed'; x.message = Object.values(errs).join(' '); bad.add(x); }
      }
      b.disabled = true;
      const out = await runQueue(entries.filter((x) => !bad.has(x)),
        (x) => ctx.api.uploadResource(resourceMeta({ title: x.title, kind: x.kind, description: '', accessPolicy, chapterId }), x.file),
        (text, x) => { if (text) { progress.textContent = text; x.status = 'uploading'; } drawQueue(); });
      const failed = out.failed + bad.size;
      progress.textContent = `${out.saved} saved${failed ? ` · ${failed} not saved: see the message on each` : ''}.`;
      await ctx.refresh();
      drawList();
      drawQueue();
    });
    uploadBox.append(form);
  }

  function drawList() {
    clear(listBox);
    if (!where) return;
    const items = ctx.catalog.assets
      .filter((a) => a.kind !== 'PAPER_PDF' && (where === COURSE_LEVEL ? !a.chapterId : a.chapterId === where))
      .sort((x, y) => (x.state === 'archived') - (y.state === 'archived') || x.sortOrder - y.sortOrder);
    listBox.append(node('h2', 'h5', `Materials (${items.length})`));
    if (!items.length) return listBox.append(node('p', 'text-body-secondary mb-0', 'No materials here yet.'));
    const groups = GROUPS.map((g, i) => ({ ...g, items: items.filter((a) => groupIndex(a.kind) === i) }));
    const live = (g) => g.items.filter((a) => a.state !== 'archived').map((a) => a.id);
    for (const g of groups.filter((x) => x.items.length)) {
      listBox.append(node('h3', 'h6 mt-3', `${g.label} (${g.items.length})`));
      const ul = node('ul', 'list-group');
      for (const a of g.items) {
        ul.append(resourceRow(ctx, a, {
          done: redraw,
          // Order moves within the group; the server keeps one order per chapter, so the groups are sent in sequence.
          move: where === COURSE_LEVEL || a.state === 'archived' ? null : (step) =>
            ctx.submit(ul, `order-${where}`, async () => {
              await ctx.api.reorder('resources', where, groups.flatMap((x) => (x === g ? moved(live(x), a.id, step) : live(x))));
              await redraw();
              return 'Order saved.';
            }),
          linkCourses: where === COURSE_LEVEL ? ctx.catalog.courses.filter((c) => c.status !== 'archived') : null,
        }));
      }
      listBox.append(ul);
    }
  }

  draw();
}
