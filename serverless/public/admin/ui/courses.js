// Owner page — Courses & packages tab (REQ-CMS-01): list, create, details, publish/unpublish,
// archive, thumbnail. Prices: ./course-plans.js. Subjects/chapters: ./course-outline.js.
import { stateBadge, validateCourse, fileProblem } from '../model.js';
import { badge, button, clear, confirmAction, confirmDialog, field, node, safeDelete, showErrors, values } from './common.js';
import { renderPlans } from './course-plans.js';
import { renderOutline } from './course-outline.js';

const KINDS = [{ value: 'generic', label: 'General course' }, { value: 'exam-specific', label: 'Exam-specific course' }];
let selected = null; // course id kept across re-renders of this tab

export async function render(ctx, view) {
  const row = node('div', 'row g-4');
  const left = node('div', 'col-lg-4');
  const right = node('div', 'col-lg-8');
  row.append(left, right);
  view.append(row);

  const redraw = async () => {
    await ctx.refresh();
    drawList();
    drawEditor();
  };

  // ---- create
  const create = node('form', 'panel');
  create.noValidate = true;
  create.append(node('h2', 'h5', 'New course'),
    field({ label: 'Name', name: 'title', attrs: { maxlength: '140' } }),
    field({ label: 'Type', name: 'offeringKind', options: KINDS, value: 'generic' }),
    field({ label: 'Exam name (exam-specific only)', name: 'examTag', attrs: { maxlength: '140' } }));
  const createBtn = node('button', 'btn btn-primary', 'Create as unpublished');
  createBtn.type = 'submit';
  create.append(createBtn);
  create.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(create);
    if (!showErrors(create, validateCourse(v))) return;
    ctx.submit(create, 'course-new', async () => {
      const made = await ctx.api.createCourse({ title: v.title, description: '', offeringKind: v.offeringKind, examTag: v.examTag });
      selected = made.id;
      create.reset();
      await redraw();
      return `Created "${made.title}" (unpublished).`;
    });
  });

  // ---- list
  const listPanel = node('div', 'panel');
  const list = node('ul', 'list-group list-group-flush');
  listPanel.append(node('h2', 'h5', 'Your courses'), list);
  left.append(create, listPanel);

  function drawList() {
    clear(list);
    const courses = ctx.catalog.courses || [];
    if (!courses.length) list.append(node('li', 'list-group-item text-body-secondary', 'No courses yet. Create the first one above.'));
    for (const c of courses) {
      const item = node('li', `list-group-item course-row${c.id === selected ? ' active' : ''}`);
      const pick = button(c.title, () => { selected = c.id; drawList(); drawEditor(); }, 'link', '');
      pick.classList.add('text-start', 'p-0');
      if (c.id === selected) pick.classList.add('link-light');
      const [label, color] = stateBadge(c.status === 'draft' ? 'draft' : c.status);
      // D81: Delete straight from the list (same dialog, refusal message and fallback as the editor's Delete).
      const del = button('Delete', () => deleteCourse(ctx, c, del), 'outline-danger');
      del.setAttribute('aria-label', `Delete ${c.title}`);
      const side = node('span', 'course-row-actions');
      side.append(badge(label, color), del);
      item.append(pick, side);
      list.append(item);
    }
  }

  function drawEditor() {
    clear(right);
    const c = (ctx.catalog.courses || []).find((x) => x.id === selected);
    if (!c) {
      right.append(node('p', 'text-body-secondary', 'Choose a course on the left to edit it.'));
      return;
    }
    right.append(detailsPanel(ctx, c, redraw), pricingPanel(ctx, c, redraw), thumbnailPanel(ctx, c, redraw),
      ...(c.freeForRegistered ? [] : [renderPlans(ctx, c, redraw)]), renderOutline(ctx, c, redraw));
  }

  drawList();
  drawEditor();
}

/**
 * D80/D81 course delete, shared by the "Your courses" row and the editor: only a mistake course (no orders, students,
 * reviews, not Free) is deleted; when 0032 refuses, the dialog says why and offers Unpublish (published) or Archive (draft).
 */
export function deleteCourse(ctx, c, target) {
  return safeDelete(ctx, {
    target, title: `"${c.title}"`,
    what: 'This removes the course, its prices, its subject links and its thumbnail. Subjects, chapters and files stay in Study resources.',
    run: async () => { await ctx.api.deleteCourse(c.id, c.version); if (selected === c.id) selected = null; return `"${c.title}" deleted.`; },
    fallback: c.status === 'archived' ? null : c.status === 'published'
      ? { label: 'Unpublish instead', run: async () => { await ctx.api.setCourseStatus(c.id, c.version, 'draft'); return `"${c.title}" is unpublished. Students who have access keep it.`; } }
      : { label: 'Archive instead', run: async () => { await ctx.api.setCourseStatus(c.id, c.version, 'archived'); return `"${c.title}" is archived.`; } },
  });
}

function detailsPanel(ctx, c, redraw) {
  const panel = node('div', 'panel');
  const head = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-3');
  const [label, color] = stateBadge(c.status);
  head.append(node('h2', 'h4 mb-0 me-auto', c.title), badge(label, color));
  const status = (to, text, variant, question) => {
    const b = button(text, () => {
      if (question && !confirmAction(question)) return;
      ctx.submit(b, `course-status-${c.id}`, async () => {
        await ctx.api.setCourseStatus(c.id, c.version, to);
        await redraw();
        return {
          message: `"${c.title}" is now ${to === 'draft' ? 'unpublished' : to}.`,
          undo: async () => {
            const now = (await ctx.refresh()).courses.find((x) => x.id === c.id);
            await ctx.api.setCourseStatus(c.id, now.version, c.status);
            await ctx.rerender();
            return `"${c.title}" is back to ${c.status === 'draft' ? 'unpublished' : c.status}.`;
          },
        };
      });
    }, variant);
    return b;
  };
  if (c.status !== 'published') head.append(status('published', 'Publish', 'success', `Publish "${c.title}"? It will appear in the public catalogue within about a minute.`));
  if (c.status === 'published') head.append(status('draft', 'Unpublish', 'outline-secondary', `Unpublish "${c.title}"? It leaves the public catalogue; students who already have access keep it.`));
  if (c.status !== 'archived') head.append(status('archived', 'Archive', 'outline-danger', `Archive "${c.title}"? It is hidden everywhere but can be restored.`));
  else head.append(status('draft', 'Restore', 'outline-secondary'));
  const del = button('Delete', () => deleteCourse(ctx, c, del), 'outline-danger');
  head.append(del);

  const form = node('form');
  form.noValidate = true;
  form.append(
    field({ label: 'Name', name: 'title', value: c.title, attrs: { maxlength: '140' } }),
    field({ label: 'Type', name: 'offeringKind', options: KINDS, value: c.offeringKind }),
    field({ label: 'Exam name', name: 'examTag', value: c.examTag, attrs: { maxlength: '140' } }),
    field({ label: 'Description (shown on the course page)', name: 'description', rows: 5, value: c.description, attrs: { maxlength: '5000' } }));
  const save = node('button', 'btn btn-primary', 'Save details');
  save.type = 'submit';
  form.append(save);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    if (!showErrors(form, validateCourse(v))) return;
    ctx.submit(form, `course-edit-${c.id}`, async () => {
      await ctx.api.updateCourse(c.id, { version: c.version, title: v.title, description: v.description, offeringKind: v.offeringKind, examTag: v.examTag });
      await redraw();
      return 'Details saved.';
    });
  });
  panel.append(head, form);
  return panel;
}

function thumbnailPanel(ctx, c, redraw) {
  const form = node('form', 'panel');
  form.noValidate = true;
  const note = c.thumbnailId
    ? (c.status === 'published' ? 'Current thumbnail:' : 'A thumbnail is set. It shows publicly once the course is published.')
    : 'No thumbnail yet. JPEG, PNG or WebP, up to 2 MB.';
  form.append(node('h3', 'h5', 'Thumbnail image'), node('p', 'small text-body-secondary', note));
  if (c.thumbnailId && c.status === 'published') {
    const img = node('img', 'img-thumbnail mb-2');
    img.src = `/api/thumbs/${encodeURIComponent(c.thumbnailId)}`;
    img.alt = `${c.title} thumbnail`;
    img.width = 240;
    form.append(img);
  }
  form.append(field({ label: 'Image file', name: 'file', type: 'file', attrs: { accept: 'image/jpeg,image/png,image/webp' } }));
  const up = node('button', 'btn btn-outline-primary', 'Upload image');
  up.type = 'submit';
  form.append(up);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { file } = values(form);
    const problem = fileProblem(file, 'image');
    if (!showErrors(form, problem ? { file: problem } : {})) return;
    ctx.submit(form, `course-thumb-${c.id}`, async () => {
      await ctx.api.setThumbnail(c.id, c.version, file);
      form.reset();
      await redraw();
      return 'Thumbnail saved.';
    });
  });
  return form;
}

/** D80: Free (every registered student, ₹0) or Paid (₹ plans with validity days, set below). */
export function pricingPanel(ctx, c, redraw) {
  const panel = node('div', 'panel');
  panel.dataset.pricing = c.id;
  const free = Boolean(c.freeForRegistered);
  const live = (c.plans || []).filter((p) => !p.archivedAt);
  panel.append(node('h3', 'h5', 'Pricing'), node('p', 'mb-2', free
    ? 'Free: every registered student gets this course at ₹0.'
    : `Paid: students buy a plan below (${live.length ? `${live.length} plan${live.length === 1 ? '' : 's'}` : 'no plan yet'}).`));
  const group = node('div', 'btn-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Free or Paid');
  const choose = (toFree) => async () => {
    if (toFree === free) return;
    const ok = await confirmDialog(toFree
      ? { title: `Make "${c.title}" Free?`, confirmLabel: 'Make Free', variant: 'primary',
        body: `Every registered student, now and in future, gets it at ₹0.${live.length ? ` Its ${live.length} price plan${live.length === 1 ? ' is' : 's are'} taken off sale (orders already placed are kept).` : ''}` }
      : { title: `Make "${c.title}" Paid?`, confirmLabel: 'Make Paid', variant: 'primary',
        body: 'New students will need to buy a plan. Students who already have it free keep their access. Add a price plan next.' });
    if (!ok) return;
    ctx.submit(group, `course-free-${c.id}`, async () => {
      await ctx.api.setCourseFree(c.id, c.version, toFree);
      await redraw();
      return toFree ? `"${c.title}" is Free for registered students.` : `"${c.title}" is Paid. Add a price plan.`;
    });
  };
  for (const [label, isFree] of [['Free', true], ['Paid', false]]) {
    const b = button(label, choose(isFree), isFree === free ? 'primary' : 'outline-primary');
    b.setAttribute('aria-pressed', String(isFree === free));
    group.append(b);
  }
  panel.append(group);
  return panel;
}
