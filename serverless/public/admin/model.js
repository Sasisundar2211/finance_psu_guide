// Owner CMS page: pure helpers (no DOM), unit-tested in test/admin-model.test.js.
// They shape what the owner typed into the API payloads; the Worker and the database
// validate everything again, so these checks are for friendly messages only.

export const RESOURCE_TYPES = Object.freeze([
  { kind: 'STUDY_PDF', label: 'Study Material / Notes', chapter: true },
  { kind: 'SUMMARY_PDF', label: 'Summary', chapter: true },
  { kind: 'MIND_MAP_PDF', label: 'Mind Map', chapter: true },
  { kind: 'OTHER_PDF', label: 'Other PDF / document', chapter: false },
]);
export const LEGACY_TYPES = Object.freeze({ MCQ_PDF: 'MCQ PDF (older upload)', MODEL_PDF: 'Model questions (older upload)', PAPER_PDF: 'Previous Paper' });
export const ACCESS = Object.freeze([
  { value: 'entitled', label: 'Entitled — students with access to a course that contains it' },
  { value: 'authenticated-free', label: 'Signed-in — any signed-in student' },
  { value: 'public', label: 'Public — anyone, no sign-in needed' },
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
// Form validation: { field: message } for the owner, shown next to each field. Empty = valid.
// ---------------------------------------------------------------------------
const need = (errors, field, ok, message) => { if (!ok) errors[field] = message; };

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
    },
  };
}

/** Blog post (REQ-WEB-05): plain text body (rendered escaped), slug from the title if blank. */
export function blogPayload(v) {
  const slug = (trimmed(v.slug) || trimmed(v.title)).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
  const e = {};
  need(e, 'title', trimmed(v.title).length >= 1 && trimmed(v.title).length <= 160, 'Enter a title (up to 160 characters).');
  need(e, 'slug', /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug), 'The web address may use letters, digits and dashes.');
  need(e, 'body', trimmed(v.body).length >= 1, 'Write the article.');
  return { errors: e, payload: { title: trimmed(v.title), slug, excerpt: trimmed(v.excerpt).slice(0, 300), body: trimmed(v.body) } };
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
    // students
    searchStudents: (q) => call('GET', `/api/admin/students?q=${id(q)}`),
    studentAccess: (s) => call('GET', `/api/admin/students/${id(s)}`),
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
    updateMock: (m, b) => call('PATCH', `/api/admin/mocks/${id(m)}`, b),
    setMockStatus: (m, version, status) => call('POST', `/api/admin/mocks/${id(m)}/status`, { version, status }),
    setMockCourses: (m, courseIds) => call('POST', `/api/admin/mocks/${id(m)}/courses`, { courseIds }),
    releaseMockResults: (m, version) => call('POST', `/api/admin/mocks/${id(m)}/release`, { version }),
    addMockQuestion: (m, b) => call('POST', `/api/admin/mocks/${id(m)}/questions`, b),
    updateMockQuestion: (q, b) => call('PATCH', `/api/admin/mock-questions/${id(q)}`, b),
    deleteMockQuestion: (q) => call('DELETE', `/api/admin/mock-questions/${id(q)}`),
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
