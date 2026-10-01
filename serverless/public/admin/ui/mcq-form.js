// Owner page — one multiple-choice question form (practice and mock questions). Up to 6 option
// boxes; blanks are dropped and the "correct" tick is re-indexed to the options that remain.
import { field, node, showErrors, values } from './common.js';

export const MAX_OPTIONS = 6;

/**
 * mcqForm({ heading, initial, explanationLabel, submitLabel, lockKey, lockAnswers, validate, onSave, onCancel })
 * `validate(v)` → { errors, payload }; `onSave(payload)` → success message (throws on failure).
 * `lockAnswers`: options and the correct answer are shown read-only (a test students already took).
 */
export function mcqForm(ctx, { heading, initial = {}, explanationLabel, submitLabel, lockKey, lockAnswers = false, validate, onSave, onCancel }) {
  const form = node('form');
  form.noValidate = true;
  form.append(node('h3', 'h6', heading), field({ label: 'Question', name: 'stem', rows: 3, value: initial.stem || '', attrs: { maxlength: '4000' } }));
  const opts = node('fieldset', 'mb-2');
  opts.append(node('legend', 'form-label fs-6', lockAnswers ? 'Options (locked: students already took this test)' : 'Options (fill 2 to 6) — tick the correct one'));
  for (let i = 0; i < MAX_OPTIONS; i += 1) {
    const row = node('div', 'input-group mb-1');
    const mark = node('div', 'input-group-text');
    const radio = node('input', 'form-check-input mt-0');
    radio.type = 'radio';
    radio.name = 'correctIndex';
    radio.value = String(i);
    radio.checked = initial.correctIndex === i;
    radio.disabled = lockAnswers;
    radio.setAttribute('aria-label', `Option ${i + 1} is correct`);
    mark.append(radio);
    const text = node('input', 'form-control');
    text.name = `option${i}`;
    text.maxLength = 500;
    text.value = (initial.options || [])[i] || '';
    text.readOnly = lockAnswers;
    text.setAttribute('aria-label', `Option ${i + 1}`);
    row.append(mark, text);
    opts.append(row);
  }
  for (const name of ['options', 'correctIndex']) {
    const err = node('div', 'invalid-feedback');
    err.dataset.error = name;
    opts.append(err);
  }
  form.append(opts, field({ label: explanationLabel, name: 'explanation', rows: 3, value: initial.explanation || '', attrs: { maxlength: '4000' } }));
  const save = node('button', 'btn btn-primary', submitLabel);
  save.type = 'submit';
  form.append(save);
  if (onCancel) {
    const cancel = node('button', 'btn btn-link', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', onCancel);
    form.append(cancel);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const picked = form.querySelector('input[name=correctIndex]:checked');
    const texts = [...Array(MAX_OPTIONS).keys()].map((i) => v[`option${i}`] || '');
    const kept = texts.map((t, i) => [t.trim(), i]).filter(([t]) => t);
    const correct = picked ? kept.findIndex(([, i]) => String(i) === picked.value) : -1;
    const { errors, payload } = validate({ stem: v.stem, options: texts, correctIndex: correct < 0 ? '' : correct, explanation: v.explanation });
    if (!showErrors(form, errors)) return;
    ctx.submit(form, lockKey, () => onSave(payload, form));
  });
  return form;
}
