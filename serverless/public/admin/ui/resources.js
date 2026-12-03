// Owner page — Study resources tab (REQ-CMS-03, D79-1): Subject → Chapter → materials, all here. Choose or create a
// subject, then choose or create a chapter under it, then upload and manage that chapter's PDFs, grouped as the
// students see them (D77): (a) Summary Notes, (b) MCQs, (c) Mind Maps, Other. Edit, publish, replace, reorder,
// archive, delete a draft. "Course-level documents" holds Other PDFs that are not filed under a chapter.
// No thumbnail is asked for here: only courses carry one (Courses tab, optional).
import { ACCESS, RESOURCE_TYPES, examFolderName, moved, resourceMeta, validateResource } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';
import { addChapterForm, addTopicForm } from './course-outline.js';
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
    form.append(node('h2', 'h5', 'Upload a material'),
      node('p', 'small text-body-secondary', 'Uploads start unpublished. Nothing reaches students until you publish.'),
      field({ label: 'Title', name: 'title', attrs: { maxlength: '140' } }),
      field({ label: 'Type', name: 'kind', value: types[0].kind,
        options: types.map((t) => ({ value: t.kind, label: `${GROUPS[groupIndex(t.kind)].label}: ${t.label}` })) }),
      field({ label: 'Description (optional)', name: 'description', rows: 2, attrs: { maxlength: '2000' } }),
      field({ label: 'Who can open it once published', name: 'accessPolicy', value: 'entitled', options: ACCESS }),
      field({ label: 'PDF file (up to 15 MB)', name: 'file', type: 'file', attrs: { accept: 'application/pdf,.pdf' } }));
    const b = node('button', 'btn btn-primary', 'Upload as unpublished');
    b.type = 'submit';
    form.append(b);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = values(form);
      v.chapterId = where === COURSE_LEVEL ? '' : where;
      if (!showErrors(form, validateResource(v, v.file))) return;
      ctx.submit(form, `res-new-${where}`, async () => {
        const made = await ctx.api.uploadResource(resourceMeta(v), v.file);
        form.reset();
        await redraw();
        return `Uploaded "${made.title}" (unpublished).`;
      });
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
