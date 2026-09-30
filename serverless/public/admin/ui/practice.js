// Owner page — Practice MCQs tab (REQ-CMS-05): manual questions per chapter/topic with options,
// the correct option and an explanation. Practice questions are kept apart from formal mock
// questions (D23/D25.2): their answers may be shown to students; mock answer keys never are.
// The server side arrives with migration 0009; until then list/save report PENDING_0009.
import { ApiError, mcqPayload } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';

const MAX_OPTIONS = 6;
let chapterId = '';

function chapterOptions(cat) {
  return cat.chapters.filter((c) => !c.archivedAt).map((ch) => {
    const s = cat.subjects.find((x) => x.id === ch.subjectId);
    return { value: ch.id, label: `${s ? s.title : 'Subject'} › ${ch.title}` };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

function notice(box, err) {
  clear(box).append(node('div', err instanceof ApiError && err.code === 'PENDING_0009' ? 'alert alert-secondary' : 'alert alert-danger',
    err instanceof ApiError ? err.message : 'Could not load the questions.'));
}

export async function render(ctx, view) {
  const pick = node('div', 'panel');
  const editor = node('div', 'panel');
  const listBox = node('div', 'panel');
  view.append(pick, editor, listBox);

  const f = field({ label: 'Chapter / topic', name: 'chapterId', value: chapterId,
    options: [{ value: '', label: 'Choose a chapter…' }, ...chapterOptions(ctx.catalog)] });
  f.querySelector('select').addEventListener('change', (e) => { chapterId = e.target.value; drawEditor(); drawList(); });
  pick.append(node('h2', 'h5', 'Practice questions'),
    node('p', 'small text-body-secondary', 'Students answer these per chapter and see right/wrong plus your explanation immediately. Formal mock-test questions are managed separately.'), f);

  function drawEditor() {
    clear(editor);
    if (!chapterId) return editor.append(node('p', 'text-body-secondary mb-0', 'Choose a chapter to add questions.'));
    const form = node('form');
    form.noValidate = true;
    form.append(node('h3', 'h5', 'New question'), field({ label: 'Question', name: 'stem', rows: 3, attrs: { maxlength: '2000' } }));
    const opts = node('fieldset', 'mb-2');
    opts.append(node('legend', 'form-label fs-6', 'Options (fill 2 to 6) — tick the correct one'));
    for (let i = 0; i < MAX_OPTIONS; i += 1) {
      const row = node('div', 'input-group mb-1');
      const mark = node('div', 'input-group-text');
      const radio = node('input', 'form-check-input mt-0');
      radio.type = 'radio';
      radio.name = 'correctIndex';
      radio.value = String(i);
      radio.setAttribute('aria-label', `Option ${i + 1} is correct`);
      mark.append(radio);
      const text = node('input', 'form-control');
      text.name = `option${i}`;
      text.maxLength = 500;
      text.setAttribute('aria-label', `Option ${i + 1}`);
      row.append(mark, text);
      opts.append(row);
    }
    for (const name of ['options', 'correctIndex']) {
      const err = node('div', 'invalid-feedback');
      err.dataset.error = name;
      opts.append(err);
    }
    form.append(opts, field({ label: 'Explanation shown after answering', name: 'explanation', rows: 3, attrs: { maxlength: '4000' } }));
    const save = node('button', 'btn btn-primary', 'Save question');
    save.type = 'submit';
    form.append(save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = values(form);
      const picked = form.querySelector('input[name=correctIndex]:checked');
      // Keep the option numbering the owner sees: blanks are removed, so re-index the tick.
      const texts = [...Array(MAX_OPTIONS).keys()].map((i) => v[`option${i}`] || '');
      const kept = texts.map((t, i) => [t.trim(), i]).filter(([t]) => t);
      const correct = picked ? kept.findIndex(([, i]) => String(i) === picked.value) : -1;
      const { errors, payload } = mcqPayload({ chapterId, stem: v.stem, options: texts, correctIndex: correct < 0 ? '' : correct, explanation: v.explanation });
      if (!showErrors(form, errors)) return;
      ctx.submit(form, `mcq-new-${chapterId}`, async () => {
        await ctx.api.savePractice(null, payload);
        form.reset();
        await drawList();
        return 'Question saved.';
      });
    });
    editor.append(form);
  }

  async function drawList() {
    clear(listBox);
    if (!chapterId) return;
    listBox.append(node('p', 'text-body-secondary', 'Loading questions…'));
    try {
      const items = await ctx.api.practiceList(chapterId);
      clear(listBox).append(node('h3', 'h5', `Questions (${items.length})`));
      const ol = node('ol');
      for (const q of items) ol.append(node('li', 'mb-1', q.stem));
      listBox.append(ol);
    } catch (err) {
      notice(listBox, err);
    }
  }

  drawEditor();
  await drawList();
}
