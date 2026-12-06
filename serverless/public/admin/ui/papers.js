// Owner page — Previous Papers tab (REQ-CMS-04, D29, D85): Subject / Category → Papers. Level 1 lists the subjects with
// + New Subject, Rename and Delete (a deleted subject's papers move to the default subject, never deleted; the default can be
// renamed, not deleted). Level 2 is one subject's papers: batch PDF upload straight into it (no thumbnail asked for),
// Publish / Unpublish, Move to subject, who may open it (Public / Signed-in = free; Entitled = students of a course that
// contains it, i.e. paid), course links and Delete. Nothing is invented: only the name is required (D29).
import { ACCESS, paperFolders, paperMeta, validatePaper } from '../model.js';
import { badge, button, clear, confirmDialog, field, node, notify, showErrors, values } from './common.js';
import { resourceRow } from './resource-row.js';
import { queueEntry, runQueue } from './resources.js';
import { priceFields, readPrice } from './item-price.js';

let openId = '';   // '' = Level 1 (all subjects); a subject id = Level 2; kept across re-renders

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

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function render(ctx, view) {
  const box = node('div', 'resources-drill');
  view.append(box);
  const redraw = async () => {
    await ctx.refresh();
    draw();
  };
  const go = (id) => {
    openId = id;
    draw();
    box.querySelector('h2')?.focus();
  };
  const editable = () => Array.isArray(ctx.catalog.paperSubjects);   // false only on a database before migration 0034

  function draw() {
    clear(box);
    const folders = paperFolders(ctx.catalog);
    const s = folders.find((f) => f.id === openId);
    if (!s) { openId = ''; return drawSubjects(folders); }
    return drawPapers(s, folders);
  }

  function heading(text, back) {
    const h = node('h2', 'h5', text);
    h.tabIndex = -1;
    if (!back) return [h];
    const nav = node('nav', 'resources-crumbs');
    nav.setAttribute('aria-label', 'Previous Papers location');
    const ol = node('ol', 'breadcrumb mb-2');
    const first = node('li', 'breadcrumb-item');
    const b = button('All Subjects', () => go(''), 'link', '');
    b.classList.add('p-0', 'align-baseline');
    first.append(b);
    const cur = node('li', 'breadcrumb-item active', text);
    cur.setAttribute('aria-current', 'page');
    ol.append(first, cur);
    nav.append(ol);
    return [nav, h];
  }

  // Level 1 -------------------------------------------------------------------------------------------------------
  function drawSubjects(folders) {
    const panel = node('section', 'panel');
    panel.append(...heading('All Subjects', false),
      node('p', 'small text-body-secondary', 'Previous papers are grouped by subject or category (for example AAI, NMDC, BHEL). Choose one to see and upload its papers.'));
    const list = node('ul', 'list-unstyled resource-cards');
    for (const s of folders) {
      const li = node('li', 'resource-card');
      const open = button(s.title, () => go(s.id), 'link', '');
      open.classList.add('resource-card-title');
      const meta = node('div', 'resource-card-meta');
      const live = s.papers.filter((a) => a.state === 'published').length;
      meta.append(node('span', 'small text-body-secondary', `${plural(s.papers.length, 'paper')}, ${live} published`));
      if (s.isDefault) meta.append(badge('Default', 'light border'));
      const actions = node('div', 'resource-card-actions');
      actions.append(button('Open', () => go(s.id), 'outline-primary'));
      if (editable()) {
        const rn = button('Rename', () => renameForm(li, s), 'outline-secondary');
        rn.setAttribute('aria-label', `Rename subject ${s.title}`);
        actions.append(rn);
        if (!s.isDefault) {
          const del = button('Delete', () => deleteSubject(del, s, folders), 'outline-danger');
          del.setAttribute('aria-label', `Delete subject ${s.title}`);
          actions.append(del);
        }
      }
      li.append(open, meta, actions);
      list.append(li);
    }
    panel.append(list);
    if (editable()) panel.append(newSubjectForm());
    box.append(panel);
  }

  function renameForm(li, s) {
    if (li.querySelector('form')) return;
    const form = node('form', 'd-flex flex-wrap gap-2 align-items-start mt-2');
    form.noValidate = true;
    form.append(field({ label: `New name for ${s.title}`, name: 'title', value: s.title, attrs: { maxlength: '140' } }));
    const b = node('button', 'btn btn-primary mt-4', 'Save name');
    b.type = 'submit';
    form.append(b, button('Cancel', () => form.remove(), 'outline-secondary', ''));
    form.lastChild.classList.add('mt-4');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = values(form).title.trim();
      if (!showErrors(form, title ? {} : { title: 'Enter the subject name.' })) return;
      ctx.submit(form, `paper-subject-${s.id}`, async () => {
        await ctx.api.updatePaperSubject(s.id, { title });
        await redraw();
        return `Renamed to "${title}".`;
      });
    });
    li.append(form);
    form.querySelector('input').focus();
  }

  async function deleteSubject(target, s, folders) {
    const home = folders.find((f) => f.isDefault);
    const what = s.papers.length
      ? `Its ${plural(s.papers.length, 'paper')} will move to "${home ? home.title : 'General'}". No paper or file is deleted.`
      : 'It holds no papers.';
    if (!(await confirmDialog({ title: `Delete subject ${s.title}?`, body: what }))) return;
    ctx.submit(target, `paper-subject-${s.id}`, async () => {
      const out = await ctx.api.deletePaperSubject(s.id);
      await redraw();
      return out.moved ? `Subject deleted. ${plural(out.moved, 'paper')} moved to "${home ? home.title : 'General'}".` : 'Subject deleted.';
    });
  }

  function newSubjectForm() {
    const form = node('form', 'd-flex flex-wrap gap-2 align-items-start mt-3');
    form.noValidate = true;
    form.append(field({ label: 'New subject or category (for example AAI, NMDC, BHEL)', name: 'title', attrs: { maxlength: '140' } }));
    const b = node('button', 'btn btn-outline-primary mt-4', '+ New Subject');
    b.type = 'submit';
    form.append(b);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = values(form).title.trim();
      if (!showErrors(form, title ? {} : { title: 'Enter the subject name.' })) return;
      ctx.submit(form, 'paper-subject-new', async () => {
        const made = await ctx.api.createPaperSubject(title);
        openId = made.id;
        await redraw();
        return `Subject "${made.title}" created. Now upload its papers.`;
      });
    });
    return form;
  }

  // Level 2 -------------------------------------------------------------------------------------------------------
  function drawPapers(s, folders) {
    const panel = node('section', 'panel');
    panel.append(...heading(s.title, true),
      node('p', 'small text-body-secondary', 'Uploads start unpublished. Public and Signed-in papers are free; Entitled papers open only for students of a course that contains them (paid).'),
      uploadForm(s));
    panel.append(node('h3', 'h6 mt-3', `Papers (${s.papers.length})`));
    if (!s.papers.length) panel.append(node('p', 'text-body-secondary mb-0', 'No papers in this subject yet.'));
    const ul = node('ul', 'list-group');
    for (const a of s.papers) {
      const li = resourceRow(ctx, a, {
        done: redraw,
        move: null,
        linkCourses: ctx.catalog.courses.filter((c) => c.status !== 'archived'),
        editFields: () => paperFields(a.paper || {}),
        editPayload: (v) => ({ paper: paperMeta({ ...v, title: v.title }).paper }),
      });
      const d = details(a.paper);
      if (d) li.firstChild.after(node('div', 'small', d));
      if (editable() && a.state !== 'archived' && folders.length > 1) li.append(moveControl(a, s, folders));
      ul.append(li);
    }
    panel.append(ul);
    box.append(panel);
  }

  function moveControl(a, s, folders) {
    const form = node('form', 'd-flex flex-wrap gap-2 align-items-end mt-2');
    form.noValidate = true;
    form.append(field({ label: `Move "${a.title}" to subject`, name: 'subjectId', value: s.id,
      options: folders.map((f) => ({ value: f.id, label: f.title })) }));
    const b = node('button', 'btn btn-sm btn-outline-secondary', 'Move');
    b.type = 'submit';
    form.append(b);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const to = folders.find((f) => f.id === values(form).subjectId);
      if (!to || to.id === s.id) return;
      ctx.submit(form, `res-${a.id}`, async () => {
        await ctx.api.setPaperSubject(a.id, a.version, to.id);
        await redraw();
        return `Moved "${a.title}" to ${to.title}.`;
      });
    });
    return form;
  }

  function uploadForm(s) {
    const form = node('form', 'resource-upload');
    form.noValidate = true;
    const picker = field({ label: `PDF files for ${s.title} (choose one or many, up to 15 MB each)`, name: 'files', type: 'file',
      attrs: { accept: 'application/pdf,.pdf', multiple: '' } });
    form.append(node('h3', 'h6', `Upload papers to ${s.title}`), picker,
      field({ label: 'Who can open them once published', name: 'accessPolicy', value: 'entitled', options: ACCESS }),
      ...priceFields('each paper'));   // D86: a Paid paper can also be sold on its own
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
        const head = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-1');
        const color = { ready: 'secondary', saved: 'success', invalid: 'danger', failed: 'danger' }[e.status];
        head.append(node('span', 'small text-break me-auto', e.file.name), badge(e.message, color));
        if (e.status !== 'saved') head.append(button('Remove', () => { entries.splice(i, 1); drawQueue(); }, 'outline-secondary'));
        li.append(head);
        if (e.status === 'ready' || e.status === 'failed') {
          const t = field({ label: `Paper name for ${e.file.name}`, name: `title-${i}`, value: e.title, attrs: { maxlength: '140' } });
          t.querySelector('input').addEventListener('input', (ev) => { e.title = ev.target.value; });
          li.append(t);
        }
        queue.append(li);
      });
      b.disabled = !entries.some((e) => e.status === 'ready' || e.status === 'failed');
    };
    picker.querySelector('input').addEventListener('change', async (ev) => {
      const added = await Promise.all([...(ev.target.files || [])].map(queueEntry));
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
      const waiting = entries.filter((x) => x.status === 'ready' || x.status === 'failed');
      for (const x of waiting) {   // a blank name is caught here, per file, before anything is sent; that file waits
        const errs = validatePaper({ title: x.title });
        if (Object.keys(errs).length) { x.status = 'failed'; x.message = Object.values(errs).join(' '); }
      }
      const go = waiting.filter((x) => !Object.keys(validatePaper({ title: x.title })).length);
      if (!go.length) return drawQueue();
      b.disabled = true;
      const misfiled = [];
      const unpriced = [];
      const result = await runQueue(go, async (x) => {
        const made = await ctx.api.uploadResource(paperMeta({ title: x.title, accessPolicy }), x.file);
        // Saved already: a failed price is reported, never retried as a second upload.
        if (price) { try { await ctx.api.setItemPrice('asset', made.id, price); } catch { unpriced.push(x.file.name); } }
        if (!editable() || s.isDefault) return;
        // Uploads land in the default first. The file is saved by now, so a failed move must not queue it again (a second copy).
        try { await ctx.api.setPaperSubject(made.id, made.version, s.id); } catch { misfiled.push(x.file.name); }
      }, (msg) => { progress.textContent = msg || ''; drawQueue(); });
      const failed = go.filter((x) => x.status === 'failed').map((x) => `${x.file.name}: ${x.message}`);
      const home = (paperFolders(ctx.catalog).find((f) => f.isDefault) || { title: 'General' }).title;
      notify(`${plural(result.saved - misfiled.length, 'paper')} uploaded to ${s.title} as unpublished.`
        + `${misfiled.length ? ` Saved in ${home} instead (open it and use Move): ${misfiled.join('; ')}.` : ''}`
        + `${unpriced.length ? ` Price not saved (set it on the paper): ${unpriced.join('; ')}.` : ''}`
        + `${failed.length ? ` Not uploaded: ${failed.join('; ')}` : ''}`,
        { kind: failed.length || misfiled.length ? 'danger' : 'success' });
      await redraw();
    });
    return form;
  }

  draw();
}
