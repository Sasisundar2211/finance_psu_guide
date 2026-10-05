// Owner page — "Import questions from a CSV file" panel (practice chapter or mock test). Two steps:
// Check (dry run: nothing is written; accepted / rejected / already-present counts with the reason
// for every rejected line) → Import (each accepted question through the normal owner API, which
// re-validates it). Practice questions arrive unpublished; a mock test stays unpublished until the
// owner publishes it. Rejected lines are never "fixed" automatically.
import { checkImport, MAX_ROWS, templateCsv } from '../question-import.js';
import { button, clear, node } from './common.js';

/**
 * importPanel(ctx, { kind, chapterId, existing, save, done })
 *   kind 'practice' | 'mock'; existing() → questions already there; save(payload) → API call; done() → redraw.
 */
export function importPanel(ctx, { kind, chapterId = '', existing, save, done }) {
  const box = node('details', 'panel import-panel');
  box.append(node('summary', 'h6 mb-0', 'Import questions from a CSV file'));
  const help = node('p', 'small text-body-secondary mt-2',
    `One question per row (at most ${MAX_ROWS}). Columns: question, option_a … option_f (2 to 6 options), `
    + `correct (A–F), explanation${kind === 'practice' ? ' (required for practice)' : ' (optional)'}. `
    + 'In Excel use "Save as → CSV UTF-8". Nothing is saved until you check the file and press Import.');
  const template = node('a', 'small', 'Download the empty template');
  template.href = `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv())}`;
  template.download = 'questions-template.csv';
  const file = node('input', 'form-control form-control-sm mb-2');
  file.type = 'file';
  file.accept = '.csv,text/csv';
  file.setAttribute('aria-label', 'CSV file of questions');
  const area = node('textarea', 'form-control form-control-sm font-monospace mb-2');
  area.rows = 6;
  area.placeholder = 'Or paste the CSV text here';
  area.setAttribute('aria-label', 'CSV text of questions');
  const report = node('div', 'small');
  report.setAttribute('aria-live', 'polite');
  const actions = node('div', 'd-flex flex-wrap gap-2 mb-2');
  let checked = null;

  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    if (f) area.value = await f.text();
    checked = null;
    clear(report);
  });
  area.addEventListener('input', () => { checked = null; clear(report); });

  const check = button('Check file (nothing is saved)', async () => {
    let have = [];
    try {
      have = await existing();
    } catch (err) {
      clear(report).append(node('div', 'alert alert-danger mb-0', err.message || 'Could not load the current questions.'));
      return;
    }
    checked = checkImport(area.value, { kind, chapterId, existing: have });
    drawReport();
  }, 'outline-primary');

  function drawReport() {
    clear(report);
    if (checked.error) {
      report.append(node('div', 'alert alert-danger mb-0', checked.error));
      return;
    }
    const { accepted, rejected, skipped, ignored } = checked;
    report.append(node('p', 'mb-1 fw-semibold', `${accepted.length} ready to import · ${rejected.length} rejected · ${skipped.length} already present`));
    if (ignored.length) report.append(node('p', 'mb-1 text-body-secondary', `Ignored column(s), not stored: ${ignored.join(', ')}.`));
    if (rejected.length) {
      const ul = node('ul', 'mb-2 text-danger');
      for (const r of rejected) ul.append(node('li', '', `Line ${r.line}: ${r.reasons.join(' ')}`));
      report.append(ul);
    }
    if (skipped.length) {
      const ul = node('ul', 'mb-2 text-body-secondary');
      for (const s of skipped) ul.append(node('li', '', `Line ${s.line}: ${s.reason}`));
      report.append(ul);
    }
    if (accepted.length) report.append(run);
  }

  const run = button('Import', async () => {
    if (!checked || !checked.accepted.length) return;
    run.disabled = true;
    check.disabled = true;
    const failed = [];
    let saved = 0;
    for (const { line, payload } of checked.accepted) {
      run.textContent = `Importing ${saved + failed.length + 1} of ${checked.accepted.length}…`;
      try {
        await save(payload);
        saved += 1;
      } catch (err) {
        failed.push(`Line ${line}: ${err.message || 'not saved'}`);
      }
    }
    checked = null;
    area.value = '';
    file.value = '';
    clear(report).append(node('div', `alert ${failed.length ? 'alert-warning' : 'alert-success'} mb-0`,
      `${saved} question${saved === 1 ? '' : 's'} imported${kind === 'practice' ? ' (unpublished)' : ''}.`
      + (failed.length ? ` ${failed.length} not saved: ${failed.join('; ')}` : '')));
    run.disabled = false;
    check.disabled = false;
    run.textContent = 'Import';
    await done();
  }, 'primary');

  actions.append(check);
  box.append(help, node('p', 'mb-2'), file, area, actions, report);
  box.querySelector('p.mb-2').append(template);
  return box;
}
