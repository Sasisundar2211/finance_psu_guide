// Owner CMS page: pure helpers (no DOM), unit-tested in test/admin-model.test.js.
// They shape what the owner typed into the API payloads; the Worker and the database
// validate everything again, so these checks are for friendly messages only.

export const RESOURCE_TYPES = Object.freeze([
  { kind: 'MCQ_PDF', label: 'Chapter-wise MCQs', chapter: true },
  { kind: 'STUDY_PDF', label: 'Study Material / Notes', chapter: true },
  { kind: 'SUMMARY_PDF', label: 'Summary', chapter: true },
  { kind: 'MIND_MAP_PDF', label: 'Mind Map', chapter: true },
  { kind: 'OTHER_PDF', label: 'Other PDF / document', chapter: false },
]);
export const LEGACY_TYPES = Object.freeze({ MODEL_PDF: 'Model questions (older upload)', PAPER_PDF: 'Previous Paper' });
export const ACCESS = Object.freeze([
  { value: 'entitled', label: 'Paid — students who bought it, or a course, bundle or subject that contains it' },
  { value: 'authenticated-free', label: 'Free — any signed-in student' },
  { value: 'public', label: 'Free for everyone — no sign-in needed' },
]);
export const ACCESS_SHORT = Object.freeze({ entitled: 'Entitled', 'authenticated-free': 'Signed-in', public: 'Public', 'private-preview': 'Private' });
export const LICENSES = Object.freeze([
  { value: 'owned', label: 'Our own original content' },
  { value: 'written-permission', label: 'Written permission received' },
  { value: 'public-domain', label: 'Public domain (verified)' },
  { value: 'compatible-license', label: 'Licence explicitly permits this use' },
]);

export function typeLabel(kind) {
  return RESOURCE_TYPES.find((t) => t.kind === kind)?.label || LEGACY_TYPES[kind] || kind;
}

export function needsChapter(kind) {
  return Boolean(RESOURCE_TYPES.find((t) => t.kind === kind)?.chapter);
}

/** "499" / "499.5" / "1,499.00" rupees → integer paise; null if not a valid amount. */
export function rupeesToPaise(text) {
  const s = String(text ?? '').replace(/[,\s₹]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** 49950 → "₹499.50"; 50000 → "₹500" (Indian digit grouping). */
export function formatPaise(paise) {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  const grouped = rupees.toLocaleString('en-IN');
  return `₹${grouped}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

/** 30 → "30 days", 90/180/365/730 → months/years in plain words. */
export function formatValidity(days) {
  const named = { 30: '1 month', 90: '3 months', 180: '6 months', 365: '1 year', 730: '2 years' };
  return named[days] || `${days} day${days === 1 ? '' : 's'}`;
}

const trimmed = (v) => (typeof v === 'string' ? v.trim() : '');
const optional = (v) => (trimmed(v) === '' ? null : trimmed(v));

/** Upload metadata for a chapter resource or a course-level document. */
export function resourceMeta(values) {
  const meta = {
    title: trimmed(values.title),
    kind: values.kind,
    description: trimmed(values.description),
    accessPolicy: values.accessPolicy || 'entitled',
  };
  if (optional(values.chapterId)) meta.chapterId = values.chapterId;
  return meta;
}

/**
 * D85: Previous Papers subjects, in display order, each with the papers filed in it (archived last). Before migration 0034
 * the catalog has no paperSubjects: every paper then lists under one built-in "General" folder that cannot be edited.
 */
export function paperFolders(catalog) {
  const papers = (catalog.assets || []).filter((a) => a.kind === 'PAPER_PDF');
  const subjects = catalog.paperSubjects || [{ id: '', title: 'General', isDefault: true, sortOrder: 0, builtIn: true }];
  const fallback = subjects.find((s) => s.isDefault) || subjects[0];
  return [...subjects].sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title)).map((s) => ({
    ...s,
    papers: papers.filter((a) => (subjects.some((x) => x.id === a.paper?.subjectId) ? a.paper.subjectId : fallback.id) === s.id)
      .sort((x, y) => (x.state === 'archived') - (y.state === 'archived') || x.title.localeCompare(y.title)),
  }));
}

/** Previous paper: the name is the only required field (D29: nothing is invented). */
export function paperMeta(values) {
  const num = optional(values.paperNumber);
  const year = optional(values.year);
  return {
    title: trimmed(values.title),
    kind: 'PAPER_PDF',
    description: trimmed(values.description),
    accessPolicy: values.accessPolicy || 'entitled',
    paper: {
      paperNumber: num === null ? null : Number(num),
      company: trimmed(values.company),
      roleOrExam: trimmed(values.roleOrExam),
      year: year === null ? null : Number(year),
      examDate: optional(values.examDate),
    },
  };
}

/** Commands whose label holds every typed word, in their listed order (D50-5). */
export function commandMatches(commands, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
}

/** Rights confirmation shared by publish / replace / restore. */
export function rightsPayload(values) {
  return {
    licenseKind: values.licenseKind,
    evidence: trimmed(values.evidence),
    attest: values.attest === true || values.attest === 'on',
  };
}

/** A date input (YYYY-MM-DD, local end of day) → ISO instant, or null for "no end date". */
export function endOfDayIso(dateText, tzOffsetMinutes = new Date().getTimezoneOffset()) {
  const s = trimmed(dateText);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const utc = Date.parse(`${s}T23:59:59Z`);
  if (Number.isNaN(utc)) return undefined;
  return new Date(utc + tzOffsetMinutes * 60_000).toISOString();
}

/** Move an id one step up (-1) or down (+1); returns a new array (unchanged at the ends). */
export function moved(ids, id, step) {
  const i = ids.indexOf(id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return ids.slice();
  const out = ids.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Quick pre-checks before a large upload (the server decides by content). */
export function fileProblem(file, kind) {
  if (!file || !file.size) return 'Choose a file first.';
  if (kind === 'pdf') {
    if (!/\.pdf$/i.test(file.name || '')) return 'Choose a PDF file (.pdf).';
    if (file.size > 15 * 1024 * 1024) return 'The PDF is larger than 15 MB.';
  } else {
    if (!/\.(jpe?g|png|webp)$/i.test(file.name || '')) return 'Choose a JPEG, PNG or WebP image.';
    if (file.size > 2 * 1024 * 1024) return 'The image is larger than 2 MB.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Model Question Sets examination folders (D42-4, F2): the CMS writes the exact titles the public pages read.
// A folder is a subject "Model Question Sets — <Exam>" (the AAI folder is plain "Model Question Sets"); its
// chapters are "Topic N — Title".
// ---------------------------------------------------------------------------
const MQS = 'Model Question Sets';
const FOLDER_RE = /^Model Question Sets\s+[—–-]\s+(.+)$/;

export function examFolderTitle(exam) {
  const name = trimmed(exam);
  const title = `${MQS} — ${name}`;
  return name && title.length <= 140 ? title : null;
}

export function examFolderName(subjectTitle) {
  if (subjectTitle === MQS) return 'AAI Junior Executive';
  const m = FOLDER_RE.exec(subjectTitle || '');
  return m ? m[1].trim() : null;
}

export function topicTitle(number, title) {
  const n = trimmed(String(number ?? ''));
  const t = trimmed(title);
  if (!/^[1-9]\d{0,2}$/.test(n) || !t) return null;
  const out = `Topic ${n} — ${t}`;
  return out.length <= 140 ? out : null;
}

// ---------------------------------------------------------------------------
// Form validation: { field: message } for the owner, shown next to each field. Empty = valid.
// ---------------------------------------------------------------------------
const need = (errors, field, ok, message) => { if (!ok) errors[field] = message; };

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * D82 delete warning for the confirmation dialog, from the owner record's deleteImpact counts (0033). A delete always goes
 * ahead (the owner decides), so the text must say plainly what students lose; order records are always kept for refunds.
 */
export function deleteWarning(kind, item) {
  const n = item?.deleteImpact || {};
  const out = [];
  if (kind === 'course') {
    out.push('This removes the course, its prices, its subject links, its reviews and its thumbnail. Subjects, chapters and files stay in Study resources.');
    if (item?.status === 'published') out.push('It is live on the site now.');
    if (item?.freeForRegistered) out.push('It is Free: every registered student has it and will lose it.');
  } else {
    const q = item?.questionCount ?? 0;
    out.push(`This removes the test, its ${plural(q, 'question')}, its prices and course links.`);
    const attempts = n.attempts ?? item?.attemptCount ?? 0;
    if (attempts) out.push(`${plural(attempts, 'result')} from ${plural(n.attemptStudents ?? attempts, 'student')} will be permanently deleted.`);
    if (n.inProgress) out.push(`${plural(n.inProgress, 'student is', 'students are')} taking it right now and will be stopped.`);
  }
  if (n.students) out.push(`${plural(n.students, 'student')} currently ${n.students === 1 ? 'has' : 'have'} access and will lose it.`);
  if (n.paidStudents) out.push(`${n.paidStudents} of them paid. Their payment records are kept, so you can refund them from Razorpay.`);
  if (kind === 'course' && n.reviews) out.push(`${plural(n.reviews, 'review')} will be removed.`);
  return out.join(' ');
}

export function validateCourse(v) {
  const e = {};
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 140, 'Enter a name (up to 140 characters).');
  need(e, 'description', (v.description || '').length <= 5000, 'Keep the description under 5000 characters.');
  need(e, 'examTag', v.offeringKind !== 'exam-specific' || trimmed(v.examTag), 'Exam-specific packages need the exam name.');
  return e;
}

export function validatePlan(v) {
  const e = {};
  const days = Number(v.validityDays);
  need(e, 'validityDays', Number.isInteger(days) && days >= 1 && days <= 3650, 'Validity must be a whole number of days (1–3650).');
  const paise = rupeesToPaise(v.price);
  need(e, 'price', paise !== null && paise >= 100 && paise <= 10_000_000, 'Enter a price between ₹1 and ₹1,00,000.');
  return e;
}

export function validateResource(v, file) {
  const e = {};
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 140, 'Enter a title (up to 140 characters).');
  need(e, 'chapterId', !needsChapter(v.kind) || trimmed(v.chapterId), 'Choose the chapter / topic.');
  need(e, 'description', (v.description || '').length <= 2000, 'Keep the description under 2000 characters.');
  const problem = file === undefined ? null : fileProblem(file, 'pdf');
  need(e, 'file', !problem, problem);
  return e;
}

export function validatePaper(v, file) {
  const e = {};
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 140, 'Enter the paper name (up to 140 characters).');
  const year = optional(v.year);
  need(e, 'year', year === null || (/^\d{4}$/.test(year) && +year >= 1950 && +year <= 2100), 'Year must be between 1950 and 2100, or blank.');
  const num = optional(v.paperNumber);
  need(e, 'paperNumber', num === null || /^[1-9]\d{0,5}$/.test(num), 'Paper number must be a positive whole number, or blank.');
  need(e, 'examDate', optional(v.examDate) === null || /^\d{4}-\d{2}-\d{2}$/.test(v.examDate), 'Use the date picker, or leave blank.');
  const problem = file === undefined ? null : fileProblem(file, 'pdf');
  need(e, 'file', !problem, problem);
  return e;
}

export function validateRights(v, { editorial = false } = {}) {
  const e = {};
  need(e, 'licenseKind', LICENSES.some((l) => l.value === v.licenseKind), 'Choose the rights basis.');
  need(e, 'evidence', trimmed(v.evidence).length >= 12, 'Describe where the rights record is kept (at least 12 characters).');
  need(e, 'attest', v.attest === true || v.attest === 'on', 'Tick the rights confirmation.');
  if (editorial) need(e, 'editorialApproved', v.editorialApproved === true || v.editorialApproved === 'on', 'Tick that you checked the file and its details.');
  return e;
}

export function validateAccessChange(v, now = Date.now()) {
  const e = {};
  need(e, 'courseId', trimmed(v.courseId), 'Choose the course.');
  need(e, 'reason', trimmed(v.reason).length >= 3, 'Give a short reason (at least 3 characters).');
  if (v.action !== 'revoke' && trimmed(v.expiresOn)) {
    const iso = endOfDayIso(v.expiresOn);
    need(e, 'expiresOn', iso && Date.parse(iso) > now, 'The end date must be in the future (or leave blank for no end date).');
  }
  return e;
}

/** Practice MCQ (REQ-CMS-05): 2–6 non-empty options, exactly one correct, an explanation. */
export function mcqPayload(v) {
  const options = (v.options || []).map(trimmed).filter(Boolean);
  // An unticked answer arrives as '' — Number('') is 0, which would silently mark option A correct.
  const correct = v.correctIndex === '' || v.correctIndex == null ? NaN : Number(v.correctIndex);
  const e = {};
  need(e, 'chapterId', trimmed(v.chapterId), 'Choose the chapter / topic.');
  need(e, 'stem', trimmed(v.stem).length >= 3, 'Write the question.');
  need(e, 'options', options.length >= 2 && options.length <= 6, 'Give 2 to 6 options.');
  need(e, 'correctIndex', Number.isInteger(correct) && correct >= 0 && correct < options.length, 'Mark the correct option.');
  need(e, 'explanation', trimmed(v.explanation).length >= 1, 'Add the explanation students see after answering.');
  return { errors: e, payload: { chapterId: v.chapterId, stem: trimmed(v.stem), options, correctIndex: correct, explanation: trimmed(v.explanation) } };
}

/** Formal mock question (REQ-CMS-06): 2–6 options, exactly one correct; explanation optional. */
export function mockQuestionPayload(v) {
  const options = (v.options || []).map(trimmed).filter(Boolean);
  // An unticked answer arrives as '' — Number('') is 0, which would silently mark option A correct.
  const correct = v.correctIndex === '' || v.correctIndex == null ? NaN : Number(v.correctIndex);
  const e = {};
  need(e, 'stem', trimmed(v.stem).length >= 1 && trimmed(v.stem).length <= 4000, 'Write the question.');
  need(e, 'options', options.length >= 2 && options.length <= 6, 'Give 2 to 6 options.');
  need(e, 'correctIndex', Number.isInteger(correct) && correct >= 0 && correct < options.length, 'Mark the correct option.');
  need(e, 'explanation', trimmed(v.explanation).length <= 4000, 'The explanation is too long (4,000 characters at most).');
  return { errors: e, payload: { stem: trimmed(v.stem), options, correctIndex: correct, explanation: trimmed(v.explanation) } };
}

export const RESULT_VISIBILITY = Object.freeze([
  { value: 'on_submit', label: 'Immediately after the student submits' },
  { value: 'after_close', label: 'After the test closes (date below)' },
  { value: 'owner_release', label: 'Only when I release results' },
]);
export const SOLUTION_VISIBILITY = Object.freeze([
  { value: 'never', label: 'Never show solutions' },
  ...RESULT_VISIBILITY,
]);

/** Mock-test rules (D25.2 item 4): every value is per test; none is hard-coded. */
export function mockPayload(v) {
  const num = (x) => (trimmed(String(x ?? '')) === '' ? NaN : Number(x));
  const e = {};
  const duration = num(v.durationMinutes);
  const correct = num(v.marksCorrect);
  const negative = num(v.negativeMarks);
  const unanswered = num(v.unansweredMarks);
  const attempts = trimmed(String(v.maxAttempts ?? '')) === '' ? null : Number(v.maxAttempts);
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 140, 'Enter a title (up to 140 characters).');
  need(e, 'classification', ['subject-wise', 'exam-wise'].includes(v.classification), 'Choose subject-wise or exam-wise.');
  need(e, 'durationMinutes', Number.isInteger(duration) && duration >= 1 && duration <= 600, 'Duration: 1–600 whole minutes.');
  need(e, 'marksCorrect', Number.isFinite(correct) && correct > 0 && correct <= 100, 'Marks for a correct answer: more than 0, up to 100.');
  need(e, 'negativeMarks', Number.isFinite(negative) && negative >= 0 && negative <= 100, 'Negative marks: 0 or more (the amount deducted).');
  need(e, 'unansweredMarks', Number.isFinite(unanswered) && Math.abs(unanswered) <= 100, 'Marks for an unanswered question (usually 0).');
  need(e, 'maxAttempts', attempts === null || (Number.isInteger(attempts) && attempts >= 1 && attempts <= 100), 'Attempts: 1–100, or blank for unlimited.');
  need(e, 'resultVisibility', RESULT_VISIBILITY.some((o) => o.value === v.resultVisibility), 'Choose when results are shown.');
  need(e, 'solutionVisibility', SOLUTION_VISIBILITY.some((o) => o.value === v.solutionVisibility), 'Choose when solutions are shown.');
  const closes = [v.resultVisibility, v.solutionVisibility].includes('after_close');
  const closeAt = closes ? endOfDayIso(v.closeOn) : null;
  if (closes) need(e, 'closeOn', Boolean(closeAt), 'Pick the closing date.');
  return {
    errors: e,
    payload: {
      title: trimmed(v.title), classification: v.classification, durationMinutes: duration, marksCorrect: correct,
      negativeMarks: negative, unansweredMarks: unanswered, maxAttempts: attempts,
      resultVisibility: v.resultVisibility, solutionVisibility: v.solutionVisibility, closeAt: closeAt || null,
      examPattern: trimmed(v.examPattern).slice(0, 4000), highlights: trimmed(v.highlights).slice(0, 2000),
    },
  };
}

// Announcement / exam-update strip (D36-1, migration 0015). Times are entered in the browser's local time
// (datetime-local) and sent as UTC ISO strings; the server decides what is active.
export const ANNOUNCEMENT_KINDS = [
  { value: 'exam_update', label: 'Exam update' }, { value: 'course', label: 'Course' },
  { value: 'mock_test', label: 'Mock test' }, { value: 'result', label: 'Result' },
  { value: 'important', label: 'Important' }, { value: 'general', label: 'General' },
];
// Same rule as the server: a site path ("/" or "/x…", never "//host") or an https URL.
const ANN_LINK = /^(\/|\/[A-Za-z0-9._~?#&=%+-][A-Za-z0-9._~/?#&=%+-]*|https:\/\/[^\s<>"/][^\s<>"]*)$/;

/** "2026-10-08T09:30" (local) → ISO UTC; '' → null; invalid → undefined. */
export function localToIso(text) {
  const t = trimmed(text);
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** ISO → "YYYY-MM-DDTHH:MM" in local time, for a datetime-local input. */
export function isoToLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function announcementPayload(v) {
  const e = {};
  const title = trimmed(v.title);
  const message = trimmed(v.shortMessage);
  const link = trimmed(v.linkUrl);
  const priority = trimmed(String(v.priority ?? '')) === '' ? 0 : Number(v.priority);
  const startsAt = localToIso(v.startsAt);
  const expiresAt = localToIso(v.expiresAt);
  need(e, 'title', title.length >= 1 && title.length <= 120, 'Enter a title (up to 120 characters).');
  need(e, 'kind', ANNOUNCEMENT_KINDS.some((k) => k.value === v.kind), 'Choose a type.');
  need(e, 'shortMessage', message.length >= 1 && message.length <= 280, 'Write the message (up to 280 characters).');
  need(e, 'linkUrl', link === '' || (link.length <= 500 && ANN_LINK.test(link)),
    'Use a site path such as /courses/ or a full https:// address, or leave it blank.');
  need(e, 'priority', Number.isInteger(priority) && priority >= 0 && priority <= 100, 'Priority: a whole number 0–100 (higher shows first).');
  need(e, 'startsAt', startsAt !== undefined, 'Pick a valid start time, or leave it blank to start now.');
  need(e, 'expiresAt', expiresAt !== undefined, 'Pick a valid end time, or leave it blank for no end.');
  if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) e.expiresAt = 'The end time must be after the start time.';
  return { errors: e, payload: { title, kind: v.kind, shortMessage: message, linkUrl: link, priority, startsAt, expiresAt } };
}

// Homepage hero text + image (D48, D51, migrations 0021-0022) and module cards. These are the SHIPPED values in public/index.html
// (test/admin-model.test.js keeps them in step); an empty field restores them. Links are fixed per card.
export const HOMEPAGE_SLOTS = Object.freeze([
  { slot: 'hero', label: 'Banner (top of the homepage)', image: '/static/img/site/hero-art-full-800.jpg',
    size: '2048 × 768 pixels (the full original banner)',
    text: Object.freeze({'line1': 'Pass Your PSU Finance', 'line2': 'Exam Faster.', 'tag1': 'Structured, topic-wise question sets', 'tag2': 'for exam-focused PSU finance', 'tag3': 'preparation, with WhatsApp help.', 'feature1': 'Structured study resources', 'feature2': 'Topic-wise practice question sets', 'feature3': 'Exam-focused preparation', 'feature4': 'WhatsApp assistance'}) },
  { slot: 'model-question-sets', label: 'Model Question Sets card', title: 'Model Question Sets',
    subtitle: 'Published AAI Finance question-set PDFs. Free for registered students.', availability: 'available',
    image: '/static/img/site/model-question-sets-960.jpg', link: '/model-question-sets/', size: '1672 × 941 pixels' },
  { slot: 'previous-papers', label: 'Previous Papers card', title: 'Previous Papers',
    subtitle: 'Upcoming collection. Not available yet; no publication date announced.', availability: 'coming-soon',
    image: '/static/img/site/previous-papers-960.jpg', link: '/previous-papers/', size: '1672 × 941 pixels' },
  { slot: 'study-material', label: 'Study Material card', title: 'Study Material',
    subtitle: 'Upcoming notes and revision resources. Not available yet.', availability: 'coming-soon',
    image: '/static/img/site/study-bundle-960.jpg', link: '/library/', size: '1672 × 941 pixels' },
  { slot: 'mock-tests', label: 'Mock Tests card', title: 'Mock Tests',
    subtitle: 'Upcoming interactive tests. No timed mock tests are currently published.', availability: 'coming-soon',
    image: '/static/img/site/mock-tests-960.jpg', link: '/mock-tests/', size: '1672 × 941 pixels' },
]);
export const AVAILABILITY = Object.freeze({ 'coming-soon': 'Coming Soon (not a link)', available: 'Available Now (opens the module)' });

/** Card text + status. '' = the shipped wording / status (sent as null). */
export function homepagePayload(v) {
  const e = {};
  const title = trimmed(v.title);
  const subtitle = trimmed(v.subtitle);
  need(e, 'title', title.length <= 60, 'Title: up to 60 characters (leave empty for the original).');
  need(e, 'subtitle', subtitle.length <= 200, 'Short text: up to 200 characters (leave empty for the original).');
  need(e, 'availability', v.availability === '' || Object.hasOwn(AVAILABILITY, v.availability), 'Choose a status.');
  return { errors: e, payload: { title: title || null, subtitle: subtitle || null, availability: v.availability || null } };
}

/** Banner text (D51): every place optional, '' = the shipped wording. No text left = null, which restores them all. */
export function heroTextPayload(v) {
  const e = {};
  const heroText = {};
  for (const place of Object.keys(HOMEPAGE_SLOTS[0].text)) {
    const value = trimmed(v[place]);
    need(e, place, value.length <= 40, 'Up to 40 characters (leave empty for the original).');
    if (value) heroText[place] = value;
  }
  return { errors: e, payload: { heroText: Object.keys(heroText).length ? heroText : null } };
}

/** Image replacement: a JPEG/PNG/WebP of at most 2 MB and its description for screen readers. */
export function homepageImagePayload(v, file) {
  const e = {};
  const imageAlt = trimmed(v.imageAlt);
  const problem = fileProblem(file, 'image');
  need(e, 'file', !problem, problem);
  need(e, 'imageAlt', imageAlt.length >= 1 && imageAlt.length <= 250, 'Describe the image in a sentence (up to 250 characters).');
  return { errors: e, imageAlt };
}

/** Blog post (REQ-WEB-05): plain text body (rendered escaped), slug from the title if blank. */
export function blogPayload(v) {
  const slug = (trimmed(v.slug) || trimmed(v.title)).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
  const e = {};
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 160, 'Enter a title (up to 160 characters).');
  need(e, 'slug', /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug), 'The web address may use letters, digits and dashes.');
  need(e, 'body', trimmed(v.body).length >= 1, 'Write the article.');
  need(e, 'category', trimmed(v.category).length <= 40, 'Category: up to 40 characters.');
  return { errors: e, payload: { title: trimmed(v.title), slug, excerpt: trimmed(v.excerpt).slice(0, 300), body: trimmed(v.body),
    category: trimmed(v.category) } };
}

// ---------------------------------------------------------------------------
// API client: the ONLY place the owner page talks to the server. `fetchFn` is PSU.apiFetch
// (attaches the session nonce; returns null after sending the browser to the login page).
// ---------------------------------------------------------------------------
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const FRIENDLY = {
  403: 'This account does not have owner access to the content manager.',
  404: 'Not found. It may have been deleted; reload to see the current list.',
  413: 'The file is too large.',
};

export function describeFailure(status, body) {
  if (status >= 500) return 'The server had a problem. Reload to see the current state before trying again.';
  if (body && typeof body.message === 'string' && body.message && status !== 404 && status !== 403) return body.message;
  return FRIENDLY[status] || `The request was refused (${status}).`;
}


export function createApi(fetchFn) {
  async function call(method, path, body) {
    const init = { method };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetchFn(path, init);
    } catch {
      throw new ApiError(0, 'NETWORK', "We couldn't reach the server. Check the connection and try again.");
    }
    if (!res) throw new ApiError(0, 'SESSION_ENDED', 'Your session ended. Taking you to the login page…');
    let data = null;
    try { data = await res.json(); } catch { /* empty or non-JSON */ }
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || `HTTP_${res.status}`, describeFailure(res.status, data));
    return data;
  }
  const id = encodeURIComponent;
  const upload = (path, metadata, file) => {
    const fd = new FormData();
    fd.set('metadata', JSON.stringify(metadata));
    if (file) fd.set('file', file);
    return call('POST', path, fd);
  };
  return {
    call,
    catalog: () => call('GET', '/api/admin/catalog'),
    // courses, prices, hierarchy
    createCourse: (b) => call('POST', '/api/admin/courses', b),
    getCourse: (c) => call('GET', `/api/admin/courses/${id(c)}`),
    updateCourse: (c, b) => call('PATCH', `/api/admin/courses/${id(c)}`, b),
    setCourseStatus: (c, version, status) => call('POST', `/api/admin/courses/${id(c)}/status`, { version, status }),
    setThumbnail: (c, version, file) => upload(`/api/admin/courses/${id(c)}/thumbnail`, { version }, file),
    linkSubject: (c, s) => call('POST', `/api/admin/courses/${id(c)}/subjects/${id(s)}`, {}),
    unlinkSubject: (c, s) => call('DELETE', `/api/admin/courses/${id(c)}/subjects/${id(s)}`),
    linkResource: (c, a) => call('POST', `/api/admin/courses/${id(c)}/assets/${id(a)}`, {}),
    createPlan: (c, b) => call('POST', `/api/admin/courses/${id(c)}/plans`, b),
    updatePlan: (p, b) => call('PATCH', `/api/admin/plans/${id(p)}`, b),
    archivePlan: (p, version, archived) => call('POST', `/api/admin/plans/${id(p)}/archive`, { version, archived }),
    deletePlan: (p, version) => call('DELETE', `/api/admin/plans/${id(p)}?version=${id(version)}`),   // D80 (0032)
    deleteCourse: (c, version) => call('DELETE', `/api/admin/courses/${id(c)}?version=${id(version)}`),
    setCourseFree: (c, version, free) => call('POST', `/api/admin/courses/${id(c)}/free`, { version, free }),
    // D86: per-item Free / Paid (kind: subject | chapter | asset for prices; subject | chapter | mock for Free)
    itemPrices: () => call('GET', '/api/admin/item-prices'),
    setItemPrice: (kind, x, body) => call('PUT', `/api/admin/item-prices/${id(kind)}/${id(x)}`, body),
    clearItemPrice: (x) => call('DELETE', `/api/admin/item-prices/${id(x)}`),
    setItemFree: (kind, x, free) => call('POST', `/api/admin/item-free/${id(kind)}/${id(x)}`, { free }),
    setNodePublished: (kind, x, published) => call('POST', `/api/admin/node-published/${id(kind)}/${id(x)}`, { published }),   // D88
    createSubject: (b) => call('POST', '/api/admin/subjects', b),
    createChapter: (b) => call('POST', '/api/admin/chapters', b),
    updateNode: (kind, n, b) => call('PATCH', `/api/admin/${kind === 'subject' ? 'subjects' : 'chapters'}/${id(n)}`, b),
    archiveNode: (kind, n, archived) => call('POST', `/api/admin/${kind === 'subject' ? 'subjects' : 'chapters'}/${id(n)}/archive`, { archived }),
    deleteNode: (kind, n) => call('DELETE', `/api/admin/${kind === 'subject' ? 'subjects' : 'chapters'}/${id(n)}`),
    reorder: (kind, parentId, ids) => call('POST', '/api/admin/reorder', { kind, parentId, ids }),
    // resources and papers
    uploadResource: (meta, file) => upload('/api/admin/resources', meta, file),
    updateResource: (a, b) => call('PATCH', `/api/admin/resources/${id(a)}`, b),
    replaceFile: (a, version, rights, file) => upload(`/api/admin/resources/${id(a)}/replace`, { version, ...rights }, file),
    versions: (a) => call('GET', `/api/admin/resources/${id(a)}/versions`),
    restoreVersion: (a, version, objectId, rights) => call('POST', `/api/admin/resources/${id(a)}/restore`, { version, objectId, ...rights }),
    publishResource: (a, version, accessPolicy, rights) =>
      call('POST', `/api/admin/resources/${id(a)}/publish`, { version, accessPolicy, editorialApproved: true, ...rights }),
    unpublishResource: (a) => call('POST', `/api/admin/assets/${id(a)}/unpublish`, {}),
    archiveResource: (a, version, archived) => call('POST', `/api/admin/resources/${id(a)}/archive`, { version, archived }),
    deleteResource: (a, version) => call('DELETE', `/api/admin/resources/${id(a)}?version=${id(version)}`),
    // D85 (0034): Previous Papers subjects
    createPaperSubject: (title) => call('POST', '/api/admin/paper-subjects', { title }),
    updatePaperSubject: (s, b) => call('PATCH', `/api/admin/paper-subjects/${id(s)}`, b),
    deletePaperSubject: (s) => call('DELETE', `/api/admin/paper-subjects/${id(s)}`),
    setPaperSubject: (a, version, subjectId) => call('POST', `/api/admin/resources/${id(a)}/paper-subject`, { version, subjectId }),
    // students
    searchStudents: (q) => call('GET', `/api/admin/students?q=${id(q)}`),
    studentAccess: (s) => call('GET', `/api/admin/students/${id(s)}`),
    studentDirectory: (filter, q, offset) =>
      call('GET', `/api/admin/student-directory?filter=${id(filter)}&q=${id(q || '')}&offset=${id(offset || 0)}`),
    studentDetail: (s) => call('GET', `/api/admin/students/${id(s)}/details`),
    changeAccess: (s, b) => call('POST', `/api/admin/students/${id(s)}/access`, b),
    // practice MCQs, mock tests, blog (migration 0009)
    practiceList: (chapterId) => call('GET', `/api/admin/practice?chapterId=${id(chapterId)}`),
    createPractice: (b) => call('POST', '/api/admin/practice', b),
    updatePractice: (q, b) => call('PATCH', `/api/admin/practice/${id(q)}`, b),
    setPracticeState: (q, version, state) => call('POST', `/api/admin/practice/${id(q)}/state`, { version, state }),
    deletePractice: (q, version) => call('DELETE', `/api/admin/practice/${id(q)}?version=${id(version)}`),
    mockList: () => call('GET', '/api/admin/mocks'),
    getMock: (m) => call('GET', `/api/admin/mocks/${id(m)}`),
    createMock: (b) => call('POST', '/api/admin/mocks', b),
    importMock: (b) => call('POST', '/api/admin/mocks/import', b),   // D76-1: one transaction (migration 0030)
    publicCourses: () => call('GET', '/api/courses'),   // D76-1: which courses are free for registered students
    updateMock: (m, b) => call('PATCH', `/api/admin/mocks/${id(m)}`, b),
    setMockStatus: (m, version, status) => call('POST', `/api/admin/mocks/${id(m)}/status`, { version, status }),
    setMockCourses: (m, courseIds) => call('POST', `/api/admin/mocks/${id(m)}/courses`, { courseIds }),
    setMockPlacement: (m, subjectId, chapterId) => call('POST', `/api/admin/mocks/${id(m)}/placement`, { subjectId, chapterId }),   // D76-5
    releaseMockResults: (m, version) => call('POST', `/api/admin/mocks/${id(m)}/release`, { version }),
    addMockQuestion: (m, b) => call('POST', `/api/admin/mocks/${id(m)}/questions`, b),
    updateMockQuestion: (q, b) => call('PATCH', `/api/admin/mock-questions/${id(q)}`, b),
    deleteMockQuestion: (q) => call('DELETE', `/api/admin/mock-questions/${id(q)}`),
    deleteMock: (m, version) => call('DELETE', `/api/admin/mocks/${id(m)}?version=${id(version)}`),   // D80 (0032)
    reorderMockQuestions: (m, ids) => call('POST', `/api/admin/mocks/${id(m)}/questions/order`, { ids }),
    createMockPlan: (m, b) => call('POST', `/api/admin/mocks/${id(m)}/plans`, b),
    updateMockPlan: (p, b) => call('PATCH', `/api/admin/mock-plans/${id(p)}`, b),
    archiveMockPlan: (p, version, archived) => call('POST', `/api/admin/mock-plans/${id(p)}/archive`, { version, archived }),
    studentMocks: (s) => call('GET', `/api/admin/students/${id(s)}/mocks`),
    changeMockAccess: (s, b) => call('POST', `/api/admin/students/${id(s)}/mock-access`, b),
    blogList: () => call('GET', '/api/admin/blog'),
    createBlog: (b) => call('POST', '/api/admin/blog', b),
    updateBlog: (p, b) => call('PATCH', `/api/admin/blog/${id(p)}`, b),
    setBlogStatus: (p, version, status) => call('POST', `/api/admin/blog/${id(p)}/status`, { version, status }),
    deleteBlog: (p, version) => call('DELETE', `/api/admin/blog/${id(p)}?version=${id(version)}`),
    // announcements (migration 0015)
    announcementList: () => call('GET', '/api/admin/announcements'),
    createAnnouncement: (b) => call('POST', '/api/admin/announcements', b),
    updateAnnouncement: (p, b) => call('PATCH', `/api/admin/announcements/${id(p)}`, b),
    setAnnouncementStatus: (p, version, status) => call('POST', `/api/admin/announcements/${id(p)}/status`, { version, status }),
    deleteAnnouncement: (p, version) => call('DELETE', `/api/admin/announcements/${id(p)}?version=${id(version)}`),
    // D48 (0021): homepage hero image + module cards
    homepageList: () => call('GET', '/api/admin/homepage'),
    updateHomepage: (slot, b) => call('PATCH', `/api/admin/homepage/${id(slot)}`, b),
    setHomepageImage: (slot, version, imageAlt, file) => upload(`/api/admin/homepage/${id(slot)}/image`, { version, imageAlt }, file),
    // owner analytics + moderation (REQ-ANALYTICS-01, D38; migration 0017)
    analytics: (from, to) => call('GET', `/api/admin/analytics?from=${id(from)}&to=${id(to)}`),
    setReviewStatus: (p, version, status) => call('POST', `/api/admin/reviews/${id(p)}/status`, { version, status }),
    setFeedbackStatus: (p, version, status) => call('POST', `/api/admin/feedback/${id(p)}/status`, { version, status }),
  };
}

/** One in-flight request per key (a form, a row action): a second submit is ignored, not queued. */
export function createLocks() {
  const held = new Set();
  return {
    held: (key) => held.has(key),
    async run(key, fn) {
      if (held.has(key)) return { skipped: true };
      held.add(key);
      try {
        return { value: await fn() };
      } finally {
        held.delete(key);
      }
    },
  };
}

export function stateBadge(state) {
  return { draft: ['Unpublished', 'secondary'], published: ['Published', 'success'], archived: ['Archived', 'dark'] }[state]
    || [state, 'secondary'];
}

// ---- Analytics tab (REQ-ANALYTICS-01, D38): date presets and labels (pure; unit-tested).
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** "today" | "yesterday" | "7" | "30" → { from, to } as local calendar dates (YYYY-MM-DD). */
export function analyticsPreset(preset, now = new Date()) {
  const day = (offset) => { const d = new Date(now); d.setDate(d.getDate() - offset); return ymd(d); };
  if (preset === 'yesterday') return { from: day(1), to: day(1) };
  if (preset === '7') return { from: day(6), to: day(0) };
  if (preset === '30') return { from: day(29), to: day(0) };
  return { from: day(0), to: day(0) };
}
/** A custom range typed by the owner: both dates, from <= to, at most 366 days (the server checks again). */
export function analyticsCustom(from, to) {
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && Number.isFinite(Date.parse(`${s}T00:00:00Z`));
  if (!ok(from) || !ok(to)) return { error: 'Choose both dates.' };
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (span < 0) return { error: 'The start date must be on or before the end date.' };
  if (span > 365) return { error: 'Choose a range of at most 366 days.' };
  return { from, to };
}
export const ANALYTICS_LABELS = Object.freeze({
  age: { UNDER_18: 'Under 18', AGE_18_24: '18–24', AGE_25_34: '25–34', AGE_35_44: '35–44', AGE_45_PLUS: '45+', PREFER_NOT_TO_SAY: 'Prefer not to say' },
  employment: { STUDENT: 'Student', GOVT_EMPLOYEE: 'Government employee', PRIVATE_EMPLOYEE: 'Private-sector employee',
    SELF_EMPLOYED: 'Self-employed', NOT_WORKING: 'Not working', OTHER: 'Other', PREFER_NOT_TO_SAY: 'Prefer not to say' },
  feedback: { COURSE: 'Course', CONTENT: 'Content', MOCK_TEST: 'Mock test', PAYMENT: 'Payment', WEBSITE: 'Website', SUPPORT: 'Support', OTHER: 'Other' },
  device: { mobile: 'Mobile', tablet: 'Tablet', desktop: 'Desktop' },
  referrer: { direct: 'Direct', internal: 'Internal', search: 'Search engines', social: 'Social media', other: 'Other sites' },
});
export const AWAITING_COLLECTION = 'Analytics collection awaiting consent/policy activation';
