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
//
// D85a (client sample PDFs, Dec 2026), also recognised:
//   * "Q.1 stem…" (no mark after the number) and online-exam response sheets: options "Ans 1. …", "2. …" to "4." (read as
//     A–D; a numbered line after "Ans 1." is an option, never a new question) and their "Question ID :", "Option 1 ID :",
//     "Status :", "Chosen Option :" lines, which end the question. "Chosen Option" is the candidate's pick, never the answer.
//   * two or more options printed on one line: "A) is mailed B) mails" → two options (only for consecutive letters).
//   * an answer key table at the end: lines of "1 D 51 A 101 E" (also "1-D", "1. D", "1 (D)"), in three or more rows; it
//     fills answers by question number. "E" (a grace mark) or a missing number leaves the answer for the owner to choose.

export const MIN_TEXT_PER_PAGE = 40;   // fewer readable characters per page than this → treated as a scanned / image PDF

const Q_RE = /^(?:(?:Q(?:uestion)?\s*\.?\s*)(\d{1,3})(?:\s*[.):\-–]\s*|\s+|$)(.*)|(\d{1,3})[.)](?:\s+|(?=[^\d\s.])|$)(.*))$/i;   // "48.श्…" or "150." alone; never a decimal like "2.5"
const NUM_OPT_RE = /^(Ans(?:wer)?\s*[:\-–]?\s+)?\(?([1-6])\s*[.)](?:\s+(.*))?$/i;   // "Ans 1. …" opens numeric options, "2. …" continues; empty text = image option
const META_RE = /^(?:question\s+id|option\s+\d\s+id|status|chosen\s+option)\s*:/i;    // response-sheet bookkeeping, never question text
const LABEL_RE = /(^|\s)(?:\(([A-Fa-f])\)|([A-Fa-f])[.)])(?=\s|$)/g;   // "A) B)": figure options with no text
const KEY_PAIR_RE = /(\d{1,3})\s*[.\-:)]?\s*\(?([A-Ea-e])\)?(?=\s|$)/g;
const KEY_HEAD_RE = /^(?:question|q\.?|no\.?|s\.?\s*no\.?|answers?|keys?|answer\s*keys?|correct\s+answers?)$/i;
const OPT_RE = /^\(?([A-Fa-f])\s*[.)](?:\s+(.*))?$/;   // text may be empty: a figure-only option
const ANS_RE = /^(?:[✓✔☑]\s*)?(?:correct\s+answer|correct\s+option|answer|ans)\s*(?:is)?\s*[:\-–]?\s*\(?(?:([A-Fa-f])\)?(?:[.)\s]|$)|([1-6])\)?\s*$)/i;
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

const isStructural = (l) => Q_RE.test(l) || OPT_RE.test(l) || NUM_OPT_RE.test(l) || META_RE.test(l) || ANS_RE.test(l) || EXP_RE.test(l);
const ansLetter = (m) => (m[1] ? m[1].toUpperCase() : LETTERS[Number(m[2]) - 1]);

/**
 * Two or more options on one line → one piece each, only when the first label is the option expected next (`next`):
 * "A) one B) two" → ["A) one", "B) two"]; with `wrapped`, text before it belongs to the previous option ("March, 2018
 * B) 1 April", an option broken by a superscript) → ["March, 2018", "B) 1 April"]. Any other line is left whole.
 */
export function splitOptions(line, next, wrapped = false) {
  const hits = [...line.matchAll(LABEL_RE)].map((m) => ({ at: m.index + m[1].length, letter: (m[2] || m[3]).toUpperCase() }));
  const first = hits.findIndex((h) => h.letter === next);
  if (first < 0 || (hits[first].at > 0 && !wrapped)) return [line];
  const cuts = [hits[first]];
  for (const h of hits.slice(first + 1)) if (h.letter === LETTERS[LETTERS.indexOf(cuts[cuts.length - 1].letter) + 1]) cuts.push(h);
  const prefix = line.slice(0, cuts[0].at).trim();
  if (cuts.length < 2 && !prefix) return [line];
  return [...(prefix ? [prefix] : []), ...cuts.map((c, k) => line.slice(c.at, cuts[k + 1] ? cuts[k + 1].at : undefined).trim())];
}

const keyPairs = (l) => {
  const pairs = [...l.matchAll(KEY_PAIR_RE)];
  return pairs.length && l.replace(KEY_PAIR_RE, '').trim() === '' ? pairs.map((m) => [Number(m[1]), m[2].toUpperCase()]) : null;
};

/** The answer key table: the first run of three or more key lines, with its header lines just above. → { start, key } */
export function findAnswerKey(lines) {
  for (let i = 0; i + 2 < lines.length; i += 1) {
    if (!(keyPairs(lines[i]) && keyPairs(lines[i + 1]) && keyPairs(lines[i + 2]))) continue;
    let start = i;
    while (start > 0 && (KEY_HEAD_RE.test(lines[start - 1]) || /answer\s*key/i.test(lines[start - 1]))) start -= 1;
    const key = new Map();
    for (const l of lines.slice(i)) { const p = keyPairs(l); if (p) for (const [n, a] of p) key.set(n, a); }
    return { start, key };
  }
  return { start: lines.length, key: new Map() };
}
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

  const flat = list.flat().filter((l) => !furniture(l));
  const answerKey = findAnswerKey(flat);
  const questions = [];
  let responseSheet = false;   // "Chosen Option :" lines: an online-exam response sheet
  let q = null;
  let state = 'idle';   // idle | stem | option | answered | explanation
  const finish = () => {
    if (q && (q.options.length || q.answer)) {
      q.explanation = q.explanation.replace(/\s[A-F]\.\s+[A-Z][^.]*$/, '');   // a section heading printed on the same line
      questions.push(q);
    }
    q = null; state = 'idle';
  };
  const pieces = (line) => {   // split only where an option may come next, never in an answer or explanation
    if (!q || !(state === 'stem' || state === 'option') || q.numeric || ANS_RE.test(line) || EXP_RE.test(line)) return [line];
    return splitOptions(line, LETTERS[q.options.length], state === 'option');
  };
  const work = flat.slice(0, answerKey.start);
  while (work.length) {
    const split = pieces(work.shift());
    const line = split[0];
    work.unshift(...split.slice(1));
    if (META_RE.test(line)) {
      if (/^chosen/i.test(line)) responseSheet = true;
      if (q) state = q.options.length ? 'closed' : state;
      continue;
    }
    // Numeric options (response sheets): "Ans 1. …" opens them; "2. …" then continues them instead of starting a question.
    const nm = q && line.match(NUM_OPT_RE);
    if (nm && (state === 'stem' || state === 'option') && Number(nm[2]) === q.options.length + 1 && (nm[1] || q.numeric)) {
      q.numeric = true;
      q.options.push((nm[3] || '').trim());
      state = 'option';
      continue;
    }
    const qm = line.match(Q_RE);
    if (qm) {
      finish();
      q = { number: Number(qm[1] ?? qm[3]), stem: (qm[2] ?? qm[4]).trim(), options: [], answer: null, explanation: '', ticked: null };
      state = 'stem';
      continue;
    }
    if (!q) continue;
    const am = line.match(ANS_RE);
    if (am && (state === 'option' || state === 'stem')) { q.answer = ansLetter(am); state = 'answered'; continue; }
    const om = line.match(OPT_RE);
    if (om && !q.numeric && (state === 'stem' || state === 'option') && om[1].toUpperCase() === LETTERS[q.options.length]) {
      if (/^[✓✔☑]/.test((om[2] || ''))) q.ticked = LETTERS[q.options.length];   // a ✓ printed on the option: checked against the answer below
      let text = (om[2] || '').replace(/^[✓✔☑]\s*/, '').trim();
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
    else if (om && isHeading((om[2] || '').replace(/^[✓✔☑]\s*/, ''))) continue;
    if (state === 'stem') q.stem = `${q.stem} ${line}`.trim();
    else if (state === 'option') q.options[q.options.length - 1] += ` ${line}`;
    else if (state === 'explanation') q.explanation = `${q.explanation} ${line}`.trim();
  }
  finish();

  const notes = [];
  const grace = [];
  for (const x of questions) {
    const k = answerKey.key.get(x.number);
    if (!k) continue;
    if (k === 'E' || LETTERS.indexOf(k) >= x.options.length) { if (!x.answer) grace.push(x.number); continue; }
    if (!x.answer) x.answer = k;
    else if (x.answer !== k) notes.push(`Question ${x.number}: the answer key says ${k} but the question states ${x.answer}. Check it before saving.`);
  }
  if (responseSheet && questions.length && questions.every((x) => !x.answer)) {
    notes.push('This looks like an online-exam response sheet: its correct answers are printed as tick images, which the importer cannot read, and "Chosen Option" is the candidate\'s pick, not the answer. Choose each correct answer below, or import a CSV with a "correct" column.');
  }
  if (grace.length) notes.push(`The answer key gives no usable answer (for example "E", a grace mark) for question${grace.length === 1 ? '' : 's'} ${grace.slice(0, 8).join(', ')}${grace.length > 8 ? ', …' : ''}. Choose the answer yourself or remove ${grace.length === 1 ? 'it' : 'them'}.`);
  questions.forEach((x, i) => {
    if (x.ticked && x.answer && x.ticked !== x.answer) notes.push(`Question ${x.number}: the PDF ticks option ${x.ticked} but states answer ${x.answer}. Check it before saving.`);
    const prev = questions[i - 1];
    if (prev && x.number !== prev.number + 1 && x.number !== 1) {   // numbering back at 1: a new section
      notes.push(x.number <= prev.number ? `Question ${x.number} appears again after question ${prev.number}.`
        : `Question numbers jump from ${prev.number} to ${x.number}: a question may be unreadable in the PDF.`);
    }
  });
  const rupee = questions.filter((x) => [x.stem, ...x.options, x.explanation].some((t) => /(?:^|[\s(])I\d[\d,]*(?:\.\d+)?\b/.test(t))).map((x) => x.number);
  if (rupee.length) notes.push(`In ${rupee.length} question${rupee.length === 1 ? '' : 's'} (${rupee.slice(0, 8).join(', ')}${rupee.length > 8 ? ', …' : ''}) an amount reads like "I833": the PDF's ₹ sign may have come out as "I". Check amounts before saving.`);
  return { scanned: false, questions, notes, keyAnswers: answerKey.key.size };
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Questions → the CSV the existing importer checks (header + one row each, options A–F, correct as a letter). */
export function questionsToCsv(questions) {
  const width = Math.max(4, ...questions.map((x) => x.options.length));
  const header = ['question', ...LETTERS.slice(0, width).split('').map((l) => `option_${l.toLowerCase()}`), 'correct', 'explanation'];
  const rows = questions.map((x) => [x.stem, ...Array.from({ length: width }, (_, i) => x.options[i] || ''), x.answer || '', x.explanation]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
