// Owner page — D76-1 "Import Mock Test from PDF", laid out as the D80 3-step flow (1 Upload PDF & Placement,
// 2 Auto Time Limit & Quiz Rules, 3 Review & Publish). The PDF is read here, in the owner's browser, by the vendored PDF.js
// (same files and options as the reader; no upload, no AI or other service, no CSP change). Every question is shown in an
// editable grid and checked with the CSV importer's rules (pdf-mcq.js → question-import.js checkImport); nothing is
// saved until every question passes. Save sends the whole test in one request that the server writes in ONE transaction
// (migration 0030): rules, course links, all questions and, if chosen, publishing, or nothing at all.
import { mockPayload } from '../model.js';
import { pageLines, parseMcqPages, questionsToCsv } from '../pdf-mcq.js';
import { checkImport } from '../question-import.js';
import { badge, button, clear, confirmDialog, field, node, notify, showErrors, values } from './common.js';
import { placementFields } from './mock-placement.js';
import { rupeesToPaise } from './item-price.js';

const VENDOR = '/static/vendor/pdfjs-6.3.289/';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const MAX_IMPORT = 200;   // the server's limit (learn-service MAX_IMPORT_QUESTIONS, migration 0030)
// D76-1: imported tests are practice quizzes. Unlimited attempts; right/wrong answers and explanations on submit.
export const PER_QUESTION = Object.freeze([0.5, 1, 1.5]);   // D80 presets, minutes per question
/** D80: the suggested time limit — `perQ` minutes a question, never under 5 minutes or over the server's 600. */
export function autoMinutes(count, perQ = 1) {
  return Math.min(600, Math.max(5, Math.round(count * perQ)));
}
export const RULES_TEXT = 'Shows Correct / Wrong answers & explanations after submit · Unlimited Practice Again retakes.';
export const IMPORT_RULES = Object.freeze({ maxAttempts: null, resultVisibility: 'on_submit', solutionVisibility: 'on_submit', unansweredMarks: 0, closeOn: '' });

async function readPdf(file) {
  const lib = await import(`${VENDOR}pdf.min.mjs`);
  lib.GlobalWorkerOptions.workerSrc = `${VENDOR}pdf.worker.min.mjs`;
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, wasmUrl: `${VENDOR}wasm/`,
    standardFontDataUrl: `${VENDOR}standard_fonts/`, cMapUrl: `${VENDOR}cmaps/`, cMapPacked: true, iccUrl: `${VENDOR}iccs/` });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const text = await (await doc.getPage(i)).getTextContent();
      pages.push(pageLines(text.items, text.styles));
    }
    return pages;
  } finally {
    task.destroy();   // PDF.js 6: the loading task owns the worker
  }
}

async function freeCourseIds(api, catalog) {
  const free = new Set(catalog.courses.filter((c) => c.freeForRegistered).map((c) => c.id));   // 0032 owner record
  try {
    const d = await api.publicCourses();
    for (const c of (d && Array.isArray(d.courses) ? d.courses : [])) if (c && c.freeForRegistered) free.add(c.id);
  } catch { /* the owner record alone */ }
  return free;
}

function step(n, title) {
  const s = node('section', 'import-step border rounded p-3 mb-3');
  s.dataset.step = String(n);
  s.append(node('h3', 'h6', `Step ${n} — ${title}`));
  return s;
}

/** pdfImportPanel(ctx, { courses, done(mock) }) → the 3-step "Create a mock test from an MCQ PDF" panel. */
export function pdfImportPanel(ctx, { courses, done }) {
  const box = node('div', 'panel import-panel');
  box.dataset.pdfImport = '';
  box.append(node('h2', 'h5', 'Create a mock test from an MCQ PDF'),
    node('p', 'small text-body-secondary', 'Questions numbered "Q1.", "Q.1", "1." or "1)"; options "A." / "(A)" / "a)" (one per line or several on a line) '
      + 'or "1." to "4."; answers as "Answer: B" / "Ans: (B)" / "Correct Answer: B" under each question, or an answer key table at the end '
      + '("1 D 2 A …"). It is read on this computer; nothing is saved until you publish or save a draft. Scanned (image-only) PDFs cannot be read.'));
  const one = step(1, 'Upload PDF & Placement');
  const file = node('input');
  file.type = 'file';
  file.accept = 'application/pdf,.pdf';
  file.hidden = true;   // the button below opens it; one real, focusable control
  file.setAttribute('aria-label', 'MCQ PDF');
  const pick = button('Upload MCQ PDF', () => file.click(), 'primary', '');
  pick.dataset.pickPdf = '';
  const status = node('div', 'small mt-2');
  status.setAttribute('role', 'status');
  const placeBox = node('div', 'mt-3');
  one.append(file, pick, status, placeBox);
  const work = node('div');
  box.append(one, work);

  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    clear(work);
    clear(placeBox);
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
    if (!parsed.questions.length) {
      status.textContent = 'No questions were found, so nothing can be saved. The importer looks for a numbered question ("Q1.", "Q.1", "1.") '
        + 'followed by options ("A." / "(A)" / "1.") and an answer ("Answer: B" or an answer key table). Check the PDF has selectable text, or import a CSV instead.';
      return;
    }
    const noAns = parsed.questions.filter((q) => !q.answer).length;
    status.textContent = `${f.name}: ${parsed.questions.length} question${parsed.questions.length === 1 ? '' : 's'} read`
      + `${noAns ? `, ${noAns} without a readable answer (choose it in Step 3)` : ''}. Nothing is saved yet.`;
    review(f.name.replace(/\.pdf$/i, ''), parsed, await freeCourseIds(ctx.api, ctx.catalog));
  });

  function review(name, parsed, free) {
    const form = node('form');
    form.noValidate = true;
    form.id = 'pdfimp-form';
    // Step 1 (continued): title, Subject -> Chapter, Free or Paid (required, D91) and optional course links (none ticked).
    const place = placementFields(ctx.catalog, {}, 'pdfimp');
    const who = node('fieldset', 'mt-3');
    who.append(node('legend', 'h6', 'Course / Pricing'),
      node('p', 'small text-body-secondary mb-1', 'Optional. A paid course includes the test for its buyers. A Free course never opens a test that has a price.'));
    const sorted = [...courses].sort((a, b) => free.has(b.id) - free.has(a.id));
    for (const c of sorted) {
      const id = `pdfimp-course-${c.id}`;
      const w = node('div', 'form-check');
      const cb = node('input', 'form-check-input');
      cb.type = 'checkbox';
      cb.id = id;
      cb.value = c.id;
      cb.name = 'courseIds';
      cb.setAttribute('form', form.id);
      cb.checked = false;   // D91: never pre-ticked; the owner links a course deliberately
      const lb = node('label', 'form-check-label', `${c.title} (${free.has(c.id) ? 'Free' : 'Paid'})`);
      lb.htmlFor = id;
      w.append(cb, lb);
      who.append(w);
    }
    // D91: who can take it — the owner must choose; Paid needs a price.
    const pricing = node('fieldset', 'mt-3');
    pricing.append(node('legend', 'h6', 'Free or Paid (required)'));
    const pick = field({ label: 'Who can take it', name: 'pricing', value: '', attrs: { form: form.id, required: '' }, options: [
      { value: '', label: 'Choose Free or Paid…' }, { value: 'paid', label: 'Paid — students buy it (₹)' },
      { value: 'free', label: 'Free — any signed-in student' }] });
    const rupees = field({ label: 'Price (₹)', name: 'priceRupees', attrs: { form: form.id, inputmode: 'decimal', maxlength: '9' } });
    const days = field({ label: 'Access (days)', name: 'validityDays', type: 'number', value: '365', attrs: { form: form.id, min: '1', max: '3650' } });
    const paidBox = node('div', 'row g-2');
    paidBox.append(node('div', 'col-sm-6'), node('div', 'col-sm-6'));
    paidBox.children[0].append(rupees);
    paidBox.children[1].append(days);
    pricing.append(pick, paidBox);
    const pickEl = pick.querySelector('select');
    const showPaid = () => { paidBox.hidden = pickEl.value !== 'paid'; };
    pickEl.addEventListener('change', showPaid);
    showPaid();
    function readPricing() {
      const errs = {};
      const choice = pickEl.value;
      const paise = rupeesToPaise(rupees.querySelector('input').value);
      const d = Number(days.querySelector('input').value);
      if (!choice) errs.pricing = 'Choose Free or Paid.';
      if (choice === 'paid' && paise === null) errs.priceRupees = 'Enter a price from ₹1 to ₹1,00,000.';
      if (choice === 'paid' && !(Number.isInteger(d) && d >= 1 && d <= 3650)) errs.validityDays = 'Enter 1 to 3650 days.';
      let first = null;
      for (const [f, name] of [[pick, 'pricing'], [rupees, 'priceRupees'], [days, 'validityDays']]) {   // as showErrors()
        const input = f.querySelector('input, select');
        const slot = f.querySelector('[data-error]');
        input.classList.toggle('is-invalid', Boolean(errs[name]));
        slot.textContent = errs[name] || '';
        slot.style.display = errs[name] ? 'block' : '';
        if (errs[name] && !first) first = input;
      }
      if (first) first.focus();
      return { ok: !Object.keys(errs).length, free: choice === 'free', pricePaise: paise, validityDays: d };
    }
    const title = field({ label: 'Test title', name: 'title', value: name.slice(0, 140), attrs: { maxlength: '140', form: form.id } });
    placeBox.append(title, node('h4', 'h6 mt-3', 'Subject & Chapter'), place.el, pricing, who);

    // Step 2: time limit from the question count, presets or own minutes; practice rules in plain English.
    const two = step(2, 'Auto Time Limit & Quiz Rules');
    const presets = node('fieldset', 'mb-2');
    presets.append(node('legend', 'small fw-semibold', 'Time per question'));
    const minutes = field({ label: 'Time limit (minutes)', name: 'durationMinutes', type: 'number', value: '5', attrs: { min: '1', max: '600', step: '1' } });
    const minInput = minutes.querySelector('input');
    let perQ = 1;
    const choices = [...PER_QUESTION.map((v) => ({ v, label: `${v} min per question` })), { v: 0, label: 'Set minutes myself' }];
    for (const { v, label } of choices) {
      const id = `pdfimp-perq-${String(v).replace('.', '_')}`;
      const w = node('div', 'form-check form-check-inline');
      const r = node('input', 'form-check-input');
      r.type = 'radio';
      r.name = 'perQuestion';
      r.id = id;
      r.value = String(v);
      r.checked = v === 1;
      const lb = node('label', 'form-check-label', label);
      lb.htmlFor = id;
      w.append(r, lb);
      presets.append(w);
    }
    const timeNote = node('p', 'small mb-2');
    timeNote.setAttribute('aria-live', 'polite');
    const more = node('details', 'mt-2');
    more.append(node('summary', 'small', 'Marks and test type (optional)'));
    const grid = node('div', 'row g-2 mt-1');
    for (const el of [
      field({ label: 'Type', name: 'classification', value: 'subject-wise', options: [{ value: 'subject-wise', label: 'Subject-wise' }, { value: 'exam-wise', label: 'Exam-wise (full paper)' }] }),
      field({ label: 'Marks per correct answer', name: 'marksCorrect', type: 'number', value: '1', attrs: { min: '0', step: '0.25' } }),
      field({ label: 'Marks deducted per wrong answer', name: 'negativeMarks', type: 'number', value: '0', attrs: { min: '0', step: '0.25' } })]) {
      const c = node('div', 'col-md-4');
      c.append(el);
      grid.append(c);
    }
    more.append(grid);
    two.append(presets, minutes, timeNote, node('p', 'small mb-0 rules-summary', RULES_TEXT), more);

    // Step 3: summary strip, issues filter, collapsible question rows, Publish / Save as Draft.
    const three = step(3, 'Review & Publish');
    const strip = node('p', 'fw-semibold mb-2 import-summary');
    strip.setAttribute('aria-live', 'polite');
    let onlyIssues = false;
    const filter = button('Show only issues', () => {
      onlyIssues = !onlyIssues;
      filter.textContent = onlyIssues ? 'Show all' : 'Show only issues';
      filter.setAttribute('aria-pressed', String(onlyIssues));
      check();
    }, 'outline-secondary');
    filter.setAttribute('aria-pressed', 'false');
    const list = node('ol', 'list-unstyled pdf-import-questions mt-2');
    const cards = parsed.questions.map((q, i) => questionCard({ ...q }, i, form));
    list.append(...cards.map((c) => c.el));
    const actions = node('div', 'd-flex flex-wrap gap-2 mt-2');
    const draft = button('Save as Draft', () => save(false), 'primary');   // D91: unpublished is the default
    const publish = button('Save and Publish', () => save(true), 'outline-primary');
    actions.append(draft, publish);
    const result = node('div', 'small mt-2');
    result.setAttribute('role', 'status');
    if (parsed.notes.length) {
      const warn = node('div', 'alert alert-warning small');
      warn.append(node('strong', '', 'Check before saving'));
      const ul = node('ul', 'mb-0');
      for (const n of parsed.notes) ul.append(node('li', '', n));
      warn.append(ul);
      three.append(warn);
    }
    three.append(strip, filter, list, actions, result);
    form.append(two, three);
    work.append(form);

    let accepted = [];
    function check() {
      const live = cards.filter((c) => !c.removed);
      const chosen = form.querySelector('input[name="perQuestion"]:checked');
      perQ = Number(chosen ? chosen.value : 1);
      if (perQ > 0) minInput.value = String(autoMinutes(live.length, perQ));
      minInput.readOnly = perQ > 0;
      timeNote.textContent = perQ > 0
        ? `${live.length} question${live.length === 1 ? '' : 's'} × ${perQ} min = ${minInput.value} minutes (at least 5).`
        : 'Type the time limit in minutes (1–600).';
      const chk = checkImport(questionsToCsv(live.map((c) => c.read())), { kind: 'mock' });
      accepted = chk.accepted.map((a) => a.payload);
      const problems = new Map(chk.rejected.map((r) => [r.line - 2, r.reasons]));
      chk.skipped.forEach((s) => problems.set(s.line - 2, [s.reason]));
      live.forEach((c, i) => c.mark(problems.get(i), onlyIssues));
      const bad = live.length - accepted.length;
      const over = live.length > MAX_IMPORT ? ` · at most ${MAX_IMPORT} per test: remove ${live.length - MAX_IMPORT} or split the PDF` : '';
      strip.textContent = chk.error || `${live.length} question${live.length === 1 ? '' : 's'} extracted · ${bad} need${bad === 1 ? 's' : ''} attention${over}`;
      draft.disabled = publish.disabled = Boolean(chk.error) || bad > 0 || !accepted.length || Boolean(over);
    }
    form.addEventListener('input', check);
    form.addEventListener('change', check);
    title.addEventListener('input', check);
    check();

    async function save(andPublish) {
      check();
      if (draft.disabled) return;
      const v = { ...values(form), title: title.querySelector('input').value };
      const { errors, payload } = mockPayload({ ...v, ...IMPORT_RULES });
      showErrors(form, errors);
      title.querySelector('[data-error]').textContent = errors.title || '';   // the title sits in step 1, outside the form
      const price = readPricing();
      if (Object.keys(errors).length || !price.ok) return;
      const courseIds = [...who.querySelectorAll('input[name="courseIds"]:checked')].map((x) => x.value);
      if (andPublish && !(await confirmDialog({ title: 'Publish this mock test?',
        body: `"${payload.title}" with ${accepted.length} questions and answers, ${payload.durationMinutes} minutes. `
          + (price.free ? 'It is Free: every signed-in student can take it at once.'
            : `Students see "Buy Mock Test · ₹${(price.pricePaise / 100).toLocaleString('en-IN')}" and take it only after paying.`),
        confirmLabel: 'Publish', variant: 'primary' }))) return;
      draft.disabled = publish.disabled = true;
      result.textContent = 'Saving…';
      try {
        const where = place.read();
        // One transaction (0030) writes rules, links, placement and every question as a DRAFT; then Free or the price;
        // publishing comes last, so a failure part-way leaves an unpublished test, never an open one (D91).
        const m = await ctx.api.importMock({ ...payload, courseIds, subjectId: where.subjectId || null, chapterId: where.chapterId || null, questions: accepted, publish: false });
        try {
          if (price.free) await ctx.api.setItemFree('mock', m.id, true);
          else await ctx.api.createMockPlan(m.id, { validityDays: price.validityDays, pricePaise: price.pricePaise, onSale: true });
          if (andPublish) await ctx.api.setMockStatus(m.id, m.version, 'published');
        } catch (err) {
          result.textContent = `Saved "${m.title}" as an unpublished draft, but ${err.message || 'the next step failed'}. Open it below to finish.`;
          done(m);
          return;
        }
        const msg = andPublish ? `Published "${m.title}" with ${accepted.length} questions.` : `Saved "${m.title}" as a draft with ${accepted.length} questions.`;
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
    const li = node('li', 'mb-2');
    const row = node('details', 'border rounded p-2');
    const head = node('summary', 'd-flex flex-wrap align-items-center gap-2');
    const state = node('span');
    const label = node('span', 'flex-grow-1 text-truncate', `Q${i + 1}. ${q.stem.slice(0, 90)}`);
    const why = node('div', 'small text-danger');
    const stem = field({ label: `Question ${i + 1}${q.number !== i + 1 ? ` (PDF number ${q.number})` : ''}`, name: `stem-${i}`, rows: 2, value: q.stem });
    const opts = Array.from({ length: Math.max(4, q.options.length) }, (_, k) =>
      field({ label: `Option ${LETTERS[k]}`, name: `opt-${i}-${k}`, value: q.options[k] || '' }));
    const correct = field({ label: 'Correct answer', name: `ans-${i}`, value: q.answer || '',
      options: [{ value: '', label: '— choose —' }, ...opts.map((_, k) => ({ value: LETTERS[k], label: LETTERS[k] }))] });
    const exp = field({ label: 'Explanation (optional)', name: `exp-${i}`, rows: 2, value: q.explanation });
    const card = { el: li, removed: false };
    const remove = button('Remove', () => { card.removed = true; li.remove(); form.dispatchEvent(new Event('input')); }, 'outline-danger');
    head.append(state, label);
    row.append(head, why, stem, ...opts, correct, exp, remove);
    li.append(row);
    const get = (n) => li.querySelector(`[name="${n}"]`).value;
    card.read = () => ({ stem: get(`stem-${i}`), options: opts.map((_, k) => get(`opt-${i}-${k}`)), answer: get(`ans-${i}`), explanation: get(`exp-${i}`) });
    let first = true;
    card.mark = (reasons, onlyIssues) => {
      clear(state).append(reasons ? badge('Needs attention', 'danger') : badge('Ready', 'success'));
      why.textContent = reasons ? reasons.join(' ') : '';
      li.hidden = Boolean(onlyIssues && !reasons);
      if (first) { row.open = Boolean(reasons); first = false; }   // problems open by default; then the owner decides
    };
    return card;
  }

  return box;
}
