// Owner page — Study resources tab (REQ-CMS-03): per chapter/topic, upload Study Material,
// Summary, Mind Map or Other PDF; edit, publish, replace, reorder, archive, delete a draft.
// "Course-level documents" holds Other PDFs that are not filed under a chapter.
import { ACCESS, RESOURCE_TYPES, moved, resourceMeta, validateResource } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';
import { resourceRow } from './resource-row.js';

const COURSE_LEVEL = 'course-level';
let where = ''; // selected chapter id or COURSE_LEVEL, kept across re-renders

function chapterOptions(cat) {
  const out = [];
  for (const ch of cat.chapters.filter((c) => !c.archivedAt)) {
    const subject = cat.subjects.find((s) => s.id === ch.subjectId);
    const courses = cat.courses.filter((c) => (c.subjectIds || []).includes(ch.subjectId)).map((c) => c.title);
    out.push({ value: ch.id, label: `${courses.length ? `${courses.join(', ')} › ` : ''}${subject ? subject.title : 'Subject'} › ${ch.title}` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

export async function render(ctx, view) {
  const chooser = node('div', 'panel');
  const listBox = node('div', 'panel');
  const uploadBox = node('div', 'panel');
  view.append(chooser, uploadBox, listBox);

  const redraw = async () => {
    await ctx.refresh();
    drawChooser();
    drawUpload();
    drawList();
  };

  function drawChooser() {
    clear(chooser).append(node('h2', 'h5', 'Where'));
    const opts = chapterOptions(ctx.catalog);
    if (!opts.length) chooser.append(node('p', 'small text-body-secondary', 'Create a subject and a chapter in the Courses tab first; chapter material is filed under a chapter.'));
    const f = field({ label: 'Chapter / topic', name: 'where', value: where,
      options: [{ value: '', label: 'Choose a chapter…' }, ...opts, { value: COURSE_LEVEL, label: 'Course-level documents (no chapter)' }] });
    f.querySelector('select').addEventListener('change', (e) => { where = e.target.value; drawUpload(); drawList(); });
    chooser.append(f);
  }

  function drawUpload() {
    clear(uploadBox);
    if (!where) return uploadBox.append(node('p', 'text-body-secondary mb-0', 'Choose a chapter above to add or manage its resources.'));
    const types = where === COURSE_LEVEL ? RESOURCE_TYPES.filter((t) => !t.chapter) : RESOURCE_TYPES;
    const form = node('form');
    form.noValidate = true;
    form.append(node('h2', 'h5', 'Upload a resource'),
      node('p', 'small text-body-secondary', 'Uploads start unpublished. Nothing reaches students until you publish.'),
      field({ label: 'Title', name: 'title', attrs: { maxlength: '140' } }),
      field({ label: 'Type', name: 'kind', value: types[0].kind, options: types.map((t) => ({ value: t.kind, label: t.label })) }),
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
    listBox.append(node('h2', 'h5', `Resources (${items.length})`));
    if (!items.length) return listBox.append(node('p', 'text-body-secondary mb-0', 'No resources here yet.'));
    const live = items.filter((a) => a.state !== 'archived').map((a) => a.id);
    const ul = node('ul', 'list-group');
    for (const a of items) {
      ul.append(resourceRow(ctx, a, {
        done: redraw,
        move: where === COURSE_LEVEL || a.state === 'archived' ? null : (step) =>
          ctx.submit(ul, `order-${where}`, async () => {
            await ctx.api.reorder('resources', where, moved(live, a.id, step));
            await redraw();
            return 'Order saved.';
          }),
        linkCourses: where === COURSE_LEVEL ? ctx.catalog.courses.filter((c) => c.status !== 'archived') : null,
      }));
    }
    listBox.append(ul);
  }

  drawChooser();
  drawUpload();
  drawList();
}
