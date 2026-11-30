// Owner page — D76-1 "Import Mock Test from PDF". The PDF is read here, in the owner's browser, by the vendored PDF.js
// (same files and options as the reader; no upload, no AI or other service, no CSP change). Every question is shown in an
// editable grid and checked with the CSV importer's rules (pdf-mcq.js → question-import.js checkImport); nothing is
// saved until every question passes. Save sends the whole test in one request that the server writes in ONE transaction
// (migration 0030): rules, course links, all questions and, if chosen, publishing, or nothing at all.
import { mockPayload } from '../model.js';
import { pageLines, parseMcqPages, questionsToCsv } from '../pdf-mcq.js';
import { checkImport } from '../question-import.js';
import { badge, button, clear, confirmAction, field, node, notify, showErrors, values } from './common.js';
import { placementFields } from './mock-placement.js';

const VENDOR = '/static/vendor/pdfjs-6.3.289/';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const MAX_IMPORT = 200;   // the server's limit (learn-service MAX_IMPORT_QUESTIONS, migration 0030)
// D76-1: imported tests are practice quizzes. Unlimited attempts; right/wrong answers and explanations on submit.
export const IMPORT_RULES = Object.freeze({ maxAttempts: null, resultVisibility: 'on_submit', solutionVisibility: 'on_submit', unansweredMarks: 0, closeOn: '' });

async function readPdf(file) {
  const lib = await import(`${VENDOR}pdf.min.mjs`);
  lib.GlobalWorkerOptions.workerSrc = `${VENDOR}pdf.worker.min.mjs`;
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, wasmUrl: `${VENDOR}wasm/`,
    standardFontDataUrl: `${VENDOR}standard_fonts/`, cMapUrl: `${VENDOR}cmaps/`, cMapPacked: true, iccUrl: `${VENDOR}iccs/` });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i += 1) pages.push(pageLines((await (await doc.getPage(i)).getTextContent()).items));
    return pages;
  } finally {
    task.destroy();   // PDF.js 6: the loading task owns the worker
  }
}

async function freeCourseIds(api) {
  try {
    const d = await api.publicCourses();
    return new Set((d && Array.isArray(d.courses) ? d.courses : []).filter((c) => c && c.freeForRegistered).map((c) => c.id));
  } catch { return new Set(); }
}

/** pdfImportPanel(ctx, { courses, done(mock) }) → a closed <details> panel. */
export function pdfImportPanel(ctx, { courses, done }) {
  const box = node('details', 'panel import-panel');
  box.dataset.pdfImport = '';
  box.append(node('summary', 'h6 mb-0', 'Import Mock Test from PDF'));
  box.append(node('p', 'small text-body-secondary mt-2',
    'Choose a PDF of multiple-choice questions ("Q1." or "1.", options A–D, "Correct Answer: B", optional "Logic:" or "Explanation:"). '
    + 'It is read on this computer; nothing is uploaded until you save. Scanned (image-only) PDFs cannot be read.'));
  const file = node('input', 'form-control form-control-sm mb-2');
  file.type = 'file';
  file.accept = 'application/pdf,.pdf';
  file.setAttribute('aria-label', 'PDF of multiple-choice questions');
  const status = node('div', 'small mb-2');
  status.setAttribute('role', 'status');
  const work = node('div');
  box.append(file, status, work);

  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    clear(work);
    if (!f) return;
    status.textContent = `Reading ${f.name}…`;
    let parsed;
    try {
      parsed = parseMcqPages(await readPdf(f));
    } catch {
      status.textContent = 'This file could not be opened as a PDF. Check that it is a PDF and not password-protected.';
      return;
    }
    if (parsed.scanned) { status.textContent = 'This PDF has no readable text: it looks scanned or made of images. Import it from a text PDF or a CSV instead.'; return; }
    if (!parsed.questions.length) { status.textContent = 'No questions were found. The importer looks for "Q1." or "1." followed by options A–D and "Correct Answer: …".'; return; }
    status.textContent = `${parsed.questions.length} question${parsed.questions.length === 1 ? '' : 's'} found in ${f.name}. Review them below; nothing is saved yet.`;
    review(work, f.name.replace(/\.pdf$/i, ''), parsed, await freeCourseIds(ctx.api));
  });

  function review(root, name, parsed, free) {
    if (parsed.notes.length) {
      const warn = node('div', 'alert alert-warning small');
      warn.append(node('strong', '', 'Check before saving'));
      const ul = node('ul', 'mb-0');
      for (const n of parsed.notes) ul.append(node('li', '', n));
      warn.append(ul);
      root.append(warn);
    }
    const form = node('form');
    form.noValidate = true;
    form.append(
      field({ label: 'Test title', name: 'title', value: name.slice(0, 140), attrs: { maxlength: '140' } }),
      node('div', 'row g-2'));
    const grid = form.lastChild;
    for (const [el, cls] of [
      [field({ label: 'Type', name: 'classification', value: 'subject-wise', options: [{ value: 'subject-wise', label: 'Subject-wise' }, { value: 'exam-wise', label: 'Exam-wise (full paper)' }] }), 'col-md-3'],
      [field({ label: 'Duration (minutes)', name: 'durationMinutes', type: 'number', value: String(Math.min(600, Math.max(10, parsed.questions.length))), attrs: { min: '1', max: '600', step: '1' } }), 'col-md-3'],
      [field({ label: 'Marks per correct answer', name: 'marksCorrect', type: 'number', value: '1', attrs: { min: '0', step: '0.25' } }), 'col-md-3'],
      [field({ label: 'Marks deducted per wrong answer', name: 'negativeMarks', type: 'number', value: '0', attrs: { min: '0', step: '0.25' } }), 'col-md-3']]) {
      const c = node('div', cls);
      c.append(el);
      grid.append(c);
    }
    form.append(node('p', 'small mb-2', 'Practice rules: unlimited attempts ("Practice again"); right and wrong answers, with explanations, are shown as soon as the student submits. You can change them later under Rules.'));

    const who = node('fieldset', 'mb-3');
    who.append(node('legend', 'h6', 'Who can take it'),
      node('p', 'small text-body-secondary mb-1', 'Students holding a ticked course can take this test. A course that is free for registered students gives it to every registered student.'));
    for (const c of courses) {
      const id = `pdfimp-course-${c.id}`;
      const w = node('div', 'form-check');
      const cb = node('input', 'form-check-input');
      cb.type = 'checkbox';
      cb.id = id;
      cb.value = c.id;
      cb.name = 'courseIds';
      cb.checked = free.has(c.id);
      const lb = node('label', 'form-check-label', `${c.title}${free.has(c.id) ? ' (free for registered students)' : ''}`);
      lb.htmlFor = id;
      w.append(cb, lb);
      who.append(w);
    }
    form.append(who);
    const place = placementFields(ctx.catalog, {}, 'pdfimp');   // D76-5: Subject -> Chapter, saved in the same transaction
    form.append(node('h3', 'h6', 'Where it appears on Mock Tests'), place.el);

    const summary = node('p', 'fw-semibold mb-2');
    summary.setAttribute('aria-live', 'polite');
    const list = node('ol', 'list-unstyled pdf-import-questions');
    const qs = parsed.questions.map((q) => ({ ...q }));
    const cards = qs.map((q, i) => questionCard(q, i, form));
    list.append(...cards.map((c) => c.el));
    form.append(summary, list);

    const actions = node('div', 'd-flex flex-wrap gap-2 mt-2');
    const draft = button('Save as unpublished', () => save(false), 'outline-primary');
    const publish = button('Save and publish', () => save(true), 'primary');
    actions.append(draft, publish);
    const result = node('div', 'small mt-2');
    result.setAttribute('role', 'status');
    form.append(actions, result);
    root.append(form);

    let accepted = [];
    function check() {
      const live = cards.filter((c) => !c.removed);
      const chk = checkImport(questionsToCsv(live.map((c) => c.read())), { kind: 'mock' });
      accepted = chk.accepted.map((a) => a.payload);
      const problems = new Map(chk.rejected.map((r) => [r.line - 2, r.reasons]));
      chk.skipped.forEach((s) => problems.set(s.line - 2, [s.reason]));
      live.forEach((c, i) => c.mark(problems.get(i)));
      const bad = live.length - accepted.length;
      const over = live.length > MAX_IMPORT ? ` At most ${MAX_IMPORT} questions per test: remove ${live.length - MAX_IMPORT} or split the PDF.` : '';
      summary.textContent = chk.error ? chk.error : `${accepted.length} of ${live.length} question${live.length === 1 ? '' : 's'} ready${bad ? ` · ${bad} to fix or remove` : ''}.${over}`;
      draft.disabled = publish.disabled = Boolean(chk.error) || bad > 0 || !accepted.length || Boolean(over);
    }
    form.addEventListener('input', check);
    form.addEventListener('change', check);
    check();

    async function save(andPublish) {
      check();
      if (draft.disabled) return;
      const v = values(form);
      const { errors, payload } = mockPayload({ ...v, ...IMPORT_RULES });
      showErrors(form, errors);
      if (Object.keys(errors).length) return;
      const courseIds = [...form.querySelectorAll('input[name="courseIds"]:checked')].map((x) => x.value);
      if (andPublish && !courseIds.length && !(await confirmAction('No course is ticked, so no student can take this test. Publish anyway?'))) return;
      if (andPublish && !(await confirmAction(`Publish "${payload.title}" with ${accepted.length} questions? Students see it at once.`))) return;
      draft.disabled = publish.disabled = true;
      result.textContent = 'Saving…';
      try {
        const where = place.read();
        const m = await ctx.api.importMock({ ...payload, courseIds, subjectId: where.subjectId || null, chapterId: where.chapterId || null, questions: accepted, publish: andPublish });
        const msg = andPublish ? `Published "${m.title}" with ${accepted.length} questions.` : `Saved "${m.title}" (unpublished) with ${accepted.length} questions.`;
        result.textContent = msg;
        notify(msg);
        file.value = '';
        done(m);
      } catch (err) {
        result.textContent = `Nothing was saved: ${err.message || 'the server refused the import.'}`;
        check();
      }
    }
  }

  function questionCard(q, i, form) {
    const li = node('li', 'border rounded p-2 mb-2');
    const head = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-1');
    const state = node('span');
    const why = node('div', 'small text-danger');
    const stem = field({ label: `Question ${i + 1}${q.number !== i + 1 ? ` (PDF number ${q.number})` : ''}`, name: `stem-${i}`, rows: 2, value: q.stem });
    const opts = Array.from({ length: Math.max(4, q.options.length) }, (_, k) =>
      field({ label: `Option ${LETTERS[k]}`, name: `opt-${i}-${k}`, value: q.options[k] || '' }));
    const correct = field({ label: 'Correct answer', name: `ans-${i}`, value: q.answer || '',
      options: [{ value: '', label: '— choose —' }, ...opts.map((_, k) => ({ value: LETTERS[k], label: LETTERS[k] }))] });
    const exp = field({ label: 'Explanation (optional)', name: `exp-${i}`, rows: 2, value: q.explanation });
    const card = { el: li, removed: false };
    const remove = button('Remove', () => { card.removed = true; li.remove(); form.dispatchEvent(new Event('input')); }, 'outline-danger');
    head.append(state, remove);
    li.append(head, why, stem, ...opts, correct, exp);
    const get = (n) => li.querySelector(`[name="${n}"]`).value;
    card.read = () => ({ stem: get(`stem-${i}`), options: opts.map((_, k) => get(`opt-${i}-${k}`)), answer: get(`ans-${i}`), explanation: get(`exp-${i}`) });
    card.mark = (reasons) => {
      clear(state).append(reasons ? badge('Fix this question', 'danger') : badge('Ready', 'success'));
      why.textContent = reasons ? reasons.join(' ') : '';
    };
    return card;
  }

  return box;
}
