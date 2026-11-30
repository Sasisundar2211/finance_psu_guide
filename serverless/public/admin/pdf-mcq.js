// Owner page — D76-1: read an MCQ PDF in the owner's browser (the vendored PDF.js; nothing is uploaded, no AI or other
// service is called) and turn it into question rows for the existing CSV check (question-import.js checkImport), so a
// PDF question passes exactly the same rules as a typed or CSV one. Pure functions; the page only feeds them PDF.js text.
//
// Recognised layouts (both found in the client's 28 AAI sets): "Q12. stem…" or "12. stem…", then "A. …" / "A) …" to
// "D" (up to F; a ✓ inside an option is dropped), then "Correct Answer: B" (a leading ✓ and "Answer:" / "Ans:" also
// work), then an optional "Logic: …" / "Explanation: …" / "Solution: …". A numbered line that never gets options or
// an answer (a topic list, a checklist item) is not a question and is dropped.
// Lines repeated on many pages (running header/footer) and "Page N" are page furniture and dropped; an ALL-CAPS line
// after an explanation is a section heading and ends it; anything outside a question (cover, revision maps) is ignored.
// Nothing is guessed: a question without a readable answer comes back with answer null and is shown to the owner to fix.

export const MIN_TEXT_PER_PAGE = 40;   // fewer readable characters per page than this → treated as a scanned / image PDF

const Q_RE = /^(?:(?:Q(?:uestion)?\s*\.?\s*)(\d{1,3})\s*[.):\-–]\s*(.*)|(\d{1,3})[.)]\s+(.*))$/i;
const OPT_RE = /^\(?([A-Fa-f])\s*[.)]\s+(.+)$/;
const ANS_RE = /^(?:[✓✔☑]\s*)?(?:correct\s+answer|correct\s+option|answer|ans)\s*(?:is)?\s*[:\-–]?\s*\(?([A-Fa-f])\)?(?:[.)\s]|$)/i;
const EXP_RE = /^(?:logic|explanation|solution|reason)\s*[:\-–]\s*(.*)$/i;
const INLINE_ANS_RE = /\s(?:[✓✔☑]\s*)?correct\s+answer\s*[:\-–]\s*\(?([A-Fa-f])\)?(?:\s+(?:logic|explanation|solution|reason)\s*[:\-–]\s*(.*))?$/i;
const PAGE_RE = /^(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const LETTERS = 'ABCDEF';

/** PDF.js getTextContent() items of one page → its text lines, in order (a new line on hasEOL or a jump in y). */
export function pageLines(items) {
  const lines = [];
  let cur = '';
  let y = null;
  for (const it of items || []) {
    if (!it || typeof it.str !== 'string') continue;
    const iy = Array.isArray(it.transform) ? it.transform[5] : y;
    if (y !== null && iy !== null && Math.abs(iy - y) > 2 && cur.trim()) { lines.push(cur); cur = ''; }
    cur += it.str;
    y = iy;
    if (it.hasEOL) { lines.push(cur); cur = ''; }
  }
  if (cur.trim()) lines.push(cur);
  return lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const isStructural = (l) => Q_RE.test(l) || OPT_RE.test(l) || ANS_RE.test(l) || EXP_RE.test(l);
const isHeading = (l) => {
  const letters = l.replace(/[^A-Za-z]/g, '');
  return letters.length >= 6 && letters.replace(/[^A-Z]/g, '').length / letters.length >= 0.7;
};

/**
 * pages: string[][] (lines per page) → { scanned, questions: [{ number, stem, options, answer, explanation }], notes }
 * answer is "A"… or null; notes are plain sentences for the owner (gaps in numbering, repeats).
 */
export function parseMcqPages(pages) {
  const list = (pages || []).map((p) => (Array.isArray(p) ? p : []).map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean));
  const chars = list.reduce((n, p) => n + p.join('').replace(/\s/g, '').length, 0);
  if (!list.length || chars < list.length * MIN_TEXT_PER_PAGE) return { scanned: true, questions: [], notes: [] };

  // Page furniture: the same line on at least two pages and a fifth of them (never a question, option or answer line).
  // A running footer usually ends with its page number ("… Short logic Page 20"), so lines are compared without it.
  const bare = (l) => l.replace(/\s*(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i, '');
  const seen = new Map();
  for (const p of list) for (const l of new Set(p.map(bare))) seen.set(l, (seen.get(l) || 0) + 1);
  const repeat = Math.max(2, Math.ceil(list.length / 5));
  const furniture = (l) => PAGE_RE.test(l) || ((seen.get(bare(l)) || 0) >= repeat && !isStructural(l));

  const questions = [];
  let q = null;
  let state = 'idle';   // idle | stem | option | answered | explanation
  const finish = () => {
    if (q && (q.options.length || q.answer)) {
      q.explanation = q.explanation.replace(/\s[A-F]\.\s+[A-Z][^.]*$/, '');   // a section heading printed on the same line
      questions.push(q);
    }
    q = null; state = 'idle';
  };
  for (const line of list.flat()) {
    if (furniture(line)) continue;
    const qm = line.match(Q_RE);
    if (qm) {
      finish();
      q = { number: Number(qm[1] ?? qm[3]), stem: (qm[2] ?? qm[4]).trim(), options: [], answer: null, explanation: '', ticked: null };
      state = 'stem';
      continue;
    }
    if (!q) continue;
    const am = line.match(ANS_RE);
    if (am && (state === 'option' || state === 'stem')) { q.answer = am[1].toUpperCase(); state = 'answered'; continue; }
    const om = line.match(OPT_RE);
    if (om && (state === 'stem' || state === 'option') && om[1].toUpperCase() === LETTERS[q.options.length]) {
      if (/^[✓✔☑]/.test(om[2])) q.ticked = LETTERS[q.options.length];   // a ✓ printed on the option: checked against the answer below
      let text = om[2].replace(/^[✓✔☑]\s*/, '').trim();
      // Some client pages print the answer (and logic) on the last option's line: split it off, never into the option.
      const inline = text.match(INLINE_ANS_RE);
      if (inline) {
        text = text.slice(0, inline.index).trim();
        q.answer = inline[1].toUpperCase();
        q.explanation = (inline[2] || '').trim();
      }
      q.options.push(text);
      state = inline ? (inline[2] ? 'explanation' : 'answered') : 'option';
      continue;
    }
    const em = line.match(EXP_RE);
    if (em && (state === 'answered' || state === 'option')) { q.explanation = em[1].trim(); state = 'explanation'; continue; }
    // Section headings: an ALL-CAPS line after the answer ends the question; one shaped like an option but out of
    // sequence ("C) ✓ MATERIAL VARIANCE" after D) is never question text. A capitalised wrap inside a stem or option stays.
    if (state === 'explanation' || state === 'answered') { if (isHeading(line) || om) { finish(); continue; } }   // options never follow an answer
    else if (om && isHeading(om[2].replace(/^[✓✔☑]\s*/, ''))) continue;
    if (state === 'stem') q.stem = `${q.stem} ${line}`.trim();
    else if (state === 'option') q.options[q.options.length - 1] += ` ${line}`;
    else if (state === 'explanation') q.explanation = `${q.explanation} ${line}`.trim();
  }
  finish();

  const notes = [];
  questions.forEach((x, i) => {
    if (x.ticked && x.answer && x.ticked !== x.answer) notes.push(`Question ${x.number}: the PDF ticks option ${x.ticked} but states answer ${x.answer}. Check it before saving.`);
    const prev = questions[i - 1];
    if (prev && x.number !== prev.number + 1) {
      notes.push(x.number <= prev.number ? `Question ${x.number} appears again after question ${prev.number}.`
        : `Question numbers jump from ${prev.number} to ${x.number}: a question may be unreadable in the PDF.`);
    }
  });
  const rupee = questions.filter((x) => [x.stem, ...x.options, x.explanation].some((t) => /(?:^|[\s(])I\d[\d,]*(?:\.\d+)?\b/.test(t))).map((x) => x.number);
  if (rupee.length) notes.push(`In ${rupee.length} question${rupee.length === 1 ? '' : 's'} (${rupee.slice(0, 8).join(', ')}${rupee.length > 8 ? ', …' : ''}) an amount reads like "I833": the PDF's ₹ sign may have come out as "I". Check amounts before saving.`);
  return { scanned: false, questions, notes };
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Questions → the CSV the existing importer checks (header + one row each, options A–F, correct as a letter). */
export function questionsToCsv(questions) {
  const width = Math.max(4, ...questions.map((x) => x.options.length));
  const header = ['question', ...LETTERS.slice(0, width).split('').map((l) => `option_${l.toLowerCase()}`), 'correct', 'explanation'];
  const rows = questions.map((x) => [x.stem, ...Array.from({ length: width }, (_, i) => x.options[i] || ''), x.answer || '', x.explanation]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
