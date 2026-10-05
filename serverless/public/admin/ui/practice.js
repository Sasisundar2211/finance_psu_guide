// Owner page — Practice MCQs tab (REQ-CMS-05): manual questions per chapter/topic with options,
// the correct option and an explanation; save as unpublished, then publish. Practice questions
// are kept apart from formal mock questions (D23/D25.2): their answers reach entitled students
// for immediate feedback; mock answer keys never do. Ever-published questions are archived,
// never deleted (D25.1 safe delete).
import { mcqPayload } from '../model.js';
import { badge, button, clear, confirmAction, field, node } from './common.js';
import { mcqForm } from './mcq-form.js';
import { importPanel } from './question-import.js';

let chapterId = '';

function chapterOptions(cat) {
  return cat.chapters.filter((c) => !c.archivedAt).map((ch) => {
    const s = cat.subjects.find((x) => x.id === ch.subjectId);
    return { value: ch.id, label: `${s ? s.title : 'Subject'} › ${ch.title}` };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

const STATE = { draft: ['Unpublished', 'secondary'], published: ['Published', 'success'], archived: ['Archived', 'dark'] };

export async function render(ctx, view) {
  const pick = node('div', 'panel');
  const editor = node('div', 'panel');
  const listBox = node('div', 'panel');
  view.append(pick, editor, listBox);

  const f = field({ label: 'Chapter / topic', name: 'chapterId', value: chapterId,
    options: [{ value: '', label: 'Choose a chapter…' }, ...chapterOptions(ctx.catalog)] });
  f.querySelector('select').addEventListener('change', (e) => { chapterId = e.target.value; drawEditor(); drawList(); });
  pick.append(node('h2', 'h5', 'Practice questions'),
    node('p', 'small text-body-secondary', 'Students of a course that contains this chapter answer these and see right/wrong plus your explanation immediately. New questions are saved unpublished. Formal mock-test questions are managed in the Mock tests tab.'), f);

  function drawEditor(edit = null) {
    clear(editor);
    if (!chapterId) return editor.append(node('p', 'text-body-secondary mb-0', 'Choose a chapter to add questions.'));
    editor.append(mcqForm(ctx, {
      heading: edit ? 'Edit question' : 'New question',
      initial: edit || {},
      explanationLabel: 'Explanation shown after answering',
      submitLabel: edit ? 'Save changes' : 'Save as unpublished',
      lockKey: edit ? `mcq-${edit.id}` : `mcq-new-${chapterId}`,
      validate: (v) => mcqPayload({ ...v, chapterId }),
      onCancel: edit ? () => drawEditor() : null,
      async onSave(payload) {
        if (edit) {
          const { chapterId: _c, ...changes } = payload;
          await ctx.api.updatePractice(edit.id, { version: edit.version, ...changes });
        } else {
          await ctx.api.createPractice(payload);
        }
        drawEditor();
        await drawList();
        return edit ? 'Question updated.' : 'Question saved (unpublished).';
      },
    }));
    if (!edit) {
      editor.append(importPanel(ctx, {
        kind: 'practice', chapterId,
        existing: () => ctx.api.practiceList(chapterId),
        save: (payload) => ctx.api.createPractice(payload),
        done: drawList,
      }));
    }
  }

  async function drawList() {
    clear(listBox);
    if (!chapterId) return;
    listBox.append(node('p', 'text-body-secondary', 'Loading questions…'));
    let items;
    try {
      items = await ctx.api.practiceList(chapterId);
    } catch (err) {
      clear(listBox).append(node('div', 'alert alert-danger', err.message || 'Could not load the questions.'));
      return;
    }
    const live = items.filter((q) => q.state !== 'archived');
    const archived = items.length - live.length;
    clear(listBox).append(node('h3', 'h5', `Questions (${live.length}${archived ? `, ${archived} archived` : ''})`));
    const ol = node('ol', 'list-unstyled');
    for (const q of items) ol.append(row(q));
    listBox.append(ol);
  }

  function row(q) {
    const li = node('li', 'border rounded p-2 mb-2');
    li.dataset.questionId = q.id;
    const head = node('div', 'd-flex justify-content-between gap-2');
    head.append(node('strong', '', q.stem), badge(...STATE[q.state]));
    const opts = node('ol', 'small mb-1');
    opts.type = 'A';
    q.options.forEach((o, i) => opts.append(node('li', i === q.correctIndex ? 'fw-semibold text-success' : '', i === q.correctIndex ? `${o} ✓` : o)));
    const bar = node('div', 'd-flex flex-wrap gap-1');
    if (q.state !== 'archived') bar.append(button('Edit', () => { drawEditor(q); editor.scrollIntoView(); }));
    const setState = (label, state, ask) => {
      const b = button(label, () => {
        if (ask && !confirmAction(ask)) return;
        ctx.submit(b, `mcq-${q.id}`, async () => {
          await ctx.api.setPracticeState(q.id, q.version, state);
          await drawList();
          return { published: 'Question published.', draft: 'Question unpublished.', archived: 'Question archived.' }[state];
        });
      }, state === 'archived' ? 'outline-danger' : 'outline-primary');
      bar.append(b);
    };
    if (q.state === 'draft') setState('Publish', 'published');
    if (q.state === 'published') setState('Unpublish', 'draft', 'Hide this question from students?');
    if (q.state === 'archived') setState('Restore as unpublished', 'draft');
    if (q.state !== 'archived' && q.firstPublishedAt) setState('Archive', 'archived', 'Archive this question? Students will no longer see it.');
    if (!q.firstPublishedAt) {
      const del = button('Delete', () => {
        if (!confirmAction('Delete this never-published question?')) return;
        ctx.submit(del, `mcq-${q.id}`, async () => {
          await ctx.api.deletePractice(q.id, q.version);
          await drawList();
          return 'Question deleted.';
        });
      }, 'outline-danger');
      bar.append(del);
    }
    li.append(head, opts, node('p', 'small text-body-secondary mb-1', `Explanation: ${q.explanation}`), bar);
    return li;
  }

  drawEditor();
  await drawList();
}
