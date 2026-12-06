// Owner page — a course's subjects/books and their chapters/topics (REQ-CMS-02). A subject can
// belong to several courses (linked, not copied). Order changes show to students on next load.
import { examFolderName, examFolderTitle, moved, topicTitle } from '../model.js';
import { badge, button, confirmAction, field, node, safeDelete, showErrors, values } from './common.js';
import { itemPricing } from './item-price.js';

export function renderOutline(ctx, course, redraw) {
  const panel = node('div', 'panel');
  panel.append(node('h3', 'h5', 'Subjects and chapters'),
    node('p', 'small text-body-secondary', 'Students see subjects and chapters in this order. Archived items are hidden from students and can be restored.'));
  const subjects = (course.subjectIds || []).map((id) => ctx.catalog.subjects.find((s) => s.id === id)).filter(Boolean);
  if (!subjects.length) panel.append(node('p', 'text-body-secondary', 'No subjects in this course yet.'));
  const ids = subjects.map((s) => s.id);
  for (const s of subjects) panel.append(subjectBlock(ctx, course, s, ids, redraw));
  panel.append(addSubjectForm(ctx, course, redraw), linkSubjectForm(ctx, course, redraw));
  return panel;
}

function act(ctx, label, key, question, fn, variant) {
  const b = button(label, () => {
    if (question && !confirmAction(question)) return;
    ctx.submit(b, key, fn);
  }, variant);
  return b;
}

function rename(ctx, kind, item, redraw) {
  return act(ctx, 'Rename', `${kind}-${item.id}`, null, async () => {
    const title = window.prompt(`New name for "${item.title}":`, item.title);
    if (title === null || !title.trim()) return 'Name unchanged.';
    await ctx.api.updateNode(kind, item.id, { title: title.trim() });
    await redraw();
    return 'Renamed.';
  });
}

function archiveToggle(ctx, kind, item, redraw) {
  const archived = Boolean(item.archivedAt);
  return act(ctx, archived ? 'Restore' : 'Archive', `${kind}-${item.id}`,
    archived ? null : `Archive "${item.title}"? Students stop seeing it and everything under it; you can restore it.`,
    async () => {
      await ctx.api.archiveNode(kind, item.id, !archived);
      await redraw();
      return archived ? 'Restored.' : 'Archived.';
    }, archived ? 'outline-secondary' : 'outline-danger');
}

// D80: confirmed in a dialog that says what goes; a subject or chapter still in use is refused and Archive is offered.
export function remove(ctx, kind, item, redraw) {
  const del = button('Delete', () => {
    const chapters = kind === 'subject' ? (ctx.catalog.chapters || []).filter((c) => c.subjectId === item.id).length : 0;
    return safeDelete(ctx, {
      target: del, title: `the ${kind} "${item.title}"`,
      what: chapters
        ? `It still has ${chapters} chapter${chapters === 1 ? '' : 's'}: delete or move ${chapters === 1 ? 'it' : 'them'} first, or archive the subject instead.`
        : `This deletes the ${kind} only if nothing uses it (no ${kind === 'subject' ? 'chapters or course links' : 'files, questions or course links'}). A mock test placed here is kept and becomes unplaced.`,
      run: async () => { await ctx.api.deleteNode(kind, item.id); await redraw(); return 'Deleted.'; },
      fallback: item.archivedAt ? null : { label: 'Archive instead', run: async () => { await ctx.api.archiveNode(kind, item.id, true); return 'Archived. Students no longer see it.'; } },
    });
  }, 'outline-danger');
  return del;
}

function subjectBlock(ctx, course, s, ids, redraw) {
  const box = node('div', 'border rounded p-2 mb-3');
  const head = node('div', 'd-flex flex-wrap align-items-center gap-1');
  head.append(node('strong', 'me-auto', s.title));
  const exam = examFolderName(s.title);
  if (exam) head.append(badge(`Model Question Sets folder: ${exam}`, 'info'));
  if (s.archivedAt) head.append(badge('Archived', 'dark'));
  const move = (step, label) => act(ctx, label, `order-${course.id}`, null, async () => {
    await ctx.api.reorder('course-subjects', course.id, moved(ids, s.id, step));
    await redraw();
    return 'Order saved.';
  });
  head.append(move(-1, '↑'), move(1, '↓'), rename(ctx, 'subject', s, redraw), archiveToggle(ctx, 'subject', s, redraw),
    act(ctx, 'Remove from course', `subject-${s.id}`, `Remove "${s.title}" from "${course.title}"? The subject itself is kept.`,
      async () => {
        await ctx.api.unlinkSubject(course.id, s.id);
        await redraw();
        return 'Removed from this course.';
      }),
    remove(ctx, 'subject', s, redraw));
  box.append(head);
  if (!s.archivedAt) box.append(itemPricing(ctx, { kind: 'subject', id: s.id, title: s.title, redraw }));   // D86

  const chapters = ctx.catalog.chapters.filter((c) => c.subjectId === s.id);
  const live = chapters.filter((c) => !c.archivedAt).map((c) => c.id);
  const list = node('ol', 'mt-2 mb-2');
  for (const ch of chapters) {
    const li = node('li', 'mb-1');
    li.append(node('span', 'me-2', ch.title));
    if (ch.archivedAt) li.append(badge('Archived', 'dark'), ' ');
    else {
      for (const [step, label] of [[-1, '↑'], [1, '↓']]) {
        li.append(act(ctx, label, `order-${s.id}`, null, async () => {
          await ctx.api.reorder('chapters', s.id, moved(live, ch.id, step));
          await redraw();
          return 'Order saved.';
        }), ' ');
      }
    }
    li.append(rename(ctx, 'chapter', ch, redraw), ' ', archiveToggle(ctx, 'chapter', ch, redraw), ' ', remove(ctx, 'chapter', ch, redraw));
    if (!ch.archivedAt) li.append(itemPricing(ctx, { kind: 'chapter', id: ch.id, title: ch.title, redraw }));   // D86
    list.append(li);
  }
  if (!chapters.length) list.append(node('li', 'text-body-secondary', 'No chapters yet.'));
  box.append(list, exam ? addTopicForm(ctx, s, redraw) : addChapterForm(ctx, s, redraw));
  return box;
}

// F2: a Model Question Sets folder's chapters must be "Topic N — Title" for the public topic cards (D45).
export function addTopicForm(ctx, s, redraw) {
  const form = node('form', 'd-flex flex-wrap gap-2 align-items-start');
  form.noValidate = true;
  form.append(field({ label: 'Topic number', name: 'number', type: 'number', attrs: { min: '1', max: '999', step: '1' } }),
    field({ label: 'Topic title', name: 'title', attrs: { maxlength: '120' } }));
  const b = node('button', 'btn btn-outline-primary btn-sm mt-4', 'Add topic');
  b.type = 'submit';
  form.append(b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const title = topicTitle(v.number, v.title);
    const errors = {};
    if (!/^[1-9]\d{0,2}$/.test(String(v.number).trim())) errors.number = 'Enter a whole number from 1 to 999.';
    else if (!title) errors.title = 'Enter the topic title.';
    if (!showErrors(form, errors)) return;
    ctx.submit(form, `chapter-new-${s.id}`, async () => {
      await ctx.api.createChapter({ subjectId: s.id, title, description: '' });
      form.reset();
      await redraw();
      return `Added "${title}".`;
    });
  });
  return form;
}

export function addChapterForm(ctx, s, redraw) {
  const form = node('form', 'd-flex gap-2 align-items-start');
  form.noValidate = true;
  const f = field({ label: 'New chapter / topic', name: 'title', attrs: { maxlength: '140' } });
  const b = node('button', 'btn btn-outline-primary btn-sm mt-4', 'Add chapter');
  b.type = 'submit';
  form.append(f, b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { title } = values(form);
    if (!showErrors(form, title.trim() ? {} : { title: 'Enter the chapter name.' })) return;
    ctx.submit(form, `chapter-new-${s.id}`, async () => {
      await ctx.api.createChapter({ subjectId: s.id, title: title.trim(), description: '' });
      form.reset();
      await redraw();
      return 'Chapter added.';
    });
  });
  return form;
}

function addSubjectForm(ctx, course, redraw) {
  const form = node('form', 'd-flex flex-wrap gap-2 align-items-start');
  form.noValidate = true;
  const f = field({ label: 'New subject / book in this course', name: 'title', attrs: { maxlength: '140' } });
  const b = node('button', 'btn btn-outline-primary mt-4', 'Add subject');
  b.type = 'submit';
  // F2: an examination folder for Model Question Sets; the name typed is then the examination's name.
  const folder = field({ label: 'This is a Model Question Sets examination folder (type the examination name above)',
    name: 'examFolder', type: 'checkbox', value: false });
  form.append(f, b, folder);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const title = v.examFolder ? examFolderTitle(v.title) : v.title.trim();
    if (!showErrors(form, title ? {} : { title: v.examFolder ? 'Enter the examination name (up to 118 characters).' : 'Enter the subject name.' })) return;
    ctx.submit(form, `subject-new-${course.id}`, async () => {
      const s = await ctx.api.createSubject({ title, description: '' });
      await ctx.api.linkSubject(course.id, s.id);
      form.reset();
      await redraw();
      return `Subject "${s.title}" added to this course.`;
    });
  });
  return form;
}

function linkSubjectForm(ctx, course, redraw) {
  const linked = new Set(course.subjectIds || []);
  const others = ctx.catalog.subjects.filter((s) => !linked.has(s.id) && !s.archivedAt);
  const form = node('form', 'd-flex gap-2 align-items-start');
  if (!others.length) return form;
  form.noValidate = true;
  const f = field({ label: 'Or reuse an existing subject', name: 'subjectId', value: '',
    options: [{ value: '', label: 'Choose a subject…' }, ...others.map((s) => ({ value: s.id, label: s.title }))] });
  const b = node('button', 'btn btn-outline-secondary mt-4', 'Add to course');
  b.type = 'submit';
  form.append(f, b);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { subjectId } = values(form);
    if (!showErrors(form, subjectId ? {} : { subjectId: 'Choose a subject.' })) return;
    ctx.submit(form, `subject-link-${course.id}`, async () => {
      await ctx.api.linkSubject(course.id, subjectId);
      await redraw();
      return 'Subject added to this course (shared, not copied).';
    });
  });
  return form;
}
