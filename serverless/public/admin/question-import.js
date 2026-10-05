// Owner page — bulk question import (client mock-test requirement, confirmed 2026-10-05): the client
// supplies questions, options, correct answers and explanations; the owner pastes or opens a CSV
// (e.g. "Save as CSV" from Excel) and checks it before anything is written. Pure functions only:
// every row is validated with the SAME rules as the one-question form (mcqPayload /
// mockQuestionPayload), nothing is invented or auto-corrected, and the server re-checks each
// question on import. Practice questions are saved unpublished; mock questions join a test that
// stays unpublished until the owner publishes it.
import { mcqPayload, mockQuestionPayload } from './model.js';

export const MAX_ROWS = 500;
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];
const QUESTION = ['question', 'stem'];
const CORRECT = ['correct', 'answer', 'correct_answer', 'correct option'];
const EXPLANATION = ['explanation', 'solution'];
const optionColumn = (h) => {
  const m = h.match(/^(?:option[ _]?)?([a-f]|[1-6])$/);
  if (!m) return -1;
  return /\d/.test(m[1]) ? Number(m[1]) - 1 : LETTERS.indexOf(m[1]);
};

/** RFC 4180 CSV: quoted fields with commas, quotes ("") and line breaks; BOM and CRLF tolerated. */
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (quoted) throw new Error('The file ends inside a quoted value (a closing " is missing).');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Header → column positions. Unknown headers are reported, never guessed at. */
export function mapHeader(header) {
  const norm = header.map((h) => h.trim().toLowerCase());
  const find = (names) => norm.findIndex((h) => names.includes(h));
  const options = [];
  const ignored = [];
  norm.forEach((h, i) => {
    const o = optionColumn(h);
    if (o >= 0) options[o] = i;
    else if (![...QUESTION, ...CORRECT, ...EXPLANATION].includes(h)) ignored.push(header[i].trim() || `(column ${i + 1})`);
  });
  const map = { question: find(QUESTION), correct: find(CORRECT), explanation: find(EXPLANATION), options, ignored };
  const missing = [];
  if (map.question < 0) missing.push('question');
  if (map.correct < 0) missing.push('correct');
  if (options.filter((x) => x !== undefined).length < 2) missing.push('at least two option columns (A, B, …)');
  return { map, missing };
}

/** "B", "b", "2", "Option B" → option position 0..5 in the row as written; anything else → null. */
export function correctPosition(raw) {
  const v = String(raw ?? '').trim().toLowerCase().replace(/^option\s*/, '');
  if (/^[a-f]$/.test(v)) return LETTERS.indexOf(v);
  if (/^[1-6]$/.test(v)) return Number(v) - 1;
  return null;
}

const key = (stem, options) => `${stem.replace(/\s+/g, ' ').trim().toLowerCase()}\u0000${options.map((o) => o.trim().toLowerCase()).join('\u0000')}`;

/**
 * Dry run. kind 'practice' (needs an explanation, imported into `chapterId`) or 'mock'.
 * `existing`: questions already in the chapter / test ([{ stem, options }]) — exact repeats are skipped.
 * → { accepted: [{ line, payload }], rejected: [{ line, reasons }], skipped: [{ line, reason }], ignored, error }
 */
export function checkImport(text, { kind, chapterId = '', existing = [] }) {
  const out = { accepted: [], rejected: [], skipped: [], ignored: [], error: '' };
  let rows;
  try {
    rows = parseCsv(text);
  } catch (err) {
    out.error = err.message;
    return out;
  }
  if (rows.length < 2) { out.error = 'Add a header row and at least one question row.'; return out; }
  if (rows.length - 1 > MAX_ROWS) { out.error = `At most ${MAX_ROWS} questions per import (this file has ${rows.length - 1}).`; return out; }
  const { map, missing } = mapHeader(rows[0]);
  if (missing.length) { out.error = `Missing column(s): ${missing.join(', ')}.`; return out; }
  out.ignored = map.ignored;
  const seen = new Set(existing.map((q) => key(q.stem || '', q.options || [])));
  rows.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const cell = (at) => (at === undefined || at < 0 ? '' : (cells[at] ?? ''));
    const written = map.options.map((at) => cell(at));
    const pos = correctPosition(cell(map.correct));
    const reasons = [];
    if (pos === null) reasons.push('The correct answer must be A–F (or 1–6).');
    else if (!String(written[pos] ?? '').trim()) reasons.push('The correct answer points to an empty option.');
    // Same re-indexing as the form: blank options are dropped, the correct tick follows its option.
    const kept = written.map((t, at) => [String(t).trim(), at]).filter(([t]) => t);
    const correctIndex = pos === null ? '' : kept.findIndex(([, at]) => at === pos);
    const v = { chapterId, stem: cell(map.question), options: written, correctIndex: correctIndex < 0 ? '' : correctIndex, explanation: cell(map.explanation) };
    const { errors, payload } = kind === 'practice' ? mcqPayload(v) : mockQuestionPayload(v);
    for (const [field, message] of Object.entries(errors)) {
      if (!(field === 'correctIndex' && reasons.length)) reasons.push(message);
    }
    if (reasons.length) { out.rejected.push({ line, reasons }); return; }
    const k = key(payload.stem, payload.options);
    if (seen.has(k)) { out.skipped.push({ line, reason: 'Already present (same question and options).' }); return; }
    seen.add(k);
    out.accepted.push({ line, payload });
  });
  return out;
}

/** The CSV layout shown to the owner, as a downloadable template (headers only — no sample content). */
export function templateCsv() {
  return 'question,option_a,option_b,option_c,option_d,option_e,option_f,correct,explanation\r\n';
}
