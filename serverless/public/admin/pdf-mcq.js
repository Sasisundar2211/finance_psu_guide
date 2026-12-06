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
//   * an answer key table: lines of "1 D 51 A 101 E" (also "1-D", "1. D", "1 (D)"), in three or more rows, under a header
//     ("Answer Key", "Question No Answer keys") or, with no header, only after the last question. It fills answers by
//     question number; when numbering restarts per section, the second "1" in the key answers the second question 1, and a
//     number whose count differs between the questions and the key is left for the owner. A letter the question has no
//     option for, or "E" when the paper calls E a grace mark, also leaves the answer for the owner to choose.
//   * "(a) … (b) …" statements in a stem stay in the stem when the real options then start again at "A)" (the other
//     case); a wrapped option that names the next option ("as in (B) below") stays one option.

export const MIN_TEXT_PER_PAGE = 40;   // fewer readable characters per page than this → treated as a scanned / image PDF

// "Q1281." (question banks number on across parts) or "48.श्…" / "150." alone; a bare 4-digit "2024." is never a question; never a decimal like "2.5"
const Q_RE = /^(?:(?:Q(?:uestion)?\s*\.?\s*)(\d{1,4})(?:\s*[.):\-–]\s*|\s+|$)(.*)|(\d{1,3})[.)](?:\s+|(?=[^\d\s.])|$)(.*))$/i;
const NUM_OPT_RE = /^(Ans(?:wer)?\s*[:\-–]?\s+)?\(?([1-6])\s*[.)](?:\s+(.*))?$/i;   // "Ans 1. …" opens numeric options, "2. …" continues; empty text = image option
const META_RE = /^(?:question\s+id|option\s+\d\s+id|status|chosen\s+option)\s*:/i;    // response-sheet bookkeeping, never question text
const LABEL_RE = /(^|\s)(?:\(([A-Fa-f])\)|([A-Fa-f])[.)])(?=\s|$)/g;   // "A) B)": figure options with no text
const KEY_PAIR_RE = /(\d{1,3})\s*[.\-:)]?\s*\(?([A-Fa-f])\)?(?=\s|$)/g;
const KEY_HEAD_RE = /^(?:question|q\.?|no\.?|s\.?\s*no\.?|answers?|keys?|answer\s*keys?|correct\s+answers?)$/i;
const OPT_RE = /^\(?([A-Fa-f])\s*[.)](?:\s+(.*))?$/;   // text may be empty: a figure-only option
const ANS_RE = /^(?:[✓✔☑]\s*)?(?:correct\s+answer|correct\s+option|answer|ans)\s*(?:is)?\s*[:\-–]?\s*\(?(?:([A-Fa-f])\)?(?:[.)\s]|$)|([1-6])\)?\s*$)/i;
const EXP_RE = /^(?:logic|explanation|solution|reason)\s*[:\-–]\s*(.*)$/i;
const INLINE_ANS_RE = /\s(?:[✓✔☑]\s*)?correct\s+answer\s*[:\-–]\s*\(?([A-Fa-f])\)?(?:\s+(?:logic|explanation|solution|reason)\s*[:\-–]\s*(.*))?$/i;
const PAGE_RE = /^(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const LETTERS = 'ABCDEF';
const GRACE_E_RE = /\bE\b.*\bgrace\b|\bgrace\b.*\bE\b/i;   // "*E stands for grace marks"

/** An option label's style: "(a)", "A)", "a." … The letter becomes A or a, so only the shape and case are compared. */
const styleOf = (label) => label.replace(/\s+/g, '').replace(/[A-F]/, 'A').replace(/[a-f]/, 'a');
const labelOf = (line) => (line.match(/^\(?[A-Fa-f]\s*[.)]/) || [''])[0];

/**
 * PDF.js getTextContent() items of one page → its text lines, in order (a new line on hasEOL or a jump in y).
 * `styles` (getTextContent().styles) is optional: with it, a ZapfDingbats box is read as the ■ the PDF shows, and as ₹
 * before an amount. PDFs made without a ₹ glyph print one there ("■1,500 lakh"); PDF.js would read it as "n1,500".
 */
export function pageLines(items, styles = null) {
  const lines = [];
  let cur = '';
  let y = null;
  for (const it of items || []) {
    if (!it || typeof it.str !== 'string') continue;
    const iy = Array.isArray(it.transform) ? it.transform[5] : y;
    if (y !== null && iy !== null && Math.abs(iy - y) > 2 && cur.trim()) { lines.push(cur); cur = ''; }
    // A lone "n" in a font without metrics is a built-in symbol font's glyph (Symbol's come out as real Unicode: −, ≈, β).
    cur += it.str === 'n' && styles?.[it.fontName] && !Number.isFinite(styles[it.fontName].ascent) ? '■' : it.str;
    y = iy;
    if (it.hasEOL) { lines.push(cur); cur = ''; }
  }
  if (cur.trim()) lines.push(cur);
  return lines.map((l) => l.replace(/\s+/g, ' ').replace(/■(?=\s?\(?\d)/g, '₹').trim()).filter(Boolean);
}

const isStructural = (l) => Q_RE.test(l) || OPT_RE.test(l) || NUM_OPT_RE.test(l) || META_RE.test(l) || ANS_RE.test(l) || EXP_RE.test(l);
const ansLetter = (m) => (m[1] ? m[1].toUpperCase() : LETTERS[Number(m[2]) - 1]);

/**
 * Two or more options on one line → one piece each, only when the first label is the option expected next (`next`):
 * "A) one B) two" → ["A) one", "B) two"]; with `wrapped`, text before it belongs to the previous option ("March, 2018
 * B) 1 April", an option broken by a superscript) → ["March, 2018", "B) 1 April"]. Any other line is left whole.
 */
export function splitOptions(line, next, wrapped = false, style = '') {
  const hits = [...line.matchAll(LABEL_RE)].map((m) => ({ at: m.index + m[1].length, letter: (m[2] || m[3]).toUpperCase(),
    style: styleOf(m[0].trim()) }));
  const first = hits.findIndex((h) => h.letter === next);
  if (first < 0 || (hits[first].at > 0 && !wrapped)) return [line];
  if (hits[first].at > 0 && style && hits[first].style !== style) return [line];   // "(B)" in prose between "A)" options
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

const isKeyHead = (l) => KEY_HEAD_RE.test(l) || /answer\s*key/i.test(l);
const isKeyNote = (l) => !isStructural(l) && /\b(?:answers?|keys?|grace|bonus)\b/i.test(l);   // "*E stands for grace marks"
const isQuestionLine = (l) => Q_RE.test(l) && !keyPairs(l);   // "1. D" is a key row, not a question

/**
 * Answer key tables: runs of three or more key lines, with the header and note lines just above them. A run with a
 * header ends at the next question; a run with no header counts only when no question follows it (three "1 A" lines
 * inside a question are question text). → { blocks: [[start, end)], key: Map(number → answers in the order printed) }
 */
export function findAnswerKey(lines) {
  const blocks = [];
  const key = new Map();
  for (let i = 0; i + 2 < lines.length; i += 1) {
    if (!(keyPairs(lines[i]) && keyPairs(lines[i + 1]) && keyPairs(lines[i + 2]))) continue;
    let start = i;
    let headed = false;
    while (start > (blocks.length ? blocks[blocks.length - 1][1] : 0) && (isKeyHead(lines[start - 1]) || isKeyNote(lines[start - 1]))) {
      headed = headed || isKeyHead(lines[start - 1]);
      start -= 1;
    }
    let end = lines.findIndex((l, k) => k > i && isQuestionLine(l));
    if (end < 0) end = lines.length;
    else if (!headed) continue;
    for (const l of lines.slice(i, end)) for (const [n, a] of keyPairs(l) || []) key.set(n, [...(key.get(n) || []), a]);
    blocks.push([start, end]);
    i = end - 1;
  }
  return { blocks, key };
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
  const graceE = flat.some((l) => GRACE_E_RE.test(l));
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
    return splitOptions(line, LETTERS[q.options.length], state === 'option', q.styles[0] || '');
  };
  // Options [from…] back into the text they came from: stem statements "(a) … (b) …" (from 0), or a cut made inside a
  // wrapped option ("as in (B) below") once the real option of that letter turns up (from = the first false option).
  const fold = (from) => {
    const back = q.options.slice(from).map((o, k) => `${q.labels[from + k]} ${o}`.trim()).join(' ');
    if (from === 0) q.stem = `${q.stem} ${back}`.trim();
    else q.options[from - 1] = `${q.options[from - 1]} ${back}`.trim();
    q.options.length = from; q.labels.length = from; q.styles.length = from;
    if (q.ticked && LETTERS.indexOf(q.ticked) >= from) q.ticked = null;
    q.midCut = null;
  };
  const KEY_BREAK = Symbol('answer key');   // an answer key table ends the question before it
  const work = [];
  let at = 0;
  for (const [start, end] of answerKey.blocks) { work.push(...flat.slice(at, start), KEY_BREAK); at = end; }
  work.push(...flat.slice(at));
  let cutsQueued = 0;   // pieces at the front of `work` that a cut inside a wrapped option made
  while (work.length) {
    const raw = work.shift();
    if (raw === KEY_BREAK) { finish(); continue; }
    const fromCut = cutsQueued > 0;
    if (fromCut) cutsQueued -= 1;
    const split = fromCut ? [raw] : pieces(raw);
    const line = split[0];
    if (split.length > 1 && !labelOf(line)) { q.midCut = q.options.length; cutsQueued = split.length - 1; }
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
      q = { number: Number(qm[1] ?? qm[3]), stem: (qm[2] ?? qm[4]).trim(), options: [], labels: [], styles: [], midCut: null,
        answer: null, explanation: '', ticked: null };
      state = 'stem';
      continue;
    }
    if (!q) continue;
    const am = line.match(ANS_RE);
    if (am && (state === 'option' || state === 'stem')) { q.answer = ansLetter(am); state = 'answered'; continue; }
    const om = line.match(OPT_RE);
    if (om && !q.numeric && state === 'option' && !fromCut) {
      const letter = om[1].toUpperCase();
      // "A)" after "(a) … (b) …": those were statements in the stem. Only a change of case counts: "A. K. Sen" wrapping
      // under "A)" options is a name, not a restart.
      const lower = (l) => /[a-f]/.test(l);
      if (letter === 'A' && lower(labelOf(line)) !== lower(q.labels[0])) { fold(0); state = 'stem'; work.unshift(line); continue; }
      if (q.midCut !== null && letter === LETTERS[q.midCut] && q.options.length > q.midCut) fold(q.midCut);
    }
    if (om && !q.numeric && (state === 'stem' || state === 'option') && om[1].toUpperCase() === LETTERS[q.options.length]) {
      if (!fromCut) q.midCut = null;
      q.labels.push(labelOf(line));
      q.styles.push(styleOf(labelOf(line)));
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
  const seenNo = new Map();   // how many times each question number has come up so far (sections restart at 1)
  const counts = new Map();
  for (const x of questions) counts.set(x.number, (counts.get(x.number) || 0) + 1);
  const mismatched = new Set();
  for (const x of questions) {
    const nth = seenNo.get(x.number) || 0;
    seenNo.set(x.number, nth + 1);
    const keyed = answerKey.key.get(x.number);
    if (!keyed) continue;
    if (keyed.length !== counts.get(x.number)) { mismatched.add(x.number); continue; }
    const k = keyed[nth];
    if (LETTERS.indexOf(k) >= x.options.length || (k === 'E' && graceE)) { if (!x.answer) grace.push(x.number); continue; }
    if (!x.answer) x.answer = k;
    else if (x.answer !== k) notes.push(`Question ${x.number}: the answer key says ${k} but the question states ${x.answer}. Check it before saving.`);
  }
  if (responseSheet && questions.length && questions.every((x) => !x.answer)) {
    notes.push('This looks like an online-exam response sheet: its correct answers are printed as tick images, which the importer cannot read, and "Chosen Option" is the candidate\'s pick, not the answer. Choose each correct answer below, or import a CSV with a "correct" column.');
  }
  for (const n of mismatched) {
    const a = answerKey.key.get(n).length;
    notes.push(`Question ${n} appears ${counts.get(n)} time${counts.get(n) === 1 ? '' : 's'} but the answer key gives it ${a} answer${a === 1 ? '' : 's'}, so the key was not used for it. Choose its answer${counts.get(n) === 1 ? '' : 's'} yourself.`);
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
  for (const x of questions) { delete x.labels; delete x.styles; delete x.midCut; }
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
