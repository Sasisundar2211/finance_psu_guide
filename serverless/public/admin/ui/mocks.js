// Owner page — Mock tests tab (REQ-CMS-06/07, D25.2 item 4): every rule is set per test
// (duration, marks, negative marks, unanswered marks, attempts, when results and solutions show),
// questions are added and ordered here (kept apart from practice questions so answer keys never
// reach a student before the rules allow), plus standalone price plans and course links.
// Once students have taken a test its questions, options and answers are locked (scores stay
// true); wording can still be fixed. Formal answer keys are held server-side only (D23).
import { RESULT_VISIBILITY, SOLUTION_VISIBILITY, deleteWarning, mockPayload, mockQuestionPayload } from '../model.js';
import { badge, button, clear, confirmAction, field, node, safeDelete, showErrors, values } from './common.js';
import { itemPricing } from './item-price.js';
import { renderPlans } from './course-plans.js';
import { mcqForm } from './mcq-form.js';
import { importPanel } from './question-import.js';
import { pdfImportPanel } from './pdf-import.js';
import { placementFields, placementLabel } from './mock-placement.js';

const CLASSES = [{ value: 'exam-wise', label: 'Exam-wise (full paper)' }, { value: 'subject-wise', label: 'Subject-wise' }];
const STATUS = { draft: ['Unpublished', 'secondary'], published: ['Published', 'success'], archived: ['Archived', 'dark'] };
let selected = null;

function row(...cols) {
  const r = node('div', 'row g-2');
  for (const [el, cls] of cols) {
    const c = node('div', cls);
    c.append(el);
    r.append(c);
  }
  return r;
}

const dateOnly = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');

export async function render(ctx, view) {
  const listBox = node('div', 'panel');
  const editor = node('div');
  view.append(listBox, editor);
  const courses = ctx.catalog.courses.filter((c) => c.status !== 'archived');

  async function drawList() {
    clear(listBox).append(node('h2', 'h5', 'Mock tests'), node('p', 'text-body-secondary', 'Loading…'));
    let items;
    try {
      items = await ctx.api.mockList();
    } catch (err) {
      clear(listBox).append(node('h2', 'h5', 'Mock tests'), node('div', 'alert alert-danger mb-0', err.message || 'Could not load mock tests.'));
      return;
    }
    clear(listBox).append(node('h2', 'h5', `Mock tests (${items.length})`));
    const ul = node('ul', 'list-group');
    if (!items.length) ul.append(node('li', 'list-group-item text-body-secondary', 'No mock tests yet. Create one below.'));
    for (const m of items) {
      const li = node('li', `list-group-item d-flex justify-content-between align-items-center gap-2${m.id === selected ? ' active-row' : ''}`);
      li.dataset.mockId = m.id;
      const info = node('div');
      info.append(node('strong', '', m.title), ' ', badge(...STATUS[m.status]),
        node('div', 'small text-body-secondary', `${placementLabel(ctx.catalog, m) || 'Not placed'} · ${m.questionCount} question${m.questionCount === 1 ? '' : 's'} · ${m.durationMinutes} min · ${m.attemptCount} attempt${m.attemptCount === 1 ? '' : 's'} so far`));
      li.append(info, button('Open', () => { selected = m.id; drawEditor(); drawList(); }, 'outline-primary'));
      ul.append(li);
    }
    // D80: the 3-step PDF flow comes first; a blank test (questions typed in) is the secondary action.
    const create = button('Create blank mock test', () => { selected = null; drawEditor(); }, 'outline-secondary');
    listBox.append(pdfImportPanel(ctx, { courses, done: (m) => { selected = m.id; drawList(); drawEditor(); } }), ul, node('div', 'mt-2'));
    listBox.lastChild.append(create);
  }

  function rulesForm(m, onSave) {
    const form = node('form');
    form.noValidate = true;
    const closeWrap = field({ label: 'Test closes on (for "after the test closes")', name: 'closeOn', type: 'date', value: dateOnly(m?.closeAt) });
    form.append(
      node('h2', 'h5', m ? 'Rules' : 'New mock test'),
      // D86: Free or Paid is chosen when the test is created; afterwards it is changed in "Free or Paid" below.
      ...(m || !ctx.itemPrices ? [] : [field({ label: 'Free or Paid', name: 'pricing', value: 'paid',
        options: [{ value: 'paid', label: 'Paid — sold on its own (set prices after creating) or through a course' },
                  { value: 'free', label: 'Free — any signed-in student' }] })]),
      row([field({ label: 'Title', name: 'title', value: m?.title || '', attrs: { maxlength: '140' } }), 'col-md-8'],
        [field({ label: 'Type', name: 'classification', value: m?.classification || 'exam-wise', options: CLASSES }), 'col-md-4']),
      field({ label: 'Description (optional)', name: 'description', rows: 2, value: m?.description || '', attrs: { maxlength: '5000' } }),
      field({ label: 'Exam pattern (optional, shown on the test page)', name: 'examPattern', rows: 3, value: m?.examPattern || '',
        attrs: { maxlength: '4000' }, help: 'Only what the official notification states. Leave blank to show nothing.' }),
      field({ label: 'Highlights (optional)', name: 'highlights', rows: 2, value: m?.highlights || '', attrs: { maxlength: '2000' },
        help: 'One per line, e.g. "Detailed solutions after submission".' }),
      row([field({ label: 'Duration (minutes)', name: 'durationMinutes', type: 'number', value: String(m?.durationMinutes ?? 60), attrs: { min: '1', max: '600', step: '1' } }), 'col-md-3'],
        [field({ label: 'Marks per correct answer', name: 'marksCorrect', type: 'number', value: String(m?.marksCorrect ?? 1), attrs: { min: '0', step: '0.25' } }), 'col-md-3'],
        [field({ label: 'Marks deducted per wrong answer', name: 'negativeMarks', type: 'number', value: String(m?.negativeMarks ?? 0), attrs: { min: '0', step: '0.25' } }), 'col-md-3'],
        [field({ label: 'Marks for unanswered', name: 'unansweredMarks', type: 'number', value: String(m?.unansweredMarks ?? 0), attrs: { step: '0.25' } }), 'col-md-3']),
      row([field({ label: 'Attempts allowed (blank = unlimited)', name: 'maxAttempts', type: 'number', value: m ? (m.maxAttempts ?? '') : '', attrs: { min: '1', max: '100', step: '1' } }), 'col-md-4'],
        [field({ label: 'Show results', name: 'resultVisibility', value: m?.resultVisibility || 'on_submit', options: RESULT_VISIBILITY }), 'col-md-4'],
        [field({ label: 'Show solutions / explanations', name: 'solutionVisibility', value: m?.solutionVisibility || 'after_close', options: SOLUTION_VISIBILITY }), 'col-md-4']),
      closeWrap);
    const links = node('fieldset', 'mb-3');
    links.append(node('legend', 'form-label fs-6', 'Include in courses (students of these courses get the test)'));
    if (!courses.length) links.append(node('p', 'small text-body-secondary', 'No courses yet.'));
    for (const c of courses) links.append(field({ label: c.title, name: `course_${c.id}`, type: 'checkbox', value: (m?.courseIds || []).includes(c.id) }));
    form.append(links);
    if (m?.attemptCount) form.append(node('p', 'small text-body-secondary', 'Rule changes apply to attempts started after you save; finished and running attempts keep the rules they started with.'));
    const save = node('button', 'btn btn-primary', m ? 'Save rules' : 'Create as unpublished');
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
      if (!m) payload.free = v.pricing === 'free';
      payload.description = (v.description || '').trim();
      payload.courseIds = courses.filter((c) => v[`course_${c.id}`]).map((c) => c.id);
      ctx.submit(form, m ? `mock-${m.id}` : 'mock-new', () => onSave(payload));
    });
    return form;
  }

  async function drawEditor() {
    clear(editor);
    if (!selected) {
      const panel = node('div', 'panel');
      panel.append(rulesForm(null, async (payload) => {
        const { free, ...body } = payload;
        const m = await ctx.api.createMock(body);
        selected = m.id;
        if (free) { await ctx.api.setItemFree('mock', m.id, true); await ctx.refresh(); }
        await drawList();
        await drawEditor();
        return `Created "${m.title}" (unpublished). Add questions, then publish.`;
      }), node('p', 'small text-body-secondary mt-2', 'After creating: add the questions, set standalone prices if it is sold on its own, then publish.'));
      editor.append(panel);
      return;
    }
    editor.append(node('p', 'text-body-secondary', 'Loading…'));
    let m;
    try {
      m = await ctx.api.getMock(selected);
    } catch (err) {
      clear(editor).append(node('div', 'alert alert-danger', err.message || 'Could not load the mock test.'));
      return;
    }
    const redraw = async () => { await drawList(); await drawEditor(); };
    clear(editor).append(statusPanel(m, redraw),
      (() => { const p = node('div', 'panel'); p.append(rulesForm(m, async (payload) => {
        await ctx.api.updateMock(m.id, { version: m.version, ...payload });
        await redraw();
        return 'Rules saved.';
      })); return p; })(),
      placementPanel(m, redraw),
      questionsPanel(m, redraw),
      freePanel(m, redraw),
      renderPlans(ctx, { id: m.id, plans: m.plans }, redraw, {
        create: (id, b) => ctx.api.createMockPlan(id, b),
        update: (id, b) => ctx.api.updateMockPlan(id, b),
        archive: (id, version, archived) => ctx.api.archiveMockPlan(id, version, archived),
      }));
  }

  // D86: Free (any signed-in student starts it) or Paid (the standalone plans below, or a course that includes it).
  function freePanel(m, redraw) {
    const panel = node('div', 'panel');
    if (!ctx.itemPrices) return panel;
    panel.append(node('h2', 'h5', 'Free or Paid'), itemPricing(ctx, { kind: 'mock', id: m.id, title: m.title, redraw }));
    return panel;
  }

  // D76-5: Subject -> Chapter placement on /mock-tests/ (migration 0031); saved on its own, no version needed.
  function placementPanel(m, redraw) {
    const panel = node('div', 'panel');
    panel.append(node('h2', 'h5', 'Where it appears'),
      node('p', 'small text-body-secondary', 'Mock Tests lists tests by subject, then chapter. Subjects and chapters are the ones under Courses.'));
    const fields = placementFields(ctx.catalog, m, `mp-${m.id}`);
    const save = button('Save placement', () => ctx.submit(save, `mock-${m.id}`, async () => {
      const p = fields.read();
      await ctx.api.setMockPlacement(m.id, p.subjectId || null, p.chapterId || null);
      await redraw();
      return 'Placement saved.';
    }), 'primary');
    panel.append(fields.el, save);
    return panel;
  }

  function statusPanel(m, redraw) {
    const panel = node('div', 'panel');
    panel.dataset.mockEditor = m.id;
    const head = node('div', 'd-flex justify-content-between align-items-center gap-2 flex-wrap');
    head.append(node('h2', 'h5 mb-0', m.title), badge(...STATUS[m.status]));
    const bar = node('div', 'd-flex flex-wrap gap-1 mt-2');
    const act = (label, status, ask, variant = 'outline-primary') => {
      const b = button(label, () => {
        if (ask && !confirmAction(ask)) return;
        ctx.submit(b, `mock-${m.id}`, async () => {
          await ctx.api.setMockStatus(m.id, m.version, status);
          await redraw();
          return { published: 'Mock test published.', draft: 'Mock test unpublished.', archived: 'Mock test archived.' }[status];
        });
      }, variant);
      bar.append(b);
    };
    if (m.status !== 'published') act('Publish', 'published', null, 'primary');
    if (m.status === 'published') act('Unpublish', 'draft', 'Hide this test from students? Running attempts can still be submitted.');
    if (m.status !== 'archived') act('Archive', 'archived', 'Archive this test? Students can no longer start it; past results are kept.', 'outline-danger');
    // D82: any test can be deleted (0033), attempts included; the dialog first says whose results and access go.
    const del = button('Delete', () => safeDelete(ctx, {
      target: del, title: `"${m.title}"`,
      what: deleteWarning('mock', m),
      run: async () => { await ctx.api.deleteMock(m.id, m.version); selected = null; return 'Mock test deleted.'; },
    }), 'outline-danger');
    bar.append(del);
    const releaseRule = [m.resultVisibility, m.solutionVisibility].includes('owner_release');
    if (releaseRule) {
      if (m.resultsReleasedAt) bar.append(node('span', 'small text-success align-self-center', 'Results released'));
      else {
        const rel = button('Release results now', () => {
          if (!confirmAction('Release results to every student who has finished this test?')) return;
          ctx.submit(rel, `mock-${m.id}`, async () => {
            await ctx.api.releaseMockResults(m.id, m.version);
            await redraw();
            return 'Results released.';
          });
        }, 'outline-success');
        bar.append(rel);
      }
    }
    panel.append(head, node('p', 'small text-body-secondary mb-0', `${m.questionCount} question${m.questionCount === 1 ? '' : 's'} · ${m.attemptCount} attempt${m.attemptCount === 1 ? '' : 's'} so far`), bar);
    return panel;
  }

  function questionsPanel(m, redraw) {
    const panel = node('div', 'panel');
    const locked = m.attemptCount > 0;
    panel.append(node('h3', 'h5', `Questions (${m.questions.length})`));
    if (locked) panel.append(node('p', 'small alert alert-secondary', 'Students have already taken this test, so its questions, options and correct answers are locked. You can still fix the wording of a question or its explanation.'));
    const ol = node('ol', 'list-unstyled');
    const editSlot = node('div');
    m.questions.forEach((q, idx) => {
      const li = node('li', 'border rounded p-2 mb-2');
      li.dataset.questionId = q.id;
      li.append(node('strong', '', `${idx + 1}. ${q.stem}`));
      const opts = node('ol', 'small mb-1');
      opts.type = 'A';
      q.options.forEach((o, i) => opts.append(node('li', i === q.correctIndex ? 'fw-semibold text-success' : '', i === q.correctIndex ? `${o} ✓` : o)));
      li.append(opts);
      if (q.explanation) li.append(node('p', 'small text-body-secondary mb-1', `Explanation: ${q.explanation}`));
      const bar = node('div', 'd-flex flex-wrap gap-1');
      bar.append(button('Edit', () => {
        clear(editSlot).append(mcqForm(ctx, {
          heading: `Edit question ${idx + 1}`, initial: q, explanationLabel: 'Explanation (shown when solutions are visible)',
          submitLabel: 'Save question', lockKey: `mockq-${q.id}`, lockAnswers: locked, validate: mockQuestionPayload,
          onCancel: () => clear(editSlot),
          async onSave(payload) {
            await ctx.api.updateMockQuestion(q.id, locked ? { stem: payload.stem, explanation: payload.explanation } : payload);
            await redraw();
            return 'Question saved.';
          },
        }));
        editSlot.scrollIntoView();
      }));
      if (!locked) {
        const move = (delta, label) => {
          const b = button(label, () => {
            const ids = m.questions.map((x) => x.id);
            const j = idx + delta;
            [ids[idx], ids[j]] = [ids[j], ids[idx]];
            ctx.submit(b, `mock-${m.id}`, async () => {
              await ctx.api.reorderMockQuestions(m.id, ids);
              await redraw();
              return 'Order saved.';
            });
          });
          b.setAttribute('aria-label', `${label === '↑' ? 'Move up' : 'Move down'} question ${idx + 1}`);
          return b;
        };
        if (idx > 0) bar.append(move(-1, '↑'));
        if (idx < m.questions.length - 1) bar.append(move(1, '↓'));
        const del = button('Delete', () => {
          if (!confirmAction(`Delete question ${idx + 1}?`)) return;
          ctx.submit(del, `mock-${m.id}`, async () => {
            await ctx.api.deleteMockQuestion(q.id);
            await redraw();
            return 'Question deleted.';
          });
        }, 'outline-danger');
        bar.append(del);
      }
      li.append(bar);
      ol.append(li);
    });
    panel.append(ol, editSlot);
    if (!locked) {
      panel.append(mcqForm(ctx, {
        heading: 'Add a question', explanationLabel: 'Explanation (optional; shown when solutions are visible)',
        submitLabel: 'Add question', lockKey: `mockq-new-${m.id}`, validate: mockQuestionPayload,
        async onSave(payload) {
          await ctx.api.addMockQuestion(m.id, payload);
          await redraw();
          return 'Question added.';
        },
      }), importPanel(ctx, {
        kind: 'mock',
        existing: async () => m.questions,
        save: (payload) => ctx.api.addMockQuestion(m.id, payload),
        done: redraw,
      }));
    }
    return panel;
  }

  await drawList();
  await drawEditor();
}
