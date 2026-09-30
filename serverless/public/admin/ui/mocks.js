// Owner page — Mock tests tab (REQ-CMS-06, D25.2 item 4): every rule is set per test. Formal
// answer keys are held server-side only (D23). The mock-test API arrives with migration 0009;
// until then saving, questions and publishing report PENDING_0009 and nothing is claimed saved.
import { ApiError, RESULT_VISIBILITY, SOLUTION_VISIBILITY, mockPayload } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';

const CLASSES = [{ value: 'exam-wise', label: 'Exam-wise (full paper)' }, { value: 'subject-wise', label: 'Subject-wise' }];

function row(...cols) {
  const r = node('div', 'row g-2');
  for (const [el, cls] of cols) {
    const c = node('div', cls);
    c.append(el);
    r.append(c);
  }
  return r;
}

export async function render(ctx, view) {
  const listBox = node('div', 'panel');
  const editor = node('div', 'panel');
  view.append(listBox, editor);

  listBox.append(node('h2', 'h5', 'Mock tests'), node('p', 'text-body-secondary', 'Loading…'));
  try {
    const items = await ctx.api.mockList();
    clear(listBox).append(node('h2', 'h5', `Mock tests (${items.length})`));
    const ul = node('ul');
    for (const m of items) ul.append(node('li', '', m.title));
    listBox.append(ul);
  } catch (err) {
    clear(listBox).append(node('h2', 'h5', 'Mock tests'), node('div',
      err instanceof ApiError && err.code === 'PENDING_0009' ? 'alert alert-secondary mb-0' : 'alert alert-danger mb-0',
      err instanceof ApiError ? err.message : 'Could not load mock tests.'));
  }

  const form = node('form');
  form.noValidate = true;
  const closeWrap = field({ label: 'Test closes on (for "after the test closes")', name: 'closeOn', type: 'date' });
  closeWrap.hidden = true;
  form.append(
    node('h2', 'h5', 'New mock test'),
    row([field({ label: 'Title', name: 'title', attrs: { maxlength: '140' } }), 'col-md-8'],
      [field({ label: 'Type', name: 'classification', value: 'exam-wise', options: CLASSES }), 'col-md-4']),
    row([field({ label: 'Duration (minutes)', name: 'durationMinutes', type: 'number', value: '60', attrs: { min: '1', max: '600', step: '1' } }), 'col-md-3'],
      [field({ label: 'Marks per correct answer', name: 'marksCorrect', type: 'number', value: '1', attrs: { min: '0', step: '0.25' } }), 'col-md-3'],
      [field({ label: 'Marks deducted per wrong answer', name: 'negativeMarks', type: 'number', value: '0', attrs: { min: '0', step: '0.25' } }), 'col-md-3'],
      [field({ label: 'Marks for unanswered', name: 'unansweredMarks', type: 'number', value: '0', attrs: { step: '0.25' } }), 'col-md-3']),
    row([field({ label: 'Attempts allowed (blank = unlimited)', name: 'maxAttempts', type: 'number', value: '1', attrs: { min: '1', max: '100', step: '1' } }), 'col-md-4'],
      [field({ label: 'Show results', name: 'resultVisibility', value: 'on_submit', options: RESULT_VISIBILITY }), 'col-md-4'],
      [field({ label: 'Show solutions / explanations', name: 'solutionVisibility', value: 'after_close', options: SOLUTION_VISIBILITY }), 'col-md-4']),
    closeWrap);

  const courses = ctx.catalog.courses.filter((c) => c.status !== 'archived');
  const links = node('fieldset', 'mb-3');
  links.append(node('legend', 'form-label fs-6', 'Include in courses (students of these courses get the test)'));
  if (!courses.length) links.append(node('p', 'small text-body-secondary', 'No courses yet.'));
  for (const c of courses) links.append(field({ label: c.title, name: `course_${c.id}`, type: 'checkbox' }));
  form.append(links,
    node('p', 'small text-body-secondary', 'Next, after saving: add the questions (kept separate from practice questions so answer keys are never sent to students before they finish), then publish. Standalone price plans are set after saving.'));
  const save = node('button', 'btn btn-primary', 'Save mock test');
  save.type = 'submit';
  form.append(save);

  const syncClose = () => {
    const v = values(form);
    closeWrap.hidden = ![v.resultVisibility, v.solutionVisibility].includes('after_close');
  };
  form.addEventListener('change', syncClose);
  syncClose();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const { errors, payload } = mockPayload(v);
    if (!showErrors(form, errors)) return;
    payload.courseIds = courses.filter((c) => v[`course_${c.id}`]).map((c) => c.id);
    ctx.submit(form, 'mock-new', async () => {
      await ctx.api.saveMock(null, payload);
      form.reset();
      syncClose();
      return 'Mock test saved.';
    });
  });
  editor.append(form);
}
