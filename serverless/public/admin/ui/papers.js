// Owner page — Previous papers tab (REQ-CMS-04, D29, D25.2 item 3): upload, name and the details
// the owner actually knows (nothing is invented), Public / Signed-in / Entitled access, publish,
// replace, archive. Entitled papers open for students of the courses they are added to.
import { ACCESS, paperMeta, validatePaper } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';
import { resourceRow } from './resource-row.js';

function paperFields(p = {}) {
  return [
    field({ label: 'Organisation / PSU (optional)', name: 'company', value: p.company || '', attrs: { maxlength: '140' } }),
    field({ label: 'Role or exam (optional)', name: 'roleOrExam', value: p.roleOrExam || '', attrs: { maxlength: '140' } }),
    field({ label: 'Paper number (optional)', name: 'paperNumber', type: 'number', value: p.paperNumber ?? '', attrs: { min: '1', step: '1' } }),
    field({ label: 'Exam year (optional)', name: 'year', type: 'number', value: p.year ?? '', attrs: { min: '1950', max: '2100', step: '1' } }),
    field({ label: 'Exam date (optional)', name: 'examDate', type: 'date', value: p.examDate || '' }),
  ];
}

function details(p) {
  if (!p) return '';
  return [p.company, p.roleOrExam, p.paperNumber ? `Paper ${p.paperNumber}` : '', p.examDate || (p.year ? String(p.year) : '')]
    .filter(Boolean).join(' · ');
}

export async function render(ctx, view) {
  const uploadBox = node('div', 'panel');
  const listBox = node('div', 'panel');
  view.append(uploadBox, listBox);
  const redraw = async () => {
    await ctx.refresh();
    drawList();
  };

  const form = node('form');
  form.noValidate = true;
  form.append(node('h2', 'h5', 'Upload a previous paper'),
    node('p', 'small text-body-secondary', 'Only the name is required. Fill in other details only when you know them. New papers start unpublished.'),
    field({ label: 'Paper name', name: 'title', attrs: { maxlength: '140' } }),
    ...paperFields(),
    field({ label: 'Description (optional)', name: 'description', rows: 2, attrs: { maxlength: '2000' } }),
    field({ label: 'Who can open it once published', name: 'accessPolicy', value: 'entitled', options: ACCESS }),
    field({ label: 'PDF file (up to 15 MB)', name: 'file', type: 'file', attrs: { accept: 'application/pdf,.pdf' } }));
  const b = node('button', 'btn btn-primary', 'Upload as unpublished');
  b.type = 'submit';
  form.append(b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    if (!showErrors(form, validatePaper(v, v.file))) return;
    ctx.submit(form, 'paper-new', async () => {
      const made = await ctx.api.uploadResource(paperMeta(v), v.file);
      form.reset();
      await redraw();
      return `Uploaded "${made.title}" (unpublished). Add it to a course if it should be Entitled-only.`;
    });
  });
  uploadBox.append(form);

  function drawList() {
    clear(listBox);
    const papers = ctx.catalog.assets.filter((a) => a.kind === 'PAPER_PDF')
      .sort((x, y) => (x.state === 'archived') - (y.state === 'archived') || x.title.localeCompare(y.title));
    listBox.append(node('h2', 'h5', `Previous papers (${papers.length})`));
    if (!papers.length) return listBox.append(node('p', 'text-body-secondary mb-0', 'No papers yet.'));
    const ul = node('ul', 'list-group');
    for (const a of papers) {
      const li = resourceRow(ctx, a, {
        done: redraw,
        move: null,
        linkCourses: ctx.catalog.courses.filter((c) => c.status !== 'archived'),
        editFields: () => paperFields(a.paper || {}),
        editPayload: (v) => ({ paper: paperMeta({ ...v, title: v.title }).paper }),
      });
      const d = details(a.paper);
      if (d) li.firstChild.after(node('div', 'small', d));
      ul.append(li);
    }
    listBox.append(ul);
  }
  drawList();
}
